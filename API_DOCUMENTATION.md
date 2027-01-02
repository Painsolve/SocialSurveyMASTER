# Platform & Core API Documentation

> **App Version:** `v0.1.2.0` · **Last Audited:** `2027-01-02`

Complete reference for the multi-tenant Core API, Platform User/Gameplay endpoints, SocialSurveys (`ss`) routes, Server-to-Server callbacks, and Staff Admin Studio APIs.

---

## 1. Base Architecture & Response Envelope

All API endpoints are mounted under `/v1` and return a standardized JSON envelope.

### Success Envelope (`2xx`)
```json
{
  "ok": true,
  "data": {},
  "meta": {
    "platformId": "ss",
    "scope": "platform",
    "requestId": "req_a1b2c3d4e5f6",
    "timestamp": "2026-12-18T02:55:00.000Z"
  }
}
```

### Error Envelope (`4xx` / `5xx`)
```json
{
  "ok": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable explanation.",
    "details": {}
  },
  "meta": {
    "platformId": "ss",
    "requestId": "req_a1b2c3d4e5f6"
  }
}
```

---

## 2. Tenant Routing, Authentication & Gateway Security

### Host & Tenant Resolution (`attachRequestContext`)
Incoming requests are classified automatically by host (or dev fallback):
1. **Admin API Host (`admin.api.<domain>`)** → `scope: "admin"`.
2. **Core API Host (`api.<domain>`)** → `scope: "core"`.
3. **Registered Platform Host (`<platform>.api.<domain>` or matching `platforms.api_host`)** → `scope: "platform"`. Blocks `/v1/admin/*`, `/v1/staff/*`, and `/v1/system/*` (`404 ADMIN_HOST_REQUIRED`).
4. **Single-Host Dev/Preview Fallback (`localhost` / `*.run.app`)** → Routes `/v1/staff/*` & `/v1/admin/*` to `scope: "admin"`, `/v1/health` & `/v1/system/*` to `scope: "core"`, and resolves platform endpoints via `X-Platform-Id` header, `?platform=` query param, or defaults to `ss`.
5. **CORS Origin Rules**: In `APP_ENV=live`, only exact `APP_URL` and registered `platforms.web_origins` are accepted; `localhost` and `*.run.app` wildcards are restricted to non-`live` environments.

### Authentication & Verification Headers
| Header | Used By | Purpose |
| :--- | :--- | :--- |
| `Authorization: Bearer <jwt>` | User & Staff routes | User (`type: "user"`, tenant-bound to `platformId`) or Staff (`type: "staff"`) JWT. |
| `Authorization: Bearer ext_<plat>_...` or `X-Api-Key: ext_<plat>_...` | External AI & Bots (Pilot, Discord) | Static token for external integrations. Grants access to `GET /` health probes and platform admin routes with `read_only` or `read_write` scope. |
| `X-Platform-Id` | Dev / Single-Host fallback | Explicit tenant ID (e.g. `ss`). |
| `X-Device-Fingerprint` | Security & Fraud telemetry | Optional client fingerprint hashed server-side for multi-account clustering. |
| `X-Timezone` | Security & Fraud telemetry | Client IANA timezone checked against Geo-IP country (`CF-IPCountry`). |
| `X-Turnstile-Token` | Turnstile-enforced routes | Cloudflare Turnstile token (or `turnstileToken` in JSON body). |

### Platform Gateway HMAC Signing (`strict_gateway` mode)
When a platform is configured with `accessMode: "strict_gateway"` (or whenever any `X-Platform-*` header is present), every platform request must include:
- `X-Platform-Key-Id`: Active/rotating key prefix (`platform_api_keys.key_prefix`).
- `X-Platform-Timestamp`: Unix epoch seconds (must be within `±30` seconds).
- `X-Platform-Nonce`: Unique per-request nonce (replay-protected for `60` seconds).
- `X-Platform-Signature`: Hex HMAC-SHA256 using the platform key secret over the canonical string:
  ```text
  {METHOD_UPPERCASE}\n{ORIGINAL_URL_WITH_QUERY}\n{TIMESTAMP}\n{NONCE}\n{SHA256_HEX(RAW_BODY)}
  ```

### Rate Limiting
Protected routes enforce an in-memory sliding-window rate limiter keyed by `(platformId, bucket, ipHash)` (or `(bucket, ipHash)` on non-platform staff endpoints via `rateLimitByIp`) and return `429 RATE_LIMITED` (`{ retryAfterSeconds: 60 }`) when exceeded. All platform routes enforce a global `platform_rpm` cap equal to `platforms.rate_limit_rpm`, and per-route caps are clamped to `Math.min(routeLimit, platform.rate_limit_rpm)`.

### Platform Maintenance Mode (`server/maintenance.ts`)
Each platform independently computes its phase dynamically from UTC timestamps (`normal` → `grace_period` → `active`):
- **`grace_period`** (`enabled = 1`, `now < graceEndsAt`): Blocks `/v1/auth/register`, standard `/v1/auth/login`, `POST /v1/payouts`, new Arena room entries (`POST /v1/arena/*/enter`), and starting unstarted `held` Arena entries (`POST /v1/arena/entries/:entryId/start`) with `503 PLATFORM_MAINTENANCE` (`details: { phase, message, graceEndsAt, activeAt, serverNow }`). Existing logged-in users can finish in-progress submissions and already-`playing` Arena runs.
- **`active`** (`enabled = 1`, `now >= graceEndsAt`): Blocks platform user API routes with `503 PLATFORM_MAINTENANCE` **without clearing user tokens**. Exempt routes stay open: `GET /v1/platform/status`, `POST /v1/auth/refresh`, `POST /v1/auth/logout`, `POST /v1/auth/login` (credentials checked first so bypass status is never leaked), and `/v1/callbacks/*`.
- **Bypass Users**: Platform-specific `maintenance_bypass_user_ids` bypass both `grace_period` and `active` blocks so approved QA/testers can sign in and test normally.
- **Arena Downtime Extension**: Automatic Arena room settlement (`sweepExpiredArenaTournaments`) pauses during `active` maintenance. Disabling maintenance immediately restores access and shifts `countdown_starts_at`, `registration_closes_at`, and `submission_deadline_at` forward by exact active downtime for unsettled rooms (`open`, `countdown`, `in_progress`, `flagged_hold`).
- **Standalone Landing Builds**: When built with `VITE_APP_TARGET=landing`, the landing site stays purely static and does not poll `/v1/platform/status` (maintenance messaging appears on the user app as soon as visitors click through).

### Username Rules & Moderation Word Filter (`server/moderation.ts`)
- **No User Display Name**: User accounts use `username` exclusively across signup, Profile, Account, chat, header, and leaderboards (`user.name` mirrors `username`; `staff_users.display_name` is unchanged for staff accounts).
- **Username Validation**: Required at signup; **4–30 characters**, letters, numbers, and underscores (`_`) only (`^[A-Za-z0-9_]{4,30}$`), no spaces, and **case-insensitive uniqueness** (`UNIQUE (platform_id, LOWER(username))`) while storing and displaying the exact casing typed.
- **Blocked Terms Filter**: Global `moderation_blocked_words` table (seeded once via `moderation_meta` flag `blocked_words_seeded_v1` so admin deletions never re-seed) screens usernames on signup (`400 USERNAME_NOT_ALLOWED`), Community Survey text (`400 CONTENT_BLOCKED`), and global chat messages (`400 MESSAGE_BLOCKED`). Supports `contains` and `exact`/segment matching plus underscore-stripping and basic leetspeak normalization (`0→o`, `1→i`, `3→e`, `4→a`, `5→s`, `7→t`, `8→b`, `@→a`, `$→s`).

### HTTP Security Headers (`server.ts`)
- Express disables `X-Powered-By` fingerprinting (`app.disable('x-powered-by')`) and sets `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: camera=(), microphone=(), geolocation=()` on responses while keeping framing compatible with embedded previews.

---

## 3. Health, Staff Bootstrap & Staff Auth

| Method | Path | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/health` | Public (`core`) | Returns `{ status: "ok", db: "connected", platformsRegistered, uptimeSec }`. |
| `GET` | `/v1/staff/bootstrap-status` | Public (`admin`) | Returns `{ needsBootstrap, requiresPasscode }` for initial super-admin setup. |
| `POST` | `/v1/staff/bootstrap` | Public (`admin`, once, IP `5/m`) | Creates first `super_admin` if none exist. Checks `ADMIN_BOOTSTRAP_PASSCODE` when set. |
| `POST` | `/v1/staff/auth/login` | Public (`admin`, IP `15/m`) | Authenticates staff via `{ email, password }`; returns `{ token, staff }`. |
| `GET` | `/v1/staff/me` | Staff Bearer | Returns current staff claims (`sub`, `email`, `role`, `assignedPlatforms`). |
| `GET` | `/v1/admin/staff` | `super_admin` | Lists all staff accounts and assigned platforms. |
| `POST` | `/v1/admin/staff` | `super_admin` | Creates a new staff user (`super_admin`, `platform_admin`, `maintainer`, or `support`). |

---

## 4. Platform User Core (`/v1/*` — `platformCoreRouter`)

All endpoints below require Platform Client context (`requirePlatformClient`) and strict `platformId` tenant isolation.

### 4.1 Platform Status, User Authentication & Profile
| Method | Path | Auth / Limits | Request / Notes |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/platform/status` | Public (optional User Bearer) | Exempt from active maintenance block. Returns `{ phase: "normal" \| "grace_period" \| "active", message, graceEndsAt, activeAt, serverNow, bypassed }`. |
| `POST` | `/v1/auth/register` | Rate limit `12/m`, Turnstile, Maintenance Guard | Body: `{ email, username, password, referralCode?, demographics?, turnstileToken? }`. Enforces username rules (`4–30` chars, `[A-Za-z0-9_]`, no spaces, case-insensitive uniqueness preserving typed case) and blocked-word filter (`400 USERNAME_NOT_ALLOWED`). Blocked by `allowRegistration: false` (`403 REGISTRATION_DISABLED`) or maintenance (`503 PLATFORM_MAINTENANCE`). Creates user with `0 P` starting balance (automatic `1000 P` starter seeding is disabled in all environments), evaluates risk telemetry, issues access JWT (`accessToken`) + 14-day `refreshToken`. |
| `POST` | `/v1/auth/login` | Rate limit `25/m`, Turnstile | Body: `{ email, password, turnstileToken? }`. Blocked by `allowLogin: false` (`403 LOGIN_DISABLED`) or maintenance for non-bypass users (`503 PLATFORM_MAINTENANCE`, checked after credential verification). Records security event, check-in, and issues `{ user, accessToken, refreshToken }`. |
| `POST` | `/v1/auth/refresh` | Rate limit `30/m` | Exempt from active maintenance block so logged-in sessions remain valid. Body: `{ refreshToken }`. Rotates/validates refresh token and issues new `{ accessToken, refreshToken }`. Blocked when `allowLogin: false` (`403 LOGIN_DISABLED`). Frontend client uses single-flight retry on `401` before session invalidation. |
| `POST` | `/v1/auth/logout` | User Bearer | Exempt from active maintenance block. Body: `{ refreshToken? }`. Revokes matching user session refresh token and clears in-memory session tokens. |
| `GET` | `/v1/me` | User Bearer | Returns full hydrated `UserProfile` (`name` mirrors `username`; resolved feature display settings, rates, boost schedule, level/XP progression, `claimableLevelRewardsCount` — forced to `0` during mandatory onboarding — onboarding flags, and profile completeness). |
| `PATCH` | `/v1/me` | User Bearer, `30/m` | Updates `{ location?, demographics?, activityFeedOptOut? }`, recalculates `profileCompletenessPct`, evaluates profile-completion perks, and returns updated `UserProfile`. |

### 4.2 Ledger, Analytics, Activity Feed, Levels, Drops & Payouts
| Method | Path | Auth / Limits | Request / Notes |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/ledger` | User Bearer | Returns last `50` user ledger transactions (`tx_type`, `amount`, `xp_delta`, `balance_after`, `metadata`, `created_at`). |
| `GET` | `/v1/analytics` | User Bearer | Optional `?range=7d\|30d\|90d\|all` (alias `days`). Returns user survey funnel, earnings by source, engagement/streak metrics, `dailySeries`, and `arena` (`ArenaAnalyticsSlot`: `status`, `matchesPlayed`, `settledMatches`, `wins`, `losses`, `draws`, `winRatePct`, `totalWageredP`, `totalPayoutP`, `netP`, `totalXpWon`, `avgRank`, `bestRank`, `avgScore`, `bestScore`, `byFormat`, `tileBlitz` telemetry, and `dailySeries`). |
| `GET` | `/v1/activity-feed` | User Bearer | Respects `feature.activity_feed` gate, anonymized `actorHandle` masking (`masked` vs `public_username`), configurable publication delay (`delaySeconds`), per-user `activityFeedOptOut`, and account eligibility filters. |
| `GET` | `/v1/levels` | User Bearer | Returns level curve configuration, Milestone Pass levels, user XP progress, unlocks, and claimable rewards. Gap or blank-titled levels inherit the most recent defined non-empty rank title at or below that level (`resolveLevelTitle`), staying empty (`""`) if none earlier is named instead of falling back to `"Level X"`. |
| `POST` | `/v1/levels/:levelNumber/claim` | User Bearer, `20/m` | Body: `{ rewardId }`. Atomically claims a `manual_claim` level reward (currency, XP, or Mystery Chest `drop` table grant) with idempotency key protection and finance ledger sync. |
| `GET` | `/v1/drops` | User Bearer | Enforces `feature.drops` display gate (`403 FEATURE_DISABLED` if `hidden`/`disabled`). Returns sealed/recent chests, configured drop-table prize probability previews (`tables`), active inventory items, active timed boost state, and daily/weekly open counts. |
| `POST` | `/v1/drops/:grantId/open` | User Bearer, `20/m` | Enforces `feature.drops` gate, user eligibility, daily/weekly chest limits, and treasury floor protection (`pay_full_then_pause`). Atomically marks chest `opened`, rolls CSPRNG weighted reward (supporting primary + `bonusRewards` multi-prize packs), credits P/XP/inventory items, and syncs `drop_reward_payout` finance events. |
| `POST` | `/v1/drops/inventory/:itemId/activate-boost` | User Bearer, `15/m` | Enforces `feature.drops` gate inside an atomic DB transaction; activates a stacked inventory `boost_24h` item for its configured `durationHours`. Active non-expired `boost_24h` items sum cleanly into `activeTimedBoostPct` and are clamped by `ceilings.maxTotalBoostPct`. |
| `GET` | `/v1/payouts` | User Bearer | Lists the current user's payout requests (`pending`, `approved`, `paid`, `rejected`). |
| `POST` | `/v1/payouts` | User Bearer, `10/m`, Turnstile, Maintenance Guard | Body: `{ method: "paypal" \| "bank" \| "crypto", destination, amount, turnstileToken? }`. Blocked during maintenance grace/active for non-bypass users (`503 PLATFORM_MAINTENANCE`). Enforces `feature.payouts` gate (`403 PAYOUTS_UNAVAILABLE`), validates minimums (with level payout-min discount), checks payout holds, atomically debits `payout_hold` (with automatic `payout_refund` rollback if payout row persistence fails), and queues payout. |

### 4.3 Internal Surveys & Community Surveys (User Flow)
| Method | Path | Auth / Limits | Request / Notes |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/internal-surveys` | User Bearer | Returns active eligible internal surveys filtered by platform/user targeting and prior completions (excludes `is_community = 1`). |
| `GET` | `/v1/internal-surveys/:surveyId` | User Bearer | Returns full survey definition, ordered questions, screenout/quality metadata, and resume state. |
| `POST` | `/v1/surveys/internal/:surveyId/check-step` | User Bearer, `60/m` | Body: `{ stepIndex, answers }`. Evaluates real-time screener/qualifier logic per step without final submission; supports partial screenout awards. |
| `POST` | `/v1/surveys/internal/:surveyId/submit` | User Bearer, `20/m` | Body: `{ answers, elapsedMs?, screenoutAtStep? }`. Validates quality checks & quotas, credits reward + XP (or screenout compensation), fires auto-level rewards & finance ledger entries. Allowed during `grace_period` so active submissions finish cleanly. |
| `GET` | `/v1/community-surveys` | User Bearer | Enforces `feature.community_surveys` gate (`403 FEATURE_DISABLED`). Returns active non-flagged community surveys (`is_community = 1`, excluding host's own and already completed), plus `hostQuota` (including `maxResponsesFree`, `maxResponsesBoosted`) and `handleDisplayMode`. |
| `GET` | `/v1/community-surveys/mine` | User Bearer | Enforces `feature.community_surveys` gate. Returns surveys hosted by the signed-in user with aggregated option counts and recent text responses. |
| `GET` | `/v1/community-surveys/:surveyId` | User Bearer | Enforces `feature.community_surveys` gate. Returns survey questions and cap preview for answering. |
| `POST` | `/v1/community-surveys` | User Bearer, `20/m` | Enforces `feature.community_surveys`, social eligibility (blocks `pending_review`/`blocked`), `minHostLevel`, atomic weekly free host quota, configurable question caps (`maxQuestionsFree` / `maxQuestionsBoosted`) and reply caps (`maxResponsesFree` / `maxResponsesBoosted`, `0` = unlimited), blocked-word + external-URL filters, and optional paid P boost (`community_survey_boost` with automatic refund rollback if persistence fails). |
| `POST` | `/v1/community-surveys/:surveyId/submit` | User Bearer, `30/m` | Enforces `feature.community_surveys`, participant eligibility, non-self check, atomic completion + conditional `completions_count` quota enforcement in one transaction, daily/weekly/host XP caps, cooldowns, and silent vs visible cap notices. |
| `POST` | `/v1/community-surveys/:surveyId/flag` | User Bearer, `20/m` | Enforces `feature.community_surveys` and participant eligibility (prevents blocked/`pending_review` report brigading). Rejects already-hidden/removed or own surveys; auto-flags/hides surveys when open reports reach `autoHideFlagThreshold`. |
| `DELETE` | `/v1/community-surveys/:surveyId` | User Bearer | Enforces `feature.community_surveys`. Archives the signed-in host's own Community Survey (`is_active = 0`). |

### 4.3b Group Drops, Public Profiles & Badges (User Flow)
| Method | Path | Auth / Limits | Request / Notes |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/group-drops` | User Bearer | Enforces `feature.group_drops` gate (`403 FEATURE_DISABLED`). Returns active Group Drop cycle, live/cooldown status, `pausedBelowFloor`, user contributions (`userContributionsInCycle`, `userQualified`), and recent cycles. |
| `GET` | `/v1/profiles/:username` | User Bearer, `60/m` | Case-insensitive lookup returning public profile details (`username`, `level`, `rankTitle`, `memberSince`, `bio`, `featuredBadgeKey`, `topPercentileLabel`, clean stats, earned badges) or `404 PROFILE_NOT_FOUND` if private/disabled. |
| `POST` | `/v1/profiles/:username/report` | User Bearer, `10/m` | Body: `{ reason, details? }`. Submits a profile moderation report (`spam`, `harassment`, `inappropriate`, `impersonation`, `other`). |
| `GET` | `/v1/me/badges` | User Bearer | Returns the signed-in user's full active badge catalog (`earned`, `awardedAt`, `progressCurrent`, `progressTarget`) across dynamic & grant-based badges. |
| `PATCH` | `/v1/me/profile-settings` | User Bearer, `20/m` | Body: `{ publicProfileEnabled?, bio?, featuredBadgeKey? }`. Validates bio against blocked-word filter and verifies featured badge ownership; returns updated settings and refreshed `user` profile. |

### 4.4 Challenge Arena (User Hub & Server-Authoritative Gameplay)
| Method | Path | Auth / Limits | Request / Notes |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/arena/overview` | User Bearer | Finalizes any expired `playing` entries first; returns `pPerGbp`, games, modes (including `modeFormat` and `targetScore`), tiers, joinable tournaments, user entries, legal docs, pending consents, and enriched `stats` (`matchesEntered`, `totalPrizesWonP`, `activeHeldEntriesP`, `winRatePct`, `totalXpWon`, `totalEntryFeesP`, `netP`, `bestScore`, `moveAccuracyPct`). |
| `GET` | `/v1/arena/hall-of-fame` | User Bearer | Returns top-50 Arena Hall of Fame (`currencySymbol`, `entries`, `userRank`) ordered by `total_prizes_won_p DESC, total_xp_won DESC, wins DESC, best_score DESC`. Each entry includes `rank`, `userId`, `username`, `level`, `matchesPlayed`, `wins`, `winRatePct`, `totalPrizesWonP`, `totalXpWon`, `bestScore`, `bestMultiplier`, and `isUser`. |
| `POST` | `/v1/arena/legal-accept` | User Bearer, `20/m` | Body: `{ docIds: string[] }`. Records versioned acceptance timestamps for Arena terms & game rules. |
| `GET` | `/v1/arena/tournaments/:tournamentId/terms` | User Bearer | Returns ASA CAP Code `significantTerms` (itemized fee split, fixed P/XP prizes, milestones, refund policy, tie-breakers, `modeFormat`, `targetScore`, consent status) for a specific room. |
| `GET` | `/v1/arena/tiers/:tierId/terms` | User Bearer | Same `significantTerms` preview for an entry tier (used when `autoSpawnEnabled` creates rooms on entry). |
| `POST` | `/v1/arena/tournaments/:tournamentId/enter` | User Bearer, `20/m`, Maintenance Guard | Body: `{ acceptedDocIds?: string[], idempotencyKey? }`. Blocked during maintenance grace/active for non-bypass users (`503 PLATFORM_MAINTENANCE`). Validates governance pause, legal consent, daily/bracket caps, and balance; atomically holds fee in `arena_held` and creates entry. |
| `POST` | `/v1/arena/tiers/:tierId/enter` | User Bearer, `20/m`, Maintenance Guard | Body: `{ acceptedDocIds?: string[], idempotencyKey? }`. Blocked during maintenance grace/active for non-bypass users (`503 PLATFORM_MAINTENANCE`). Joins an existing eligible room or auto-spawns a fresh room for the tier. |
| `POST` | `/v1/arena/entries/:entryId/start` | User Bearer, `30/m` | Body: `{ clientEngineVersion? }`. Transitions entry `held -> playing`, verifies engine version parity, and issues deterministic seed, board config, server start/deadline timestamps, `modeFormat`, and `targetScore`. During maintenance `grace_period`, **unstarted (`held`)** entries are blocked (`503 PLATFORM_MAINTENANCE`) while already-`playing` entries can resume and finish. |
| `POST` | `/v1/arena/entries/:entryId/checkpoint` | User Bearer, `120/m` | Body: `{ moves, clientEngineVersion? }`. Persists move log checkpoints during active play so disconnects/expired rooms retain achieved score. Allowed during `grace_period`. |
| `POST` | `/v1/arena/entries/:entryId/submit` | User Bearer, `40/m` | Body: `{ moves?, clientReportedScore?, finishReason?: "completed" \| "leave_early" \| "disconnect" \| "timeout", clientEngineVersion? }`. Re-simulates moves deterministically on server, runs anti-cheat/interval checks, auto-settles immediately when `earlyCapBehavior === "settle_immediately"` or `solo_pve_ladder` (checking `targetScore`), awards independent `prizeAwardedP` and `xpAwarded`, and returns `{ entry, replay, leaderboard, tournamentSettled }`. Allowed during `grace_period`. |
| `GET` | `/v1/arena/tournaments/:tournamentId/leaderboard` | User Bearer | Returns `{ leaderboard, tournament }`. `leaderboard` contains ranked entries (`rank`, `entryId`, `userId`, `username`, `attemptNumber`, `status`, `score`, `peakMultiplier`, `elapsedMs`, `prizeAwardedP`, `xpAwarded`, `isCurrentUser`, `submittedAt`). `tournament` (`ArenaLeaderboardRoomMeta`) provides `{ id, status, modeFormat?, registrationClosesAt, submissionDeadlineAt, countdownStartsAt, settledAt }` to drive the live room-expiration countdown pill in the Leaderboard modal header. |

### 4.5 Temporary Alpha Feedback (User Flow)
| Method | Path | Auth / Limits | Request / Notes |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/alpha-feedback` | User Bearer | Returns the current `ALPHA_FEEDBACK_FORM` definition (`77` full-wording questions: `35` required, `42` optional across 9 areas, including **Arena — Entry Pop-up** and **Overall App**) and whether the signed-in user has already submitted their one-time closed-Alpha response. Unsubmitted drafts auto-save per user in browser `localStorage` (`ss_alpha_feedback_draft_<userId>`). |
| `POST` | `/v1/alpha-feedback` | User Bearer, `10/m` | Body: `{ answers, appVersion? }`. Validates and stores a single one-time feedback submission per user (`201`, `{ submitted: true, ... }`); the UI checks required fields across all areas and jumps to the first missing question before sending. |

---

## 5. SocialSurveys (`ss`) Specific Routes (`platformSSRouter`)

Guarded by `requirePlatformContext` + `requireSS` (`platformId === "ss"`):

| Method | Path | Auth / Limits | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/surveys` | User Bearer | **Disabled (legacy simulated catalog):** Always returns `[]`. |
| `POST` | `/v1/surveys/:surveyId/complete` | User Bearer | **Disabled:** Always returns `410 SIMULATED_SURVEYS_DISABLED`. |
| `GET` | `/v1/perks` | User Bearer | Returns active, unclaimed, eligible gifts, polls, missions, and daily/streak perks with user progress/claim status (including `dropTableKey` and `dropCount` `0–5` chest previews). Level-locked perks (`user.level < eligibilityRules.minLevel`, i.e. `!meetsEligibility`) are filtered out server-side and hidden until the required level is achieved. Supports cross-loop Survey ↔ Arena criteria (`total_earned`, `surveys_completed`, `survey_screenouts`, `perks_claimed`, `referrals_count`, `membership_days`, `user_level`, `chat_messages`, `profile_completeness`, plus 12 Arena metrics: `arena_matches_played`, `arena_matches_settled`, `arena_unique_formats`, `arena_wins`, `arena_podium_finishes`, `arena_prizes_won_p`, `arena_xp_won`, `arena_best_score`, `arena_peak_multiplier`, `arena_max_chain`, `arena_tiles_cleared`, `arena_move_accuracy_pct`) with `since_perk_start` / `lifetime` scopes and optional `requireCleanReplay` Fair Play Lock. Arena-linked missions also appear in the Arena tab's collapsible **Arena Challenges** card when both `section.arena` and `section.incentives` are enabled. |
| `POST` | `/v1/perks/:perkId/claim` | User Bearer, `25/m` | Body: `{ optionValue? }`. Claims a perk or records a poll vote (no Turnstile required), crediting currency + XP, granting `0–5` configured Mystery Chests (`grantedDropsCount`, `dropTableKey` via `perk_claim`), and recording finance pool deltas (exclusively from the `perks` pot). |
| `GET` | `/v1/leaderboard` | User Bearer | Enforces `feature.leaderboard` display gate (`403 FEATURE_DISABLED` if `hidden`/`disabled`). Returns SocialSurveys net-clean user XP/earnings leaderboard (`?period=daily\|weekly\|monthly\|all`), dynamic podium brackets/rewards (including `prizePreview` `dropTableKey` & `dropCount`, and `previousWinners` `awardedDropCount`), and current user rank (excludes Community Survey XP and blocked/`pending_review` accounts per config). |
| `GET` | `/v1/chat` | User Bearer | Returns the last `50` non-deleted messages from the `global` chat room (oldest → newest). |
| `POST` | `/v1/chat` | User Bearer, `20/m` | Body: `{ body }` (`1–280` chars, room hardcoded to `global`). Enforces `feature.chat` display gate (`403 FEATURE_DISABLED`), blocked-word moderation filter (`400 MESSAGE_BLOCKED`), rate limit, and posts sanitized message. |
| `GET` | `/v1/callbacks/cpx` | CPX HMAC (`hash` / `secure_hash`) | Public S2S callback (exempt from active maintenance blocking) for CPX Research completions (`status=1` → `third_party_revenue`), screenouts (`type`/`event`/`status=screenout`, `status=3`, or `is_screenout=1` → `third_party_screenout`, supporting user credit, platform-only receivable, split, or zero-value log), and chargeback reversals (`status=2` → `third_party_reversal` + `survey_reversal`, capped at available balance with shortfall absorbed from `reserve`). Awards configurable flat XP via 4-tier Master → Provider inheritance (`global master` → `global provider override` → `platform master override` → `platform provider override`). Resolves platform share from explicit platform/gross params, `amount_usd` × `CPX_USD_TO_LOCAL_RATE`, or equal 50/50 fallback; verifies `CPX_POSTBACK_SECRET` MD5 signature before deduplication. |

### 5.1 Friends, Two-Way Streaks, Friend Vaults & Nudges (`platformSSRouter`)
| Method | Path | Auth / Limits | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/friends` | User Bearer | Lists accepted friends, incoming/outgoing requests, blocked pairs, and active friend invite link (`inviteLink`). |
| `GET` | `/v1/friends/invite/:code` | User Bearer | Previews an active friend invite link (`inviterUsername`, `expiresAt`, remaining uses). |
| `POST` | `/v1/friends/invite-link` | User Bearer | Creates or rotates the signed-in user's reusable friend invite link. |
| `POST` | `/v1/friends/request` | User Bearer | Body: `{ username? \| inviteCode? }`. Sends a friend request (or auto-connects via invite code), enforcing daily caps, active friend limits, and decline cooldowns. |
| `POST` | `/v1/friends/:id/accept` | User Bearer | Accepts an incoming pending friend request. |
| `POST` | `/v1/friends/:id/decline` | User Bearer | Declines an incoming friend request and applies `declineCooldownHours`. |
| `DELETE` | `/v1/friends/:id` | User Bearer | Removes an accepted friendship or cancels an outgoing request. |
| `POST` | `/v1/friends/:id/block` | User Bearer | Blocks a friend/user pair and prevents further invites or requests. |
| `DELETE` | `/v1/friends/:id/block` | User Bearer | Unblocks a previously blocked pair. |
| `GET` | `/v1/friends/streaks` | User Bearer | Runs a 60s-throttled lazy auto-settlement check if due, then returns weekly two-way referral streak progress, multiplier tiers, and settlement history. |
| `GET` | `/v1/friend-vaults` | User Bearer | Runs a 60s-throttled lazy auto-settlement check if due, then returns active/archived Friend Vaults, member progress, invite status, and membership caps. |
| `POST` | `/v1/friend-vaults` | User Bearer | Body: `{ name }`. Creates a new Friend Vault up to `friendVaults.maxActiveVaultsPerOwner` and `friendVaults.maxTotalVaultMemberships`. |
| `POST` | `/v1/friend-vaults/:id/invite` | User Bearer | Body: `{ friendUserId }`. Invites an accepted friend into the vault. |
| `POST` | `/v1/friend-vaults/:id/accept` | User Bearer | Accepts a Friend Vault invite, enforcing `maxMembers`, `maxTotalVaultMemberships`, and pair overlap policy (`allowMultipleVaultsTogether` / `maxSharedVaultsPerPair`). |
| `POST` | `/v1/friend-vaults/:id/leave` | User Bearer | Leaves an active Friend Vault (owners archiving/dissolving trigger confirmation in UI). |
| `DELETE` | `/v1/friend-vaults/:id/members/:userId` | User Bearer | Vault owner removes a member from the vault. |
| `GET` | `/v1/friend-vaults/:id/history` | User Bearer | Returns weekly `friend_vault_settlements` and member disbursement breakdown for the vault. |
| `GET` | `/v1/nudges` | User Bearer | Evaluates and returns active in-app streak/vault nudges (`maxVisiblePerSession`), respecting user snooze/dismiss state and opt-in preference. |
| `POST` | `/v1/nudges/state` | User Bearer | Body: `{ nudgeKey, windowStartIso, action: "dismiss" \| "snooze", snoozeHours? }`. Records user dismissal or timed snooze. |
| `PATCH` | `/v1/nudges/preferences` | User Bearer | Body: `{ nudgesEnabled }`. Toggles per-user friend nudge visibility. |

---

## 6. Core Admin & Studio APIs (`/v1/admin/*` — `coreAdminRouter`)

Requires Staff Bearer JWT (`requireStaffAuth`) with RBAC roles (`super_admin`, `platform_admin`, `maintainer`, `support`) and assigned-platform enforcement. Admin routes are never blocked by platform maintenance mode.

### 6.1 Platforms, Security, Moderation, Gateway Keys & Configs
*(In Admin Console, Maintenance Mode, Access Gates, Emergency Killswitch, and Blocked Words Filter live under the **Moderation** page; HMAC Gateway Policy, Rate Limit, Turnstile, Environment Profile, and API Keys live under **Gateway & API Keys**.)*

| Method | Path | Min Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/admin/platforms` | Any Staff | Lists assigned platforms with active key counts, access flags (`allowRegistration`, `allowLogin`, `sessionsRevokedAt`), onboarding flags, and maintenance summary (`maintenancePhase`, `maintenanceEnabled`, `maintenanceMessage`, `maintenanceGraceMinutes`, `maintenanceGraceEndsAt`, `maintenanceActiveAt`). |
| `POST` | `/v1/admin/platforms` | `super_admin` | Registers a new platform tenant and initializes treasury, level config, and Arena defaults. |
| `PATCH` | `/v1/admin/platforms/:platformId/security` | `super_admin` | Updates `{ accessMode?, requireTurnstile?, rateLimitRpm?, allowRegistration?, allowLogin? }`. Enforces at least one active key before enabling `strict_gateway`. |
| `GET` | `/v1/admin/platforms/:platformId/maintenance` | Any Staff | Returns full maintenance state (`enabled`, `phase`, `message`, `graceMinutes`, `graceEndsAt`, `activeAt`, `serverNow`) and resolved `bypassUsers`. |
| `PATCH` | `/v1/admin/platforms/:platformId/maintenance` | `super_admin` | Body: `{ enabled?, activateNow?, graceMinutes? (0–60), message?, addBypassUserId?, removeBypassUserId?, bypassUserIds? }`. Enabling starts the grace countdown (`0` = instant active). Turning off is instant and shifts unsettled Arena room deadlines by exact active downtime, returning `shiftedRoomsCount` & `downtimeSeconds`. |
| `POST` | `/v1/admin/platforms/:platformId/revoke-sessions` | `super_admin` | Emergency session killswitch: updates `sessions_revoked_at` and revokes all active `user_sessions` refresh tokens for the platform. Returns `{ platformId, sessionsRevokedAt, revokedSessionCount, message }`. |
| `GET` | `/v1/admin/moderation/blocked-words` | Any Staff | Lists global blocked terms (`?search=&category=`) and supported `categories`. |
| `POST` | `/v1/admin/moderation/blocked-words` | `super_admin` | Adds single or bulk terms (`{ term? \| terms?, category?, matchMode? }`, max `200` per request). Returns `{ added, skippedDuplicates }`. |
| `PATCH` | `/v1/admin/moderation/blocked-words/:id` | `super_admin` | Updates `{ term?, category?, matchMode?, isActive? }` on a blocked term. |
| `DELETE` | `/v1/admin/moderation/blocked-words/:id` | `super_admin` | Removes a term from the blocked-words list. |
| `POST` | `/v1/admin/moderation/test-text` | Any Staff | Body: `{ text }`. Tests input against active blocked-word rules (including underscore-stripping and leetspeak) and returns `{ blocked, match? }`. |
| `GET` | `/v1/admin/platforms/:platformId/api-keys` | `super_admin` | Lists platform gateway API keys (prefix, label, status, expiry, last used). |
| `POST` | `/v1/admin/platforms/:platformId/api-keys` | `super_admin` | Generates a new HMAC gateway secret (`sk_live_...` shown once in response) encrypted at rest. |
| `DELETE` | `/v1/admin/platforms/:platformId/api-keys/:keyId` | `super_admin` | Revokes a platform gateway API key. |
| `GET` | `/v1/admin/platforms/:platformId/external-keys` | `super_admin`, `platform_admin` | Lists static external integration tokens (prefix, label, permission scope: `read_only` or `read_write`, status, last used, expiry). |
| `POST` | `/v1/admin/platforms/:platformId/external-keys` | `super_admin` | Generates a new static external API key (`ext_<platformId>_...` returned once in response) with `read_only` or `read_write` scope for AI/bots (Pilot, Discord). |
| `DELETE` | `/v1/admin/platforms/:platformId/external-keys/:keyId` | `super_admin` | Revokes an external integration API key. |
| `GET` | `/v1/admin/configs/global` | Any Staff | Returns global default `features` and `rates`. |
| `PUT` | `/v1/admin/configs/global` | `super_admin` | Updates global default `features` and/or `rates`. |
| `GET` | `/v1/admin/configs/:platformId` | Any Staff | Returns global defaults, platform overrides, and resolved config for the tenant. |
| `PUT` | `/v1/admin/configs/:platformId` | `maintainer`+ | Sets platform-specific `features` and/or `rates` overrides. |
| `DELETE` | `/v1/admin/configs/:platformId/:key` | `maintainer`+ | Resets a platform config key back to Global Sync. |

### 6.2 Users, Risk/Fraud Telemetry, Perks, Levels, Surveys, Onboarding & Payouts
| Method | Path | Min Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/admin/:platformId/users` | Any Staff | Case-insensitive PostgreSQL-safe search/list (`?q=`) returning users with balance, level, override flags, and risk summary (max `100`). |
| `GET` | `/v1/admin/:platformId/users/:userId` | Any Staff | Returns user detail, resolved config, security events, risk signals, and recent ledger entries. |
| `PATCH` | `/v1/admin/:platformId/users/:userId/risk` | `maintainer`+ | Applies staff risk actions (`clear_hold`, `watchlist`, `block`, `unblock`, `payout_hold`, `resolve_signals`). |
| `PUT` | `/v1/admin/:platformId/users/:userId/overrides` | `maintainer`+ | Saves per-user feature/display/rate overrides. |
| `DELETE` | `/v1/admin/:platformId/users/:userId/overrides/:key` | `maintainer`+ | Removes a user override key. |
| `POST` | `/v1/admin/:platformId/users/:userId/ledger-adjust` | `platform_admin`+ | Credits or debits user balance/XP manually with audit log and finance pool sync (`reserve` ↔ `users`). |
| `POST` | `/v1/admin/:platformId/users/:userId/reset-password` | `super_admin` | Resets a user password and revokes active user refresh sessions. |
| `PATCH` | `/v1/admin/:platformId/users/:userId/public-profile` | `maintainer`+ | Moderates/updates a user's public profile (`publicProfileEnabled`, `bio`, `featuredBadgeKey`) and manages user badge overrides (`grantBadgeKeys`, `revokeBadgeKeys`, `suppressBadgeKeys`, `unsuppressBadgeKeys`, `reason`). |
| `GET` | `/v1/admin/:platformId/profile-reports` | Any Staff | Lists user profile reports (`?status=open\|dismissed\|actioned`). |
| `POST` | `/v1/admin/:platformId/profile-reports/:reportId/resolve` | `maintainer`+ | Resolves a profile report (`action`, `note`). |
| `GET` / `POST` / `PATCH` / `DELETE` | `/v1/admin/:platformId/badges(/:badgeKey)` | Any Staff (`GET`) / `maintainer`+ (`POST`/`PATCH`) / `platform_admin`+ (`DELETE`) | Full catalog CRUD for built-in and custom badges (`tier`, `title`, `description`, `sourceType`, `target`, `rules`, `isActive`, `sortOrder`). |
| `GET` / `POST` / `PATCH` / `DELETE` | `/v1/admin/:platformId/perks(/:perkId)` | Any Staff (`GET`) / `maintainer`+ | Full CRUD for perks, gifts, polls, and cross-loop missions. Supports optional Mystery Chest rewards (`dropTableKey`, `dropCount` `0–5`). Criteria accept `survey_screenouts` and the 12 Arena / Tile-Clearing Blitz metrics (decimal targets down to `0.1` allowed for `arena_peak_multiplier`) plus `requireCleanReplay?: boolean` (Fair Play Lock: always excludes `refunded`, `held_for_staff`, and `staff_voided`; when `true`, also excludes `score_mismatch` or non-empty `anti_cheat_flags_json` unless `staff_approved`). Rewards pay exclusively from the `perks` pot. |
| `GET` / `PUT` | `/v1/admin/:platformId/levels` | Any Staff (`GET`) / `maintainer`+ | Reads or saves XP curve parameters and level definitions (rewards, unlocks, rate bonuses). Blank rank titles are saved as `""` and inherit the previous defined title until overridden (no `"Level X"` / `"Tier X"` auto-fill). Admin UI displays internal reward type `"currency"` as **Reward Points (P)**. |
| `GET` | `/v1/admin/:platformId/payouts` | Any Staff | Lists platform payout queue filtered by status. |
| `PATCH` | `/v1/admin/:platformId/payouts/:payoutId` | `platform_admin`+ | Transitions payout (`approve`, `pay`, `reject`); `reject` automatically refunds held amount back to user wallet. |
| `GET` / `POST` / `PATCH` / `DELETE` | `/v1/admin/:platformId/surveys(/:surveyId)` | Any Staff (`GET`) / `maintainer`+ | **Disabled (legacy simulated catalog):** `GET` returns `[]`; `POST`/`PATCH`/`DELETE` return `410 SIMULATED_SURVEYS_DISABLED`. |
| `GET` / `POST` / `PATCH` / `DELETE` | `/v1/admin/:platformId/internal-surveys(/:surveyId)` | Any Staff (`GET`) / `maintainer`+ | Full CRUD for Internal Survey Studio; includes `GET .../responses` and `POST .../seed-samples` (`super_admin`). |
| `GET` | `/v1/admin/:platformId/onboarding` | Any Staff | Returns `{ onboardingEnabled, onboardingSurveyId, onboardingFundingSource, onboardingSurvey }` for the platform. |
| `PATCH` | `/v1/admin/:platformId/onboarding` | `maintainer`+ | Updates mandatory onboarding survey configuration (`onboardingEnabled`, `onboardingSurveyId`, `onboardingFundingSource`: `perks_pool \| surveys_pool \| reserve_pool \| master_balance`). |
| `POST` | `/v1/admin/:platformId/onboarding/seed-default` | `maintainer`+ | Seeds a default onboarding survey and enables mandatory onboarding for the platform. |

### 6.3 Finance, Analytics & Audit Logs
| Method | Path | Min Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/admin/:platformId/finance` | Any Staff | Returns 10-pool treasury balances (`reserve`, `users`, `cashout`, `arena_held`, `third_party`, `surveys`, `booster`, `perks`, `arena`, `referrals`), point valuation rates (`pPerGbp`, `pPerEur`, `pPerUsd`), liability warnings, and filterable financial ledger (including `leaderboard_prize_payout`, `drop_reward_payout`, `community_survey_boost`). |
| `POST` | `/v1/admin/:platformId/finance/adjust` | `platform_admin`+ | Records capital deposit, operational expense, or master treasury adjustment. |
| `POST` | `/v1/admin/:platformId/finance/transfer` | `platform_admin`+ | Reallocates funds between allocatable treasury pools. |
| `POST` | `/v1/admin/:platformId/finance/settle-3p` | `platform_admin`+ | Settles pending third-party survey revenue (`third_party` → `reserve`). |
| `PUT` | `/v1/admin/:platformId/finance/thresholds` | `platform_admin`+ | Configures global treasury low-balance alert thresholds and warning basis. |
| `PUT` / `DELETE` | `/v1/admin/:platformId/finance/thresholds/pools/:pool` | `platform_admin`+ | Configures or deletes per-pool balance alert thresholds. |
| `PUT` | `/v1/admin/:platformId/finance/rates` | `platform_admin`+ | Updates point valuation rates (`{ pPerGbp, pPerEur, pPerUsd }`, each `0.01` to `1,000,000`), records audit action `finance.rates.update`, and returns updated finance snapshot. UI fiat displays continue showing `£` using `pPerGbp`. |
| `GET` | `/v1/admin/analytics/global` | `super_admin` | Optional `?range=7d\|30d\|90d\|all` (alias `days`). Cross-platform executive KPI, survey funnel, `communitySurveys` summary (`hostedTotal`, `hostedFree`, `hostedBoosted`, `activeCount`, `flaggedCount`, `hiddenOrRemovedCount`, `completionsInRange`, `boostSpendPInRange`), retention, `pPerGbp`, platform comparison rows, `dailySeries`, and `arena` (`ArenaAnalyticsSlot` including `byFormat`, `tileBlitz`, `dailySeries`, `rakeCollectedP`, `subsidyUsedP`, `netMarginP`, `avgFillRatePct`, `refundRatePct`, `heldReplaysCount`, `flaggedReplayCount`, `flaggedReplayRatePct`, `scoreMismatchCount`). |
| `GET` | `/v1/admin/:platformId/analytics` | Any Staff | Optional `?range=7d\|30d\|90d\|all` (alias `days`). Platform-scoped analytics snapshot including `pPerGbp`, survey funnel, `communitySurveys` summary, treasury health, `topSurveys`, `dailySeries`, and full `arena` (`ArenaAnalyticsSlot` with economics, fair-play replay metrics, `byFormat`, `tileBlitz`, and `dailySeries`). |
| `GET` | `/v1/admin/audit-logs` | `platform_admin`+ | Filterable immutable audit log across staff/system mutations. |

### 6.4 Arena Studio Administration (`/v1/admin/:platformId/arena*`)
| Method | Path | Min Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/admin/:platformId/arena` | Any Staff | Full `AdminArenaStudioSnapshot`: governance, games, modes, tiers (with underwrite liability checks), tournaments, flagged/recent replays, legal docs, and arena pool balance. |
| `PATCH` | `/v1/admin/:platformId/arena/governance` | `maintainer`+ | Updates anti-cheat interval, auto-hold, sweep worker settings, and global kill-switch (`globalKillSwitchPaused`, optional `refundUnstartedLobbies`). |
| `POST` | `/v1/admin/:platformId/arena/sweep-expired` | `maintainer`+ | Manually triggers `sweepExpiredArenaTournaments` to settle, cancel/refund under-minimum rooms, or finalize expired playing entries. |
| `PATCH` | `/v1/admin/:platformId/arena/games/:gameId` | `maintainer`+ | Updates game title, description, default rules, `engineReady`, `engineVersion`, or per-game `killSwitchPaused`. |
| `POST` | `/v1/admin/:platformId/arena/modes` | `maintainer`+ | Creates/updates a mode (`solo_pve_ladder`, `duel_1v1_async`, `duel_1v1_live`, `lobby_fixed`, `lobby_flexible`, `async_leaderboard`, `live_elimination`). Server clamps `solo_pve_ladder` to `1–1`, `duel_1v1_*` to `2–2`, rejects live formats on async-only engines, and supports `ruleOverrides.targetScore`. |
| `DELETE` | `/v1/admin/:platformId/arena/modes/:modeId` | `maintainer`+ | Deletes an unused/safe mode variant. |
| `POST` | `/v1/admin/:platformId/arena/tiers` | `maintainer`+ | Creates/updates an entry tier with itemized fee split, fixed `basePayouts` & `milestoneTables` (each rank supports independent `prizeP` and optional `prizeXp` so ranks can award P, XP, or both), `bounties`, and `allowArenaSubsidy` float check. |
| `DELETE` | `/v1/admin/:platformId/arena/tiers/:tierId` | `maintainer`+ | Deletes an entry tier. |
| `POST` | `/v1/admin/:platformId/arena/tournaments` | `maintainer`+ | Manually opens a new tournament room for a `tierId`, locking an immutable rule/payout/terms snapshot. |
| `POST` | `/v1/admin/:platformId/arena/tournaments/:tournamentId/cancel-refund` | `platform_admin`+ | Cancels a room and refunds 100% of `held` entry fees + platform fees. |
| `POST` | `/v1/admin/:platformId/arena/tournaments/:tournamentId/force-settle` | `platform_admin`+ | Manually forces settlement (respecting `solo_pve_ladder` `targetScore` or optional `payoutsOverride`). |
| `POST` | `/v1/admin/:platformId/arena/replays/:replayId/review` | `maintainer`+ | Reviews flagged replay (`decision: "approve" \| "void"`), updating entry status and optionally triggering auto-settlement. |
| `POST` | `/v1/admin/:platformId/arena/legal-docs` | `platform_admin`+ | Publishes new versioned `master_terms`, `game_rules`, `eula`, or `privacy_policy`. |

### 6.5 Third-Party Surveys Studio (`3P`)
| Method | Path | Min Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/admin/3p-surveys/overview?scope=global\|:platformId` | Any Staff (platform-scoped) | Returns master `feature.3p_surveys` gate, Master 3P XP baseline, all registered providers (`cpx`, `bitlabs`, `inbrain`, `pollfish`) with resolved gates, Master-to-Provider XP inheritance, read-only secret/rate readiness booleans, callback URL template, and event counts. |
| `PUT` | `/v1/admin/3p-surveys/config` | `maintainer`+ (`super_admin` for `global`) | Updates master gate, master XP baseline, and/or per-provider gates & XP overrides (`null` resets to inherited Global/Master value). Writes immutable audit logs (`3p_surveys.config.update`). |
| `GET` | `/v1/admin/3p-surveys/postbacks` | Any Staff (platform-scoped) | Filterable, paginated postback event log (`?platformId&provider&status&search&limit`, max `100`). Redacts sensitive query params (`hash`, `secure_hash`, `secret`, `token`, `signature`, keys). |

### 6.6 Temporary Alpha Feedback Administration
| Method | Path | Min Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/admin/:platformId/alpha-feedback` | Any Staff (platform-scoped) | Lists submitted closed-Alpha feedback entries and form metadata for review/export. |
| `DELETE` | `/v1/admin/:platformId/alpha-feedback/:submissionId` | `super_admin` | Deletes a submitted Alpha feedback entry and records audit action `alpha_feedback.delete`. |

### 6.7 Social Economy: Leaderboards, Drops, Group Drops, Friends, Badges & Settlement
| Method | Path | Min Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/admin/:platformId/leaderboards/settlements` | Any Staff | Lists settled leaderboard windows and per-rank podium prize disbursements (`leaderboard_window_settlements`, `leaderboard_podium_awards` including `dropTableKey` & `awardedDropCount`). |
| `POST` | `/v1/admin/:platformId/leaderboards/settle` | `platform_admin`+ | Settles a closed `daily`, `weekly`, or `monthly` leaderboard window, honoring net-clean metrics, social ceilings, `podiumTopK`, custom rank brackets (including `dropTableKey` & `dropCount` `0–5` per bracket), and automatic Mystery Chest awards (`leaderboard_podium`). |
| `GET` | `/v1/admin/:platformId/drops/audit` | Any Staff | Returns `drop_audit_log` CSPRNG roll audits, weight snapshots, cap reasons, and treasury headroom telemetry. |
| `POST` | `/v1/admin/:platformId/drops/grant` | `platform_admin`+ | Manually grants 1–10 Mystery Chests from a configured `tableKey` to a user (`drops.manual_grant`). |
| `GET` | `/v1/admin/:platformId/community-surveys` | Any Staff | Lists Community Surveys (`?status=active\|flagged\|hidden\|removed`) with host risk summary and reporter flags. |
| `POST` | `/v1/admin/:platformId/community-surveys/:surveyId/moderate` | `platform_admin`+ | Moderates a Community Survey (`action: "approve" \| "restore" \| "hide" \| "remove"`, optional `note`) and resolves open user flags. |
| `GET` | `/v1/admin/:platformId/group-drops` | Any Staff | Returns Group Drops active cycle state, contributor counts, booster pool headroom, and recent cycle history. |
| `POST` | `/v1/admin/:platformId/group-drops/reset` | `platform_admin`+ | Archives/closes the current Group Drop cycle and opens a fresh cycle cleanly. |
| `GET` | `/v1/admin/:platformId/friends/overview` | Any Staff | Returns accepted friendships, pending/blocked counts, active vaults, invite links, and streak/vault settlement payout totals. |
| `GET` | `/v1/admin/:platformId/friends/settlements` | Any Staff | Lists recent `friend_streak_settlements` and `friend_vault_settlements` (`?limit=10..100`). |
| `POST` | `/v1/admin/:platformId/friends/settle` | `platform_admin`+ | Body: `{ scope?: "streaks" \| "vaults" \| "both", dryRun?: boolean }`. Manually runs or previews (`dryRun: true`) weekly Friend Streak and/or Friend Vault window settlement. |

#### `SocialEconomyConfig` Reference (`configs.social`)
Stored globally and overridable per platform via `PUT /v1/admin/configs/global` and `PUT /v1/admin/configs/:platformId`:
- **`cadences`**: `timezone` (IANA), daily reset (`dailyResetHour`, `dailyResetMinute`), weekly reset (`weeklyResetDayOfWeek`, `weeklyResetHour`, `weeklyResetMinute`), monthly reset (`monthlyResetDayOfMonth`, `monthlyResetHour`, `monthlyResetMinute`), `friendStreakSettlement*` (`DayOfWeek`, `Hour`, `Minute`), `friendVaultSettlement*` (`DayOfWeek`, `Hour`, `Minute`).
- **`ceilings`**: `maxTotalBoostPct`, `maxReferralBonusPct`, `maxWeeklyPairBonusP`, `maxDailyUserSocialBonusP`, `maxWeeklyUserSocialBonusP`, `minPoolFloorsP` (`{ perks, booster, referrals, reserve }`).
- **`cleanSurveys`**: `excludeAdminAdjust`, `excludeCommunitySurveys`, `excludeScreenouts`, `excludeFailedQuality`, `subtractReversals`, `deductReversalsInCurrentWindow`, `allowNegativeWindowScore`, `hideNegativeFromPublicLeaderboard`, `includeReferralBonusInLeaderboard`, `includeLevelRewardsInLeaderboard`, `includePerkCreditsInLeaderboard`, `minCleanSurveySeconds`.
- **`communitySurveys`**: `freeXp`, `paidBoostedXp`, `dailyXpCap`, `weeklyXpCap`, `dailyCompletionXpCap`, `cooldownMinutes`, `maxRewardedPerHostPerDay`, `maxRewardedPerHostTotal`, `allowSubmitWhenCapped`, `silentCapEnforcement`, `excludeFromLeaderboards`, `excludeFromGroupDrops`, `freeHostQuotaPerWeek`, `paidHostMinSpendP`, `blockExternalUrls`, `minHostLevel`, `boostRevenuePool`, `autoHideFlagThreshold`, `maxQuestionsFree`, `maxQuestionsBoosted`, `maxResponsesFree`, `maxResponsesBoosted`.
- **`activityFeed`**: `enabled`, `minPayoutEventP`, `minArenaWinStreak`, `minCleanSurveyMilestone`, `delaySeconds`, `maxItems`, `handleDisplayMode` (`masked \| public_username`), `emptyStateMode` (`hide \| prompt`), `includeSoloInArenaStreak`, `includePodiumWins`, `includeGroupDrops`, `includeFriendVaults`.
- **`eligibility`**: `disqualifyBlocked`, `disqualifyPendingReview`, `disqualifyWatchlist`, `disqualifyApprovedHold`.
- **`leaderboard`**: `defaultPeriod`, `fundingPool`, `autoSettlePodiumPrizes`, `maxEntries`, `allTimeEnabled`, `periods` (`daily`, `weekly`, `monthly` brackets with `prizeP`, `prizeXp`, `dropTableKey`, `dropCount`, `badgeKey`).
- **`drops`**: `enabled`, `fundingPool`, `floorFallbackMode`, `fallbackXp`, `maxDropsPerUserPerDay`, `maxDropsPerUserPerWeek`, `emitToActivityFeed`, `minFeedPayoutP`, `entries`, `tables`.
- **`groupDrops`**: `enabled`, `targetCleanSurveys`, `boostPct`, `boostDurationHours`, `eligibleMode` (`contributors_only \| all_eligible`), `minUserContributions`, `bonusChestTableKey`, `bonusChestCount`, `cooldownHoursAfterBoost`.
- **`friends`**: `enabled`, `maxActiveFriends`, `maxPendingOutgoing`, `inviteLinkEnabled`, `inviteLinkDefaultMaxUses`, `inviteLinkExpiresHours`, `declineCooldownHours`, `maxRequestsPerDay`.
- **`friendStreaks`**: `enabled`, `requireReferralLink`, `minSurveysPerUserPerWeek`, `bonusPerUserP`, `bonusPerUserXp`, `fundingPool`, `badgeKey`, `autoSettle`, `resetStreakOnSkip`, `streakMultiplierTiers`, `replaceSignupBonus`.
- **`friendVaults`**: `enabled`, `minMembers`, `maxMembers`, `maxActiveVaultsPerOwner`, `maxTotalVaultMemberships`, `allowMultipleVaultsTogether`, `maxSharedVaultsPerPair`, `minSurveysPerMemberPerWeek`, `baseVaultBonusP`, `baseVaultBonusXp`, `perExtraMemberBonusP`, `boostPctReward`, `boostDurationHours`, `dropTableKey`, `badgeKey`, `fundingPool`, `requireAllMembersClean`, `autoSettle`.
- **`nudges`**: `enabled`, `maxVisiblePerSession`, `snoozeHoursDefault`, `showStreakNudge`, `showVaultNudge`, `nearUnlockSurveysRemaining`.

#### Dynamic Badge `rules_json` Schemas (`badge_definitions.rules_json`)
- **`streak`**: `{ window: "lifetime" | "rolling_7d" | "rolling_30d" }` — compares qualifying net clean surveys completed (`>= target`).
- **`percentile`**: `{ window: "lifetime" | "rolling_7d" | "rolling_30d", percentilePct: 1..100, metric: "earnings" | "surveys", minPoolSize: number, minSurveys: number, rounding: "ceil" | "floor" }` — computes top-X% rank cutoff across eligible users.
- **`podium`**: `{ matchAnyPodium: boolean }` — evaluates settled leaderboard podium count (`>= target`).
- **`group_drop`**: `{}` — evaluates distinct unlocked Group Drop cycles contributed to (`>= target`).
- **`level` / `perk` / `arena` / `custom`**: `{}` — granted explicitly on level/perk/arena triggers or staff/system badge awards (`awardUserBadge`).

#### Social Economy Settlement Schedules
- **Leaderboards:** Configured via `cadences` (`timezone`, daily/weekly/monthly reset clocks); settled lazily when a leaderboard period is fetched after window close (when `autoSettlePodiumPrizes` is enabled) or manually via `POST /v1/admin/:platformId/leaderboards/settle`.
- **Group Drops:** Evaluated event-driven on clean `internal` / `cpx` survey completions; transitions `active` → `boost_live` for `boostDurationHours` when unlocked (subject to `booster` pool floor), followed by `cooldownHoursAfterBoost` before the next cycle opens.
- **Friend Streaks & Friend Vaults:** Configured via `cadences.friendStreakSettlement*` and `cadences.friendVaultSettlement*`; settled idempotently on server startup (`+5s`), every `15` minutes in `server.ts`, via 60s-throttled lazy checks on `GET /v1/friends/streaks` & `GET /v1/friend-vaults`, and manually via `POST /v1/admin/:platformId/friends/settle`.

---

## 7. Runtime Environment & System Mirror APIs *(Implemented)*

Environment configuration (`server/env.ts`) and startup Test-DB hydration (`server/mirror.ts`):

| Method / Env | Auth / Guard | Description |
| :--- | :--- | :--- |
| `APP_ENV` (`local \| test \| live`) | Runtime Config | Selects runtime posture (`local` default). In `live`, dev treasury prefills (`ALLOW_DEV_SEEDS`), wildcard CORS origins, and mirror export are strictly disabled. |
| `ALLOW_DEV_SEEDS` | Non-`live` Config | Optional boolean override (`false`/`0`/`no` disables dev treasury prefills in `local` or `test`). Ignored in `live` (always disabled). Automatic `1000 P` user starter balance grants (`grantDevStarterBalance`) are disabled in all environments. |
| `TEST_DB_MIRROR_URL` | `local` Startup Sync | Remote non-`live` URL (`http://` or `https://`) polled once on `local` startup (`4000ms` timeout) to hydrate SQLite with remote Test DB state, falling back cleanly to local seed prefills if unreachable. |
| `MIRROR_SYNC_SECRET` | `>= 16` char Shared Secret | Shared secret sent in `X-Mirror-Secret` header by local startup sync to authenticate `/v1/system/mirror-export`. |
| `GET` `/v1/system/mirror-export` | Core Scope + `X-Mirror-Secret` | Exports topological JSON snapshot across all `61` operational tables (`MIRROR_TABLE_ORDER`, covering `65` schema tables and `51` indexes across SQLite/PostgreSQL while excluding `platform_api_keys`, `platform_external_keys`, `request_nonces`, and `user_sessions`). Fails closed with `403 MIRROR_DISABLED_IN_LIVE` when `APP_ENV=live`, `503 MIRROR_SECRET_NOT_CONFIGURED` if secret `< 16` chars, and `403 INVALID_MIRROR_SECRET` on constant-time mismatch. |
| `GET` `/v1/admin/system/env-status` | Staff Bearer (`admin`) | Returns active `appEnv`, `devSeedsEnabled`, `mirrorExportAllowed`, `databaseEngine`, `mirrorConfig` (`configured`, `targetHost`, `hasSecret`), and `mirrorStatus` (`state`, `sourceHost`, `lastAttemptAt`, `tablesSynced`, `rowsSynced`, `note`). |
| `POST` `/v1/system/arena-sweep` | Core Scope + `X-Sweep-Secret` | Scheduled Arena sweep hook for scale-to-zero hosting (e.g. Cloud Scheduler). Body: `{ platformId?: string }` (omit or `"all"` for all active platforms). Fails closed with `503 SWEEP_SECRET_NOT_CONFIGURED` if `ARENA_SWEEP_SECRET` is `< 16` chars, and `403 INVALID_SWEEP_SECRET` on constant-time mismatch. |
| `ARENA_SWEEP_SECRET` | `>= 16` char Shared Secret | Authenticates `X-Sweep-Secret` on `POST /v1/system/arena-sweep`. |
| `JWT_SECRET` | `>= 16` char Persistent Secret | **Fatal startup requirement in `APP_ENV=live`** (`assertProductionSecurityConfig()`). Required in `test`/`live` so restarts preserve sessions and decryption of stored `platform_api_keys`. |
| `DATABASE_URL` | PostgreSQL Connection String | **Fatal startup requirement in `APP_ENV=live`** (`assertProductionSecurityConfig()` and `getSqliteDb()`). Active on `test` and required on `live`; leave blank only in local dev to use embedded SQLite (`.data/core_api.db`). Transactions use `BEGIN`/`COMMIT`/`ROLLBACK` with nested `SAVEPOINT`s on PostgreSQL and serialized `BEGIN IMMEDIATE` on SQLite. |
| `ADMIN_BOOTSTRAP_PASSCODE` | Optional Server Secret | Gates first-run `POST /v1/staff/bootstrap` super-admin creation. |
| `ADMIN_APP_URL` | Optional Origin | Additional Admin UI origin added to the strict `live` CORS allowlist. |
| `PLATFORM_KEY_MASTER_SECRET` | Server Secret | Encrypts platform gateway HMAC secrets at rest (derives from `JWT_SECRET` if unset). |
| `IP_HASH_SALT` | Server Secret | Salt for HMAC hashing user IP telemetry for fraud clustering (derives from `JWT_SECRET` if unset). |
| `TURNSTILE_SECRET_KEY` / `VITE_TURNSTILE_SITE_KEY` | Optional Cloudflare Turnstile | Server secret and public site key for bot verification on Auth and Payout forms. |
| `CPX_POSTBACK_SECRET` | Shared Secret | Shared secret from CPX Research dashboard used to verify MD5 `hash`/`secure_hash` on `GET /v1/callbacks/cpx`. |
| `CPX_USD_TO_LOCAL_RATE` | Optional Numeric Config | Optional points-per-1-USD conversion rate so `GET /v1/callbacks/cpx` calculates exact platform share from `amount_usd`. |
| `SERVE_STATIC` | API Container Flag | Set to `false` on standalone API-only deployments (`ci-deploy.yml`) so Express serves strictly `/v1/*`; defaults to `true` in `Dockerfile` so full-stack Cloud Run deploys serve the built SPA. |
| `GET` `/robots.txt` + `X-Robots-Tag` | Server Indexing Policy | Always sends `X-Robots-Tag: noindex, nofollow, noarchive` on `/v1/*` routes, API-only deployments (`SERVE_STATIC=false`), and all non-`live` environments. `GET /robots.txt` returns `Disallow: /` unless `APP_ENV=live` and `SERVE_STATIC=true` (in which case it disallows `/v1/`). |
| `VITE_APP_ENV` | Frontend Build Flag | `local` (default) \| `test` \| `live`. Safe-by-default: any value other than `live` (or `VITE_APP_TARGET=admin`) injects `<meta name="robots" content="noindex, nofollow, noarchive" />` and emits `robots.txt` (`Disallow: /`) at build time. |
| `VITE_APP_TARGET` | Frontend Build Flag | `all` (default in AI Studio/local) \| `landing` (pure static marketing shell with zero API calls) \| `user` (locks out & lazy-excludes Admin UI, hides Staff Portal link) \| `admin` (boots straight into `AdminConsole` at `/` with Back/Exit hidden; always `noindex`). |
| `VITE_APP_URL` / `VITE_HIDE_ADMIN_LINK` | Frontend Build Flags | Destination app URL for standalone `landing` builds; set `VITE_HIDE_ADMIN_LINK=true` to hide the footer Staff Portal link on public user builds. |

