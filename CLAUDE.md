# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

MyAnimeDex: an Expo (SDK 53, React Native 0.79, new architecture) + Expo Router app for tracking anime, backed by Supabase. Targets iOS, Android and web. Bundle id `com.myanimedex.app`.

## Commands

```bash
npx tsc --noEmit     # type-check
eas build --profile development|preview|production --platform ios|android
```

There is no test suite. Root-level `test-*.js` / `test_*.js` and `scripts/test_*.js` are ad-hoc Node scripts run directly (`node scripts/foo.js`), not a test runner.

Env vars: `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` (in `.env`). `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` / `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` turn on native Google sign-in (`lib/googleAuth.native.ts`); the iOS one also adds the `@react-native-google-signin` plugin via `app.config.js`. Without them Google sign-in uses the browser flow. RevenueCat keys are in `constants/Config.ts`.

When bumping a release, update `version` in both `package.json` and `app.json`, plus `ios.buildNumber` and `android.versionCode` in `app.json`.

## GitHub & Supabase access

Claude performs GitHub and Supabase operations directly in this repo.

- **GitHub:** repo `hasankokes/my-anime-dex`, default branch `main`. Use the `gh` CLI for PRs/issues.
- **Supabase:** project ref `aliirarczgxmjrswvysz`.
  - Inspection and SQL (list tables, run queries, logs, advisors, generate TS types) go through the Supabase MCP server configured in `.mcp.json` (hosted, OAuth, scoped to this project).
  - Schema changes: write a migration in `supabase/migrations/` (`supabase migration new <name>`) and apply it, so the repo stays the source of truth. Don't apply ad-hoc DDL that isn't also saved as a migration file.
  - The Supabase CLI (`supabase`, linked via `supabase/config.toml`) is the fallback: `supabase db push`, `supabase gen types typescript --linked`.
  - ⚠️ As of 2026-10-16 the local `supabase/migrations/` files and the remote migration history are out of sync (local files were never recorded remotely; several remote migrations have no local file). **Do not run `supabase db push`** until the history is reconciled (`supabase migration list` should show matching local/remote columns) — it would try to re-apply every local migration.
  - Per the project rule below, describe the change and get confirmation before any write to the Supabase project (DDL, RLS, data, functions).

## Project rules (from `.agent/rules/paket.md`)

- Always install current Expo-compatible package versions (`npx expo install <pkg>`).
- **Ask before changing anything in Supabase** (schema, RLS, functions, data).
- Respect theme colors: new components must use `useTheme().colors` / `isDark` from `context/ThemeContext.tsx` so they work in light and dark mode (primary is `#FACC15`, default theme is dark).
- Every new module/feature must add strings for **all** app languages in `lib/i18n.ts`: `en, tr, ja, ru, de, ar, es, pt, id, hi, fr, it, pl, vi, th`.

## Architecture

**Anime data — AniList only, behind a Jikan-shaped facade.** The Jikan (MyAnimeList) REST API shut down in September 2026; AniList GraphQL is the only anime data source. Never add calls to `api.jikan.moe` — remaining ones are dead code: `services/jikanApi.ts`, the "ultimate fallback" in `services/anilist/api.ts` (`getAnimeDetails`), `test-jikan.js`, `scripts/seed_arena_pools.js`. Screens still import `{ Anime, jikanApi }` from `lib/jikan.ts`, which now delegates to `services/anilist/api.ts`; `services/anilist/normalizer.ts` converts AniList media into the Jikan-shaped `Anime` type (incl. `mal_id`, Jikan genre-ID → AniList genre-name mapping). Keep that contract when adding fields. `services/anilist/client.ts#fetchGraphQL` is the single HTTP entry point: global request throttling (350 ms spacing), 429 retry/back-off, and an in-memory cache via `cacheKey`. Avoid firing many parallel AniList queries — rate-limit loops have been a recurring bug. `services/anilistApi.ts` is a separate airing-schedule fetcher used by the calendar tab. The `jikanApi` / `mal_id` names are historical; IDs passed around are resolved against AniList (`idMal` first, then AniList `id`).

**Supabase.** Guests keep their anime list on the device (`lib/guestList.ts`, same shape as `user_anime_list` rows); `AuthProvider` merges it into `user_anime_list` on sign-in, and list screens call `waitForGuestMigration()` before reading. Arena content is remote: categories (icon, colors, 15-language `labels`, `sort_order`, `is_active`) come from `arena_categories` via `lib/arenaCategories.ts` (disk-cached; `ARENA_CATEGORIES` in `components/Arena/arenaTheme.ts` is only the offline fallback), and contestants from `arena_pools` (`category` = `arena_categories.id`), so both change without an app release. Arena saves only the final quiz winner to `arena_results`; per-match stats were intentionally dropped — the legacy `arena_stats` table is unused. Migrations are in `supabase/migrations/` plus loose `supabase/*_migration.sql` files.

**Offline.** `context/NetworkContext.tsx` gives a debounced `isOnline` (2 s) and `useOnReconnect`; `lib/connectivity.ts` mirrors it for non-React code. AniList calls with `persist: true` keep the last good response on disk and serve it offline or during outages (`services/anilist/client.ts`). A signed-in user's list (`user_anime_list`) is cached and edited through `lib/listSync.ts`: `saveListRow` / `updateListRow` / `deleteListRow` write directly when online and otherwise queue to a disk outbox that flushes on reconnect/foreground — use these instead of writing `user_anime_list` directly. Use `getSessionOfflineAware()` (`lib/session.ts`) instead of `supabase.auth.getSession()` in screens: offline with an expired token the latter retries for ~25 s and returns null. `components/OfflineIndicator.tsx` is the only connectivity UI.

**Platform-split modules.** Native-only features use `.native.ts` / `.web.ts` / base `.ts` variants (e.g. `hooks/useInterstitialAd.*`, `lib/tracking.*`, `lib/appleAuth.*`). Ads (`react-native-google-mobile-ads`) are `require`d lazily inside the native hook; the ATT prompt is deferred until the first ad. Every ad request first waits for Google's UMP consent (`lib/adsConsent.native.ts`; the EEA/UK/CH message is "MyAnimeDex GDPR" in AdMob > Privacy & messaging), and Settings shows "Ad privacy choices" when UMP requires it. Interstitials (signed-in, non-premium) are capped at 12 requests/day; the home grid also shows one native ad (`hooks/useHomeNativeAd`, `components/Home/NativeAdCard`) to everyone but premium users; ad unit ids are in `lib/adUnits.ts` and the interstitial hook. Premium status comes from `RevenueCatProvider` and suppresses ads.

**Analytics (PostHog).** Add new events to the `AnalyticsEvent` union in `lib/analytics.ts` and call `analytics.track(...)`; never send emails, names or free text. Key: `EXPO_PUBLIC_POSTHOG_KEY` (empty = off; dev only logs unless `EXPO_PUBLIC_POSTHOG_DEV=1`). Event catalog and dashboard recipes: `docs/analytics.md`.

**i18n.** Root-level `update_*_i18n.js` and `scripts/update_*i18n*.js` are one-off codemods that regex-inject keys into `lib/i18n.ts` — prefer editing the file directly.

**Other directories.** `web/` is a separate static marketing site on Netlify (landing pages built by `web/_src/build.mjs`, privacy/delete-account pages, SEO anime pages generated from AniList by `scripts/generate-anime-pages.js` with the slug → AniList id list in `web/_src/anime-pages.json`, seasonal schedule pages by `scripts/generate-season-pages.js`, which should be re-run weekly while a season airs); landing pages exist in 9 languages (`strings.json`), the legal pages in 4. Run `node web/_src/sitemap.mjs` after adding or removing pages. Off-site launch texts (AlternativeTo, Product Hunt, Reddit, YouTube) are in `docs/launch-kit.md`. Share links `myanimedex.com/lists/<id>` and `/a/<id>` open the app via universal/app links (`web/.well-known/`, `app/+native-intent.tsx`) and otherwise fall back to the preview pages `web/lists/` and `web/a/`. It is not part of the Expo bundle and is excluded from EAS builds via `.easignore`. `scripts/seed_arena_*.js` populate arena pools in Supabase.
