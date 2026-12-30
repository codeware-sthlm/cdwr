import { z } from 'zod';

/**
 * The reel spec, `reel.json`: one entry per suggestion card. The suggest skill writes it and
 * `cdwr agent shots` reads it, both through this schema, so there is one copy of the shape.
 */

export const REEL_FILE = 'reel.json';
export const SHOTS_BUCKET = 'suggestion-shots';

/**
 * Where a card's mockup belongs: `desk` is the apps/desk UI, `admin` the cms admin (`(payload)`),
 * `site` a tenant's site (cms `(site)` and headless), `code` a code card anywhere
 */
export const LANES = ['desk', 'admin', 'site', 'code'] as const;
export type Lane = (typeof LANES)[number];

export const SIDES = ['before', 'after'] as const;
export type Side = (typeof SIDES)[number];

/** Desktop by default, the phone size when the entry asks for it */
export const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  phone: { width: 390, height: 844 }
} as const;

const ticket = z.string().regex(/^COD-[0-9]+$/, 'a ticket id, like COD-123');

/** The desk harness at a route, with the harness's query (`empty` for the empty desk) */
const deskBefore = z.strictObject({
  desk: z.string().regex(/^#\//, 'a desk route, starting with #/'),
  query: z.string().default('')
});

/** A Storybook story, by its id (`shared-ui-button--primary`) */
const storyBefore = z.strictObject({
  story: z.string().regex(/^[a-z0-9-]+--[a-z0-9-]+$/, 'a Storybook story id')
});

const common = {
  ticket,
  lane: z.enum(LANES),
  wild: z.boolean().default(false),
  title: z.string().trim().min(1).max(200),
  why: z
    .string()
    .trim()
    .min(1)
    .max(400)
    .refine((s) => s.split('\n').length <= 2, 'two lines at most')
};

const uiCard = z.strictObject({
  ...common,
  kind: z.literal('ui'),
  before: z.union([deskBefore, storyBefore]),
  /** A TSX file in the reel folder, with a default export */
  after: z
    .string()
    .regex(
      /^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.tsx$/,
      'a .tsx file name in the reel folder'
    ),
  phone: z.boolean().default(false)
});

const codeCard = z.strictObject({
  ...common,
  kind: z.literal('code'),
  diff: z.string().min(1)
});

export const cardSchema = z.discriminatedUnion('kind', [uiCard, codeCard]);
export type Card = z.infer<typeof cardSchema>;
export type UiCard = z.infer<typeof uiCard>;

export const reelSchema = z
  .strictObject({
    /** The reel's day, `YYYY-MM-DD` */
    on: z.iso.date(),
    cards: z.array(cardSchema)
  })
  .refine(
    (reel) =>
      new Set(reel.cards.map((c) => c.ticket)).size === reel.cards.length,
    'one card per ticket'
  );
export type Reel = z.infer<typeof reelSchema>;

/** A card image's path in the bucket */
export const shotPath = (on: string, ticket: string, side: Side): string =>
  `${on}/${ticket}-${side}.png`;
