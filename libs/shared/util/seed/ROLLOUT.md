# Roll out a Codeware site

Roll a change to cdwr.io or codeware.se out to production with a fresh apply of its definition.

These sites are owned by their definitions, so a fresh apply is how a change reaches production. Read [Start fresh](./README.md#start-fresh) first for what `--fresh` does.

| Site        | `--tenant` | `--definition` |
| ----------- | ---------- | -------------- |
| cdwr.io     | `cdwr-io`  | `cdwr-io`      |
| codeware.se | `codeware` | `codeware-se`  |

## Roll out a change

1. Dry run first and read the plan:

   ```sh
   pnpm cdwr tenant apply-site --env production --tenant cdwr-io --definition cdwr-io --fresh --dry-run
   ```

2. Apply:

   ```sh
   pnpm cdwr tenant apply-site --env production --tenant cdwr-io --definition cdwr-io --fresh
   ```

For codeware.se, use `--tenant codeware --definition codeware-se` in both commands.

## What to expect

- Ids change, and admin edits to recreated documents are replaced.
- A custom component renders nothing until the builder has rebuilt it.
- On production the apply is refused when a form it would recreate has submissions, since they would lose their form. The refusal names each form.

## Keep the pinned output in step

`own-sites-output.spec.ts` pins what each of these definitions produces in `__output__/<file>.json`. A change to the definition, or to anything it imports such as `SHOWCASE_LISTING`, fails the spec until the PR updates the file:

```sh
pnpm nx test shared-util-seed -u
```

`pnpm cdwr agent apply-list check` reads that file in the branch's diff. It refuses a PR-ready comment whose hand-off checklist lacks the two commands above, the dry run and the apply. For codeware.se, the lines carry `--tenant codeware --definition codeware-se`.
