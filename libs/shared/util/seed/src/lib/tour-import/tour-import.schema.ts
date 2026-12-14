import { z } from 'zod';

import type {
  MetaDefinition,
  PlaceDefinition,
  TourDefinition
} from '../site-definition';
import { slugPattern } from '../site-definition.schema';

/**
 * A tour as an editor pastes it into the admin: one tour, and the places it
 * visits that the workspace may not have yet.
 *
 * Narrower than `TourDefinition` on purpose. The hero image is a free-text note
 * for the editor, not a reference, and the itinerary names its places as plain
 * strings. Everything the two share is derived from the definition types, so a
 * change in the `Tours` collection reaches this file as a compile error.
 */

type Optional<T, K extends keyof T> = { [P in K]?: NonNullable<T[P]> };

export type TourImportPlace = Pick<PlaceDefinition, 'name' | 'kind'> &
  Optional<PlaceDefinition, 'note' | 'url'>;

export type TourImportDay = {
  title: string;
  description?: string;
  /** Names of places, in this import or already in the workspace */
  places?: Array<string>;
};

export type TourImportTour = Pick<
  TourDefinition,
  'title' | 'summary' | 'destination' | 'price'
> &
  Optional<
    TourDefinition,
    | 'slug'
    | 'duration'
    | 'intent'
    | 'departureDate'
    | 'bookingDeadline'
    | 'departureNote'
    | 'content'
    | 'included'
    | 'notIncluded'
  > & {
    currency: NonNullable<TourDefinition['currency']>;
    /** A note on which picture to use; the editor picks the image */
    heroImage?: string;
    itinerary?: Array<TourImportDay>;
    meta?: Pick<MetaDefinition, 'title' | 'description'>;
  };

export type TourImport = {
  places?: Array<TourImportPlace>;
  tour: TourImportTour;
};

/** Quotes a value the way a person would point at it in a message */
const describe = (value: unknown): string => {
  if (value === undefined) {
    return 'nothing';
  }
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return 'a list';
  }
  if (value !== null && typeof value === 'object') {
    return 'an object';
  }
  return String(value);
};

/** Quotes each value as JSON and joins them with commas, for messages */
export const quoteAll = (values: ReadonlyArray<unknown>): string =>
  values.map((value) => JSON.stringify(value)).join(', ');

/** A strict object, so a misspelled key is reported rather than dropped */
const strict = <T extends z.ZodRawShape>(shape: T) =>
  z.strictObject(shape, {
    error: (issue) =>
      issue.code === 'unrecognized_keys'
        ? `unknown ${issue.keys.length === 1 ? 'key' : 'keys'} ${quoteAll(issue.keys)}; allowed keys: ${Object.keys(shape).join(', ')}`
        : undefined
  });

const isIsoDate = (value: string): boolean => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return false;
  }
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
};

const dateError = (issue: { input?: unknown }) =>
  `expected a date as YYYY-MM-DD, got ${describe(issue.input)}`;

const IsoDate = z
  .string({ error: dateError })
  .refine(isIsoDate, { error: dateError });

const Text = z.string().min(1);

const PlaceSchema = strict({
  name: Text,
  kind: Text,
  note: Text.optional(),
  url: Text.optional()
});

const ItineraryDaySchema = strict({
  title: Text,
  description: z.string().optional(),
  places: z.array(Text).optional()
});

/** The lengths the instruction promises Claude, so a longer answer is reported */
const META_TITLE_MAX = 60;
const META_DESCRIPTION_MAX = 160;

const MetaSchema = strict({
  title: Text.max(META_TITLE_MAX).optional(),
  description: Text.max(META_DESCRIPTION_MAX).optional()
});

/** Whether a slug reads as lowercase words joined by dashes */
export const isSlug = (value: string): boolean => slugPattern.test(value);

const TourSchema = strict({
  title: Text,
  slug: z
    .string()
    .regex(slugPattern, {
      error: (issue) =>
        `expected a lowercase slug with dashes, like "vinresa-tyskland-2027", got ${describe(issue.input)}`
    })
    .optional(),
  summary: Text,
  destination: Text,
  duration: Text.optional(),
  intent: z.enum(['booking', 'interest']).optional(),
  departureDate: IsoDate.optional(),
  bookingDeadline: IsoDate.optional(),
  departureNote: Text.optional(),
  price: z.number().min(0),
  currency: z.enum(['EUR', 'SEK', 'USD', 'GBP']),
  heroImage: Text.optional(),
  included: z.array(Text).optional(),
  notIncluded: z.array(Text).optional(),
  itinerary: z.array(ItineraryDaySchema).optional(),
  content: Text.optional(),
  meta: MetaSchema.optional()
}).superRefine((tour, context) => {
  // Same rules as the Tours collection, so an import never fails on save
  if (tour.intent === 'booking' && !tour.departureDate) {
    context.addIssue({
      code: 'custom',
      path: ['intent'],
      message:
        'a tour that is "booking" needs a departureDate; use "interest" while the date is unconfirmed'
    });
  }
  if (
    tour.departureDate &&
    tour.bookingDeadline &&
    tour.bookingDeadline > tour.departureDate
  ) {
    context.addIssue({
      code: 'custom',
      path: ['bookingDeadline'],
      message: `must be on or before the departureDate ${tour.departureDate}, got "${tour.bookingDeadline}"`
    });
  }
});

export const TourImportSchema = strict({
  places: z.array(PlaceSchema).optional(),
  tour: TourSchema
}).superRefine((value, context) => {
  const seen = new Map<string, number>();
  (value.places ?? []).forEach(({ name }, index) => {
    const first = seen.get(name);
    if (first === undefined) {
      seen.set(name, index);
      return;
    }
    context.addIssue({
      code: 'custom',
      path: ['places', index, 'name'],
      message: `duplicate place name ${JSON.stringify(name)}, already listed as places[${first}]`
    });
  });
});

/** Fails to compile unless the schema and `TourImport` say the same thing */
type AssertSame<A, B> = [A] extends [B]
  ? [B] extends [A]
    ? true
    : never
  : never;
export const tourImportSchemaMatchesType: AssertSame<
  z.infer<typeof TourImportSchema>,
  TourImport
> = true;

/** `tour.itinerary[1].places[2]`, or `(root)` for the document itself */
export const formatIssuePath = (path: ReadonlyArray<PropertyKey>): string => {
  if (path.length === 0) {
    return '(root)';
  }
  return path.reduce<string>(
    (text, part) =>
      typeof part === 'number'
        ? `${text}[${part}]`
        : `${text}${text ? '.' : ''}${String(part)}`,
    ''
  );
};

const expectedType = (expected: string): string => {
  switch (expected) {
    case 'array':
      return 'a list';
    case 'object':
      return 'an object';
    default:
      return `a ${expected}`;
  }
};

const issueMessage = (issue: z.core.$ZodRawIssue): string | undefined => {
  switch (issue.code) {
    case 'invalid_type':
      return issue.input === undefined
        ? 'is required'
        : `expected ${expectedType(issue.expected)}, got ${describe(issue.input)}`;
    case 'invalid_value':
      if (issue.input === undefined) {
        return 'is required';
      }
      return `expected one of ${quoteAll(issue.values)}, got ${describe(issue.input)}`;
    case 'too_small':
      return issue.origin === 'number'
        ? `must be ${issue.minimum} or more, got ${describe(issue.input)}`
        : 'must not be empty';
    case 'too_big':
      return typeof issue.input === 'string'
        ? `must be at most ${issue.maximum} characters, got ${issue.input.length}`
        : undefined;
    default:
      return undefined;
  }
};

/** Takes off a surrounding ```json fence, which an answer from Claude often has */
const unfence = (text: string): string => {
  const trimmed = text.trim();
  const match = /^```[\w-]*[ \t]*\r?\n?([\s\S]*?)\r?\n?```$/.exec(trimmed);
  return match ? match[1].trim() : trimmed;
};

export type TourImportResult =
  { ok: true; data: TourImport } | { ok: false; problems: Array<string> };

/**
 * Reads what an editor pasted: JSON, optionally in a code fence.
 *
 * Every problem comes back at once, one line each as `path: message`, since
 * they are pasted back to Claude to fix in a single round.
 */
export const parseTourImport = (text: string): TourImportResult => {
  const json = unfence(text);
  if (!json) {
    return { ok: false, problems: ['(root): nothing was pasted'] };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ok: false, problems: [`(root): not valid JSON: ${reason}`] };
  }

  const result = TourImportSchema.safeParse(raw, { error: issueMessage });
  if (result.success) {
    return { ok: true, data: result.data };
  }
  return {
    ok: false,
    problems: result.error.issues.map(
      ({ path, message }) => `${formatIssuePath(path)}: ${message}`
    )
  };
};
