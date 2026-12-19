import { spawn } from 'node:child_process';
import {
  cp,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile
} from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { extname, join, normalize, resolve, sep } from 'node:path';

import { defineCommand } from '../../cli/command';
import { CliError, messageOf } from '../../cli/errors';
import { input } from '../../cli/inputs';
import { keyHeaders } from '../../services/supabase-rest';

import {
  REEL_FILE,
  type Reel,
  SHOTS_BUCKET,
  type Side,
  reelSchema,
  shotPath
} from './reel.schema';
import {
  type Bases,
  type CardPaths,
  type CardRow,
  type ShotFailure,
  afterUrl,
  beforeUrl,
  cardRow,
  cardTableRow,
  imageCount,
  isUi,
  serversNeeded,
  viewportOf
} from './shots.logic';

const URL_ENV = 'AGENT_SUPABASE_URL';
const KEY_ENV = 'AGENT_SUPABASE_SERVICE_KEY';
const SIDE_TIMEOUT_MS = 30_000;
const REQUEST_TIMEOUT_MS = 30_000;
const SHOTS_DIR = 'tools/cdwr/agent-queue/shots';
const STORYBOOK_DIST = 'dist/storybook';
const OUT_DIR = 'shots';

interface Data {
  dir: string;
  reel: Reel;
  url: string;
  key: string;
}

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

/** The reel's files except the spec and the output folder, the harness's `.reel` */
const copyMockups = async (dir: string, target: string): Promise<void> => {
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isFile() || entry.name === REEL_FILE) continue;
    await cp(join(dir, entry.name), join(target, entry.name));
  }
};

const readReel = async (dir: string): Promise<Reel> => {
  const file = join(dir, REEL_FILE);
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    throw new CliError(`No ${REEL_FILE} in ${dir}`);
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

export default defineCommand({
  summary:
    "Render the suggestion reel's before and after images and store the cards",
  description: `Reads reel.json in the reel folder (the shape is reel.schema.ts), renders the before and after image of every ui card in a headless Chromium, and writes them to <reel>/shots. The before is the desk harness at a route or a Storybook story (the cached storybook:build-storybook build); the after is the card's TSX mockup, mounted by the shots harness (${SHOTS_DIR}) inside the desk's or the cms admin's stylesheet. With ${URL_ENV} and ${KEY_ENV} set, it then uploads the images to the ${SHOTS_BUCKET} bucket and upserts the cards into suggestion_cards; without them it only renders. A side that does not render or upload is reported and stored without its image; it never fails the reel. Code cards render nothing and store their diff.`,
  danger: 'mutate',
  // The suggest skill runs it unattended
  history: false,
  inputs: {
    reel: input.string({
      prompt: 'Which reel folder?',
      short: 'r',
      description: `The reel folder holding ${REEL_FILE} and the mockup files`,
      placeholder: 'tmp/reel'
    })
  },

  async plan(ctx, { reel: folder }) {
    const dir = resolve(ctx.root, folder);
    const isDir = await stat(dir).then(
      (s) => s.isDirectory(),
      () => false
    );
    if (!isDir) throw new CliError(`${dir} is not a folder`);
    const reel = await readReel(dir);
    const missing: string[] = [];
    for (const card of reel.cards) {
      if (!isUi(card)) continue;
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

    const url = ctx.env[URL_ENV] ?? '';
    const key = ctx.env[KEY_ENV] ?? '';
    const send = Boolean(url && key);
    const data: Data = { dir, reel, url, key };
    if (reel.cards.length === 0) {
      return { steps: [], nothing: 'The reel has no cards', data };
    }
    if (ctx.flags.dryRun) {
      ctx.ui.table(
        ['ticket', 'kind', 'area', 'before', 'after', 'size'],
        reel.cards.map(cardTableRow)
      );
    }
    const ui = reel.cards.filter(isUi).length;
    const steps = [];
    if (ui > 0) {
      steps.push({
        label: `Render ${imageCount(reel.cards)} images, before and after of ${ui} ui cards`,
        detail: join(dir, OUT_DIR)
      });
    }
    const base = url.replace(/\/$/, '');
    if (send) {
      if (ui > 0) {
        steps.push({
          label: `Upload the images to the ${SHOTS_BUCKET} bucket`,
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
        : [`${URL_ENV} and ${KEY_ENV} are not both set; nothing is sent`],
      data
    };
  },

  async apply(ctx, { dir, reel, url, key }) {
    const { cards, on } = reel;
    const need = serversNeeded(cards);
    const outDir = join(dir, OUT_DIR);
    const shotsDir = join(ctx.root, SHOTS_DIR);
    const failures: ShotFailure[] = [];
    const closers: Array<() => Promise<void>> = [];
    const images = new Map<string, Buffer>();
    const keyOf = (ticket: string, side: Side) => `${ticket}-${side}`;
    let browser: { close: () => Promise<void> } | undefined;

    try {
      const bases: Partial<Bases> = {};
      let shotsBase = '';
      let storyError: string | null = null;
      let deskError: string | null = null;
      let shotsError: string | null = null;
      // A server that doesn't start fails the sides it serves, never the reel
      const attempt = async (
        run: () => Promise<void>
      ): Promise<string | null> =>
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
              server: { port, strictPort: true, host: 'localhost' }
            });
            closers.push(() => server.close());
            await server.listen();
            bases.desk = `http://localhost:${port}`;
          });
        }
        if (need.story) {
          storyError = await ctx.ui.task(
            'Building Storybook',
            () => buildStorybook(ctx.root),
            (error) => (error ? 'Storybook did not build' : 'Storybook built')
          );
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
            await copyMockups(dir, join(shotsDir, '.reel'));
            const port = await freePort();
            const server = await createServer({
              configFile: join(shotsDir, 'shots.vite.mts'),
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
            await writeFile(join(outDir, `${keyOf(ticket, side)}.png`), png);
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

      const rendered = images.size;
      const total = imageCount(cards);
      const send = Boolean(url && key);
      let stored = 0;

      if (send) {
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
      }

      for (const f of failures) {
        ctx.ui.warn(`${f.ticket} ${f.side}: ${f.reason}`);
      }
      return {
        summary: `Rendered ${rendered} of ${total} images, stored ${stored} cards`,
        details: send
          ? undefined
          : [
              `${URL_ENV} and ${KEY_ENV} are not both set; the images are in ${outDir}`
            ],
        json: { cards: stored, rendered, failed: failures },
        partial: failures.length > 0
      };
    } finally {
      if (browser) await browser.close().catch(() => undefined);
      for (const close of closers) await close().catch(() => undefined);
    }
  }
});
