# Analytics (PostHog)

Code: `lib/analytics.ts` (client, event catalog, helpers) and `context/AnalyticsProvider.tsx`
(screen views, sessions, identity, global properties). Screens call `analytics.track('event', {...})`.

## Setup

1. Create a project on PostHog Cloud **EU** (https://eu.posthog.com), copy the *Project API key* (`phc_...`).
2. Put it in `.env` as `EXPO_PUBLIC_POSTHOG_KEY` (`.env` is uploaded to EAS because `.easignore` does not exclude it).
3. New native build required (`expo-application`, `expo-device`, `expo-file-system` were added) — an OTA update is not enough.
4. Dev builds only log events to the console. Set `EXPO_PUBLIC_POSTHOG_DEV=1` to send them from dev.
5. Update the App Store privacy labels ("Product Interaction", "Device ID", linked to user) and the Play Data safety form, and mention PostHog in the privacy policy (`web/`). No ATT prompt is needed: this is first-party analytics, not cross-app tracking.

## How a user is followed

- First launch creates an anonymous id. Guests are fully tracked.
- On sign-in, `identify(supabase user id)` merges the guest history into the user, so a funnel can start before sign-up.
- Sign-out calls `reset()` (new anonymous id).
- No emails, names or search text are sent. Search is reduced to `query_length`.

Properties on every event: `auth_status` (guest/authenticated), `is_premium`, `app_language`, `app_theme`,
`app_open_number` (how many times this device opened the app), `days_since_first_open`, `first_open_date`, `$screen_name`
(current screen), plus the SDK's device/app version fields.

## Event catalog

| Area | Events |
|---|---|
| Lifecycle (SDK) | `Application Installed`, `Application Opened` (`from_background`), `Application Backgrounded` (has `$screen_name` = exit screen), `$screen` |
| Journey | `first_open`, `session_summary` (`duration_s`, `screens_viewed`, `unique_screens`, `anime_viewed`, `actions`, `exit_screen`, `bounced`), `$autocapture` taps |
| First run | `onboarding_viewed`, `onboarding_completed` (`picked`: anime picked, at least 3; `picked_airing`: picked from the "airing now" row, saved as watching), `onboarding_skipped` (`picked` so far). Each pick also sends `anime_list_status_changed` with `source` = onboarding. The home tour no longer starts by itself (Help & Support replays it); the first anime page shows a one-step "add to list" tip |
| Walkthrough | `walkthrough_started`, `walkthrough_step_viewed` (`step`), `walkthrough_completed`, `walkthrough_skipped` (`step` where they skipped) |
| Auth funnel | `auth_wall_hit` (`reason`), `login_viewed`, `login_method_selected` (`method`), `signup_submitted`, `login_failed` (`method`, `error`), `login_dismissed`, `signup_completed` / `login_completed` (`method`, `trigger_reason`), `logout`, `password_reset_requested` |
| Guest list | Guests save statuses, favorites and episode progress on the device (same events as signed-in users, `auth_status` = guest). `guest_signup_prompt_shown` / `guest_signup_prompt_accepted` (one-time ask after the 3rd saved anime), `guest_list_migrated` (`count`, `merged`: anime the account already had) when the list moves into the account on sign-in |
| Anime | `anime_viewed` (`anime_id`, `genres`, `from_screen`), `anime_load_failed`, `anime_favorited`, `anime_unfavorited`, `anime_list_status_changed` (`from`, `to`, `source`: detail / discover / onboarding, `from_screen`), `anime_episode_progress`, `anime_trailer_played`, `anime_shared` (share link `myanimedex.com/a/<id>`), `review_submitted`, `review_deleted` |
| Discovery | `search_performed` (`source`, `result_count`, sent once results load), `search_result_clicked` (`position`), `home_section_clicked` (`section`: trending/fall/upcoming/grid/category_filter/for_you/dice/pulse/arena_fab), `dice_rolled`, `calendar_day_changed` (`day`: weekday, `day_offset`: 0 = today), `calendar_reminders_toggled` (`enabled`, `result`: enabled/denied/disabled), `calendar_reminder_opened` (tap on an episode notification, `anime_id`), `discover_loaded` (`mode`: personal/blend/picks/popular, `items`, `continue_items`, `seeds`), `discover_item_clicked` (`position`, `reason`, `match`, `filter`, `section`: list/continue), `discover_item_saved`, `discover_item_hidden` (`position`, `reason`), `discover_filter_changed` (`filter`), `discover_genres_saved` (`count`) |
| Reminder prompt | `reminder_prompt_shown` (`airing`: the added anime is airing) after the first list add or favorite, once per device; `reminder_prompt_answered` (`answer`: yes/no, `result`: enabled/denied on yes). Guests get reminders for their on-device list |
| Lists | `list_created`, `list_deleted`, `list_item_added` (`source`), `list_item_removed`, `list_shared`, `list_collaborator_added` |
| Arena | `arena_setup_started`, `arena_game_started`, `arena_game_completed`, `arena_game_abandoned` (`picks` / `total_picks`), `arena_result_shared` |
| Year recap | Dec 1 – Jan 31, free, kill switch `year_recap` in `app_config`. `recap_banner_viewed` (`source`: home / profile, `year`), `recap_viewed` (`source`: home / profile, a deep link's `source` query value, or `unknown`; `year`, `watched`, `count`, `has_genres`), `recap_slide_viewed` (`slide`, `index`), `recap_completed` (reached the summary card), `recap_shared` (`method`: image / text / clipboard: web without a share sheet copies the text), `recap_too_small` (fewer than 3 anime that year, `count`) |
| Profile | `profile_edited` (`field`), `progress_reset`, `account_deleted`, `rank_ladder_viewed` (`level`, `rank`), `level_up_shown` (`level`, `rank`, `rank_up`) |
| Settings | `language_changed`, `theme_changed` |
| Money | `paywall_viewed` (`source`), `paywall_dismissed` (`seconds_open`), `purchase_started` / `_completed` / `_cancelled` / `_failed`, `restore_completed` / `_failed`, `ad_shown` / `ad_failed` (`trigger`; `ad_failed.error`: `not_loaded`, `expired`, or the AdMob show error code), `ad_load_failed` (`error`: AdMob load error code, once per preload cycle); no interstitials in the first 24 hours after first open; at most 12 interstitial requests per device per day. `ads_consent_result` (`status`, `can_request_ads`: Google UMP consent, asked in the EEA/UK/CH before any ad request), `native_ad_shown` / `native_ad_failed` (`placement`: home_grid, `error`): one native ad as the 7th card of the home grid, for everyone except premium users, `review_requested` (`trigger`: `list_add` / `completed` / `arena_win`, `request_count`; the OS may still not show the dialog), `review_store_opened` (manual "Rate the app" row) |
| Premium | `paywall_viewed` also has `feature` (module that opened it), `paywall_plan_selected` (`plan`: `monthly` / `annual`), `premium_gate_viewed` / `premium_gate_tapped` (`feature`, `source`), `trial_reminder_scheduled`; modules: `stats_viewed`, `stats_card_updated`, `list_tags_updated`, `list_note_updated`, `list_filters_applied`, `appearance_viewed`, `cosmetic_selected` (`slot`, `cosmetic_id`), `top10_saved`, `discover_tab_changed`, `smart_recs_loaded`, `smart_rec_rejected`, `season_picks_loaded`, `calendar_view_changed`, `calendar_event_added` (`mode`, `result`), `reminder_settings_saved`, `list_imported` / `list_import_failed` (`source`: `mal` / `anilist`), `list_exported` (`format`), `backup_created`, `backup_restored` |
| Content cards | `content_card_viewed` / `_dismissed` / `_cta` (`card_id`, `type`), `poll_voted`, `beta_signed_up` |

## Website (myanimedex.com)

Code: `web/assets/analytics.js`, loaded by every page (landing/contact templates in `web/_src/`, legal pages,
`web/anime-template.html` and the generated anime pages). Same PostHog project as the app.

- Cookieless: `persistence: 'memory'`, so nothing is stored in cookies or the browser and no consent banner is needed.
  Each page load is a new anonymous visitor, so treat visitor counts as page loads. For real unique visitors, turn on
  cookieless server hash mode in the project settings and switch to `cookieless_mode: 'always'`.
- Off: autocapture, session replay, surveys, dead clicks. Contact form fields are never captured.
- Runs only on `myanimedex.com`; `?ph_debug=1` turns it on anywhere (local preview) with console logging.
- Every event has `site_locale` (`<html lang>`). Filter the app vs the site with `$lib` (`web` = site).

| Event | Properties |
|---|---|
| `$pageview`, `$pageleave` | SDK defaults (`$pathname`, `$referrer`, UTM params) |
| `web_store_clicked` | `store`: `ios` / `android`, `placement`: `hero` / `mid` / `cta` / `nav` / `footer` / `body` |
| `web_trailer_opened` | `placement` |

## Dashboard to build in PostHog ("New users")

1. **Activation funnel** (Funnel, 7-day window, filter `days_since_first_open = 0` for day-1 cohort):
   `first_open` → `anime_viewed` → `auth_wall_hit` → `login_viewed` → `signup_completed` → `anime_list_status_changed` (or `anime_favorited`).
   Shows how far new users get and at which step they drop.
2. **Where do they leave** (Trends on `Application Backgrounded`, breakdown by `$screen_name`, filter `app_open_number = 1`):
   exit screen of the first session. `session_summary` broken down by `exit_screen` / `bounced` gives the same with duration.
3. **Did they come back** (Retention): start event `first_open`, return event `Application Opened`, daily, D1/D7/D30.
   Breakdown by `auth_status` or by "did `signup_completed` on day 0" to see if signing up drives return.
4. **User paths** (Paths): start at `first_open` (or `$screen` home), event type `$screen`, to see the screen-by-screen journey and where it ends.
5. **Auth wall conversion** (Funnel): `auth_wall_hit` → `signup_completed`, breakdown by `reason` — which guest action converts best.
6. **Walkthrough drop-off** (Trends on `walkthrough_skipped`, breakdown by `walkthrough` and `step`).
7. **Lifecycle** (Lifecycle insight on `Application Opened`): new / returning / resurrecting / dormant users per week.
8. **Paywall** (Funnel): `paywall_viewed` → `purchase_started` → `purchase_completed`.
9. **Arena completion**: `arena_game_started` vs `arena_game_completed`, and `arena_game_abandoned` by `picks`.

Optional later: session replay (`posthog-react-native-session-replay` + `enableSessionReplay: true`) to watch real new-user sessions.
