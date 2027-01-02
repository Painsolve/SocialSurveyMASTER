# Security Summary

**Reviewed Files**: 48
**Issues Resolved**: 8

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Feature-Gate Bypass | `server/communitySurveys.ts` | 125 | Community Survey routes were gated only in the frontend UI (`feature.community_surveys`), allowing authenticated requests even when hidden or disabled. | Medium | Fixed | Added `assertCommunitySurveysEnabled()` using `resolveConfigForUser` across all browse, create, detail, submit, flag, and archive handlers (`403 FEATURE_DISABLED`). |
| Report Brigading | `server/communitySurveys.ts` | 889 | `flagCommunitySurvey` did not verify account eligibility or active survey status, letting restricted accounts flag surveys or trigger auto-hide thresholds. | Medium | Fixed | Enforced `evaluateSocialRewardEligibility()` and active moderation status checks before recording user flags. |
| Quota & Boost Race Conditions | `server/communitySurveys.ts` | 633, 825 | Concurrent requests could exceed `freeHostQuotaPerWeek` or `quota`, and failed survey creation after a boost fee did not refund the user's P debit. | High | Fixed | Wrapped free-quota verification and question inserts in `db.transaction`, added compensating `comm_boost_refund` on insert failure, and combined `internal_survey_completions` insert with conditional `completions_count < quota` increment in one transaction. |
| Orphaned Payout Debit | `server/routes/platformCore.ts` | 1152 | Debiting user balance via `executeAtomicLedgerMutation` occurred before `INSERT INTO payout_requests`, risking an orphaned debit if inserting the payout record failed. | High | Fixed | Wrapped `INSERT INTO payout_requests` in a compensating `try/catch` that issues an atomic `payout_refund` ledger rollback (`payout_hold_rollback_<id>`) on failure. |
| Concurrent Boost Activation & Gate | `server/drops.ts`, `server/routes/platformCore.ts` | 910, 971 | Concurrent requests for two different boost inventory items could bypass the single-active boost rule, and `/v1/drops*` routes did not check `feature.drops`. | Medium | Fixed | Wrapped expiry, active-boost lookup, and inventory activation inside `db.transaction`, enforced `feature.drops` server-side across `/v1/drops*`, and skipped hidden drops fetches in `MysteryDropsPanel.tsx`. |
| Unfiltered Global Chat | `server/routes/platformSS.ts` | 360 | `POST /v1/chat` did not pass message text through `checkTextAgainstBlocklist` like usernames and Community Surveys did. | Low | Fixed | Added `checkTextAgainstBlocklist()` enforcement returning `400 MESSAGE_BLOCKED` for restricted terms. |
| Missing Security Headers | `server.ts` | 23 | Express left `X-Powered-By` enabled and lacked `X-Content-Type-Options`, `Referrer-Policy`, and `Permissions-Policy` headers. | Low | Fixed | Disabled `x-powered-by` and added preview-safe security response headers (`nosniff`, `strict-origin-when-cross-origin`, restricted `Permissions-Policy`) without adding frame-blocking headers. |
| Vulnerable `ws` Dependency | `bun.lock` | — | Transitive `ws@8.23.2` carried two high-severity denial-of-service advisories (`GHSA-8862-65x6-997w`, `GHSA-25qv-j4h4-x525`). | High | Fixed | Upgraded `ws` to `8.23.4` (`bun audit fix`) and verified zero remaining vulnerabilities across 295 audited packages. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Tenant & Auth Isolation | `server/middleware/tenant.ts` | Every platform endpoint resolves tenant boundaries strictly and binds user JWTs to `platformId`; staff routes enforce RBAC roles (`super_admin`, `platform_admin`, `maintainer`, `support`) and assigned-platform checks. |
| Secrets & Key Custody | `server/env.ts`, `server/security.ts` | Secrets come from environment variables (`process.env`), fail fast in `APP_ENV=live` without persistent `JWT_SECRET`/`DATABASE_URL`, encrypt gateway keys at rest, and redact callback secrets in admin logs. |
| SQL & Template Safety | `server/db.ts`, `server/analytics.ts` | Database queries use `?` parameter bindings for all user input; dynamic table/column names use strict allowlists (`MIRROR_TABLE_ORDER`, `POOL_COLUMN_MAP`). Zero `dangerouslySetInnerHTML`, `eval`, or shell execution sinks exist. |
| Economy & Arena Integrity | `server/ledger.ts`, `server/arena.ts` | Balance mutations are atomic with idempotency keys; Arena scores are deterministically re-simulated server-side; Drops payouts use `crypto.randomInt` with pool floor checks. |
| Mirror & Migration Parity | `server/mirror.ts`, `server/db.ts`, `server/schema.pg.sql` | All `61` operational tables (`65` total schema tables across SQLite and PostgreSQL, with `51` matching indexes) are included in topological parent-to-child order (excluding secrets/ephemeral sessions), and indexes on migrated columns execute cleanly after `ensureColumn()`. |

---

## PoC Verification

### Community Survey Boost & Quota Race Protection

#### Summary
| Field | Value |
|---|---|
| Issue Type | Feature-Gate Bypass & Non-Atomic Quota / Ledger Mutation |
| Impact | High |
| Affected File | `server/communitySurveys.ts:125-871` |
| Test Scenario | Calling `POST /v1/community-surveys` while `feature.community_surveys` is `disabled` or issuing concurrent `POST /v1/community-surveys/:surveyId/submit` calls at `completions_count = quota - 1`. |

#### How It Was Fixed
Every Community Survey entry point checks `assertCommunitySurveysEnabled()` via `resolveConfigForUser`, boosted creation refunds its P debit if the survey insert throws, and survey submissions execute completion insertion plus conditional `completions_count < quota` increment inside a single `db.transaction`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Disabled-feature call arrives at `POST /v1/community-surveys` (`server/routes/platformCore.ts:1695`) | Enters `createCommunitySurvey` |
| 2 | `assertCommunitySurveysEnabled` resolves `displaySettings['feature.community_surveys']` (`server/communitySurveys.ts:128`) | Throws `403 FEATURE_DISABLED` immediately |
| 3 | Concurrent final-slot submit enters `db.transaction` (`server/communitySurveys.ts:825`) | Conditional `UPDATE` sees `completions_count < quota` false for second request and rolls back completion insert (`409 COMMUNITY_SURVEY_FULL`) |

#### Conclusion
**Fix Verified** - Disabled users are rejected server-side before state changes, and concurrent submissions cannot overshoot response quotas or orphan boost fees.

### Orphaned Payout Debit Prevention

#### Summary
| Field | Value |
|---|---|
| Issue Type | Non-Atomic Multi-Step Balance Debit |
| Impact | High |
| Affected File | `server/routes/platformCore.ts:1152-1174` |
| Test Scenario | A simulated persistence failure on `INSERT INTO payout_requests` immediately after `executeAtomicLedgerMutation` debits `-amount` (`txType: 'payout_hold'`). |

#### How It Was Fixed
Wrapped `INSERT INTO payout_requests` in a targeted `try/catch` block that immediately triggers a compensating idempotent `payout_refund` ledger mutation (`payout_hold_rollback_${payoutId}`) whenever payout row creation fails.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Valid `POST /v1/payouts` debits `payout_hold` (`server/routes/platformCore.ts:1141`) | `debitCommitted` set to `true` |
| 2 | `INSERT INTO payout_requests` throws inside inner `try` (`server/routes/platformCore.ts:1152`) | Enters `catch (insertErr)` |
| 3 | Compensating `executeAtomicLedgerMutation` credits `+parsedAmount` (`txType: 'payout_refund'`) | Balance restored before returning error (`**Handled Safely**`) |

#### Conclusion
**Fix Verified** - Failed payout queue writes automatically restore held user funds instead of leaving an orphaned debit.

---

## Phase 1.5 Post-Cleanup Audit (`v0.1.2.0`)

- **Schema & Mirror Parity:** Verified `65` matching tables across `server/db.ts` and `server/schema.pg.sql`, `51` matching indexes, `0` column/constraint diffs, and `61` operational tables in `MIRROR_TABLE_ORDER` (`4` secret/ephemeral tables excluded) ordered parent-to-child.
- **Timed Boost Stacking (`server/configResolver.ts`):** Updated `activeTimedBoostPct` to sum all active non-expired `boost_24h` inventory rows (`SUM(value_num)`) instead of reading only the earliest row, ensuring Mystery Drop boosts and Friend Vault boosts stack accurately up to `ceilings.maxTotalBoostPct`.
- **Leaderboard Display Gate (`server/routes/platformSS.ts`):** Enforced `feature.leaderboard` (`hidden`/`disabled` → `403 FEATURE_DISABLED`) server-side on `GET /v1/leaderboard` to match all other gated social routes.
