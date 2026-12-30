import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import {
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  rm,
  stat,
  writeFile
} from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import {
  basename,
  dirname,
  extname,
  join,
  normalize,
  resolve,
  sep
} from 'node:path';

import { defineCommand } from '../../cli/command';
import type { Context } from '../../cli/context';
import { CliError, messageOf } from '../../cli/errors';
import { input } from '../../cli/inputs';
import { keyHeaders } from '../../services/supabase-rest';

import {
  type Card,
  REEL_FILE,
  type Reel,
  SHOTS_BUCKET,
  SIDES,
  type Side,
  reelSchema,
  shotPath
} from './reel.schema';
import {
  type Bases,
  type CardPaths,
  type CardRow,
  MAX_SHOT_BYTES,
  type ShotFailure,
  type ShotsMode,
  afterUrl,
  beforeUrl,
  cardRow,
  cardTableRow,
  imageCount,
  isMockupName,
  isPng,
  isUi,
  parseTickets,
  serversNeeded,
  sessionFileProblem,
  shotFile,
  shotsModeOf,
  splitByTickets,
  viewportOf
} from './shots.logic';

const URL_ENV = 'AGENT_SUPABASE_URL';
const KEY_ENV = 'AGENT_SUPABASE_SERVICE_KEY';
const SIDE_TIMEOUT_MS = 30_000;
const REQUEST_TIMEOUT_MS = 30_000;
const SHOTS_DIR = 'tools/cdwr/agent-queue/shots';
const STORYBOOK_DIST = 'dist/storybook';
const OUT_DIR = 'shots';
const REEL_DIR = '.reel';
const MAX_REEL_BYTES = 1024 * 1024;

interface Data {
  dir: string;
  reel: Reel;
  /** Cards the store leaves alone, as their ticket is not in --tickets */
  skipped: readonly Card[];
  url: string;
  key: string;
  mode: ShotsMode;
}

type Images = Map<string, Buffer>;
const keyOf = (ticket: string, side: Side) => `${ticket}-${side}`;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf'
};

/** A port nothing listens on, asked of the OS */
const freePort = (): Promise<number> =>
  new Promise((done, fail) => {
    const probe = createNetServer();
    probe.once('error', fail);
    probe.listen(0, 'localhost', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      probe.close(() => done(port));
    });
  });

/** Serves a built folder as it is, for the Storybook build; no dependency for four lines of routing */
const serveStatic = async (
  dir: string,
  port: number
): Promise<() => Promise<void>> => {
  const root = normalize(dir);
  const server = createHttpServer((req, res) => {
    let path: string;
    try {
      path = decodeURIComponent(
        new URL(req.url ?? '/', 'http://localhost').pathname
      );
    } catch {
      res.writeHead(400).end();
      return;
    }
    const file = normalize(
      join(root, path.endsWith('/') ? `${path}index.html` : path)
    );
    if (file !== root && !file.startsWith(root + sep)) {
      res.writeHead(403).end();
      return;
    }
    readFile(file).then(
      (body) => {
        res
          .writeHead(200, {
            'Content-Type': MIME[extname(file)] ?? 'application/octet-stream'
          })
          .end(body);
      },
      () => {
        res.writeHead(404).end();
      }
    );
  });
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(port, 'localhost', done);
  });
  return () =>
    new Promise<void>((done) => {
      server.closeAllConnections();
      server.close(() => done());
    });
};

/** Runs the cached Storybook build; resolves with its failure's tail, or null when it passed */
const buildStorybook = (root: string): Promise<string | null> =>
  new Promise((done) => {
    const child = spawn(
      'pnpm',
      ['exec', 'nx', 'run', 'storybook:build-storybook'],
      { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let tail = '';
    const keep = (chunk: Buffer) => {
      tail = (tail + chunk.toString()).slice(-1500);
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.once('error', (error) => done(messageOf(error)));
    child.once('close', (code) =>
      done(code === 0 ? null : `build-storybook exited ${code}: ${tail.trim()}`)
    );
  });

/** The ui cards' mockup files, and nothing else of the reel, into the harness's `.reel` */
const copyMockups = async (
  dir: string,
  cards: readonly Card[],
  target: string
): Promise<void> => {
  // The folder itself stays: an unprivileged render may write only inside it
  await mkdir(target, { recursive: true });
  for (const entry of await readdir(target)) {
    await rm(join(target, entry), { recursive: true, force: true });
  }
  const names = new Set(cards.filter(isUi).map((card) => card.after));
  for (const name of names) {
    if (!isMockupName(name)) {
      throw new Error(`${name} is not a plain .tsx file name`);
    }
    await writeFile(
      join(target, name),
      await readSessionFile(join(dir, name), MAX_REEL_BYTES)
    );
  }
  // Lets Vite's tsconfig paths resolve @codeware/* for the mockups
  await writeFile(
    join(target, 'tsconfig.json'),
    JSON.stringify({ extends: '../tsconfig.json', include: ['*.tsx'] })
  );
};

/**
 * Reads a file the suggest session wrote, for the store, which holds the service key: never
 * through a symlink (it could point at a secret), only a regular file, at most `cap` bytes
 */
const readSessionFile = async (path: string, cap: number): Promise<Buffer> => {
  // Non-blocking, so a FIFO in its place opens at once and is refused as no regular file
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  ).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ELOOP') {
      throw new Error('a symlink, not a regular file');
    }
    throw error;
  });
  try {
    const info = await handle.stat();
    const problem = sessionFileProblem(
      { isFile: info.isFile(), size: info.size },
      cap
    );
    if (problem) throw new Error(problem);
    // Never past the cap, whatever the file grows to after the stat
    const buffer = Buffer.alloc(cap + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(
        buffer,
        length,
        buffer.length - length,
        length
      );
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    if (length > cap) {
      throw new Error(
        sessionFileProblem({ isFile: true, size: length }, cap) ??
          'over the cap'
      );
    }
    return buffer.subarray(0, length);
  } finally {
    await handle.close();
  }
};

/** The store's images: the rendered PNGs in the output folder, each checked before upload */
const loadShots = async (
  outDir: string,
  cards: readonly Card[],
  failures: ShotFailure[]
): Promise<Images> => {
  const images: Images = new Map();
  const ui = cards.filter(isUi);
  if (ui.length === 0) return images;
  // Held for the whole store: a session process can swap `shots` for a symlink after any
  // path check, but not the directory this handle already points at
  const dir = await open(
    outDir,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW
  ).catch((error: unknown) => {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ELOOP' || code === 'ENOTDIR' || code === 'ENOENT'
      ? null
      : Promise.reject(error);
  });
  try {
    // /proc/self/fd resolves against the held directory, not the name `shots` has now
    const base =
      dir && process.platform === 'linux' ? `/proc/self/fd/${dir.fd}` : outDir;
    for (const card of ui) {
      for (const side of SIDES) {
        if (!dir) {
          failures.push({
            ticket: card.ticket,
            side,
            reason: `No ${OUT_DIR} folder (a symlink is refused)`
          });
          continue;
        }
        const name = shotFile(card.ticket, side);
        try {
          if (basename(name) !== name || name === '.' || name === '..') {
            throw new Error('not a plain file name');
          }
          const png = await readSessionFile(join(base, name), MAX_SHOT_BYTES);
          if (!isPng(png)) throw new Error('not a PNG');
          images.set(keyOf(card.ticket, side), png);
        } catch (error) {
          const reason =
            (error as NodeJS.ErrnoException).code === 'ENOENT'
              ? 'Not rendered'
              : `${name} refused: ${messageOf(error)}`;
          failures.push({ ticket: card.ticket, side, reason });
        }
      }
    }
  } finally {
    await dir?.close();
  }
  return images;
};

const readReel = async (dir: string, strict: boolean): Promise<Reel> => {
  const file = join(dir, REEL_FILE);
  let text: string;
  try {
    text = strict
      ? (await readSessionFile(file, MAX_REEL_BYTES)).toString('utf8')
      : await readFile(file, 'utf8');
  } catch (error) {
    throw new CliError(
      `No readable ${REEL_FILE} in ${dir}: ${messageOf(error)}`
    );
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new CliError(`${file} is not JSON: ${messageOf(error)}`);
  }
  const parsed = reelSchema.safeParse(json);
  if (!parsed.success) {
    const issues = parsed.error.issues.map(
      (i) => `${i.path.join('.') || '(reel)'}: ${i.message}`
    );
    throw new CliError(`${file} is not a reel:\n${issues.join('\n')}`);
  }
  return parsed.data;
};

/** Renders every ui card's before and after into the output folder; a side that fails is collected */
const renderShots = async (
  ctx: Context,
  dir: string,
  cards: readonly Card[],
  failures: ShotFailure[],
  mode: ShotsMode
): Promise<Images> => {
  const need = serversNeeded(cards);
  const renderOnly = mode === 'render';
  const reelDir = join(ctx.root, SHOTS_DIR, REEL_DIR);
  // The render user can't write the checkout, so Vite caches beside the reel folder, which
  // keeps the deps cache from one daily reel to the next
  const viteOptions = (name: 'desk' | 'shots') => ({
    configLoader: 'runner' as const,
    ...(renderOnly ? { cacheDir: join(dirname(dir), '.shots-vite', name) } : {})
  });
  const outDir = join(dir, OUT_DIR);
  const shotsDir = join(ctx.root, SHOTS_DIR);
  const closers: Array<() => Promise<void>> = [];
  const images: Images = new Map();
  let browser: { close: () => Promise<void> } | undefined;
  // A side that fails this time must not leave an earlier render's image for the store
  await rm(outDir, { recursive: true, force: true });

  try {
    const bases: Partial<Bases> = {};
    let shotsBase = '';
    let storyError: string | null = null;
    let deskError: string | null = null;
    let shotsError: string | null = null;
    // A server that doesn't start fails the sides it serves, never the reel
    const attempt = async (run: () => Promise<void>): Promise<string | null> =>
      run().then(
        () => null,
        (error: unknown) => messageOf(error)
      );

    if (need.shots || need.desk || need.story) {
      const { createServer } = await import('vite');
      if (need.desk) {
        deskError = await attempt(async () => {
          const port = await freePort();
          const server = await createServer({
            configFile: join(ctx.root, 'apps/desk-e2e/vite.config.mts'),
            ...viteOptions('desk'),
            server: { port, strictPort: true, host: 'localhost' }
          });
          closers.push(() => server.close());
          await server.listen();
          bases.desk = `http://localhost:${port}`;
        });
      }
      if (need.story) {
        if (renderOnly) {
          const built = await stat(
            join(ctx.root, STORYBOOK_DIST, 'index.html')
          ).then(
            (s) => s.isFile(),
            () => false
          );
          storyError = built
            ? null
            : 'Storybook not built (run.sh builds it before the session)';
        } else {
          storyError = await ctx.ui.task(
            'Building Storybook',
            () => buildStorybook(ctx.root),
            (error) => (error ? 'Storybook did not build' : 'Storybook built')
          );
        }
        if (!storyError) {
          storyError = await attempt(async () => {
            const port = await freePort();
            closers.push(
              await serveStatic(join(ctx.root, STORYBOOK_DIST), port)
            );
            bases.story = `http://localhost:${port}`;
          });
        }
      }
      if (need.shots) {
        shotsError = await attempt(async () => {
          await copyMockups(dir, cards, reelDir);
          const port = await freePort();
          const server = await createServer({
            configFile: join(shotsDir, 'shots.vite.mts'),
            ...viteOptions('shots'),
            server: { port, strictPort: true, host: 'localhost' }
          });
          closers.push(() => server.close());
          await server.listen();
          shotsBase = `http://localhost:${port}`;
        });
      }
    }

    const { chromium } = need.shots
      ? await import('playwright')
      : { chromium: undefined };
    const launched = chromium
      ? await chromium.launch().catch((error: unknown) => {
          // Every image side fails; the cards are still stored, code cards whole
          const reason = `Chromium did not start (pnpm exec playwright install chromium): ${messageOf(error)}`;
          for (const card of cards.filter(isUi)) {
            for (const side of ['before', 'after'] as const) {
              failures.push({ ticket: card.ticket, side, reason });
            }
          }
          return undefined;
        })
      : undefined;

    if (launched) {
      browser = launched;
      await mkdir(outDir, { recursive: true });

      const render = async (
        ticket: string,
        side: Side,
        url: string | null,
        wait: 'desk' | 'story' | 'after',
        viewport: { width: number; height: number },
        missing: string | null
      ): Promise<void> => {
        if (!url) {
          failures.push({
            ticket,
            side,
            reason: missing ?? 'No server for this side'
          });
          return;
        }
        // A browser that crashed fails this side, never the reel
        const page = await launched
          .newPage({ viewport })
          .catch((error: unknown) => {
            failures.push({ ticket, side, reason: messageOf(error) });
            return undefined;
          });
        if (!page) return;
        try {
          page.setDefaultTimeout(SIDE_TIMEOUT_MS);
          page.setDefaultNavigationTimeout(SIDE_TIMEOUT_MS);
          await page.goto(url, { waitUntil: 'load' });
          if (wait === 'after') {
            await page.waitForSelector('body[data-shots]', {
              state: 'attached'
            });
            const state = await page.evaluate(() => ({
              shots: document.body.dataset['shots'],
              error: document.body.dataset['shotsError']
            }));
            if (state.shots === 'error') {
              throw new Error(state.error ?? 'The mockup did not render');
            }
          } else if (wait === 'story') {
            await page.waitForSelector(
              'body.sb-show-main, body.sb-show-errordisplay',
              { state: 'attached' }
            );
            if (await page.locator('body.sb-show-errordisplay').count()) {
              const message = await page
                .locator('#error-message')
                .innerText()
                .catch(() => 'The story did not render');
              throw new Error(message);
            }
            await page.waitForLoadState('networkidle');
          } else {
            await page.waitForLoadState('networkidle');
          }
          await page.evaluate(() => document.fonts.ready);
          const png = await page.screenshot({ type: 'png' });
          await writeFile(join(outDir, shotFile(ticket, side)), png);
          images.set(keyOf(ticket, side), png);
        } catch (error) {
          failures.push({ ticket, side, reason: messageOf(error) });
        } finally {
          await page.close().catch(() => undefined);
        }
      };

      for (const card of cards) {
        if (!isUi(card)) continue;
        const viewport = viewportOf(card);
        const isStory = 'story' in card.before;
        const beforeBase = isStory ? bases.story : bases.desk;
        await render(
          card.ticket,
          'before',
          beforeBase
            ? beforeUrl(card, {
                desk: bases.desk ?? '',
                story: bases.story ?? ''
              })
            : null,
          isStory ? 'story' : 'desk',
          viewport,
          isStory
            ? `Storybook: ${storyError ?? 'no server'}`
            : `Desk harness: ${deskError ?? 'no server'}`
        );
        await render(
          card.ticket,
          'after',
          shotsBase ? afterUrl(card, shotsBase) : null,
          'after',
          viewport,
          `Shots harness: ${shotsError ?? 'no server'}`
        );
      }
    }

    return images;
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    for (const close of closers) await close().catch(() => undefined);
  }
};

/** Uploads the images and upserts the cards; a side that does not upload is collected */
const storeCards = async (
  reel: Reel,
  images: Images,
  url: string,
  key: string,
  failures: ShotFailure[]
): Promise<number> => {
  const { cards, on } = reel;
  let stored = 0;
  const base = url.replace(/\/$/, '');
  const rows: CardRow[] = [];
  for (const card of cards) {
    const paths: CardPaths = { before: null, after: null };
    if (isUi(card)) {
      for (const side of ['before', 'after'] as const) {
        const png = images.get(keyOf(card.ticket, side));
        if (!png) continue;
        const path = shotPath(on, card.ticket, side);
        try {
          const response = await fetch(
            `${base}/storage/v1/object/${SHOTS_BUCKET}/${path}`,
            {
              method: 'POST',
              headers: {
                ...keyHeaders(key),
                'Content-Type': 'image/png',
                'x-upsert': 'true'
              },
              body: new Uint8Array(png),
              signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
            }
          );
          if (!response.ok) {
            throw new Error(
              `Supabase answered ${response.status} for the upload: ${(await response.text()).slice(0, 200)}`
            );
          }
          paths[side] = path;
        } catch (error) {
          failures.push({
            ticket: card.ticket,
            side,
            reason: messageOf(error)
          });
        }
      }
    }
    rows.push(cardRow(card, on, paths));
  }
  // One row a request: a ui side not stored this run leaves its path column out, so a
  // re-run with a failed side keeps the image an earlier run stored
  for (const row of rows) {
    const body = Object.fromEntries(
      Object.entries(row).filter(
        ([column, value]) =>
          !(
            row.kind === 'ui' &&
            value === null &&
            (column === 'before_path' || column === 'after_path')
          )
      )
    );
    const response = await fetch(
      `${base}/rest/v1/suggestion_cards?on_conflict=ticket`,
      {
        method: 'POST',
        headers: {
          ...keyHeaders(key),
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal'
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      }
    );
    if (!response.ok) {
      throw new Error(
        `Supabase answered ${response.status} for the ${row.ticket} row: ${(await response.text()).slice(0, 200)}`
      );
    }
    stored += 1;
  }
  return stored;
};

export default defineCommand({
  summary:
    "Render the suggestion reel's before and after images and store the cards",
  description: `Reads reel.json in the reel folder (the shape is reel.schema.ts), renders the before and after image of every ui card in a headless Chromium, and writes them to <reel>/${OUT_DIR}. The before is the desk harness at a route or a Storybook story (the cached storybook:build-storybook build); the after is the card's TSX mockup, mounted by the shots harness (${SHOTS_DIR}) inside the lane's stylesheet: the desk's, the cms site's or the cms admin's. With ${URL_ENV} and ${KEY_ENV} set, it then uploads the images to the ${SHOTS_BUCKET} bucket and upserts the cards into suggestion_cards; without them it only renders. A side that does not render or upload is reported and stored without its image; it never fails the reel. Code cards render nothing and store their diff. The suggest run splits the two halves, so a mockup never runs beside the service key: --render only renders and never reads the key, even when it is set, and never builds Storybook: it serves an existing ${STORYBOOK_DIST} build and fails the story-based before images when there is none; --store never runs a mockup, needs --tickets <COD-1,COD-2>, stores only the cards of the listed tickets (any other card is skipped, its images never read), and uploads only the regular, size-capped PNG files it finds in <reel>/${OUT_DIR}.`,
  danger: 'mutate',
  // The suggest skill runs it unattended
  history: false,
  inputs: {
    reel: input.string({
      prompt: 'Which reel folder?',
      short: 'r',
      description: `The reel folder holding ${REEL_FILE} and the mockup files`,
      placeholder: 'tmp/reel'
    }),
    render: input.boolean({
      prompt: 'Only render the images?',
      short: 'R',
      description: `Only render the images into <reel>/${OUT_DIR}; ${URL_ENV} and ${KEY_ENV} are never read`,
      default: false,
      flagOnly: true
    }),
    store: input.boolean({
      prompt: 'Only store the rendered images and the cards?',
      short: 'S',
      description: `Only upload the images already in <reel>/${OUT_DIR} and upsert the cards; no mockup runs`,
      default: false,
      flagOnly: true
    }),
    tickets: input.optional(
      input.string({
        prompt: 'Which tickets may be stored?',
        short: 'T',
        description:
          'Only with --store: the tickets this run made, comma separated; any other card in the reel is skipped',
        placeholder: 'COD-1,COD-2',
        flagOnly: true
      }),
      (resolved) => resolved['store'] === true,
      'goes only with --store'
    )
  },

  async plan(ctx, { reel: folder, render, store, tickets }) {
    const mode = shotsModeOf({ render, store });
    if (!mode) {
      throw new CliError(
        '--render and --store are the two halves of a run; give one or neither'
      );
    }
    // Code a render runs must never see the store's credentials, even if dotenv loaded them
    if (mode === 'render') {
      for (const name of Object.keys(process.env)) {
        if (name.startsWith('AGENT_SUPABASE_')) delete process.env[name];
      }
    }
    const dir = resolve(ctx.root, folder);
    if (mode === 'store') {
      const link = await lstat(dir).then(
        (s) => s.isSymbolicLink(),
        () => false
      );
      if (link) throw new CliError(`${dir} is a symlink, not a reel folder`);
    }
    const isDir = await stat(dir).then(
      (s) => s.isDirectory(),
      () => false
    );
    if (!isDir) throw new CliError(`${dir} is not a folder`);
    if (tickets !== undefined && mode !== 'store') {
      throw new CliError('--tickets only goes with --store');
    }
    if (mode === 'store' && tickets === undefined) {
      throw new CliError(
        '--store needs --tickets <COD-1,COD-2>, the tickets this run made'
      );
    }
    const whole = await readReel(dir, mode === 'store');
    // The store takes only the listed tickets' cards; the rest are named and left alone
    const split = splitByTickets(
      whole.cards,
      mode === 'store' ? parseTickets(tickets ?? '') : []
    );
    const reel: Reel =
      mode === 'store' ? { ...whole, cards: split.allowed } : whole;
    const skipped = mode === 'store' ? split.skipped : [];
    if (mode !== 'store') {
      const missing: string[] = [];
      for (const card of reel.cards) {
        if (!isUi(card)) continue;
        if (!isMockupName(card.after)) {
          throw new CliError(
            `${card.ticket}: ${card.after} is not a plain .tsx file name`
          );
        }
        const found = await stat(join(dir, card.after)).then(
          (s) => s.isFile(),
          () => false
        );
        if (!found) missing.push(`${card.ticket}: ${card.after}`);
      }
      if (missing.length > 0) {
        throw new CliError(
          `The reel's mockup files are missing from ${dir}:\n${missing.join('\n')}`
        );
      }
    }

    // Rendering runs session-written mockups, so it never holds the service key
    const url = mode === 'render' ? '' : (ctx.env[URL_ENV] ?? '');
    const key = mode === 'render' ? '' : (ctx.env[KEY_ENV] ?? '');
    const send = Boolean(url && key);
    if (mode === 'store' && !send) {
      throw new CliError(`--store needs ${URL_ENV} and ${KEY_ENV}`);
    }
    const data: Data = { dir, reel, url, key, mode, skipped };
    if (reel.cards.length === 0) {
      return { steps: [], nothing: 'The reel has no cards', data };
    }
    if (ctx.flags.dryRun) {
      ctx.ui.table(
        ['ticket', 'kind', 'lane', 'before', 'after', 'size'],
        reel.cards.map(cardTableRow)
      );
    }
    const ui = reel.cards.filter(isUi).length;
    const steps = [];
    if (ui > 0 && mode !== 'store') {
      steps.push({
        label: `Render ${imageCount(reel.cards)} images, before and after of ${ui} ui cards`,
        detail: join(dir, OUT_DIR)
      });
    }
    const base = url.replace(/\/$/, '');
    if (send) {
      if (ui > 0) {
        steps.push({
          label:
            mode === 'store'
              ? `Upload the images in ${join(dir, OUT_DIR)} to the ${SHOTS_BUCKET} bucket`
              : `Upload the images to the ${SHOTS_BUCKET} bucket`,
          detail: `${base}/storage/v1/object/${SHOTS_BUCKET}`
        });
      }
      steps.push({
        label: `Upsert ${reel.cards.length} suggestion_cards rows`,
        detail: `${base}/rest/v1/suggestion_cards`
      });
    }
    return {
      steps,
      notes: send
        ? undefined
        : [
            mode === 'render'
              ? 'Render only; nothing is sent'
              : `${URL_ENV} and ${KEY_ENV} are not both set; nothing is sent`
          ],
      data
    };
  },

  async apply(ctx, { dir, reel, url, key, mode, skipped }) {
    const outDir = join(dir, OUT_DIR);
    const failures: ShotFailure[] = [];
    for (const card of skipped) {
      ctx.ui.warn(`${card.ticket}: not a ticket this run made, skipped`);
    }
    const images =
      mode === 'store'
        ? await loadShots(outDir, reel.cards, failures)
        : await renderShots(ctx, dir, reel.cards, failures, mode);
    const send = Boolean(url && key);
    const stored = send
      ? await storeCards(reel, images, url, key, failures)
      : 0;

    for (const f of failures) {
      ctx.ui.warn(`${f.ticket} ${f.side}: ${f.reason}`);
    }
    const total = imageCount(reel.cards);
    return {
      summary:
        mode === 'store'
          ? `Found ${images.size} of ${total} images, stored ${stored} cards`
          : `Rendered ${images.size} of ${total} images, stored ${stored} cards`,
      details: send
        ? undefined
        : [`Nothing is sent; the images are in ${outDir}`],
      json: { cards: stored, rendered: images.size, failed: failures },
      partial: failures.length > 0
    };
  }
});
