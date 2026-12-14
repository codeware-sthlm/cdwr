# Site definitions

A site definition states one website as data: its pages, their blocks, the
navigation, the settings. It carries **no identity** — no tenant, no API key, no
ids. The same definition can fill any tenant's workspace, and which tenant is
decided when it is applied.

That separation is the whole idea. `cdwr-io.ts` describes the cdwr.io site; it
does not describe cdwr.io's database row.

## The platform definition

A site definition carries no identity on purpose — but something has to state
the tenants, their users and memberships, the shared label vocabularies, the
stock photo library, the FAQ and what self-serve signup needs. That's the
**platform definition**,
`platform/platform.ts`: the one thing in this package that does carry
identity (tenant slugs, api keys, user emails), applied by
`applyPlatformDefinition` before any site definition. `PlatformTenantSlug` —
every slug it states — is what `Record<PlatformTenantSlug, SiteDefinition>`
in `definition-for.ts` is keyed on, so a tenant without a site fails to
compile.

`findPlatformTenant` reads the platform definition directly; its
runtime callers only ever read the `apiKey` it resolves to.

Its `signup` section is what the host's `/signup` page checks before it takes
anyone: the platform-settings switch, the notice address and the invite codes.
A code is stated in plain here and nowhere else — the collection keeps its
first half as a lookup and only a hash of the second — so `SEED-MANY-0000-0001`
is what to type on a fresh development or preview database. The settings row
and the codes are created once and then left alone, uses and all.

## Write one

A definition is a TypeScript module exporting a `SiteDefinition` as its default.
Only `name` and `pages` are required.

```ts
import type { SiteDefinition } from '@codeware/shared/util/seed';

export const acme: SiteDefinition = {
  name: 'acme.com',
  description: 'What this definition is for, in a sentence',

  pages: [
    {
      name: 'Home',
      slug: 'home',
      layout: [{ blockType: 'hero', heading: 'Welcome' }]
    }
  ]
};

export default acme;
```

The other keys — `tags`, `categories`, `media`, `forms`, `customThemes`,
`reusableContent`, `places`, `tours`, `posts`, `navigation`, `siteSettings` —
are optional and follow the same shape as the collections they fill.

A definition with no `siteSettings` still leaves the workspace with working
ones: the apply fills in a standard footer, contact form recipient, app name,
icon and theme, pointed at the definition's `home` page. State `siteSettings`
only to override that. `siteSettings.forms.retentionDays` states how many days
submissions are kept, which the privacy page repeats.

The block types come straight from Payload's generated types, so an editor
completes them and a wrong field is a compile error rather than a surprise at
apply time.

## Point at something

Ids do not exist until the apply creates the documents, so a definition names
what it points at the way a person would:

| Reference        | Written as                      | Finds                          |
| ---------------- | ------------------------------- | ------------------------------ |
| Media            | `{ lookupFilename: 'a.png' }`   | a media file                   |
| Tour hero image  | `{ lookupFilename: 'a.jpg' }`   | a media file, else stock media |
| Tag              | `{ lookupSlug: 'news' }`        | a tag                          |
| Form             | `{ lookupTitle: 'Contact' }`    | a form                         |
| Reusable content | `{ lookupTitle: 'Footer CTA' }` | reusable content               |
| Author           | `{ lookupEmail: 'a@b.se' }`     | a user of the tenant           |
| Place            | `{ lookupName: 'The Hut' }`     | a place this definition states |

A tour's `heroImage` is the one exception: it resolves against this
definition's `media` first, and only when that doesn't list the file against
the platform's shared stock library, which no definition states. Only dev and
preview fill that library, so a site meant for production lists its tour
photos as its own `media`.

A reference that resolves to nothing is **reported, not silently dropped** — it
comes back in the report's `unresolved` list, and the apply refuses to commit.

## Body text is markdown

Payload stores rich text as Lexical, which nobody writes by hand. A definition
states markdown instead and the apply converts it, the same way it resolves any
other reference:

```ts
{ blockType: 'content', columns: [{ size: 'full', richText: { markdown: '## Hello' } }] }
{ blockType: 'form', form: { lookupTitle: 'Contact' }, enableIntro: true,
  introContent: { markdown: 'Leave your email.' } }
```

A form states either `emailLabel` and `emailPlaceholder`, which gives the single
email field, or `fields` of its own (`text`, `textarea`, `email` and `number`,
each with `name`, `label` and optionally `placeholder`, `width` and `required`).
`fields` must hold exactly one `email` field named `email`, since the
notification subject uses `{{email}}`. A form is created once and never changed.

Those are the only two places rich text exists. A post's `content` is a plain
markdown string, because the field is called content and nothing else could be
meant by it.

## Two fields that are easy to miss

**`media.external`** is access control, not a flag. A browser fetching a file
area download carries no api key, so media that is not `external: true` is
simply unreachable — and nothing says so at the time.

**`tag.brand`** carries the colour and icon its pill is drawn with. Omit it and
the tag still works, looking like nothing in particular.

## Apply it

```sh
cdwr tenant apply-site
```

It asks for the environment, the tenant and the definition — the definitions in
this directory are offered by name — or take them as flags:

```sh
cdwr tenant apply-site \
  --env=development \
  --tenant=moon \
  --definition=libs/shared/util/seed/src/lib/site-definitions/cdwr-io.ts \
  --dry-run
```

The flag takes any path, so a definition kept outside this directory still
applies; only the prompt is limited to the ones here.

The tenant must already exist — this fills a workspace, it does not create one:

```sh
cdwr tenant create --env=development --name='Acme'
```

That makes the row, derives its slug and mints its API key, and stops there.
`cdwr tenant provision` is a later step, and a different one: it sets up an
existing workspace's Infisical folders and deploys it.

## What the report means

```text
Plan
   1. forms: 1 already there
   2. pages: 1 to create, 1 already there
   3. navigation: 1 already there
   4. site-settings: 1 already there
```

Each document is `created`, `existed` or `updated` (see below). The plan is produced by
**actually applying the definition and rolling the transaction back**, so it is
what the write did rather than a guess — every field has already been through
Payload's validation by the time you read it.

`--dry-run` stops there. Without it, the same work runs again and commits.

## See what has drifted

An apply fills gaps and updates only what nobody has edited, so it says nothing
about content the definition does not mention, nor about what an editor changed. `diff-site` is the other half, and it writes nothing at all:

```sh
cdwr tenant diff-site --env=development --tenant=moon --definition=…
```

```text
drift    collection  document           meaning
missing  pages       blocks             named by the definition, not in the tenant
extra    pages       old-landing        created by this definition, since dropped from it
extra    pages       christmas-offer    no apply recorded — written in the admin, or older than the record
apply    pages       privacy            no record, `--update` overwrites it
content  pages       privacy            block 2 (content) differs: "…mail through Brevo, which stores…"

1 missing, 2 extra, 4 in both (1 that differ)
```

`extra` is a statement, not a proposal — `diff-site` deletes nothing. What it
adds is **who put the document there**. An apply records the definition's
`name` in a hidden `managedBy` field on everything it creates, and never on a
document that was already there. So an extra is one of three things:

- **this definition's**, dropped since — the only kind anything may remove
- **another definition's** — not this one's business
- **nobody's** — an editor wrote it, or it predates the record. Never removed

Documents created before `managedBy` existed read as nobody's, which is the
safe answer.

The same list rides along in the apply report as `extra`, so a plan shows it too.

**Field-level drift is detected for pages and posts.** `diff-site` lists a
`meta` row when a missing page will get SEO meta or an existing one holds
other, and a `content` row for each part of an existing page or post that is not
what the definition would write: a page's `header`, `name` and layout blocks, a
post's `title` and body. Blocks are compared by position, and only the fields
the definition states, so what Payload fills in (block ids, defaults) never
counts. Rich text is compared by its paragraphs' kind and words, so an admin
save that only reformats is no drift; the excerpt is the first stated text the
tenant lacks. An `apply` row says what an apply does with each such page or
post (next section). `--fresh` recreates it, and drops any admin edits along
with the drift, but only when this definition created it: a page written in the
admin is kept as it is even then.

Everything else answers "is it there", not "is it the same": reusable content,
forms, tours, a post's hero image, and navigation and site settings, which are
one document per tenant. Transcribing a site into a definition therefore needs
those read by hand — a clean diff is necessary, not sufficient.

## What an apply updates

**Only what nobody has edited.** Each time an apply writes a page or post, it
records the `updatedAt` the write left in a hidden `appliedAt` field. Any save in
the admin moves `updatedAt`, so equal timestamps mean untouched. A page or post
that differs from the definition is then one of:

- **will follow the definition** — this definition created it, nobody has saved
  it since, and it holds no unpublished draft. Updated in place: same id, so
  links and site settings still point at it
- **edited in the admin, left as it is** — saved since, or holding a draft
- **no record, `--update` overwrites it** — written before the record existed,
  or not by this definition. Left as it is

A page or post that only matches its definition gets no record: an apply
compares the main locale's copy and meta, so a translation or visibility an
editor changed would go unseen. Other collections are only ever created.

`--update pages/<slug>` (or `posts/<slug>`, repeatable) overwrites a named one
whatever its record, and never claims it for the definition. On preview and
production it confirms as destructive, like `--fresh`.

## Two things it will not do

**It never deletes.** A definition says what should exist, not that nothing else
may. A page it stops mentioning stays where it is — except under a fresh apply,
and then only if this definition created it.

**It never seeds or migrates.** The script forces `SEED_SOURCE=off` and
`DISABLE_DB_PUSH=true`, so applying a definition cannot rewrite the schema of
the database it is pointed at.

## Start fresh

The daily loop — change the definition, apply again, look — needs the tenant to
_match_ the definition rather than only gain what it lacks:

```sh
cdwr tenant apply-site --env=development --tenant=cdwr-io --definition=… --fresh
```

From the `cdwr` menu it is the _Start fresh?_ question, which is asked only for
development. On preview and production `--fresh` has to be passed, and the
apply confirms as destructive: _This cannot be undone_ on preview, the tenant's
name typed on production.

### Rolling out one of our own sites

The sites we run ourselves (cdwr.io, codeware.se) are owned by their
definitions, so a fresh apply is how a change reaches production. Dry run
first, read the plan, then apply:

```sh
cdwr tenant apply-site --env production --tenant cdwr-io --definition cdwr-io --fresh --dry-run
cdwr tenant apply-site --env production --tenant cdwr-io --definition cdwr-io --fresh
```

Ids change and admin edits to recreated documents are replaced, and a custom
component renders nothing until the builder has rebuilt it. On production the
apply is refused when a form it would recreate has submissions, since they
would lose their form; the refusal names each form.

What each of these definitions produces is pinned in `__output__/<file>.json`
by `own-sites-output.spec.ts`, so a change to the definition or to anything it
imports, such as `SHOWCASE_LISTING`, fails the spec until the PR updates
the file (`nx test shared-util-seed -u`). `cdwr agent apply-list check` reads
that file in the branch's diff and refuses a PR-ready comment whose hand-off
checklist lacks the two lines above (for codeware.se, `--tenant codeware
--definition codeware-se`).

What it does, inside the same transaction as the apply:

- **Removes every page, post, reusable content and form this definition
  created** —
  found by the `managedBy` an apply stamps on what it creates — and creates
  them again. Edits made to them in the admin go with them; that is the point.
- **Reuses media, tags and categories** it still names, and removes only the
  ones it has dropped. Deleting media deletes its file outside the
  transaction, so a dry run or a failed apply could lose a file whose row
  comes back; dropped media is therefore removed only after the apply has
  committed. Tags stay because reused media points at them, and categories
  because posts the definition doesn't own (an editor's, a devlog draft) point
  at them.
- **Keeps tours and places**, even ones it has dropped. Tours carry bookings: a
  signup's `tour` is required while its foreign key is `ON DELETE set null`,
  so deleting a tour with signups fails, and in production it would cut
  bookings loose. Places stay because tours point at them. `diff-site` lists a
  dropped one as extra; taking it down is an editor's decision.
- **Never removes anything else.** A document with no `managedBy` — an editor's,
  or one created before the field existed — is left, even when the definition
  names it. The plan lists each one, since it is why the tenant will not match.
  Delete it once, or reseed, and the next fresh apply replaces it.
- **Hands the landing page over.** The settings require one, so the old landing
  page is set aside, the new one created and pointed at, and only then removed.
- **Lets the definition win in the site settings**, for the fields it states.
  Fields it does not state are left as they are.

The plan shows each collection's removals beside its creations, so a dry run
says exactly what would go.

## Adding a block type

Payload's layout blocks split in two, and a new one has to be classified in
[`site-definition.ts`](./src/lib/site-definition.ts):

- **Points at another document** → add it to `ReferencingBlock`, and teach
  `resolveBlockReferences` how to resolve it
- **Does not** → add its `blockType` to `PlainBlockType`; the definition type
  picks it up from the generated types automatically

Forgetting is a compile error, not a runtime surprise: `AssertEveryBlockClassified`
fails the build and names the block.
