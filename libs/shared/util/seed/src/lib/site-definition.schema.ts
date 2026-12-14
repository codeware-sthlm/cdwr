import { z } from 'zod';

import { isBundledMediaFile, isBundledStockMediaFile } from './bundled-media';
import type { SiteDefinition } from './site-definition';

/**
 * What TypeScript cannot check about a definition.
 *
 * The block shapes are already checked by the compiler against Payload's own
 * generated types, and re-describing twenty blocks here would duplicate them
 * and then drift. This validates the two things the compiler has no opinion on:
 * that a definition carries **no identity**, and that every reference in it
 * **resolves** to something the same definition states.
 *
 * Block internals are not validated here. The apply runs inside a transaction
 * and rolls back, so Payload itself judges every field — a stricter check than
 * a second copy of the schema would be, and one that cannot drift.
 */

/** Keys that would carry a tenant's identity, or a secret, into a definition. */
const FORBIDDEN_KEYS = [
  'apiKey',
  'lookupApiKey',
  'tenant',
  'tenants',
  'password',
  'users'
];

/** Everything a definition may state at the top level. */
const KNOWN_KEYS = [
  'name',
  'description',
  'tags',
  'categories',
  'media',
  'forms',
  'customThemes',
  'customComponents',
  'reusableContent',
  'places',
  'tours',
  'pages',
  'posts',
  'navigation',
  'siteSettings',
  'translations'
] as const satisfies ReadonlyArray<keyof SiteDefinition>;

/** Fails to compile when `SiteDefinition` gains a key this list leaves out. */
export type AssertEveryKeyKnown<
  TMissing extends never = Exclude<
    keyof SiteDefinition,
    (typeof KNOWN_KEYS)[number]
  >
> = TMissing;

export const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const Slug = z.string().regex(slugPattern, 'Expected a lowercase-dashed slug');

/** Strict: a misspelled `descripton` would otherwise be stored and never used */
const MetaSchema = z
  .object({
    title: z.string().min(1).optional(),
    description: z.string().min(1).optional(),
    image: z
      .object({ lookupFilename: z.string().min(1) })
      .strict()
      .optional()
  })
  .strict();

const SlugRefSchema = z.object({ lookupSlug: Slug });

/** A block, judged only on being a block. Payload judges the rest. */
const BlockSchema = z.object({ blockType: z.string().min(1) }).passthrough();

const NamedSlug = z.object({ name: z.string().min(1), slug: Slug });

const NavigationLink = z.object({
  reference: z.object({
    relationTo: z.enum(['pages', 'posts']),
    lookupSlug: Slug
  }),
  label: z.string().optional()
});

export const SiteDefinitionSchema = z
  .object({
    name: z.string().min(1),
    description: z.string().optional(),
    tags: z.array(NamedSlug).optional(),
    categories: z.array(NamedSlug).optional(),
    media: z
      .array(
        z
          .object({
            filename: z.string().min(1),
            alt: z.string(),
            filePath: z.string().min(1).optional(),
            external: z.boolean().optional(),
            tags: z.array(SlugRefSchema).optional()
          })
          // One or the other, never neither: a media entry that names no source
          // uploads nothing and leaves every block pointing at it empty
          // Without a path the file has to be one that ships with the seed,
          // or nothing is uploaded and every block pointing at it renders empty
          .refine(
            ({ filename, filePath }) =>
              !!filePath ||
              isBundledMediaFile(filename) ||
              isBundledStockMediaFile(filename),
            {
              message:
                'needs a filePath, or a filename that ships with the seed'
            }
          )
      )
      .optional(),
    forms: z
      .array(
        z
          .object({
            title: z.string().min(1),
            emailLabel: z.string().optional(),
            emailPlaceholder: z.string().optional(),
            fields: z
              .array(
                z
                  .object({
                    blockType: z.enum(['text', 'textarea', 'email', 'number']),
                    name: z.string().min(1),
                    label: z.string().min(1),
                    // The renderer's grid is six columns
                    width: z.number().int().min(1).max(6).optional()
                  })
                  .passthrough()
              )
              .optional()
          })
          .passthrough()
          .superRefine(({ fields, emailLabel, emailPlaceholder }, ctx) => {
            const single =
              emailLabel !== undefined || emailPlaceholder !== undefined;

            if (fields && single) {
              ctx.addIssue({
                code: 'custom',
                message:
                  "A form states either 'fields' or 'emailLabel' and 'emailPlaceholder', not both",
                path: ['fields']
              });
            } else if (
              !fields &&
              (emailLabel === undefined || emailPlaceholder === undefined)
            ) {
              ctx.addIssue({
                code: 'custom',
                message:
                  "A form needs either 'fields' or both 'emailLabel' and 'emailPlaceholder'",
                path: ['fields']
              });
            }

            if (!fields) {
              return;
            }

            const emails = fields.filter(
              ({ blockType }) => blockType === 'email'
            );

            if (emails.length !== 1 || emails[0].name !== 'email') {
              ctx.addIssue({
                code: 'custom',
                message:
                  "A form with its own fields needs exactly one email field named 'email'",
                path: ['fields']
              });
            }

            // The form binds each input by its name, so two fields with one
            // name would share a single answer
            const names = fields.map(({ name }) => name);

            if (new Set(names).size !== names.length) {
              ctx.addIssue({
                code: 'custom',
                message: 'Each field of a form needs a name of its own',
                path: ['fields']
              });
            }
          })
      )
      .optional(),
    customThemes: z
      .array(
        z
          .object({
            name: z.string().min(1),
            slug: Slug,
            // Judged by the type and, on apply, by the theme's own validation,
            // which refuses a theme whose colours fail the contrast check
            recipe: z.object({}).passthrough()
          })
          .passthrough()
      )
      .optional(),
    customComponents: z
      .array(
        z
          .object({
            name: z.string().min(1),
            slug: Slug,
            source: z.string().min(1)
          })
          .passthrough()
      )
      .optional(),
    reusableContent: z
      .array(
        z
          .object({
            title: z.string().min(1),
            layout: z.array(BlockSchema)
          })
          .passthrough()
      )
      .optional(),
    places: z
      .array(
        z
          .object({ name: z.string().min(1), kind: z.string().min(1) })
          .passthrough()
      )
      .optional(),
    tours: z
      .array(
        z
          .object({
            title: z.string().min(1),
            slug: Slug,
            heroImage: z.object({ lookupFilename: z.string().min(1) }),
            content: z.string(),
            itinerary: z
              .array(
                z
                  .object({
                    title: z.string().min(1),
                    places: z
                      .array(z.object({ lookupName: z.string().min(1) }))
                      .optional()
                  })
                  .passthrough()
              )
              .optional()
          })
          .passthrough()
      )
      .optional(),
    pages: z.array(
      z
        .object({
          name: z.string().min(1),
          slug: Slug,
          draft: z.boolean().optional(),
          meta: MetaSchema.optional(),
          layout: z.array(BlockSchema)
        })
        .passthrough()
    ),
    posts: z
      .array(
        z
          .object({
            title: z.string().min(1),
            slug: Slug,
            draft: z.boolean().optional(),
            meta: MetaSchema.optional(),
            content: z.string()
          })
          .passthrough()
      )
      .optional(),
    // Strict on both sides: an item stating a reference and children would
    // otherwise pass as a link and lose the children without a word
    navigation: z
      .array(
        z.union([
          NavigationLink.extend({
            appearance: z.enum(['link', 'button']).optional()
          }).strict(),
          z
            .object({
              label: z.string().min(1),
              children: z.array(NavigationLink.strict()).min(1)
            })
            .strict()
        ])
      )
      .optional(),
    siteSettings: z.record(z.string(), z.unknown()).optional(),
    // Each twin is judged as a whole definition in the refinement below, which
    // a schema referring to itself could not type without an annotation
    translations: z
      .record(
        z.string().regex(/^[a-z]{2}$/, 'Expected a two-letter locale'),
        z.unknown()
      )
      .optional()
  })
  // Unknown keys are kept rather than stripped, so the identity guard below can
  // see them. Stripping first would let a top-level `apiKey` pass by vanishing
  .passthrough()
  .superRefine((definition, ctx) => {
    const problem = (message: string, path: Array<string | number> = []) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, message, path });

    // A definition lives in version control and may be generated. Neither is a
    // place for a tenant's api key
    for (const [path, key] of forbiddenKeysIn(definition)) {
      problem(
        `'${key}' does not belong in a site definition — a definition carries no identity, and the tenant is named when it is applied`,
        path
      );
    }

    // Kept keys are not accepted keys: a typo should be told about, not stored
    for (const key of Object.keys(definition)) {
      if (
        !(KNOWN_KEYS as ReadonlyArray<string>).includes(key) &&
        !FORBIDDEN_KEYS.includes(key)
      ) {
        problem(`'${key}' is not part of a site definition`, [key]);
      }
    }

    duplicates(definition.pages.map(({ slug }) => slug)).forEach((slug) =>
      problem(`Two pages share the slug '${slug}'`, ['pages'])
    );
    duplicates((definition.posts ?? []).map(({ slug }) => slug)).forEach(
      (slug) => problem(`Two posts share the slug '${slug}'`, ['posts'])
    );
    duplicates(
      (definition.media ?? []).map(({ filename }) => filename)
    ).forEach((filename) =>
      problem(`Two media entries share the filename '${filename}'`, ['media'])
    );
    duplicates(
      (definition.customComponents ?? []).map(({ slug }) => slug)
    ).forEach((slug) =>
      problem(`Two custom components share the slug '${slug}'`, [
        'customComponents'
      ])
    );
    duplicates(
      (definition.reusableContent ?? []).map(({ title }) => title)
    ).forEach((title) =>
      problem(`Two reusable content entries share the title '${title}'`, [
        'reusableContent'
      ])
    );
    duplicates((definition.places ?? []).map(({ name }) => name)).forEach(
      (name) => problem(`Two places share the name '${name}'`, ['places'])
    );
    duplicates((definition.tours ?? []).map(({ slug }) => slug)).forEach(
      (slug) => problem(`Two tours share the slug '${slug}'`, ['tours'])
    );

    // Every reference has to land on something this definition also states, or
    // the apply resolves it to nothing and drops it silently — which is how a
    // page ships without its image
    const pageSlugs = new Set(definition.pages.map(({ slug }) => slug));
    const postSlugs = new Set((definition.posts ?? []).map(({ slug }) => slug));
    const filenames = new Set(
      (definition.media ?? []).map(({ filename }) => filename)
    );
    const tagSlugs = new Set((definition.tags ?? []).map(({ slug }) => slug));
    const categorySlugs = new Set(
      (definition.categories ?? []).map(({ slug }) => slug)
    );
    const formTitles = new Set(
      (definition.forms ?? []).map(({ title }) => title)
    );
    const customComponentSlugs = new Set(
      (definition.customComponents ?? []).map(({ slug }) => slug)
    );
    const reusableContentTitles = new Set(
      (definition.reusableContent ?? []).map(({ title }) => title)
    );
    const placeNames = new Set(
      (definition.places ?? []).map(({ name }) => name)
    );

    const checkNavigationLink = (
      { reference }: z.infer<typeof NavigationLink>,
      path: Array<string | number>
    ) => {
      const known = reference.relationTo === 'pages' ? pageSlugs : postSlugs;
      if (!known.has(reference.lookupSlug)) {
        problem(
          `Navigation points at ${reference.relationTo} '${reference.lookupSlug}', which this definition does not state`,
          path
        );
      }
    };

    (definition.navigation ?? []).forEach((item, index) => {
      if ('children' in item) {
        item.children.forEach((child, childIndex) =>
          checkNavigationLink(child, [
            'navigation',
            index,
            'children',
            childIndex
          ])
        );
      } else {
        checkNavigationLink(item, ['navigation', index]);
      }
    });

    // An itinerary names a place by `name`, within the same definition —
    // the same kind of check as navigation above, one level deeper
    (definition.tours ?? []).forEach((tour, tourIndex) => {
      (tour.itinerary ?? []).forEach((day, dayIndex) => {
        (day.places ?? []).forEach(({ lookupName }, placeIndex) => {
          if (!placeNames.has(lookupName)) {
            problem(`No place named '${lookupName}' in this definition`, [
              'tours',
              tourIndex,
              'itinerary',
              dayIndex,
              'places',
              placeIndex
            ]);
          }
        });
      });
    });

    // Not into `translations`: each twin is parsed on its own below, where
    // its paths start at its own root
    const { translations, ...main } = definition;

    for (const [path, ref] of referencesIn(main)) {
      // Inside an array the last segment is an index, so take the name before it
      const field = path
        .filter((segment) => typeof segment === 'string')
        .at(-1);

      // A tour's hero image may name stock media — the platform's own
      // library, never stated by a definition — when `media` doesn't list it,
      // so it cannot be checked against `media` the way every other
      // `lookupFilename` is; the apply reports one found in neither
      const isStockMediaRef = path[0] === 'tours' && field === 'heroImage';

      const filename = ref['lookupFilename'];
      if (
        filename !== undefined &&
        !isStockMediaRef &&
        !filenames.has(filename)
      ) {
        problem(`No media named '${filename}' in this definition`, path);
      }

      // `lookupTitle` is worn by a form and reusable content alike, so the
      // field it sits on is what says which
      const title = ref['lookupTitle'];
      if (title !== undefined) {
        if (field === 'form' && !formTitles.has(title)) {
          problem(`No form named '${title}' in this definition`, path);
        }
        if (field === 'reusableContent' && !reusableContentTitles.has(title)) {
          problem(
            `No reusable content named '${title}' in this definition`,
            path
          );
        }
      }

      // `lookupSlug` is worn by tags, categories and custom components alike,
      // so the field it sits on is what says which
      const slug = ref['lookupSlug'];
      if (slug !== undefined) {
        if (field === 'component' && !customComponentSlugs.has(slug)) {
          problem(`No custom component '${slug}' in this definition`, path);
        }
        if (field === 'tags' && !tagSlugs.has(slug)) {
          problem(`No tag '${slug}' in this definition`, path);
        }
        if (field === 'categories' && !categorySlugs.has(slug)) {
          problem(`No category '${slug}' in this definition`, path);
        }
      }
    }

    // A link that points at a document by id carries exactly the identity a
    // definition is not allowed to carry — and the id may not even be this
    // tenant's. Nothing resolves these, so they would reach the database as-is
    for (const path of documentIdLinksIn(main)) {
      problem(
        "A link cannot point at a document by id. Use type: 'custom' with a url, or state the page and link to its slug",
        path
      );
    }

    // A site that offers a theme of its own has to state it
    const themeSlugs = new Set(
      (definition.customThemes ?? []).map(({ slug }) => slug)
    );
    duplicates((definition.customThemes ?? []).map(({ slug }) => slug)).forEach(
      (slug) =>
        problem(`Two custom themes share the slug '${slug}'`, ['customThemes'])
    );
    customThemeRefsIn(definition.siteSettings).forEach((lookupSlug, index) => {
      if (typeof lookupSlug !== 'string' || !themeSlugs.has(lookupSlug)) {
        problem(`No custom theme '${String(lookupSlug)}' in this definition`, [
          'siteSettings',
          'general',
          'customThemes',
          index
        ]);
      }
    });

    (definition.media ?? []).forEach((item, index) => {
      (item.tags ?? []).forEach(({ lookupSlug }, tagIndex) => {
        if (!tagSlugs.has(lookupSlug)) {
          problem(`No tag '${lookupSlug}' in this definition`, [
            'media',
            index,
            'tags',
            tagIndex
          ]);
        }
      });
    });

    // A twin is a whole definition of its own, with the same copy changed

    for (const [locale, twin] of Object.entries(translations ?? {})) {
      const at = ['translations', locale];

      if (typeof twin === 'object' && twin !== null && 'translations' in twin) {
        problem('A translation cannot carry translations of its own', [
          ...at,
          'translations'
        ]);
        continue;
      }

      const parsed = SiteDefinitionSchema.safeParse(twin);

      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          problem(issue.message, [
            ...at,
            ...issue.path.filter(
              (segment): segment is string | number =>
                typeof segment !== 'symbol'
            )
          ]);
        }
        continue;
      }

      for (const [path, reason] of twinDifferences(main, twin, locale)) {
        problem(
          `The ${locale} translation differs from the definition here: ${reason}. Only copy may differ`,
          [...at, ...path]
        );
      }
    }
  });

/**
 * What a translation changes that it may not.
 *
 * The apply writes a twin's copy into the documents the main definition creates,
 * finding each document by its slug or title and each row of a list by its
 * position. So the twin has to be the same definition with other words: same
 * shape, same order, same identifiers. Only the strings that read as copy are
 * free to differ.
 */
function* twinDifferences(
  main: unknown,
  twin: unknown,
  locale: string,
  path: Array<string | number> = []
): Generator<[Array<string | number>, string]> {
  if (Array.isArray(main) && Array.isArray(twin)) {
    if (main.length !== twin.length) {
      yield [
        path,
        `${locale} has ${twin.length} items here, the definition has ${main.length}`
      ];
      return;
    }
    for (const [index, item] of main.entries()) {
      yield* twinDifferences(item, twin[index], locale, [...path, index]);
    }
    return;
  }

  const kind = (value: unknown) =>
    Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;

  if (kind(main) !== kind(twin)) {
    yield [path, `it is ${kind(twin)} where the definition has ${kind(main)}`];
    return;
  }

  if (typeof main === 'object' && main !== null) {
    const entries = (value: object) =>
      Object.entries(value).filter(([, child]) => child !== undefined);
    const mainEntries = Object.fromEntries(entries(main));
    const twinEntries = Object.fromEntries(entries(twin as object));

    for (const key of Object.keys(mainEntries)) {
      if (!(key in twinEntries)) {
        yield [path, `'${key}' is missing`];
      }
    }
    for (const key of Object.keys(twinEntries)) {
      if (!(key in mainEntries)) {
        yield [path, `'${key}' is not in the definition`];
      }
    }
    for (const [key, child] of Object.entries(mainEntries)) {
      if (key in twinEntries) {
        yield* twinDifferences(child, twinEntries[key], locale, [...path, key]);
      }
    }
    return;
  }

  if (main === twin) {
    return;
  }

  if (typeof main !== 'string') {
    yield [path, 'only strings may differ'];
  } else if (identifiesSomething(path)) {
    yield [path, 'this string identifies something rather than being copy'];
  } else if (neverTranslated(path)) {
    yield [path, 'the apply writes no translation here'];
  }
}

/**
 * Whether the string at `path` sits where the apply writes no translation:
 * navigation holds nothing localized, media is not translated and of the site
 * settings only the footer is. A twin's copy there would be dropped unseen.
 */
function neverTranslated(path: Array<string | number>): boolean {
  const [section, part] = path;
  return (
    section === 'navigation' ||
    section === 'media' ||
    (section === 'siteSettings' && part !== 'footer')
  );
}

/** Keys whose strings name or locate something instead of being read. */
const IDENTIFYING_KEYS = [
  'slug',
  'blockType',
  'relationTo',
  'filename',
  'filePath',
  'kind',
  'appearance',
  'source',
  'svgCode'
];

/** Whether the string at `path` is matched on by the apply, so must not differ. */
function identifiesSomething(path: Array<string | number>): boolean {
  const key = path.filter((segment) => typeof segment === 'string').at(-1);

  if (
    typeof key === 'string' &&
    (IDENTIFYING_KEYS.includes(key) || key.startsWith('lookup'))
  ) {
    return true;
  }

  const [section, , field, , name] = path;

  switch (section) {
    case 'customThemes':
    case 'customComponents':
      return true;
    case 'forms':
      return (
        (path.length === 3 && field === 'title') ||
        (path.length === 5 && field === 'fields' && name === 'name')
      );
    case 'reusableContent':
      return path.length === 3 && field === 'title';
    case 'places':
      return path.length === 3 && field === 'name';
    default:
      return false;
  }
}

/**
 * The slugs site settings name under `general.customThemes`.
 *
 * `siteSettings` is an open record here, so it is narrowed by checking rather
 * than by casting; anything that is not a `{ lookupSlug }` comes back as-is for
 * the caller to report.
 */
function customThemeRefsIn(settings: unknown): Array<unknown> {
  if (typeof settings !== 'object' || settings === null) return [];
  if (!('general' in settings)) return [];
  const { general } = settings;
  if (typeof general !== 'object' || general === null) return [];
  if (!('customThemes' in general) || !Array.isArray(general.customThemes)) {
    return [];
  }
  return general.customThemes.map((ref: unknown) =>
    typeof ref === 'object' && ref !== null && 'lookupSlug' in ref
      ? ref.lookupSlug
      : ref
  );
}

const duplicates = (values: Array<string>): Array<string> => [
  ...new Set(values.filter((value, index) => values.indexOf(value) !== index))
];

/** Walks the definition for keys that would carry identity into it. */
function* forbiddenKeysIn(
  value: unknown,
  path: Array<string | number> = []
): Generator<[Array<string | number>, string]> {
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      yield* forbiddenKeysIn(item, [...path, index]);
    }
    return;
  }
  if (!value || typeof value !== 'object') {
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.includes(key)) {
      yield [[...path, key], key];
    }
    yield* forbiddenKeysIn(child, [...path, key]);
  }
}

/**
 * Walks for a link stated as `{ relationTo, value }` — Payload's shape for
 * pointing at a document by id.
 *
 * Navigation's own references carry `relationTo` with a `lookupSlug` instead,
 * so both keys are required before anything is reported.
 */
function* documentIdLinksIn(
  value: unknown,
  path: Array<string | number> = []
): Generator<Array<string | number>> {
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      yield* documentIdLinksIn(item, [...path, index]);
    }
    return;
  }
  if (!value || typeof value !== 'object') {
    return;
  }
  if ('relationTo' in value && 'value' in value) {
    yield path;
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    yield* documentIdLinksIn(child, [...path, key]);
  }
}

/** Walks the definition for `lookup*` reference objects. */
function* referencesIn(
  value: unknown,
  path: Array<string | number> = []
): Generator<[Array<string | number>, Record<string, string>]> {
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      yield* referencesIn(item, [...path, index]);
    }
    return;
  }
  if (!value || typeof value !== 'object') {
    return;
  }
  const keys = Object.keys(value);
  if (keys.length === 1 && keys[0].startsWith('lookup')) {
    yield [path, value as Record<string, string>];
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    yield* referencesIn(child, [...path, key]);
  }
}
