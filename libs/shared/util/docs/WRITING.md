# Writing docs

How to write a page for `/docs` so that a reader finds what they need in the first lines.

The rules come from the author guides of [Astro and Starlight](https://contribute.docs.astro.build/guides/writing-and-style/)
and [nx.dev](https://github.com/nrwl/nx/blob/master/docs/README.md), and from a side-by-side
review of these docs against them.

## Start with what the reader gets

Open every page with one sentence that says what the page is for. Put it right under the title,
before any heading, image or note.

| Instead of                                                  | Write                                                                       |
| ----------------------------------------------------------- | --------------------------------------------------------------------------- |
| Reference detail for the workspace that is too long for X.  | How the workspace is built, deployed and configured.                        |
| Running the cms locally: services, secrets, build and more. | Run the cms on your machine, with the seeded content and logins.            |
| A logo, badges and "Three things live here".                | The Codeware platform monorepo: a multi-tenant cms and the tools around it. |

Say what the reader needs before they start, such as Node 22, pnpm, Docker or an Infisical login,
right after the lead.

## Keep sections and paragraphs short

- One idea per paragraph. If a paragraph carries more than three or four facts, split it or turn
  it into a list or a table.
- Keep sentences short. Write in the present tense, to "you". Don't write "we".
- Write an abbreviation out in full the first time it appears on a page: time-based one-time
  password (TOTP), not TOTP.
- A section that runs past a screen usually holds two topics. Give each one its own heading.

## Steps go in a numbered list

Anything the reader does in order is a numbered list, one action per step. Show the command in
the step that runs it.

1. Start Postgres:

   ```sh
   pnpm nx dx:postgres cms
   ```

2. Start the cms:

   ```sh
   pnpm nx dev cms
   ```

3. Sign in on `http://localhost:3000/admin` with a seeded user.

Prose such as "first deploy Umami, then set the token, and once that is done rotate…" is a list
waiting to be written.

## Reference goes in tables

Options, flags, fields and environment variables go in a table, one row each, with the same
columns throughout the page:

| Flag            | Type    | Default | What it does                         |
| --------------- | ------- | ------- | ------------------------------------ |
| `-d, --dry-run` | boolean | `false` | Prints what would change, and stops. |
| `-y, --yes`     | boolean | `false` | Skips the confirmation prompts.      |

A list that fills up with code terms is a table or a set of headings. A code block of twenty
commented one-liners is a command reference without the reference.

## Examples before options

Show the most common use first, as a command or a code block the reader can copy. Then list what
can change. A command reference gives each command:

1. a heading with the command's name,
2. one sentence on what it does,
3. a usage line and an example,
4. its options as a table.

Global options and "getting help" come last.

## Headings

- Start at `##`. The page title is the only `#`, and the import takes it as the title.
- Use sentence case: "Run the cms locally", not "Running The CMS Locally".
- Keep headings short, and name the task or the thing: "Reset a showcase", "Environment
  variables".
- Don't repeat the page title as the first heading.
- Don't write a "Contents" list. The docs page builds its own table of contents from the
  headings, and the import drops a "Contents" heading marked `<!-- omit in toc -->`.

## Learning and lookup on separate pages

A page is one of these. Don't mix them:

| Kind      | Answers                      | Example                    |
| --------- | ---------------------------- | -------------------------- |
| Guide     | How do I get X done?         | Run the cms locally        |
| Reference | What does X take and return? | The cdwr command reference |
| Concept   | How does X work, and why?    | How tenants are scoped     |
| Runbook   | What do I do when X happens? | Rotate a leaked token      |

Edge cases and rare tasks get their own page, linked from the page that mentions them.

## Notes and warnings

Use the GitHub alert syntax, and keep each one to a sentence or two:

```md
> [!WARNING]
> `nx reset-db cms` deletes every row in the local database.
```

A note that runs to three paragraphs is a section.

## Add a page to the docs

The import reads `docs.manifest.json` at the repo root. A page is a markdown file anywhere in the
repo, listed under a section.

1. Write the file beside the code it describes.
2. Add it to a section's `docs`:

   ```json
   { "file": "apps/cms/DEVELOPMENT.md", "path": "cms-development" }
   ```

3. Check the import with a dry run:

   ```sh
   pnpm cdwr docs sync --env development --tenant <tenant> --dry-run
   ```

| Field   | Where   | What it does                                                                                                |
| ------- | ------- | ----------------------------------------------------------------------------------------------------------- |
| `file`  | doc     | The markdown file, relative to the repo root.                                                               |
| `path`  | doc     | The last part of the page's URL. Defaults to the file name, or its folder's for `README.md` and `SKILL.md`. |
| `title` | doc     | The page title. Defaults to the file's `#` heading, then its front matter `name`, then its file name.       |
| `index` | section | A file that is the whole section page. The page lists no links to its children.                             |
| `intro` | section | A file shown above the generated list of links to the section's pages.                                      |

A section with neither `index` nor `intro` gets a page with only the list of links. Prefer
`intro`: the list stays in step with the manifest by itself.

Production follows main on its own. Within about 10 minutes of a merge that changes the manifest or a
file it names, the agent queue's scheduler imports cdwr's docs into `cdwr-io`, once production's cms
has every migration main has ([The docs import](../../../../tools/cdwr/agent-queue/TICK.md#the-docs-import)).
`cdwr docs sync` stays for preview, development and a run by hand.

## What the import changes

The import keeps a page as it is written, with a few exceptions:

- The first `#` heading becomes the page title.
- HTML comments are removed.
- An HTML paragraph or heading keeps its text and its links. An HTML block of only images, such as a row of
  badges, is removed, and so are `div`, `table`, `picture` and `details` blocks.
- A "Contents" heading marked `<!-- omit in toc -->` or `<!-- omit from toc -->` is removed with
  its list.
- Links to other files in the manifest point to their pages. Links to anything else in the repo
  point to the file on GitHub.
