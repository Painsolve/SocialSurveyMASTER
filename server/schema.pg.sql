-- Production PostgreSQL Schema Blueprint for Multi-Platform Core API
-- Enforces strict platform_id tenant isolation and atomic financial ledger tracking.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS platforms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  api_host TEXT NOT NULL UNIQUE,
  web_origins TEXT[] NOT NULL DEFAULT '{}',
  currency_symbol TEXT NOT NULL DEFAULT 'P',
  cpx_app_id INTEGER,
  enabled_modules JSONB NOT NULL DEFAULT '[]'::jsonb,
  access_mode TEXT NOT NULL DEFAULT 'browser_origin_fallback' CHECK (access_mode IN ('strict_gateway', 'browser_origin_fallback')),
  require_turnstile BOOLEAN NOT NULL DEFAULT FALSE,
  rate_limit_rpm INTEGER NOT NULL DEFAULT 120,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS platform_api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  key_prefix TEXT NOT NULL UNIQUE,
  secret_encrypted TEXT NOT NULL,
  label TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'rotating', 'revoked')),
  last_used_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_by UUID REFERENCES staff_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS request_nonces (
  key_id UUID NOT NULL REFERENCES platform_api_keys(id) ON DELETE CASCADE,
  nonce TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (key_id, nonce)
);

CREATE TABLE IF NOT EXISTS staff_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'platform_admin', 'maintainer', 'support')),
  assigned_platforms TEXT[] NOT NULL DEFAULT '{}',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS global_configs (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_by UUID REFERENCES staff_users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS platform_configs (
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value JSONB NOT NULL,
  updated_by UUID REFERENCES staff_users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (platform_id, key)
);

CREATE TABLE IF NOT EXISTS platform_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  demographics JSONB NOT NULL DEFAULT '{}'::jsonb,
  profile_completeness_pct INTEGER NOT NULL DEFAULT 0,
  balance BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0),
  xp BIGINT NOT NULL DEFAULT 0 CHECK (xp >= 0),
  level INTEGER NOT NULL DEFAULT 1,
  referral_code TEXT NOT NULL,
  referred_by UUID REFERENCES platform_users(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (platform_id, email),
  UNIQUE (platform_id, username),
  UNIQUE (platform_id, referral_code)
);

CREATE TABLE IF NOT EXISTS user_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  refresh_token_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_overrides (
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  overrides JSONB NOT NULL DEFAULT '{}'::jsonb,
  reason TEXT NOT NULL DEFAULT '',
  expires_at TIMESTAMPTZ,
  updated_by UUID REFERENCES staff_users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (platform_id, user_id)
);

CREATE TABLE IF NOT EXISTS ledger_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  tx_type TEXT NOT NULL,
  amount BIGINT NOT NULL,
  xp_delta INTEGER NOT NULL DEFAULT 0,
  balance_after BIGINT NOT NULL,
  reference_type TEXT,
  reference_id TEXT,
  idempotency_key TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (platform_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS payout_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK (method IN ('paypal', 'bank', 'crypto')),
  destination_masked TEXT NOT NULL,
  destination_detail TEXT NOT NULL,
  amount BIGINT NOT NULL CHECK (amount > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'paid', 'rejected')),
  reviewed_by UUID REFERENCES staff_users(id),
  review_note TEXT NOT NULL DEFAULT '',
  provider_tx_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS postback_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  external_tx_id TEXT NOT NULL,
  user_id UUID REFERENCES platform_users(id),
  raw_query JSONB NOT NULL,
  signature_valid BOOLEAN NOT NULL,
  processing_status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (platform_id, provider, external_tx_id)
);

CREATE TABLE IF NOT EXISTS surveys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  base_reward INTEGER NOT NULL,
  base_exp INTEGER NOT NULL,
  estimated_minutes INTEGER NOT NULL,
  rating NUMERIC(3, 1) NOT NULL DEFAULT 4.5,
  provider TEXT NOT NULL DEFAULT 'internal',
  launch_url TEXT,
  targeting_rules JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS internal_surveys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id TEXT REFERENCES platforms(id) ON DELETE CASCADE,
  scope TEXT NOT NULL DEFAULT 'platform' CHECK (scope IN ('global', 'platform', 'user')),
  target_user_id UUID REFERENCES platform_users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  reward_p INTEGER NOT NULL DEFAULT 100,
  reward_xp INTEGER NOT NULL DEFAULT 50,
  screenout_reward_p INTEGER NOT NULL DEFAULT 0,
  screenout_reward_xp INTEGER NOT NULL DEFAULT 0,
  screenout_min_pct INTEGER NOT NULL DEFAULT 0,
  estimated_minutes INTEGER NOT NULL DEFAULT 3,
  quota INTEGER,
  completions_count INTEGER NOT NULL DEFAULT 0,
  quality_threshold INTEGER NOT NULL DEFAULT 10,
  expires_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS internal_survey_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  survey_id UUID NOT NULL REFERENCES internal_surveys(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  question_text TEXT NOT NULL,
  question_type TEXT NOT NULL DEFAULT 'regular' CHECK (question_type IN ('screener', 'regular', 'quality_check')),
  answer_format TEXT NOT NULL DEFAULT 'single_choice' CHECK (answer_format IN ('single_choice', 'text')),
  options_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  expected_answer TEXT,
  quality_weight INTEGER NOT NULL DEFAULT 5
);

CREATE TABLE IF NOT EXISTS internal_survey_completions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  survey_id UUID NOT NULL REFERENCES internal_surveys(id) ON DELETE CASCADE,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  answers_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  outcome TEXT NOT NULL DEFAULT 'completed' CHECK (outcome IN ('completed', 'screened_out', 'failed_quality')),
  passed_checks BOOLEAN NOT NULL DEFAULT TRUE,
  quality_score INTEGER NOT NULL DEFAULT 0,
  reward_credited INTEGER NOT NULL DEFAULT 0,
  xp_credited INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (survey_id, user_id)
);

CREATE TABLE IF NOT EXISTS perk_definitions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('assignment', 'milestone', 'loyalty', 'simple', 'gift')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  icon_key TEXT NOT NULL DEFAULT 'gift',
  reward INTEGER NOT NULL DEFAULT 0,
  exp INTEGER NOT NULL DEFAULT 0,
  is_global_slot BOOLEAN NOT NULL DEFAULT FALSE,
  criteria JSONB NOT NULL DEFAULT '[]'::jsonb,
  options JSONB NOT NULL DEFAULT '[]'::jsonb,
  eligibility_rules JSONB NOT NULL DEFAULT '{}'::jsonb,
  starts_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (platform_id, slug)
);

CREATE TABLE IF NOT EXISTS user_perk_progress (
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  perk_id UUID NOT NULL REFERENCES perk_definitions(id) ON DELETE CASCADE,
  progress JSONB NOT NULL DEFAULT '{}'::jsonb,
  completed_at TIMESTAMPTZ,
  claimed_at TIMESTAMPTZ,
  PRIMARY KEY (platform_id, user_id, perk_id)
);

CREATE TABLE IF NOT EXISTS user_checkins (
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  checkin_date DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (platform_id, user_id, checkin_date)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  room TEXT NOT NULL DEFAULT 'global',
  user_id UUID REFERENCES platform_users(id) ON DELETE SET NULL,
  sender_name TEXT NOT NULL,
  body TEXT NOT NULL,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS arena_matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  game_id TEXT NOT NULL,
  user_id UUID NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  wager_amount BIGINT NOT NULL,
  outcome TEXT NOT NULL DEFAULT 'pending',
  payout_amount BIGINT NOT NULL DEFAULT 0,
  telemetry JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_security_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id UUID REFERENCES platform_users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  ip_address TEXT NOT NULL DEFAULT '',
  ip_hash TEXT NOT NULL DEFAULT '',
  ip_subnet TEXT NOT NULL DEFAULT '',
  country_code TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  device_hash TEXT NOT NULL DEFAULT '',
  timezone TEXT NOT NULL DEFAULT '',
  risk_delta INTEGER NOT NULL DEFAULT 0,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_risk_profiles (
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  signup_ip_hash TEXT NOT NULL DEFAULT '',
  last_ip_hash TEXT NOT NULL DEFAULT '',
  last_ip_subnet TEXT NOT NULL DEFAULT '',
  last_device_hash TEXT NOT NULL DEFAULT '',
  last_country TEXT NOT NULL DEFAULT '',
  last_timezone TEXT NOT NULL DEFAULT '',
  risk_score INTEGER NOT NULL DEFAULT 0,
  risk_status TEXT NOT NULL DEFAULT 'clear' CHECK (risk_status IN ('clear', 'watchlist', 'high_risk', 'blocked')),
  flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  payout_hold BOOLEAN NOT NULL DEFAULT FALSE,
  manual_override_reason TEXT NOT NULL DEFAULT '',
  last_evaluated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (platform_id, user_id)
);

CREATE TABLE IF NOT EXISTS fraud_signals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('auth', 'survey', 'referral', 'payout', 'battle')),
  signal_code TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  score_delta INTEGER NOT NULL DEFAULT 0,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  resolved_at TIMESTAMPTZ,
  resolved_by UUID REFERENCES staff_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  platform_id TEXT,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  diff JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS platform_treasury (
  platform_id TEXT PRIMARY KEY REFERENCES platforms(id) ON DELETE CASCADE,
  master_balance_p BIGINT NOT NULL DEFAULT 0,
  reserve_pool_p BIGINT NOT NULL DEFAULT 0,
  users_pool_p BIGINT NOT NULL DEFAULT 0,
  cashout_pool_p BIGINT NOT NULL DEFAULT 0,
  third_party_pool_p BIGINT NOT NULL DEFAULT 0,
  surveys_pool_p BIGINT NOT NULL DEFAULT 0,
  booster_pool_p BIGINT NOT NULL DEFAULT 0,
  perks_pool_p BIGINT NOT NULL DEFAULT 0,
  arena_pool_p BIGINT NOT NULL DEFAULT 0,
  arena_held_pool_p BIGINT NOT NULL DEFAULT 0,
  referrals_pool_p BIGINT NOT NULL DEFAULT 0,
  pools_initialized BOOLEAN NOT NULL DEFAULT FALSE,
  getting_low_threshold_p BIGINT NOT NULL DEFAULT 0,
  low_threshold_p BIGINT NOT NULL DEFAULT 0,
  pool_thresholds_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  warning_basis TEXT NOT NULL DEFAULT 'available_balance' CHECK (warning_basis IN ('available_balance', 'master_balance')),
  p_per_gbp DOUBLE PRECISION NOT NULL DEFAULT 100,
  p_per_eur DOUBLE PRECISION NOT NULL DEFAULT 100,
  p_per_usd DOUBLE PRECISION NOT NULL DEFAULT 100,
  total_3p_platform_p BIGINT NOT NULL DEFAULT 0,
  total_3p_user_p BIGINT NOT NULL DEFAULT 0,
  total_3p_settled_p BIGINT NOT NULL DEFAULT 0,
  total_internal_survey_p BIGINT NOT NULL DEFAULT 0,
  total_booster_spent_p BIGINT NOT NULL DEFAULT 0,
  total_perk_level_ref_p BIGINT NOT NULL DEFAULT 0,
  total_arena_spent_p BIGINT NOT NULL DEFAULT 0,
  total_payout_settled_p BIGINT NOT NULL DEFAULT 0,
  total_ops_expense_p BIGINT NOT NULL DEFAULT 0,
  total_capital_deposited_p BIGINT NOT NULL DEFAULT 0,
  updated_by UUID REFERENCES staff_users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS platform_financial_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  entry_type TEXT NOT NULL,
  category TEXT NOT NULL,
  master_delta_p BIGINT NOT NULL DEFAULT 0,
  user_delta_p BIGINT NOT NULL DEFAULT 0,
  platform_earned_p BIGINT NOT NULL DEFAULT 0,
  master_balance_after_p BIGINT NOT NULL DEFAULT 0,
  pool_deltas_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  user_id UUID REFERENCES platform_users(id) ON DELETE SET NULL,
  reference_type TEXT,
  reference_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  staff_id UUID REFERENCES staff_users(id),
  idempotency_key TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (platform_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS arena_games (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  engine_type TEXT NOT NULL CHECK (engine_type IN ('tile_blitz', 'grid_recall', 'circuit_rush', 'combo_duel')),
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  skill_category TEXT NOT NULL DEFAULT '',
  display_setting_key TEXT NOT NULL,
  default_rules_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  engine_ready BOOLEAN NOT NULL DEFAULT FALSE,
  engine_version TEXT NOT NULL DEFAULT '1.0.0',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  kill_switch_paused BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_by UUID REFERENCES staff_users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (platform_id, slug)
);

CREATE TABLE IF NOT EXISTS arena_modes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  game_id UUID NOT NULL REFERENCES arena_games(id) ON DELETE CASCADE,
  mode_key TEXT NOT NULL,
  title TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('duel_1v1_live', 'duel_1v1_async', 'lobby_fixed', 'lobby_flexible', 'async_leaderboard', 'live_elimination', 'solo_pve_ladder')),
  min_entrants INTEGER NOT NULL DEFAULT 2,
  max_entrants INTEGER NOT NULL DEFAULT 2,
  matchmaking_timeout_sec INTEGER NOT NULL DEFAULT 60,
  post_min_start_window_sec INTEGER NOT NULL DEFAULT 15,
  lobby_expiry_ttl_sec INTEGER NOT NULL DEFAULT 900,
  window_duration_sec INTEGER NOT NULL DEFAULT 21600,
  early_cap_behavior TEXT NOT NULL DEFAULT 'wait_for_deadline' CHECK (early_cap_behavior IN ('settle_immediately', 'wait_for_deadline')),
  under_minimum_policy TEXT NOT NULL DEFAULT 'auto_refund_cancel' CHECK (under_minimum_policy IN ('auto_refund_cancel', 'sponsor_and_settle')),
  settlement_buffer_sec INTEGER NOT NULL DEFAULT 120,
  auto_spawn_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  target_open_rooms INTEGER NOT NULL DEFAULT 1,
  max_entries_per_user_bracket INTEGER NOT NULL DEFAULT 1,
  daily_user_entry_cap INTEGER NOT NULL DEFAULT 20,
  rule_overrides_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  tie_breaker_summary TEXT NOT NULL DEFAULT '',
  disconnect_policy_summary TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  kill_switch_paused BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by UUID REFERENCES staff_users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (platform_id, game_id, mode_key)
);

CREATE TABLE IF NOT EXISTS arena_entry_tiers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  mode_id UUID NOT NULL REFERENCES arena_modes(id) ON DELETE CASCADE,
  tier_label TEXT NOT NULL,
  entry_fee_p BIGINT NOT NULL CHECK (entry_fee_p >= 1),
  platform_fee_bps INTEGER NOT NULL DEFAULT 500 CHECK (platform_fee_bps >= 0 AND platform_fee_bps <= 5000),
  base_payouts_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  milestone_tables_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  bounties_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  min_collected_prize_p BIGINT NOT NULL DEFAULT 0,
  max_guaranteed_liability_p BIGINT NOT NULL DEFAULT 0,
  allow_arena_subsidy BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  kill_switch_paused BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by UUID REFERENCES staff_users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS arena_legal_docs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('master_terms', 'game_rules', 'eula', 'privacy_policy')),
  game_id UUID REFERENCES arena_games(id) ON DELETE SET NULL,
  version INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  body_markdown TEXT NOT NULL DEFAULT '',
  significant_terms_overrides_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  require_reconsent BOOLEAN NOT NULL DEFAULT TRUE,
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  published_by UUID REFERENCES staff_users(id),
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS arena_legal_acceptances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  doc_id UUID NOT NULL REFERENCES arena_legal_docs(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL,
  version INTEGER NOT NULL,
  ip_hash TEXT NOT NULL DEFAULT '',
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (platform_id, user_id, doc_id)
);

CREATE TABLE IF NOT EXISTS arena_tournaments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  game_id UUID NOT NULL REFERENCES arena_games(id) ON DELETE CASCADE,
  mode_id UUID NOT NULL REFERENCES arena_modes(id) ON DELETE CASCADE,
  tier_id UUID NOT NULL REFERENCES arena_entry_tiers(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'countdown', 'in_progress', 'settling', 'settled', 'cancelled_refunded', 'flagged_hold')),
  snapshot_config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  deterministic_seed TEXT NOT NULL DEFAULT '',
  deterministic_payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  entrants_count INTEGER NOT NULL DEFAULT 0,
  min_entrants INTEGER NOT NULL,
  max_entrants INTEGER NOT NULL,
  opens_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  countdown_starts_at TIMESTAMPTZ,
  registration_closes_at TIMESTAMPTZ,
  submission_deadline_at TIMESTAMPTZ,
  settled_at TIMESTAMPTZ,
  total_held_p BIGINT NOT NULL DEFAULT 0,
  total_prizes_paid_p BIGINT NOT NULL DEFAULT 0,
  platform_fee_swept_p BIGINT NOT NULL DEFAULT 0,
  arena_subsidy_used_p BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS arena_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL REFERENCES arena_tournaments(id) ON DELETE CASCADE,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  attempt_number INTEGER NOT NULL DEFAULT 1,
  entry_fee_p BIGINT NOT NULL,
  prize_share_p BIGINT NOT NULL,
  fee_share_p BIGINT NOT NULL,
  hold_ledger_id TEXT,
  hold_idempotency_key TEXT NOT NULL,
  settlement_ledger_id TEXT,
  status TEXT NOT NULL DEFAULT 'held' CHECK (status IN ('held', 'playing', 'submitted', 'verified', 'flagged_review', 'settled', 'refunded', 'forfeited')),
  server_score DOUBLE PRECISION,
  tie_breaker_primary DOUBLE PRECISION,
  tie_breaker_secondary DOUBLE PRECISION,
  final_rank INTEGER,
  prize_awarded_p BIGINT NOT NULL DEFAULT 0,
  xp_awarded INTEGER NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ,
  engine_version TEXT NOT NULL DEFAULT '1.0.0',
  checkpoint_moves_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  checkpoint_updated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (platform_id, hold_idempotency_key)
);

CREATE TABLE IF NOT EXISTS arena_replays (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id UUID NOT NULL REFERENCES arena_entries(id) ON DELETE CASCADE,
  tournament_id UUID NOT NULL REFERENCES arena_tournaments(id) ON DELETE CASCADE,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  engine_version TEXT NOT NULL DEFAULT '1.0.0',
  input_log_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  replay_summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  client_reported_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  server_replayed_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  score_mismatch BOOLEAN NOT NULL DEFAULT FALSE,
  min_input_interval_ms INTEGER NOT NULL DEFAULT 0,
  anti_cheat_flags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  review_status TEXT NOT NULL DEFAULT 'clean' CHECK (review_status IN ('clean', 'held_for_staff', 'staff_approved', 'staff_voided')),
  reviewed_by UUID REFERENCES staff_users(id),
  review_note TEXT NOT NULL DEFAULT '',
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_arena_entries_platform_created ON arena_entries (platform_id, created_at);
CREATE INDEX IF NOT EXISTS idx_arena_replays_platform_created ON arena_replays (platform_id, created_at);
