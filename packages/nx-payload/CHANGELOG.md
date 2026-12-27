## 5.0.2 (2026-12-27)

### 🐞 Bug Fixes

- **nx-payload:** the generated app waits only for its own database ([f6edb97d8](https://github.com/codeware-sthlm/cdwr/commit/f6edb97d8))

### 📄 Documentation

- **nx-payload:** upgrade warning names the pinned image option ([e392fc19f](https://github.com/codeware-sthlm/cdwr/commit/e392fc19f))
- **nx-payload:** readme rewritten, troubleshooting split out ([f78db3039](https://github.com/codeware-sthlm/cdwr/commit/f78db3039))

## 5.0.1 (2026-12-06)

### 📄 Documentation

- **nx-payload:** description and compatibility table match 5.0 ([a1c9e0107](https://github.com/codeware-sthlm/cdwr/commit/a1c9e0107))

### ✅ Tests

- **nx-payload:** the compatibility guard checks every @nx range ([a61b6bdeb](https://github.com/codeware-sthlm/cdwr/commit/a61b6bdeb))

# 5.0.0 (2026-12-04)

### ✨ Features

- **nx-payload:** compose pins postgres 18 and mongo 8, docs use compose ([743898d2c](https://github.com/codeware-sthlm/cdwr/commit/743898d2c))
- **nx-payload:** a 5.0.0 migration writes the dx targets explicitly ([fd9b18416](https://github.com/codeware-sthlm/cdwr/commit/fd9b18416))
- ⚠️  **nx-payload:** the inferred dx targets retire ([2a66687ef](https://github.com/codeware-sthlm/cdwr/commit/2a66687ef))

### 🐞 Bug Fixes

- **nx-payload:** a second payload app gets its own config alias ([5c6483e51](https://github.com/codeware-sthlm/cdwr/commit/5c6483e51))
- **nx-payload:** a generated postgres app ships its initial migration ([8806e0a6e](https://github.com/codeware-sthlm/cdwr/commit/8806e0a6e))

### 📄 Documentation

- **nx-payload:** the compose rewrite matches a CRLF file ([ecd74f73a](https://github.com/codeware-sthlm/cdwr/commit/ecd74f73a))
- **nx-payload:** a generated postgres app ships its initial migration ([d7c94828b](https://github.com/codeware-sthlm/cdwr/commit/d7c94828b))

### ⚠️  Breaking Changes

- **nx-payload:** the inferred dx targets retire  ([2a66687ef](https://github.com/codeware-sthlm/cdwr/commit/2a66687ef))
  dx:start, dx:stop, dx:postgres and dx:mongodb are no longer inferred; nx migrate writes them into project.json

## 4.0.2 (2026-12-03)

### 🐞 Bug Fixes

- **nx-payload:** optional nx peers, so npm installs it beside older nx ([f7fa7a77](https://github.com/codeware-sthlm/codeware/commit/f7fa7a77))

## 4.0.1 (2026-12-03)

### 🐞 Bug Fixes

- **tools:** release only from main, and main sees the 4.0.0 release ([2a2c813d](https://github.com/codeware-sthlm/codeware/commit/2a2c813d))

# 4.0.0 (2026-12-02)

### ✨ Features

- ⚠️  **nx-payload:** @nx/devkit is a dependency, for the Nx plugin registry ([1da447bec](https://github.com/codeware-sthlm/cdwr/commit/1da447bec))

### 🐞 Bug Fixes

- **nx-payload:** dx:postgres creates the app's database ([cf7cce617](https://github.com/codeware-sthlm/cdwr/commit/cf7cce617))
- **nx-payload:** dx:postgres has its password and both db waits time out ([3db5650c0](https://github.com/codeware-sthlm/cdwr/commit/3db5650c0))

### 📄 Documentation

- **nx-payload:** readme for a reader coming from the Nx plugin registry ([35ffc0810](https://github.com/codeware-sthlm/cdwr/commit/35ffc0810))

### ⚠️  Breaking Changes

- **nx-payload:** @nx/devkit is a dependency, for the Nx plugin registry  ([1da447bec](https://github.com/codeware-sthlm/cdwr/commit/1da447bec))
  supports Nx 22 to 24; Nx 20 and 21 stay on 3.x

## 3.0.3 (2026-11-23)

### 🐞 Bug Fixes

- **repo:** load the nx-payload plugin through plugin.mts in the package ([624c92b8b](https://github.com/codeware-sthlm/cdwr/commit/624c92b8b))

## 3.0.2 (2026-11-15)

This was a version bump only for nx-payload to align it with other projects, there were no code changes.

## 3.0.1 (2026-11-04)

### ✅ Tests

- **nx-payload:** prettier test tree and the src source root of Nx 23.3 ([dea08834](https://github.com/codeware-sthlm/cdwr/commit/dea08834))

# 3.0.0 (2026-10-10)

### 🐞 Bug Fixes

- **nx-payload:** install payload 3.90.2 and next ^16.3.6 ([93aa3515](https://github.com/codeware-sthlm/cdwr/commit/93aa3515))
- **nx-payload:** dx:postgres reads .env as well as .env.local ([cd7adfa1](https://github.com/codeware-sthlm/cdwr/commit/cd7adfa1))
- **nx-payload:** init pins its Nx plugins to the workspace's nx ([bb362197](https://github.com/codeware-sthlm/cdwr/commit/bb362197))
- **nx-payload:** a generated app ships Payload's admin import map ([f4bd550e](https://github.com/codeware-sthlm/cdwr/commit/f4bd550e))
- **repo:** ship the licence in published tarballs ([aea1f581](https://github.com/codeware-sthlm/cdwr/commit/aea1f581))
- **codeware:** match module syntax to each package declared type ([e391c5b0](https://github.com/codeware-sthlm/cdwr/commit/e391c5b0))

### 📄 Documentation

- **nx-payload:** name the supported next 15 patch lines ([a0a415dc](https://github.com/codeware-sthlm/cdwr/commit/a0a415dc))
- **nx-payload:** pnpm build approval and release age ([1bb73642](https://github.com/codeware-sthlm/cdwr/commit/1bb73642))

### ⚙️ Miscellaneous Chores

- **repo:** platform under FSL-1.1-MIT, npm packages stay MIT ([ce949b26](https://github.com/codeware-sthlm/cdwr/commit/ce949b26))

## 2.3.0 (2026-08-25)

### 🐞 Bug Fixes

- **nx-payload:** declare @nx/eslint, @nx/js and @nx/next as peers ([200e00a8](https://github.com/codeware-sthlm/cdwr/commit/200e00a8))

## 2.2.1 (2026-01-02)

### ⚡️ Performance Improvements

- **nx-payload:** use a more simple solution to analyze config content ([268bf7e](https://github.com/codeware-sthlm/codeware/commit/268bf7e))

### ⚙️ Miscellaneous Chores

- **repo:** change to file based nx-payload plugin ([06ed3e9](https://github.com/codeware-sthlm/codeware/commit/06ed3e9))

## 2.2.0 (2025-12-01)

### ✨ Features

- **nx-payload:** defaults to next 15 without restrictions ([dcb9cf17](https://github.com/codeware-sthlm/codeware/commit/dcb9cf17))

### 🐞 Bug Fixes

- **nx-payload:** ensure sass for nextjs built-in sass support ([eb963cac](https://github.com/codeware-sthlm/codeware/commit/eb963cac))

### 🧹 Code Refactoring

- **nx-payload:** remove dependencies added by next plugin ([86a4372a](https://github.com/codeware-sthlm/codeware/commit/86a4372a))

### 🎨 Code Style

- **nx-payload:** fix linting ([fc22ee9f](https://github.com/codeware-sthlm/codeware/commit/fc22ee9f))

## 2.1.0 (2025-10-03)

### ✨ Features

- **cms:** update to payload 3 and fix breaking changes ([7ff8a8d](https://github.com/codeware-sthlm/codeware/commit/7ff8a8d))

### 🐞 Bug Fixes

- **nx-payload:** stay on older payload version due to pnpm issue ([191cfcf](https://github.com/codeware-sthlm/codeware/commit/191cfcf))
- **nx-payload:** let plugin user install sharp when needed ([68431ed](https://github.com/codeware-sthlm/codeware/commit/68431ed))

### 📄 Documentation

- **nx-payload:** next release is for nx 21 ([288ad0f](https://github.com/codeware-sthlm/codeware/commit/288ad0f))

### ⚙️ Miscellaneous Chores

- **repo:** defaults to bundler resolution ([4fd1a61](https://github.com/codeware-sthlm/codeware/commit/4fd1a61))
- **repo:** migrate to eslint esm ([6581a92](https://github.com/codeware-sthlm/codeware/commit/6581a92))

### ✅ Tests

- **nx-payload:** temporary disable slow tests until properly fixed ([c74ec35](https://github.com/codeware-sthlm/codeware/commit/c74ec35))

# 2.0.0 (2025-02-15)

### ✨ Features

- ⚠️  **nx-payload:** add support for payload v3 ([f663aa9b3](https://github.com/codeware-sthlm/codeware/commit/f663aa9b3))

### ⚠️  Breaking Changes

- ⚠️  **nx-payload:** add support for payload v3 ([f663aa9b3](https://github.com/codeware-sthlm/codeware/commit/f663aa9b3))

## 1.2.0 (2025-02-07)

### ✨ Features

- **repo:** migrate nx to 20.4.0 and fix breaking changes ([ba6c6c5](https://github.com/codeware-sthlm/codeware/commit/ba6c6c5))

## 1.1.0 (2025-01-12)

### ✨ Features

- **nx-payload:** use node plugin as base to utilize esbuild ([de6ebeb](https://github.com/codeware-sthlm/codeware/commit/de6ebeb))
- **core:** implement deployment to fly plus fixes and improvements ([1e33a06](https://github.com/codeware-sthlm/codeware/commit/1e33a06))

### 🐞 Bug Fixes

- **nx-payload:** nx version must be strict ([9a361cf](https://github.com/codeware-sthlm/codeware/commit/9a361cf))
- **deps:** update dependencies to v19 ([a07d14d](https://github.com/codeware-sthlm/codeware/commit/a07d14d))
- **deps:** update dependency react-router-dom to v7.0.2 ([92a41ed](https://github.com/codeware-sthlm/codeware/commit/92a41ed))
- **deps:** update dependency react-router-dom to v7 ([e7df36a](https://github.com/codeware-sthlm/codeware/commit/e7df36a))

### ⚙️ Miscellaneous Chores

- **deps:** update dependencies ([2245f58](https://github.com/codeware-sthlm/codeware/commit/2245f58))
- **deps:** update dependencies ([460336d](https://github.com/codeware-sthlm/codeware/commit/460336d))

### ✅ Tests

- **nx-payload:** more tolerance for timeouts ([2d370a9](https://github.com/codeware-sthlm/codeware/commit/2d370a9))

### 🔙 Revert Code Changes

- **repo:** downgrade to react 18 ([4c1e49c](https://github.com/codeware-sthlm/codeware/commit/4c1e49c))

## 1.0.2 (2024-11-19)

### 🐞 Bug Fixes

- **nx-payload:** snapshot tests should match for version patterns ([37703346](https://github.com/codeware-sthlm/codeware/commit/37703346))

## 1.0.1 (2024-11-18)

### 📄 Documentation

- **nx-payload:** update compatible version ([a72cf727](https://github.com/codeware-sthlm/codeware/commit/a72cf727))

# 1.0.0 (2024-11-18)

### 🐞 Bug Fixes

- **nx-payload:** inferred gen target should depend on payload config ([1b7dda01](https://github.com/codeware-sthlm/codeware/commit/1b7dda01))
- **nx-payload:** move payload generate to a new target ([35084d05](https://github.com/codeware-sthlm/codeware/commit/35084d05))
- **deps:** update dependency react-i18next to v15.1.1 ([00c2bb10](https://github.com/codeware-sthlm/codeware/commit/00c2bb10))
- **deps:** update dependency react-router-dom to v6.28.0 ([99734638](https://github.com/codeware-sthlm/codeware/commit/99734638))

### 🧹 Code Refactoring

- **nx-payload:** rename developer experience targets with metadata ([0f9d2b64](https://github.com/codeware-sthlm/codeware/commit/0f9d2b64))
- **cms:** remove dependency to process ([25d035aa](https://github.com/codeware-sthlm/codeware/commit/25d035aa))
- ⚠️  **repo:** migrate nx-plugins repo to this repo ([556bf360](https://github.com/codeware-sthlm/codeware/commit/556bf360))

### ⚠️  Breaking Changes

- **repo:** all packages from nx-plugins repository are moved including release management and other important features

## 0.11.1 (2024-11-05)

### 🐞 Bug Fixes

- **nx-payload:** serve target should detect file changes ([d416850](https://github.com/codeware-sthlm/nx-plugins/commit/d416850))

## 0.11.0 (2024-10-25)

### ✨ Features

- update nx to major version 20 ([60849d4](https://github.com/codeware-sthlm/nx-plugins/commit/60849d4))

### 🐞 Bug Fixes

- 📦 bump dependency react-i18next to v15 ([ad33852](https://github.com/codeware-sthlm/nx-plugins/commit/ad33852))
- 📦 bump dependency react-router-dom to v6 ([b0085dc](https://github.com/codeware-sthlm/nx-plugins/commit/b0085dc))
- 📦 bump dependency react to v18.3.1 ([3eaf13a](https://github.com/codeware-sthlm/nx-plugins/commit/3eaf13a))
- **nx-payload:** add migrations ([2e9f52e](https://github.com/codeware-sthlm/nx-plugins/commit/2e9f52e))
- **nx-payload:** only install direct payload packages to user workspace ([de23fe8](https://github.com/codeware-sthlm/nx-plugins/commit/de23fe8))

### ⚙️ Miscellaneous Chores

- verify user is logged in to npm before local publish ([51793ad](https://github.com/codeware-sthlm/nx-plugins/commit/51793ad))

## 0.10.0 (2024-10-22)

### ✨ Features

- plugin require nx 19 versions ([24c9d4a](https://github.com/codeware-sthlm/nx-plugins/commit/24c9d4a))

### 🐞 Bug Fixes

- **nx-payload:** run e2e for a specific package manager and fix docker tests ([05d0ca9](https://github.com/codeware-sthlm/nx-plugins/commit/05d0ca9))

- **nx-payload:** add payload peers as plugin dependencies ([9580317](https://github.com/codeware-sthlm/nx-plugins/commit/9580317))

- **nx-payload:** prevent local app env file from beeing ignored ([9e6b621](https://github.com/codeware-sthlm/nx-plugins/commit/9e6b621))

### 🧹 Code Refactoring

- convert to flat eslint configuration ([ced33ee](https://github.com/codeware-sthlm/nx-plugins/commit/ced33ee))

- **nx-payload:** dockerfile should be npm only ([6972760](https://github.com/codeware-sthlm/nx-plugins/commit/6972760))

## 0.9.5 (2024-08-11)

### 🐞 Bug Fixes

- **nx-payload:** undefined paths do not need to be cleared during build ([1df4002](https://github.com/codeware-sthlm/nx-plugins/commit/1df4002))

### 📄 Documentation

- **nx-payload:** update version ([c9ec970](https://github.com/codeware-sthlm/nx-plugins/commit/c9ec970))

## 0.9.4 (2024-06-27)

### ✅ Tests

- **nx-payload:** add test for serve target ([7a5e85e](https://github.com/codeware-sthlm/nx-plugins/commit/7a5e85e))

## 0.9.3 (2024-05-30)

### ⚙️ Miscellaneous Chores

- **nx-payload:** prepare for bun support ([81ed10a](https://github.com/codeware-sthlm/nx-plugins/commit/81ed10a))

### ✅ Tests

- **nx-payload:** prevent test issues by skipping format ([179982f](https://github.com/codeware-sthlm/nx-plugins/commit/179982f))

## 0.9.2 (2024-05-27)

### 🐞 Bug Fixes

- **nx-payload:** fix serve target for generated applications ([970867d](https://github.com/codeware-sthlm/nx-plugins/commit/970867d))

## 0.9.1 (2024-05-12)

### ⚙️ Miscellaneous Chores

- fix otp code for publish from release script ([42cf1a3](https://github.com/codeware-sthlm/nx-plugins/commit/42cf1a3))

## 0.9.0 (2024-05-12)

### ✨ Features

- **nx-payload:** infer docker build and run targets ([1a16998](https://github.com/codeware-sthlm/nx-plugins/commit/1a16998))

## 0.8.0 (2024-05-06)

### ✨ Features

- **nx-payload:** all targets can be inferred ([736590d](https://github.com/codeware-sthlm/nx-plugins/commit/736590d))

### 🐞 Bug Fixes

- **nx-payload:** should respect NX_ADD_PLUGINS to opt out of inference ([b81411b](https://github.com/codeware-sthlm/nx-plugins/commit/b81411b))

## 0.7.1 (2024-04-10)

### ⚙️ Miscellaneous Chores

- convert release management to use nx release ([1ab99fd](https://github.com/codeware-sthlm/nx-plugins/commit/1ab99fd))

# Changelog

This file was generated using [@jscutlery/semver](https://github.com/jscutlery/semver).

## [0.7.0](https://github.com/codeware-sthlm/nx-plugins/compare/nx-payload-0.6.1...nx-payload-0.7.0) (2024-04-05)

### ✨ Features

- **nx-payload:** implement build executor ([5632758](https://github.com/codeware-sthlm/nx-plugins/commit/56327588c86166ffee1e442f0faed6854d007261))
- **nx-payload:** implement payload executor ([d9d1653](https://github.com/codeware-sthlm/nx-plugins/commit/d9d1653eeb448d1c112830ab52d1f3f7ab4676e2))
- **nx-payload:** support project crystal to infer tasks ([6337c12](https://github.com/codeware-sthlm/nx-plugins/commit/6337c12d8672fb75a5ac9a6cf66318809e3f9acb))

### 📄 Documentation

- **nx-payload:** bump version compatibility ([e819c16](https://github.com/codeware-sthlm/nx-plugins/commit/e819c164b143f38eac0fb4a5fbfecf610515a3e7))

### 🤖 Continuous Integration

- fix nx migrate package lookup ([2a6e8b4](https://github.com/codeware-sthlm/nx-plugins/commit/2a6e8b41ff9307b6b84ee580a069585c6f5b1152))

## [0.6.1](https://github.com/codeware-sthlm/nx-plugins/compare/nx-payload-0.6.0...nx-payload-0.6.1) (2024-03-18)

### 🧹 Code Refactoring

- **nx-payload:** workaround for nx run-commands env bug ([a6a3529](https://github.com/codeware-sthlm/nx-plugins/commit/a6a35299f9a58a21f948d64fe42c49e780dae576))

## [0.6.0](https://github.com/codeware-sthlm/nx-plugins/compare/nx-payload-0.5.0...nx-payload-0.6.0) (2024-03-13)

### ✨ Features

- **nx-payload:** add support for postgres ([b678a63](https://github.com/codeware-sthlm/nx-plugins/commit/b678a6306b28cbbad7a2f334779fe3f8acf69f9e))

## [0.5.0](https://github.com/codeware-sthlm/nx-plugins/compare/nx-payload-0.4.0...nx-payload-0.5.0) (2024-02-09)

## [0.4.0](https://github.com/codeware-sthlm/nx-plugins/compare/nx-payload-0.3.0...nx-payload-0.4.0) (2024-02-05)

## [0.3.0](https://github.com/codeware-sthlm/nx-plugins/compare/nx-payload-0.2.1...nx-payload-0.3.0) (2024-01-31)

### ✨ Features

- **nx-payload:** run application in development mode ([9e8d709](https://github.com/codeware-sthlm/nx-plugins/commit/9e8d709a3908ef2c9360708a256b78ffe36390a6))

## [0.2.1](https://github.com/codeware-sthlm/nx-plugins/compare/nx-payload-0.2.0...nx-payload-0.2.1) (2024-01-28)

### ⚙️ Miscellaneous Chores

- **workspace:** update to node 20 ([2251317](https://github.com/codeware-sthlm/nx-plugins/commit/22513170791fce69fbd142bd5cb98f87ddb172de))

### 🤖 Continuous Integration

- **workspace:** renovate should have build type ([12f82a9](https://github.com/codeware-sthlm/nx-plugins/commit/12f82a9b726a81de4793f82b72b7453d8de94ae7))

# [0.2.0](https://github.com/codeware-sthlm/nx-plugins/compare/nx-payload-0.1.4...nx-payload-0.2.0) (2024-01-24)

## [0.1.4](https://github.com/codeware-sthlm/nx-plugins/compare/nx-payload-0.1.3...nx-payload-0.1.4) (2024-01-14)

### Bug Fixes

- set name and directory properly when using preset ([adef13c](https://github.com/codeware-sthlm/nx-plugins/commit/adef13c3e81a32f0ce71ec26950e86b5b6a79abe))

## [0.1.3](https://github.com/codeware-sthlm/nx-plugins/compare/nx-payload-0.1.2...nx-payload-0.1.3) (2024-01-10)

### Bug Fixes

- **nx-payload:** setup network in docker compose and persist mongo db ([dcb92f1](https://github.com/codeware-sthlm/nx-plugins/commit/dcb92f1d496310c8c60f966cc4209b14567f2a81))

## 0.1.0 (2024-01-07)

### Features

- **workspace:** implement semver and improve workflows ([2bee60b](https://github.com/codeware-sthlm/nx-plugins/commit/2bee60bfd1e1e03ca83725a76e32a80be13ef7f0))
