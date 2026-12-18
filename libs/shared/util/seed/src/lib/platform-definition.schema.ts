import type {
  Faq,
  PlatformLabel,
  Tenant,
  TenantRole,
  User
} from '@codeware/shared/util/payload-types';
import { z } from 'zod';

import { BUNDLED_STOCK_MEDIA } from './bundled-media';
import type { SiteSeedEnvironment } from './platform-definition';

/**
 * What TypeScript cannot check about the platform definition: that the
 * identity it carries is internally consistent — no two tenants share a slug
 * or an api key, no two users share an email, no two labels share a type and
 * name, no two invite codes share a lookup — and that every reference inside
 * it resolves to something the same definition states. Block-shaped validation has no place here; the platform
 * definition states no content.
 */

/**
 * An enum schema that must list every value of `T`, so a value added to the
 * Payload type fails to compile here until the schema states it.
 */
const enumOf =
  <T extends string>() =>
  <S extends z.ZodType<T>>(
    schema: S & ([T] extends [z.output<S>] ? unknown : never)
  ): S =>
    schema;

const LocaleSchema = enumOf<Tenant['supportedLocales'][number]>()(
  z.enum(['en', 'sv'])
);
const TenantRoleSchema = enumOf<TenantRole>()(
  z.enum(['reader', 'user', 'admin'])
);

const LabelSchema = z.object({
  type: enumOf<PlatformLabel['type']>()(
    z.enum(['place-kind', 'stock-subject'])
  ),
  name: z.string().min(1),
  icon: z.string().min(1),
  description: z.string().optional()
});

const LocalizedTextSchema = z.object({ en: z.string(), sv: z.string() });

const FaqSchema = z.object({
  topic: enumOf<Faq['topic']>()(
    z.enum([
      'pages',
      'drafts',
      'navigation',
      'site-settings',
      'search-help',
      'account',
      'statistics',
      'media',
      'forms'
    ])
  ),
  question: LocalizedTextSchema,
  answer: LocalizedTextSchema
});

const StockMediaSchema = z.object({
  // Unlike site media, a stock image has no `filePath` escape hatch — it is
  // always one of the platform's own bundled files
  filename: z.enum(BUNDLED_STOCK_MEDIA),
  alt: z.string().min(1),
  subject: z.string().optional(),
  credit: z.string().optional(),
  licence: z.string().optional()
});

const TenantSchema = z.object({
  name: z.string().min(1),
  slug: z.string().min(1),
  apiKey: z.string().min(1),
  deployment: z.string().optional(),
  description: z.string().min(1),
  locale: LocaleSchema,
  supportedLocales: z.array(LocaleSchema).min(1),
  seedSiteIn: z
    .array(enumOf<SiteSeedEnvironment>()(z.enum(['development', 'preview'])))
    .min(1)
});

/** `XXXX-XXXX-XXXX-XXXX` in Crockford base32, the form the collection takes */
const INVITE_CODE = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/;

/** The public half of a code, which the collection keeps unique */
const inviteLookup = (code: string) => code.replace(/-/g, '').slice(0, 8);

const InviteCodeSchema = z.object({
  code: z
    .string()
    .regex(
      INVITE_CODE,
      'An invite code is XXXX-XXXX-XXXX-XXXX in Crockford base32 (no I, L, O or U)'
    ),
  note: z.string().min(1),
  maxUses: z.number().int().min(1),
  expiresAt: z.string().datetime().optional()
});

const SignupSchema = z.object({
  open: z.boolean(),
  notifyEmail: z.string().email().optional(),
  inviteCodes: z.array(InviteCodeSchema)
});

const UserSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  email: z.string().min(1),
  role: enumOf<User['role']>()(z.enum(['system-user', 'user'])),
  locale: LocaleSchema,
  tenants: z.array(
    z.object({
      lookupSlug: z.string().min(1),
      role: TenantRoleSchema,
      componentDeveloper: z.boolean().optional()
    })
  )
});

export const PlatformDefinitionSchema = z
  .object({
    emailName: z.string().min(1),
    emailAddress: z.string().email().optional(),
    humanCheckRateLimit: z.number().int().positive().optional(),
    labels: z.array(LabelSchema),
    stockMedia: z.array(StockMediaSchema),
    faq: z.array(FaqSchema),
    tenants: z.array(TenantSchema),
    users: z.array(UserSchema),
    signup: SignupSchema
  })
  .superRefine((definition, ctx) => {
    const problem = (message: string, path: Array<string | number> = []) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, message, path });

    duplicates(definition.tenants.map(({ slug }) => slug)).forEach((slug) =>
      problem(`Two tenants share the slug '${slug}'`, ['tenants'])
    );
    duplicates(definition.tenants.map(({ apiKey }) => apiKey)).forEach(
      (apiKey) =>
        problem(`Two tenants share the api key '${apiKey}'`, ['tenants'])
    );
    duplicates(definition.users.map(({ email }) => email)).forEach((email) =>
      problem(`Two users share the email '${email}'`, ['users'])
    );
    duplicates(
      definition.labels.map(({ type, name }) => `${type}:${name}`)
    ).forEach((key) =>
      problem(`Two labels share the type and name '${key}'`, ['labels'])
    );
    duplicates(definition.stockMedia.map(({ filename }) => filename)).forEach(
      (filename) =>
        problem(`Two stock media entries share the filename '${filename}'`, [
          'stockMedia'
        ])
    );
    // The apply matches an entry on its English question
    duplicates(definition.faq.map(({ question }) => question.en)).forEach(
      (question) =>
        problem(`Two FAQ entries share the English question '${question}'`, [
          'faq'
        ])
    );
    // The collection keys a code on its first half alone
    duplicates(
      definition.signup.inviteCodes.map(({ code }) => inviteLookup(code))
    ).forEach((lookup) =>
      problem(`Two invite codes share the lookup '${lookup}'`, [
        'signup',
        'inviteCodes'
      ])
    );

    // A membership names a tenant the same way navigation names a page: by
    // something this same definition also states
    const tenantSlugs = new Set(definition.tenants.map(({ slug }) => slug));
    definition.users.forEach((user, userIndex) => {
      user.tenants.forEach(({ lookupSlug }, tenantIndex) => {
        if (!tenantSlugs.has(lookupSlug)) {
          problem(`No tenant '${lookupSlug}' in this definition`, [
            'users',
            userIndex,
            'tenants',
            tenantIndex
          ]);
        }
      });
    });

    // A stock image's subject names a label the apply can hand it off to —
    // unresolved, the image would upload with nothing to file it under
    const stockSubjects = new Set(
      definition.labels
        .filter(({ type }) => type === 'stock-subject')
        .map(({ name }) => name)
    );
    definition.stockMedia.forEach(({ subject }, index) => {
      if (subject && !stockSubjects.has(subject)) {
        problem(`No stock-subject label '${subject}' in this definition`, [
          'stockMedia',
          index,
          'subject'
        ]);
      }
    });
  });

const duplicates = (values: Array<string>): Array<string> => [
  ...new Set(values.filter((value, index) => values.indexOf(value) !== index))
];
