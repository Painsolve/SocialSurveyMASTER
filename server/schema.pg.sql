-- Canonical PostgreSQL Schema Blueprint for Multi-Platform Core API
-- Matches the dual-engine runtime DDL in server/db.ts (enforces strict platform_id tenant isolation).

CREATE TABLE IF NOT EXISTS platforms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  api_host TEXT NOT NULL UNIQUE,
  web_origins TEXT NOT NULL DEFAULT '[]',
  currency_symbol TEXT NOT NULL DEFAULT 'P',
  cpx_app_id INTEGER,
  enabled_modules TEXT NOT NULL DEFAULT '[]',
  access_mode TEXT NOT NULL DEFAULT 'browser_origin_fallback' CHECK (access_mode IN ('strict_gateway', 'browser_origin_fallback')),
  require_turnstile INTEGER NOT NULL DEFAULT 0,
  rate_limit_rpm INTEGER NOT NULL DEFAULT 120,
  allow_registration INTEGER NOT NULL DEFAULT 1,
  allow_login INTEGER NOT NULL DEFAULT 1,
  sessions_revoked_at TEXT,
  onboarding_enabled INTEGER NOT NULL DEFAULT 0,
  onboarding_survey_id TEXT,
  onboarding_funding_source TEXT NOT NULL DEFAULT 'perks_pool',
  maintenance_enabled INTEGER NOT NULL DEFAULT 0,
  maintenance_message TEXT,
  maintenance_grace_minutes INTEGER NOT NULL DEFAULT 5,
  maintenance_grace_ends_at TEXT,
  maintenance_active_at TEXT,
  maintenance_bypass_user_ids TEXT NOT NULL DEFAULT '[]',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_api_keys (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  key_prefix TEXT NOT NULL UNIQUE,
  secret_encrypted TEXT NOT NULL,
  label TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'rotating', 'revoked')),
  last_used_at TEXT,
  expires_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_external_keys (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  key_prefix TEXT NOT NULL UNIQUE,
  secret_encrypted TEXT NOT NULL,
  label TEXT NOT NULL,
  permission_scope TEXT NOT NULL DEFAULT 'read_only' CHECK (permission_scope IN ('read_only', 'read_write')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  last_used_at TEXT,
  expires_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS request_nonces (
  key_id TEXT NOT NULL REFERENCES platform_api_keys(id) ON DELETE CASCADE,
  nonce TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (key_id, nonce)
);

CREATE TABLE IF NOT EXISTS staff_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'platform_admin', 'maintainer', 'support')),
  assigned_platforms TEXT NOT NULL DEFAULT '[]',
  is_active INTEGER NOT NULL DEFAULT 1,
  last_login_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS global_configs (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_configs (
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (platform_id, key)
);

CREATE TABLE IF NOT EXISTS platform_users (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  demographics TEXT NOT NULL DEFAULT '{}',
  profile_completeness_pct INTEGER NOT NULL DEFAULT 0,
  onboarding_completed INTEGER NOT NULL DEFAULT 1,
  activity_feed_opt_out INTEGER NOT NULL DEFAULT 0,
  bio TEXT,
  public_profile_enabled INTEGER NOT NULL DEFAULT 1,
  featured_badge_key TEXT,
  balance BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0),
  xp BIGINT NOT NULL DEFAULT 0 CHECK (xp >= 0),
  level INTEGER NOT NULL DEFAULT 1,
  referral_code TEXT NOT NULL,
  referred_by TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at TEXT NOT NULL,
  UNIQUE (platform_id, email),
  UNIQUE (platform_id, username),
  UNIQUE (platform_id, referral_code)
);

CREATE TABLE IF NOT EXISTS user_sessions (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  refresh_token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_overrides (
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  overrides TEXT NOT NULL DEFAULT '{}',
  reason TEXT NOT NULL DEFAULT '',
  expires_at TEXT,
  updated_by TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (platform_id, user_id)
);

CREATE TABLE IF NOT EXISTS ledger_transactions (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  tx_type TEXT NOT NULL,
  amount BIGINT NOT NULL,
  xp_delta INTEGER NOT NULL DEFAULT 0,
  balance_after BIGINT NOT NULL,
  reference_type TEXT,
  reference_id TEXT,
  idempotency_key TEXT NOT NULL,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  UNIQUE (platform_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS payout_requests (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK (method IN ('paypal', 'bank', 'crypto')),
  destination_masked TEXT NOT NULL,
  destination_detail TEXT NOT NULL,
  amount BIGINT NOT NULL CHECK (amount > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'paid', 'rejected')),
  reviewed_by TEXT,
  review_note TEXT NOT NULL DEFAULT '',
  provider_tx_id TEXT,
  created_at TEXT NOT NULL,
  processed_at TEXT
);

CREATE TABLE IF NOT EXISTS postback_events (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  external_tx_id TEXT NOT NULL,
  user_id TEXT,
  raw_query TEXT NOT NULL,
  signature_valid INTEGER NOT NULL,
  processing_status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (platform_id, provider, external_tx_id)
);

CREATE TABLE IF NOT EXISTS surveys (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  base_reward INTEGER NOT NULL,
  base_exp INTEGER NOT NULL,
  estimated_minutes INTEGER NOT NULL,
  rating DOUBLE PRECISION NOT NULL DEFAULT 4.5,
  provider TEXT NOT NULL DEFAULT 'internal',
  launch_url TEXT,
  targeting_rules TEXT NOT NULL DEFAULT '{}',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS perk_definitions (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('assignment', 'milestone', 'loyalty', 'simple', 'gift')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  icon_key TEXT NOT NULL DEFAULT 'gift',
  reward INTEGER NOT NULL DEFAULT 0,
  exp INTEGER NOT NULL DEFAULT 0,
  drop_table_key TEXT,
  drop_count INTEGER NOT NULL DEFAULT 0,
  badge_key TEXT,
  is_global_slot INTEGER NOT NULL DEFAULT 0,
  criteria TEXT NOT NULL DEFAULT '[]',
  options TEXT NOT NULL DEFAULT '[]',
  eligibility_rules TEXT NOT NULL DEFAULT '{}',
  starts_at TEXT,
  expires_at TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE (platform_id, slug)
);

CREATE TABLE IF NOT EXISTS user_perk_progress (
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  perk_id TEXT NOT NULL REFERENCES perk_definitions(id) ON DELETE CASCADE,
  progress TEXT NOT NULL DEFAULT '{}',
  completed_at TEXT,
  claimed_at TEXT,
  PRIMARY KEY (platform_id, user_id, perk_id)
);

CREATE TABLE IF NOT EXISTS user_checkins (
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  checkin_date TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (platform_id, user_id, checkin_date)
);

CREATE TABLE IF NOT EXISTS platform_level_configs (
  platform_id TEXT PRIMARY KEY REFERENCES platforms(id) ON DELETE CASCADE,
  is_enabled INTEGER NOT NULL DEFAULT 1,
  curve_base_xp INTEGER NOT NULL DEFAULT 250,
  curve_growth_factor DOUBLE PRECISION NOT NULL DEFAULT 1.35,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_level_definitions (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  level_number INTEGER NOT NULL CHECK (level_number >= 1),
  title TEXT NOT NULL DEFAULT '',
  xp_required_override INTEGER,
  feature_unlocks TEXT NOT NULL DEFAULT '[]',
  rewards TEXT NOT NULL DEFAULT '[]',
  rate_bonuses TEXT NOT NULL DEFAULT '{}',
  updated_by TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (platform_id, level_number)
);

CREATE TABLE IF NOT EXISTS user_level_reward_claims (
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  level_number INTEGER NOT NULL,
  reward_id TEXT NOT NULL,
  grant_mode TEXT NOT NULL CHECK (grant_mode IN ('auto_grant', 'manual_claim')),
  claimed_at TEXT NOT NULL,
  PRIMARY KEY (platform_id, user_id, level_number, reward_id)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  room TEXT NOT NULL DEFAULT 'global',
  user_id TEXT,
  sender_name TEXT NOT NULL,
  body TEXT NOT NULL,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS arena_matches (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  game_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  wager_amount BIGINT NOT NULL,
  outcome TEXT NOT NULL DEFAULT 'pending',
  payout_amount BIGINT NOT NULL DEFAULT 0,
  telemetry TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_security_events (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES platform_users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  ip_address TEXT NOT NULL DEFAULT '',
  ip_hash TEXT NOT NULL DEFAULT '',
  ip_subnet TEXT NOT NULL DEFAULT '',
  country_code TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  device_hash TEXT NOT NULL DEFAULT '',
  timezone TEXT NOT NULL DEFAULT '',
  risk_delta INTEGER NOT NULL DEFAULT 0,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_risk_profiles (
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  signup_ip_hash TEXT NOT NULL DEFAULT '',
  last_ip_hash TEXT NOT NULL DEFAULT '',
  last_ip_subnet TEXT NOT NULL DEFAULT '',
  last_device_hash TEXT NOT NULL DEFAULT '',
  last_country TEXT NOT NULL DEFAULT '',
  last_timezone TEXT NOT NULL DEFAULT '',
  risk_score INTEGER NOT NULL DEFAULT 0,
  risk_status TEXT NOT NULL DEFAULT 'clear' CHECK (risk_status IN ('clear', 'watchlist', 'high_risk', 'blocked')),
  flags TEXT NOT NULL DEFAULT '[]',
  payout_hold INTEGER NOT NULL DEFAULT 0,
  manual_override_reason TEXT NOT NULL DEFAULT '',
  last_evaluated_at TEXT NOT NULL,
  PRIMARY KEY (platform_id, user_id)
);

CREATE TABLE IF NOT EXISTS fraud_signals (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  signal_code TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  score_delta INTEGER NOT NULL DEFAULT 0,
  details TEXT NOT NULL DEFAULT '{}',
  resolved_at TEXT,
  resolved_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fraud_cases (
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  review_status TEXT NOT NULL DEFAULT 'pending_review' CHECK (review_status IN ('none', 'pending_review', 'approved', 'approved_hold', 'confirmed_blocked', 'cleared', 'whitelisted')),
  cluster_key TEXT NOT NULL DEFAULT '',
  trigger_reason TEXT NOT NULL DEFAULT '',
  review_note TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT,
  reviewed_by_type TEXT NOT NULL DEFAULT '',
  reviewed_at TEXT,
  ai_verdict TEXT,
  ai_confidence REAL,
  ai_summary TEXT,
  ai_recommended_action TEXT,
  ai_reviewed_at TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (platform_id, user_id)
);

CREATE TABLE IF NOT EXISTS fraud_whitelist (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_a_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  user_b_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (platform_id, user_a_id, user_b_id)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  platform_id TEXT,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  diff TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS internal_surveys (
  id TEXT PRIMARY KEY,
  platform_id TEXT REFERENCES platforms(id) ON DELETE CASCADE,
  scope TEXT NOT NULL DEFAULT 'platform' CHECK (scope IN ('global', 'platform', 'user')),
  target_user_id TEXT REFERENCES platform_users(id) ON DELETE CASCADE,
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
  is_onboarding INTEGER NOT NULL DEFAULT 0,
  onboarding_profile_mapping_json TEXT NOT NULL DEFAULT '{}',
  expires_at TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_community INTEGER NOT NULL DEFAULT 0,
  is_boosted INTEGER NOT NULL DEFAULT 0,
  host_spend_p INTEGER NOT NULL DEFAULT 0,
  moderation_status TEXT NOT NULL DEFAULT 'active' CHECK (moderation_status IN ('active', 'flagged', 'hidden', 'removed')),
  moderation_note TEXT,
  moderated_by TEXT,
  moderated_at TEXT,
  flag_count INTEGER NOT NULL DEFAULT 0,
  host_notified_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS internal_survey_questions (
  id TEXT PRIMARY KEY,
  survey_id TEXT NOT NULL REFERENCES internal_surveys(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  question_text TEXT NOT NULL,
  question_type TEXT NOT NULL DEFAULT 'regular' CHECK (question_type IN ('screener', 'regular', 'quality_check')),
  answer_format TEXT NOT NULL DEFAULT 'single_choice' CHECK (answer_format IN ('single_choice', 'text')),
  options_json TEXT NOT NULL DEFAULT '[]',
  expected_answer TEXT,
  quality_weight INTEGER NOT NULL DEFAULT 5
);

CREATE TABLE IF NOT EXISTS internal_survey_completions (
  id TEXT PRIMARY KEY,
  survey_id TEXT NOT NULL REFERENCES internal_surveys(id) ON DELETE CASCADE,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  answers_json TEXT NOT NULL DEFAULT '{}',
  outcome TEXT NOT NULL DEFAULT 'completed' CHECK (outcome IN ('completed', 'screened_out', 'failed_quality')),
  passed_checks INTEGER NOT NULL DEFAULT 1,
  quality_score INTEGER NOT NULL DEFAULT 0,
  reward_credited INTEGER NOT NULL DEFAULT 0,
  xp_credited INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE (survey_id, user_id)
);

CREATE TABLE IF NOT EXISTS community_survey_flags (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  survey_id TEXT NOT NULL REFERENCES internal_surveys(id) ON DELETE CASCADE,
  reporter_user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (reason IN ('spam', 'phishing', 'inappropriate', 'harassment', 'other')),
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'actioned')),
  created_at TEXT NOT NULL,
  UNIQUE (survey_id, reporter_user_id)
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
  pools_initialized INTEGER NOT NULL DEFAULT 0,
  getting_low_threshold_p BIGINT NOT NULL DEFAULT 0,
  low_threshold_p BIGINT NOT NULL DEFAULT 0,
  pool_thresholds_json TEXT NOT NULL DEFAULT '{}',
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
  updated_by TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_financial_ledger (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  entry_type TEXT NOT NULL,
  category TEXT NOT NULL,
  master_delta_p BIGINT NOT NULL DEFAULT 0,
  user_delta_p BIGINT NOT NULL DEFAULT 0,
  platform_earned_p BIGINT NOT NULL DEFAULT 0,
  master_balance_after_p BIGINT NOT NULL DEFAULT 0,
  pool_deltas_json TEXT NOT NULL DEFAULT '{}',
  user_id TEXT,
  reference_type TEXT,
  reference_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  staff_id TEXT,
  idempotency_key TEXT NOT NULL,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  UNIQUE (platform_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS arena_games (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  engine_type TEXT NOT NULL CHECK (engine_type IN ('tile_blitz', 'grid_recall', 'circuit_rush', 'combo_duel')),
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  skill_category TEXT NOT NULL DEFAULT '',
  display_setting_key TEXT NOT NULL,
  default_rules_json TEXT NOT NULL DEFAULT '{}',
  engine_ready INTEGER NOT NULL DEFAULT 0,
  engine_version TEXT NOT NULL DEFAULT '1.0.0',
  is_active INTEGER NOT NULL DEFAULT 1,
  kill_switch_paused INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (platform_id, slug)
);

CREATE TABLE IF NOT EXISTS arena_modes (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  game_id TEXT NOT NULL REFERENCES arena_games(id) ON DELETE CASCADE,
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
  auto_spawn_enabled INTEGER NOT NULL DEFAULT 0,
  target_open_rooms INTEGER NOT NULL DEFAULT 1,
  max_entries_per_user_bracket INTEGER NOT NULL DEFAULT 1,
  daily_user_entry_cap INTEGER NOT NULL DEFAULT 20,
  rule_overrides_json TEXT NOT NULL DEFAULT '{}',
  tie_breaker_summary TEXT NOT NULL DEFAULT '',
  disconnect_policy_summary TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  kill_switch_paused INTEGER NOT NULL DEFAULT 0,
  is_archived INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (platform_id, game_id, mode_key)
);

CREATE TABLE IF NOT EXISTS arena_entry_tiers (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  mode_id TEXT NOT NULL REFERENCES arena_modes(id) ON DELETE CASCADE,
  tier_label TEXT NOT NULL,
  entry_fee_p BIGINT NOT NULL CHECK (entry_fee_p >= 1),
  platform_fee_bps INTEGER NOT NULL DEFAULT 500 CHECK (platform_fee_bps >= 0 AND platform_fee_bps <= 5000),
  base_payouts_json TEXT NOT NULL DEFAULT '[]',
  milestone_tables_json TEXT NOT NULL DEFAULT '[]',
  bounties_json TEXT NOT NULL DEFAULT '[]',
  min_collected_prize_p BIGINT NOT NULL DEFAULT 0,
  max_guaranteed_liability_p BIGINT NOT NULL DEFAULT 0,
  allow_arena_subsidy INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  kill_switch_paused INTEGER NOT NULL DEFAULT 0,
  is_archived INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS arena_legal_docs (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('master_terms', 'game_rules', 'eula', 'privacy_policy')),
  game_id TEXT REFERENCES arena_games(id) ON DELETE SET NULL,
  version INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  body_markdown TEXT NOT NULL DEFAULT '',
  significant_terms_overrides_json TEXT NOT NULL DEFAULT '{}',
  require_reconsent INTEGER NOT NULL DEFAULT 1,
  is_published INTEGER NOT NULL DEFAULT 1,
  published_by TEXT,
  published_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS arena_legal_acceptances (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  doc_id TEXT NOT NULL REFERENCES arena_legal_docs(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL,
  version INTEGER NOT NULL,
  ip_hash TEXT NOT NULL DEFAULT '',
  accepted_at TEXT NOT NULL,
  UNIQUE (platform_id, user_id, doc_id)
);

CREATE TABLE IF NOT EXISTS arena_tournaments (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  game_id TEXT NOT NULL REFERENCES arena_games(id) ON DELETE CASCADE,
  mode_id TEXT NOT NULL REFERENCES arena_modes(id) ON DELETE CASCADE,
  tier_id TEXT NOT NULL REFERENCES arena_entry_tiers(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'countdown', 'in_progress', 'settling', 'settled', 'cancelled_refunded', 'flagged_hold')),
  snapshot_config_json TEXT NOT NULL DEFAULT '{}',
  deterministic_seed TEXT NOT NULL DEFAULT '',
  deterministic_payload_json TEXT NOT NULL DEFAULT '{}',
  entrants_count INTEGER NOT NULL DEFAULT 0,
  min_entrants INTEGER NOT NULL,
  max_entrants INTEGER NOT NULL,
  opens_at TEXT NOT NULL,
  countdown_starts_at TEXT,
  registration_closes_at TEXT,
  submission_deadline_at TEXT,
  settled_at TEXT,
  total_held_p BIGINT NOT NULL DEFAULT 0,
  total_prizes_paid_p BIGINT NOT NULL DEFAULT 0,
  platform_fee_swept_p BIGINT NOT NULL DEFAULT 0,
  arena_subsidy_used_p BIGINT NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS arena_entries (
  id TEXT PRIMARY KEY,
  tournament_id TEXT NOT NULL REFERENCES arena_tournaments(id) ON DELETE CASCADE,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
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
  started_at TEXT,
  submitted_at TEXT,
  engine_version TEXT NOT NULL DEFAULT '1.0.0',
  checkpoint_moves_json TEXT NOT NULL DEFAULT '[]',
  checkpoint_updated_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (platform_id, hold_idempotency_key)
);

CREATE TABLE IF NOT EXISTS arena_replays (
  id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL REFERENCES arena_entries(id) ON DELETE CASCADE,
  tournament_id TEXT NOT NULL REFERENCES arena_tournaments(id) ON DELETE CASCADE,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  engine_version TEXT NOT NULL DEFAULT '1.0.0',
  input_log_json TEXT NOT NULL DEFAULT '[]',
  replay_summary_json TEXT NOT NULL DEFAULT '{}',
  client_reported_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  server_replayed_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  score_mismatch INTEGER NOT NULL DEFAULT 0,
  min_input_interval_ms INTEGER NOT NULL DEFAULT 0,
  anti_cheat_flags_json TEXT NOT NULL DEFAULT '[]',
  review_status TEXT NOT NULL DEFAULT 'clean' CHECK (review_status IN ('clean', 'held_for_staff', 'staff_approved', 'staff_voided')),
  reviewed_by TEXT,
  review_note TEXT NOT NULL DEFAULT '',
  reviewed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sec_events_ip ON user_security_events (platform_id, ip_hash);
CREATE INDEX IF NOT EXISTS idx_sec_events_device ON user_security_events (platform_id, device_hash);
CREATE INDEX IF NOT EXISTS idx_sec_events_user_time ON user_security_events (platform_id, user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_fraud_signals_user ON fraud_signals (platform_id, user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_request_nonces_exp ON request_nonces (expires_at);
CREATE INDEX IF NOT EXISTS idx_internal_surveys_scope ON internal_surveys (scope, platform_id, target_user_id, is_active);
CREATE INDEX IF NOT EXISTS idx_internal_survey_q_order ON internal_survey_questions (survey_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_internal_survey_comp_user ON internal_survey_completions (platform_id, user_id, survey_id);
CREATE INDEX IF NOT EXISTS idx_fin_ledger_platform_time ON platform_financial_ledger (platform_id, created_at);
CREATE INDEX IF NOT EXISTS idx_fin_ledger_type ON platform_financial_ledger (platform_id, entry_type, category);
CREATE INDEX IF NOT EXISTS idx_arena_games_platform ON arena_games (platform_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_arena_modes_game ON arena_modes (platform_id, game_id);
CREATE INDEX IF NOT EXISTS idx_arena_tiers_mode ON arena_entry_tiers (platform_id, mode_id);
CREATE INDEX IF NOT EXISTS idx_arena_legal_docs_plat ON arena_legal_docs (platform_id, doc_type, is_published, version);
CREATE INDEX IF NOT EXISTS idx_arena_legal_acc_user ON arena_legal_acceptances (platform_id, user_id, doc_type);
CREATE INDEX IF NOT EXISTS idx_arena_tournaments_plat_status ON arena_tournaments (platform_id, status, game_id, mode_id);
CREATE INDEX IF NOT EXISTS idx_arena_entries_user ON arena_entries (platform_id, user_id, status);
CREATE INDEX IF NOT EXISTS idx_arena_entries_tourn ON arena_entries (tournament_id, status);
CREATE INDEX IF NOT EXISTS idx_arena_replays_review ON arena_replays (platform_id, review_status, created_at);
CREATE INDEX IF NOT EXISTS idx_arena_entries_platform_created ON arena_entries (platform_id, created_at);
CREATE INDEX IF NOT EXISTS idx_arena_replays_platform_created ON arena_replays (platform_id, created_at);

CREATE TABLE IF NOT EXISTS moderation_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS moderation_blocked_words (
  id TEXT PRIMARY KEY,
  term TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT 'custom',
  match_mode TEXT NOT NULL DEFAULT 'contains' CHECK (match_mode IN ('contains', 'exact')),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_moderation_blocked_words_active ON moderation_blocked_words (is_active, category);
CREATE UNIQUE INDEX IF NOT EXISTS idx_platform_users_platform_username_lower ON platform_users (platform_id, LOWER(username));

CREATE TABLE IF NOT EXISTS alpha_feedback_submissions (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  answers_json TEXT NOT NULL DEFAULT '{}',
  questions_snapshot_json TEXT NOT NULL DEFAULT '[]',
  app_version TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE (platform_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_alpha_feedback_platform_time ON alpha_feedback_submissions (platform_id, created_at);

CREATE TABLE IF NOT EXISTS leaderboard_window_settlements (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  period TEXT NOT NULL CHECK (period IN ('daily', 'weekly', 'monthly')),
  window_start_iso TEXT NOT NULL,
  window_end_iso TEXT NOT NULL,
  funding_pool TEXT NOT NULL DEFAULT 'perks',
  winners_count INTEGER NOT NULL DEFAULT 0,
  total_awarded_p BIGINT NOT NULL DEFAULT 0,
  total_awarded_xp INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'settled',
  triggered_by TEXT NOT NULL DEFAULT 'auto',
  settled_at TEXT NOT NULL,
  UNIQUE (platform_id, period, window_start_iso)
);

CREATE TABLE IF NOT EXISTS leaderboard_podium_awards (
  id TEXT PRIMARY KEY,
  settlement_id TEXT NOT NULL REFERENCES leaderboard_window_settlements(id) ON DELETE CASCADE,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  period TEXT NOT NULL CHECK (period IN ('daily', 'weekly', 'monthly')),
  window_start_iso TEXT NOT NULL,
  window_end_iso TEXT NOT NULL,
  rank INTEGER NOT NULL,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  username TEXT NOT NULL,
  net_earnings_p BIGINT NOT NULL DEFAULT 0,
  net_surveys_completed INTEGER NOT NULL DEFAULT 0,
  requested_p BIGINT NOT NULL DEFAULT 0,
  awarded_p BIGINT NOT NULL DEFAULT 0,
  awarded_xp INTEGER NOT NULL DEFAULT 0,
  drop_table_key TEXT,
  awarded_drop_count INTEGER NOT NULL DEFAULT 0,
  badge_key TEXT,
  capped_reasons_json TEXT NOT NULL DEFAULT '[]',
  settled_at TEXT NOT NULL,
  UNIQUE (platform_id, period, window_start_iso, user_id)
);

CREATE INDEX IF NOT EXISTS idx_lb_settlements_plat_period ON leaderboard_window_settlements (platform_id, period, settled_at);
CREATE INDEX IF NOT EXISTS idx_lb_podium_plat_period ON leaderboard_podium_awards (platform_id, period, window_start_iso, rank);

CREATE TABLE IF NOT EXISTS activity_feed_events (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES platform_users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  actor_handle TEXT NOT NULL,
  amount_p BIGINT,
  amount_xp INTEGER,
  metric_value INTEGER,
  label TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  dedupe_key TEXT NOT NULL,
  visible_after TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (platform_id, dedupe_key)
);

CREATE INDEX IF NOT EXISTS idx_activity_feed_visible ON activity_feed_events (platform_id, visible_after DESC);
CREATE INDEX IF NOT EXISTS idx_activity_feed_user ON activity_feed_events (platform_id, user_id);

CREATE TABLE IF NOT EXISTS drop_grants (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  table_key TEXT NOT NULL DEFAULT 'default',
  source_type TEXT NOT NULL,
  source_ref_id TEXT,
  status TEXT NOT NULL DEFAULT 'sealed' CHECK (status IN ('sealed', 'opened', 'expired', 'revoked')),
  idempotency_key TEXT NOT NULL,
  granted_by TEXT,
  note TEXT,
  roll_result_json TEXT,
  expires_at TEXT,
  opened_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (platform_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS user_reward_inventory (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  item_type TEXT NOT NULL CHECK (item_type IN ('boost_24h', 'fee_free_payout_voucher', 'streak_shield', 'arena_ticket')),
  label TEXT NOT NULL,
  value_num INTEGER NOT NULL DEFAULT 0,
  quantity INTEGER NOT NULL DEFAULT 1,
  remaining_uses INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'consumed', 'expired', 'revoked')),
  source_grant_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  activated_at TEXT,
  expires_at TEXT,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS drop_audit_log (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  grant_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  table_key TEXT NOT NULL,
  source_type TEXT NOT NULL,
  action TEXT NOT NULL,
  rolled_entry_key TEXT,
  reward_type TEXT,
  requested_value INTEGER,
  awarded_value INTEGER,
  weight_snapshot_json TEXT NOT NULL DEFAULT '{}',
  capped_reasons_json TEXT NOT NULL DEFAULT '[]',
  pool_balance_after_p BIGINT,
  rng_ticket INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS group_drop_cycles (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  cycle_number INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'boost_live', 'completed')),
  target_clean_surveys INTEGER NOT NULL,
  current_clean_surveys INTEGER NOT NULL DEFAULT 0,
  boost_pct INTEGER NOT NULL DEFAULT 15,
  boost_duration_hours INTEGER NOT NULL DEFAULT 48,
  boost_starts_at TEXT,
  boost_ends_at TEXT,
  eligible_mode TEXT NOT NULL DEFAULT 'contributors_only' CHECK (eligible_mode IN ('contributors_only', 'all_eligible')),
  min_user_contributions INTEGER NOT NULL DEFAULT 1,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (platform_id, cycle_number)
);

CREATE TABLE IF NOT EXISTS group_drop_contributions (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  cycle_id TEXT NOT NULL REFERENCES group_drop_cycles(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL CHECK (source_type IN ('internal', 'cpx')),
  source_ref_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (platform_id, source_type, source_ref_id)
);

CREATE TABLE IF NOT EXISTS user_badges (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  badge_key TEXT NOT NULL,
  tier TEXT NOT NULL DEFAULT 'bronze',
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  source_type TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  is_suppressed INTEGER NOT NULL DEFAULT 0,
  suppressed_reason TEXT,
  awarded_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (platform_id, user_id, badge_key)
);

CREATE TABLE IF NOT EXISTS profile_reports (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  reported_user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  reporter_user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (reason IN ('inappropriate_bio', 'impersonation', 'spam_scam', 'harassment', 'other')),
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'actioned')),
  resolution_note TEXT,
  resolved_by TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS badge_definitions (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  badge_key TEXT NOT NULL,
  tier TEXT NOT NULL DEFAULT 'bronze' CHECK (tier IN ('bronze', 'silver', 'gold', 'mythic')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'custom' CHECK (source_type IN ('streak', 'percentile', 'group_drop', 'podium', 'level', 'perk', 'arena', 'custom')),
  target INTEGER NOT NULL DEFAULT 1,
  rules_json TEXT NOT NULL DEFAULT '{}',
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (platform_id, badge_key)
);

CREATE INDEX IF NOT EXISTS idx_drop_grants_user_status ON drop_grants (platform_id, user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_drop_grants_source ON drop_grants (platform_id, source_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reward_inv_user_active ON user_reward_inventory (platform_id, user_id, item_type, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_drop_audit_plat_created ON drop_audit_log (platform_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_drop_audit_grant ON drop_audit_log (platform_id, grant_id);
CREATE INDEX IF NOT EXISTS idx_internal_surveys_community_mod ON internal_surveys (platform_id, is_community, moderation_status, is_active, created_at);
CREATE INDEX IF NOT EXISTS idx_internal_surveys_host_created ON internal_surveys (platform_id, is_community, created_by, created_at);
CREATE INDEX IF NOT EXISTS idx_comm_flags_plat_status ON community_survey_flags (platform_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_group_drop_cycles_plat_status ON group_drop_cycles (platform_id, status, cycle_number DESC);
CREATE INDEX IF NOT EXISTS idx_group_drop_contrib_cycle_user ON group_drop_contributions (platform_id, cycle_id, user_id);
CREATE INDEX IF NOT EXISTS idx_user_badges_user ON user_badges (platform_id, user_id, awarded_at DESC);
CREATE INDEX IF NOT EXISTS idx_profile_reports_plat_status ON profile_reports (platform_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_profile_reports_target ON profile_reports (platform_id, reported_user_id, status);
CREATE INDEX IF NOT EXISTS idx_badge_defs_plat_active ON badge_definitions (platform_id, is_active, sort_order, badge_key);

CREATE TABLE IF NOT EXISTS friend_invite_codes (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  uses_count INTEGER NOT NULL DEFAULT 0,
  max_uses INTEGER NOT NULL DEFAULT 10,
  expires_at TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE (platform_id, code)
);

CREATE TABLE IF NOT EXISTS friendships (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_low_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  user_high_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  requested_by TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'blocked')),
  blocked_by TEXT,
  origin TEXT NOT NULL DEFAULT 'username' CHECK (origin IN ('username', 'invite_link', 'referral')),
  pair_streak_weeks INTEGER NOT NULL DEFAULT 0,
  last_settled_window_start TEXT,
  cooldown_until TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (platform_id, user_low_id, user_high_id)
);

CREATE TABLE IF NOT EXISTS friend_streak_settlements (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  friendship_id TEXT NOT NULL REFERENCES friendships(id) ON DELETE CASCADE,
  user_low_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  user_high_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  window_start_iso TEXT NOT NULL,
  window_end_iso TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('paid', 'skipped_inactive', 'skipped_fraud', 'skipped_cap', 'skipped_pool_floor', 'skipped_unlinked')),
  low_surveys INTEGER NOT NULL DEFAULT 0,
  high_surveys INTEGER NOT NULL DEFAULT 0,
  streak_week_num INTEGER NOT NULL DEFAULT 0,
  requested_per_user_p BIGINT NOT NULL DEFAULT 0,
  awarded_low_p BIGINT NOT NULL DEFAULT 0,
  awarded_high_p BIGINT NOT NULL DEFAULT 0,
  awarded_xp INTEGER NOT NULL DEFAULT 0,
  skip_reason TEXT,
  capped_reasons_json TEXT NOT NULL DEFAULT '[]',
  settled_by TEXT NOT NULL DEFAULT 'auto',
  settled_at TEXT NOT NULL,
  UNIQUE (platform_id, friendship_id, window_start_iso)
);

CREATE TABLE IF NOT EXISTS friend_vaults (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  current_streak_weeks INTEGER NOT NULL DEFAULT 0,
  max_members INTEGER NOT NULL DEFAULT 4,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS friend_vault_members (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  vault_id TEXT NOT NULL REFERENCES friend_vaults(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  status TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'left', 'kicked')),
  invited_by TEXT,
  joined_at TEXT,
  left_at TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (platform_id, vault_id, user_id)
);

CREATE TABLE IF NOT EXISTS friend_vault_settlements (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  vault_id TEXT NOT NULL REFERENCES friend_vaults(id) ON DELETE CASCADE,
  window_start_iso TEXT NOT NULL,
  window_end_iso TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('paid', 'partial_paid', 'skipped_incomplete', 'skipped_fraud', 'skipped_cap', 'skipped_pool_floor')),
  target_surveys_per_member INTEGER NOT NULL DEFAULT 0,
  eligible_members_count INTEGER NOT NULL DEFAULT 0,
  active_members_count INTEGER NOT NULL DEFAULT 0,
  streak_week_num INTEGER NOT NULL DEFAULT 0,
  total_awarded_p BIGINT NOT NULL DEFAULT 0,
  total_awarded_xp INTEGER NOT NULL DEFAULT 0,
  skip_reason TEXT,
  settled_by TEXT NOT NULL DEFAULT 'auto',
  settled_at TEXT NOT NULL,
  UNIQUE (platform_id, vault_id, window_start_iso)
);

CREATE TABLE IF NOT EXISTS friend_vault_member_payouts (
  id TEXT PRIMARY KEY,
  settlement_id TEXT NOT NULL REFERENCES friend_vault_settlements(id) ON DELETE CASCADE,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  vault_id TEXT NOT NULL REFERENCES friend_vaults(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  surveys_completed INTEGER NOT NULL DEFAULT 0,
  requested_p BIGINT NOT NULL DEFAULT 0,
  awarded_p BIGINT NOT NULL DEFAULT 0,
  awarded_xp INTEGER NOT NULL DEFAULT 0,
  boost_pct_requested INTEGER NOT NULL DEFAULT 0,
  boost_pct_applied INTEGER NOT NULL DEFAULT 0,
  drop_grant_id TEXT,
  status TEXT NOT NULL,
  capped_reasons_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  UNIQUE (settlement_id, user_id)
);

CREATE TABLE IF NOT EXISTS user_nudge_preferences (
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  nudges_enabled INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (platform_id, user_id)
);

CREATE TABLE IF NOT EXISTS user_nudge_states (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  nudge_key TEXT NOT NULL,
  window_start_iso TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('dismissed', 'snoozed')),
  snoozed_until TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (platform_id, user_id, nudge_key, window_start_iso)
);

CREATE INDEX IF NOT EXISTS idx_friend_invites_user ON friend_invite_codes (platform_id, user_id, is_active);
CREATE INDEX IF NOT EXISTS idx_friendships_low ON friendships (platform_id, user_low_id, status);
CREATE INDEX IF NOT EXISTS idx_friendships_high ON friendships (platform_id, user_high_id, status);
CREATE INDEX IF NOT EXISTS idx_friend_streak_settle_plat ON friend_streak_settlements (platform_id, window_start_iso, settled_at DESC);
CREATE INDEX IF NOT EXISTS idx_friend_vaults_owner ON friend_vaults (platform_id, owner_user_id, status);
CREATE INDEX IF NOT EXISTS idx_friend_vault_members_user ON friend_vault_members (platform_id, user_id, status);
CREATE INDEX IF NOT EXISTS idx_friend_vault_members_vault ON friend_vault_members (platform_id, vault_id, status);
CREATE INDEX IF NOT EXISTS idx_friend_vault_settle_plat ON friend_vault_settlements (platform_id, window_start_iso, settled_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_nudge_states_lookup ON user_nudge_states (platform_id, user_id, window_start_iso);
