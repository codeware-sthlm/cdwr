# Tools

The workspace's own tooling: the `cdwr` CLI, the Nx plugin that keeps generated files in sync, and a few helpers for local work.

| Directory        | What it is                                                                              |
| ---------------- | --------------------------------------------------------------------------------------- |
| `cdwr/`          | The Codeware developer CLI. See the [command reference](cdwr/README.md).                |
| `dev-plugin/`    | The workspace Nx plugin: sync generators for themes, block metadata and manifests.      |
| `lint-rules/`    | The workspace's own ESLint rules.                                                       |
| `ai-migrations/` | Prompts for AI-assisted migrations, such as the Next.js 16 upgrade.                     |
| `payload-proxy/` | An Nginx compose file that routes hostnames to apps, to simulate multi-tenancy locally. |

Run the CLI from the repo root:

```sh
pnpm cdwr
```

A bare `cdwr` opens the full-screen app, with every command listed. Run `pnpm cdwr setup` once to put `cdwr` on your `PATH`, and then type `cdwr` from any checkout.

Start the proxy with `pnpm nx payload-proxy:up`.
