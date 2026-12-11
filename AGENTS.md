# Project Agent Guidelines

## Repository Structure

This repository contains two Koishi plugins for Official QQ Bot (`adapter-qq`) and `new-api`:

- `koishi-plugin-adapter-qq`: Customized `@satorijs/adapter-qq@4.14.1` (TypeScript source in `src/`, pre-bundled runtime entrypoint in `lib/index.cjs`).
- `koishi-plugin-newapi-query`: Pure-JS new-api query, multimodal AI, multi-site router, and official QQ group moderation plugin.

## Docker Whole-Directory Mount & `node_modules` Rules (CRITICAL)

Both plugin directories are whole-directory bind-mounted into the `koishi` Docker container (via `docker-compose.yml`) at `/koishi/plugins/<plugin-name>` and linked via `portal:` in Koishi's `package.json`.

### 1. NEVER leave `koishi-plugin-adapter-qq/node_modules` on disk

- `koishi-plugin-adapter-qq` declares `@satorijs/core` and `koishi` in `peerDependencies`. Running `npm install` inside it installs a **duplicate** copy of `@satorijs/core` and `koishi` into `koishi-plugin-adapter-qq/node_modules`.
- Because the entire directory is bind-mounted into `/koishi/plugins/koishi-plugin-adapter-qq`, Node.js resolves `require("@satorijs/core")` from the nearest `node_modules` first. Leaving `koishi-plugin-adapter-qq/node_modules` present breaks singleton `Bot` / `Adapter` / `Schema` identity against `/koishi/node_modules/@satorijs/core`.
- `lib/index.cjs` is pre-bundled with `@noble/ed25519` and has **zero** runtime dependencies outside Koishi's `@satorijs/core` and Node's built-in `crypto`.

**Mandatory workflow whenever editing `koishi-plugin-adapter-qq`:**

1. Install dev dependencies, rebuild, and test:
   ```bash
   npm --prefix ./koishi-plugin-adapter-qq install
   npm --prefix ./koishi-plugin-adapter-qq run build
   npm --prefix ./koishi-plugin-adapter-qq test
   ```
2. **Immediately remove `node_modules`** before restarting or leaving the repo:
   ```bash
   rm -rf ./koishi-plugin-adapter-qq/node_modules
   ```
3. Restart `koishi` and verify singleton resolution (`Object.getPrototypeOf(qq.QQBot.prototype) === core.Bot.prototype`).

### 2. Keep `koishi-plugin-newapi-query/node_modules` free of Koishi core packages

- `koishi-plugin-newapi-query/node_modules` should contain only its runtime packages (`pngjs`, `qrcode`, `utif`, and their transitive dependencies). Do not install `koishi` or `@satorijs/core` inside it.

## Container Entrypoint Ownership Gotcha

- The `koishijs/koishi:latest` image entrypoint (`/entrypoint.sh`) executes `chown -R root:root /koishi` on every startup.
- Because both plugin directories are bind-mounted under `/koishi/plugins/`, their host ownership changes to `root:root` after container starts.
- If `git`, `npm`, or file edits fail with permission denied, restore ownership on the affected plugin directories (`sudo chown -R $(whoami):$(whoami) ./koishi-plugin-adapter-qq ./koishi-plugin-newapi-query`) before continuing.

## Official QQ Bot Conventions

- Do not re-introduce OneBot-only features (`mface`, OneBot `getImage`/`getFile`, document/PDF/Tika parsing, quote message parsing, or OneBot rate-limit queues).
- Preserve QQ Official Bot safeguards: `sanitizeUrls: true` default, `sendShopUrlInText: false` default, card image send-failure fallback to sanitized text, `maxReplyChars` safe truncation, millisecond timestamp normalization for passive `event_id` TTL checks, and 60s dedup between `GROUP_AT_MESSAGE_CREATE` and `GROUP_MESSAGE_CREATE`.
- Never commit or output secrets, API keys, PATs, or bot secrets from `koishi.yml`, `docker-compose.yml`, or `.env`.
- Always write Git commit messages in Chinese (e.g., `feat: ...`, `fix: ...`, `docs: ...`, `chore: ...`).
