import { type Card, type Side, type UiCard, VIEWPORTS } from './reel.schema';

/** Where each server the reel needs listens, without a trailing slash */
export interface Bases {
  desk: string;
  story: string;
}

/** A card image's path in the bucket, or null when none was stored */
export interface CardPaths {
  before: string | null;
  after: string | null;
}

/** A `suggestion_cards` row */
export interface CardRow {
  ticket: string;
  reel_on: string;
  kind: Card['kind'];
  area: Card['area'];
  wild: boolean;
  title: string;
  why: string;
  before_path: string | null;
  after_path: string | null;
  diff: string | null;
}

/** One side that did not render or upload, collected rather than failing the reel */
export interface ShotFailure {
  ticket: string;
  side: Side;
  reason: string;
}

export const isUi = (card: Card): card is UiCard => card.kind === 'ui';

const trimBase = (base: string): string => base.replace(/\/+$/, '');

/** The page the before image is taken from: the desk harness at a route, or a Storybook story */
export const beforeUrl = (card: UiCard, bases: Bases): string => {
  if ('story' in card.before) {
    return `${trimBase(bases.story)}/iframe.html?id=${encodeURIComponent(card.before.story)}&viewMode=story`;
  }
  const query = card.before.query.replace(/^\?/, '');
  return `${trimBase(bases.desk)}/${query ? `?${query}` : ''}${card.before.desk}`;
};

/** The page the after image is taken from: the shots harness, with the card's mockup */
export const afterUrl = (card: UiCard, base: string): string =>
  `${trimBase(base)}/?area=${card.area}&file=${encodeURIComponent(card.after)}`;

export const viewportOf = (card: UiCard): { width: number; height: number } =>
  card.phone ? VIEWPORTS.phone : VIEWPORTS.desktop;

/** The row to upsert for a card, with the bucket paths of the images that were stored */
export const cardRow = (card: Card, on: string, paths: CardPaths): CardRow => ({
  ticket: card.ticket,
  reel_on: on,
  kind: card.kind,
  area: card.area,
  wild: card.wild,
  title: card.title,
  why: card.why,
  before_path: paths.before,
  after_path: paths.after,
  diff: isUi(card) ? null : card.diff
});

/** Which servers the reel's ui cards need; code cards need none */
export const serversNeeded = (
  cards: readonly Card[]
): { desk: boolean; story: boolean; shots: boolean } => {
  const ui = cards.filter(isUi);
  return {
    desk: ui.some((c) => 'desk' in c.before),
    story: ui.some((c) => 'story' in c.before),
    shots: ui.length > 0
  };
};

/** What a card's before image is taken from, for the plan's table */
export const beforeTarget = (card: Card): string => {
  if (!isUi(card)) return '—';
  if ('story' in card.before) return `story ${card.before.story}`;
  return card.before.query
    ? `desk ?${card.before.query.replace(/^\?/, '')}${card.before.desk}`
    : `desk ${card.before.desk}`;
};

/** A card's line in the dry-run table: ticket, kind, area, before target, after file, size */
export const cardTableRow = (card: Card): string[] => [
  card.ticket,
  card.kind,
  card.area,
  beforeTarget(card),
  isUi(card) ? card.after : '—',
  isUi(card) ? (card.phone ? 'phone' : 'desktop') : '—'
];

/** The images a reel renders: two per ui card */
export const imageCount = (cards: readonly Card[]): number =>
  cards.filter(isUi).length * 2;

/**
 * What a run does: `render` only renders, with no secrets read; `store` only uploads the
 * rendered images and upserts the cards, never running a mockup; `both` does the two in turn
 */
export type ShotsMode = 'render' | 'store' | 'both';

export const shotsModeOf = (flags: {
  render: boolean;
  store: boolean;
}): ShotsMode | null => {
  if (flags.render && flags.store) return null;
  if (flags.render) return 'render';
  if (flags.store) return 'store';
  return 'both';
};

/** The tickets of a comma list, trimmed, without empty entries or duplicates */
export const parseTickets = (list: string): string[] => [
  ...new Set(
    list
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t !== '')
  )
];

/** Splits a reel's cards into those a run may store, by ticket, and those it must skip */
export const splitByTickets = (
  cards: readonly Card[],
  tickets: readonly string[]
): { allowed: Card[]; skipped: Card[] } => {
  const allowed: Card[] = [];
  const skipped: Card[] = [];
  for (const card of cards) {
    (tickets.includes(card.ticket) ? allowed : skipped).push(card);
  }
  return { allowed, skipped };
};

/** A card image's file name in the reel's output folder */
export const shotFile = (ticket: string, side: Side): string =>
  `${ticket}-${side}.png`;

/** The largest image the store uploads; a 1280×800 screenshot is far below it */
export const MAX_SHOT_BYTES = 5 * 1024 * 1024;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export const isPng = (bytes: Uint8Array): boolean =>
  bytes.length >= PNG_SIGNATURE.length &&
  PNG_SIGNATURE.every((byte, i) => bytes[i] === byte);

/** Whether a card's `after` is a plain `.tsx` file name: no folder, no `..` */
export const isMockupName = (name: string): boolean =>
  /^[^/\\]+\.tsx$/.test(name) && !name.includes('..');

/** Why the store refuses a file the session wrote, or null when it may read it */
export const sessionFileProblem = (
  file: { isFile: boolean; size: number },
  cap: number
): string | null => {
  if (!file.isFile) return 'not a regular file';
  if (file.size > cap) return `${file.size} bytes, over the ${cap} byte cap`;
  return null;
};
