import type {
  AdminInternalSurvey,
  AdminInternalSurveyResponses,
  AdminLevelsSnapshot,
  AdminArenaStudioSnapshot,
  AdminOnboardingConfig,
  AdminPerk,
  AdminPlatformInfo,
  AdminPlatformMaintenanceState,
  AdminPostbackLogResponse,
  AdminSystemEnvStatus,
  AdminThirdPartySurveysOverview,
  AdminAlphaFeedbackResponse,
  AlphaFeedbackAnswerValue,
  AlphaFeedbackStatusResponse,
  AnalyticsTimeframe,
  ArenaEntryRecord,
  ArenaEntryTier,
  ArenaGame,
  ArenaLeaderboardRow,
  ArenaLegalDoc,
  ArenaMode,
  ArenaReplayRecord,
  ArenaSessionStateResponse,
  ArenaSessionSubmitResponse,
  ArenaSignificantTerms,
  ArenaTournament,
  ChatMessage,
  DisplaySettings,
  FinanceCategory,
  FinancePoolKey,
  FraudCaseDetail,
  FraudOverviewResponse,
  FraudPolicyConfig,
  BulkFraudAction,
  GlobalAnalyticsSnapshot,
  InternalSurveyDetail,
  InternalSurveyStepCheckResult,
  InternalSurveySubmitResult,
  InternalSurveySummary,
  LeaderboardPeriod,
  LedgerEntry,
  TieredLeaderboardResponse,
  LevelDefinition,
  OnboardingFundingSource,
  PayoutRecord,
  Perk,
  PlatformAccessMode,
  PlatformAnalyticsSnapshot,
  PlatformApiKeyInfo,
  PlatformExternalKeyInfo,
  PlatformFinanceSummary,
  PlatformLevelConfig,
  PlatformMaintenanceStatus,
  PlatformRates,
  BlockedWordRecord,
  ModerationCheckResult,
  ModerationMatchMode,
  ModerationWordCategory,
  MilestonePassResponse,
  StaffProfile,
  StructuredDemographics,
  Survey,
  TileBlitzMove,
  TreasuryWarningBasis,
  UserAnalyticsSnapshot,
  UserArenaOverview,
  UserProfile,
  UserRiskSummary,
} from '../types';

export type { Survey, UserProfile, LeaderboardEntry } from '../types';

interface ApiEnvelope<T> {
  ok: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
}

const viteEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};

function computeLightweightDeviceDigest(): string {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return '';
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  const raw = [
    navigator.language || '',
    navigator.platform || '',
    String(navigator.hardwareConcurrency || ''),
    `${window.screen?.width || 0}x${window.screen?.height || 0}x${window.screen?.colorDepth || 0}`,
    tz,
  ].join('|');
  // Non-cryptographic fast 64-bit FNV-1a digest hashed server-side with IP_HASH_SALT
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `fp_${(h1 >>> 0).toString(16)}${(h2 >>> 0).toString(16)}`;
}

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

const normalizeApiBase = (raw?: string): string => {
  const trimmed = raw?.trim().replace(/\/+$/, '') ?? '';
  if (!trimmed) return '';
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
};

const USER_SESSION_STORAGE_KEY = 'ss_user_session_v1';
const STAFF_TOKEN_STORAGE_KEY = 'ss_staff_token_v1';

class DataService {
  private apiBase = normalizeApiBase(viteEnv.VITE_API_BASE_URL);
  private adminApiBase = normalizeApiBase(viteEnv.VITE_ADMIN_API_BASE_URL) || this.apiBase;

  private userToken: string | null = null;
  private refreshToken: string | null = null;
  private refreshPromise: Promise<{
    accessToken: string | null;
    invalidated: boolean;
    code?: string;
    message?: string;
  }> | null = null;
  private staffToken: string | null = null;
  private onUserSessionInvalidated: ((code: string, message: string) => void) | null = null;
  private onPlatformMaintenance: ((status: Partial<PlatformMaintenanceStatus> & { message: string }) => void) | null = null;
  private deviceFingerprint = computeLightweightDeviceDigest();
  private timezone =
    typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone || '' : '';

  constructor() {
    this.hydrateStoredSessions();
  }

  private hydrateStoredSessions() {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      const rawUser = window.localStorage.getItem(USER_SESSION_STORAGE_KEY);
      if (rawUser) {
        const parsed = JSON.parse(rawUser) as { accessToken?: unknown; refreshToken?: unknown };
        if (typeof parsed.accessToken === 'string' && parsed.accessToken) {
          this.userToken = parsed.accessToken;
        }
        if (typeof parsed.refreshToken === 'string' && parsed.refreshToken) {
          this.refreshToken = parsed.refreshToken;
        }
      }
      const rawStaff = window.localStorage.getItem(STAFF_TOKEN_STORAGE_KEY);
      if (rawStaff) {
        this.staffToken = rawStaff;
      }
    } catch {
      // Ignore storage access failures in restricted environments
    }
  }

  private persistUserSession() {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      if (this.userToken || this.refreshToken) {
        window.localStorage.setItem(
          USER_SESSION_STORAGE_KEY,
          JSON.stringify({
            accessToken: this.userToken,
            refreshToken: this.refreshToken,
          })
        );
      } else {
        window.localStorage.removeItem(USER_SESSION_STORAGE_KEY);
      }
    } catch {
      // Ignore storage access failures
    }
  }

  private persistStaffSession() {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      if (this.staffToken) {
        window.localStorage.setItem(STAFF_TOKEN_STORAGE_KEY, this.staffToken);
      } else {
        window.localStorage.removeItem(STAFF_TOKEN_STORAGE_KEY);
      }
    } catch {
      // Ignore storage access failures
    }
  }

  setOnUserSessionInvalidated(cb: ((code: string, message: string) => void) | null) {
    this.onUserSessionInvalidated = cb;
  }

  setOnPlatformMaintenance(
    cb: ((status: Partial<PlatformMaintenanceStatus> & { message: string }) => void) | null
  ) {
    this.onPlatformMaintenance = cb;
  }

  hasUserSession(): boolean {
    return Boolean(this.userToken || this.refreshToken);
  }

  getUserToken(): string | null {
    return this.userToken;
  }

  getStaffToken(): string | null {
    return this.staffToken;
  }

  setUserToken(token: string | null) {
    this.userToken = token;
    if (!token) {
      this.refreshToken = null;
    }
    this.persistUserSession();
  }

  setStaffToken(token: string | null) {
    this.staffToken = token;
    this.persistStaffSession();
  }

  private async refreshAccessToken(): Promise<{
    accessToken: string | null;
    invalidated: boolean;
    code?: string;
    message?: string;
  }> {
    if (!this.refreshToken) return { accessToken: null, invalidated: true };
    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    const tokenToRefresh = this.refreshToken;
    this.refreshPromise = (async () => {
      try {
        const res = await fetch(`${this.apiBase}/v1/auth/refresh`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Platform-Id': 'ss',
            ...(this.deviceFingerprint ? { 'X-Device-Fingerprint': this.deviceFingerprint } : {}),
            ...(this.timezone ? { 'X-Timezone': this.timezone } : {}),
          },
          body: JSON.stringify({ refreshToken: tokenToRefresh }),
        });
        const rawText = await res.text();
        const json = rawText
          ? (JSON.parse(rawText) as ApiEnvelope<{ accessToken: string; refreshToken?: string }>)
          : null;
        if (!res.ok || !json?.ok || !json.data?.accessToken) {
          const isAuthRejection = res.status === 401 || res.status === 403;
          return {
            accessToken: null,
            invalidated: isAuthRejection,
            code: json?.error?.code,
            message: json?.error?.message,
          };
        }
        this.userToken = json.data.accessToken;
        if (json.data.refreshToken) {
          this.refreshToken = json.data.refreshToken;
        }
        this.persistUserSession();
        return { accessToken: this.userToken, invalidated: false };
      } catch {
        return { accessToken: null, invalidated: false };
      } finally {
        this.refreshPromise = null;
      }
    })();

    return this.refreshPromise;
  }

  private async request<T>(
    base: string,
    path: string,
    options: RequestInit = {},
    token: string | null = null,
    platformHeader?: string,
    isRetry = false
  ): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(platformHeader ? { 'X-Platform-Id': platformHeader } : {}),
      ...(this.deviceFingerprint ? { 'X-Device-Fingerprint': this.deviceFingerprint } : {}),
      ...(this.timezone ? { 'X-Timezone': this.timezone } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers as Record<string, string> | undefined),
    };

    const res = await fetch(`${base}${path}`, {
      ...options,
      headers,
    });

    const rawText = await res.text();
    let json: ApiEnvelope<T> | null = null;
    try {
      json = rawText ? (JSON.parse(rawText) as ApiEnvelope<T>) : null;
    } catch {
      throw new ApiError(
        res.status >= 500
          ? `Server temporarily unavailable (${res.status}). Please retry in a moment.`
          : `Unexpected non-JSON response (${res.status}).`,
        res.status
      );
    }
    if (!res.ok || !json?.ok) {
      const errCode = json?.error?.code;
      const errMsg = json?.error?.message || `Request failed (${res.status})`;

      const shouldSkipRefresh =
        errCode === 'ACCOUNT_INACTIVE' || errCode === 'SESSION_REVOKED';

      if (
        !isRetry &&
        token &&
        this.userToken &&
        this.refreshToken &&
        path !== '/v1/auth/refresh' &&
        !shouldSkipRefresh &&
        res.status === 401
      ) {
        if (token !== this.userToken) {
          return this.request<T>(base, path, options, this.userToken, platformHeader, true);
        }
        const refreshResult = await this.refreshAccessToken();
        if (refreshResult.accessToken) {
          return this.request<T>(base, path, options, refreshResult.accessToken, platformHeader, true);
        }
        if (refreshResult.invalidated) {
          if (this.userToken === token || this.refreshToken) {
            this.userToken = null;
            this.refreshToken = null;
            this.persistUserSession();
            this.onUserSessionInvalidated?.(
              refreshResult.code || errCode || 'UNAUTHORIZED',
              refreshResult.message || errMsg
            );
          }
          throw new ApiError(refreshResult.message || errMsg, res.status, refreshResult.code || errCode);
        }
        // Transient network/server error while refreshing: do not clear stored session
        throw new ApiError(errMsg, res.status, errCode);
      }

      if (
        token &&
        token === this.userToken &&
        (errCode === 'ACCOUNT_INACTIVE' ||
          errCode === 'SESSION_REVOKED' ||
          errCode === 'INVALID_TOKEN' ||
          res.status === 401)
      ) {
        this.userToken = null;
        this.refreshToken = null;
        this.persistUserSession();
        this.onUserSessionInvalidated?.(errCode || 'UNAUTHORIZED', errMsg);
      }
      if (errCode === 'PLATFORM_MAINTENANCE') {
        const details = (json?.error?.details ?? {}) as Partial<PlatformMaintenanceStatus>;
        this.onPlatformMaintenance?.({
          phase: details.phase || 'active',
          message: details.message ?? errMsg,
          graceEndsAt: details.graceEndsAt ?? null,
          activeAt: details.activeAt ?? null,
          serverNow: details.serverNow,
          bypassed: false,
        });
      }
      if (token && token === this.staffToken && res.status === 401) {
        this.staffToken = null;
        this.persistStaffSession();
      }
      throw new ApiError(errMsg, res.status, errCode);
    }
    return json.data as T;
  }

  // ==================== Platform User API (ss.api.domain) ====================

  async getPlatformStatus(): Promise<PlatformMaintenanceStatus> {
    return this.request<PlatformMaintenanceStatus>(
      this.apiBase,
      '/v1/platform/status',
      {},
      this.userToken,
      'ss'
    );
  }

  async register(input: {
    email: string;
    password: string;
    username: string;
    referralCode?: string;
    turnstileToken?: string;
  }): Promise<{ accessToken: string; refreshToken: string; user: UserProfile }> {
    const data = await this.request<{ accessToken: string; refreshToken: string; user: UserProfile }>(
      this.apiBase,
      '/v1/auth/register',
      {
        method: 'POST',
        body: JSON.stringify(input),
        headers: input.turnstileToken ? { 'X-Turnstile-Token': input.turnstileToken } : undefined,
      },
      null,
      'ss'
    );
    this.userToken = data.accessToken;
    this.refreshToken = data.refreshToken || null;
    this.persistUserSession();
    return data;
  }

  async login(input: {
    email: string;
    password: string;
    turnstileToken?: string;
  }): Promise<{ accessToken: string; refreshToken: string; user: UserProfile }> {
    const data = await this.request<{ accessToken: string; refreshToken: string; user: UserProfile }>(
      this.apiBase,
      '/v1/auth/login',
      {
        method: 'POST',
        body: JSON.stringify(input),
        headers: input.turnstileToken ? { 'X-Turnstile-Token': input.turnstileToken } : undefined,
      },
      null,
      'ss'
    );
    this.userToken = data.accessToken;
    this.refreshToken = data.refreshToken || null;
    this.persistUserSession();
    return data;
  }

  async logout(): Promise<void> {
    if (this.userToken) {
      try {
        await this.request(
          this.apiBase,
          '/v1/auth/logout',
          {
            method: 'POST',
            body: JSON.stringify(this.refreshToken ? { refreshToken: this.refreshToken } : {}),
          },
          this.userToken,
          'ss'
        );
      } catch {
        // Ignore network errors on logout
      }
    }
    this.userToken = null;
    this.refreshToken = null;
    this.persistUserSession();
  }

  async getUserProfile(): Promise<UserProfile> {
    return this.request<UserProfile>(this.apiBase, '/v1/me', {}, this.userToken, 'ss');
  }

  async updateProfile(input: {
    location?: string;
    demographics?: Partial<StructuredDemographics>;
    activityFeedOptOut?: boolean;
  }): Promise<UserProfile> {
    return this.request<UserProfile>(
      this.apiBase,
      '/v1/me',
      { method: 'PATCH', body: JSON.stringify(input) },
      this.userToken,
      'ss'
    );
  }

  async getInternalSurveys(): Promise<InternalSurveySummary[]> {
    return this.request<InternalSurveySummary[]>(this.apiBase, '/v1/internal-surveys', {}, this.userToken, 'ss');
  }

  async getInternalSurveyDetail(surveyId: string): Promise<InternalSurveyDetail> {
    return this.request<InternalSurveyDetail>(
      this.apiBase,
      `/v1/internal-surveys/${encodeURIComponent(surveyId)}`,
      {},
      this.userToken,
      'ss'
    );
  }

  async checkInternalSurveyStep(
    surveyId: string,
    payload: { questionId: string; answer: string; answers: Record<string, string> }
  ): Promise<InternalSurveyStepCheckResult> {
    return this.request<InternalSurveyStepCheckResult>(
      this.apiBase,
      `/v1/surveys/internal/${encodeURIComponent(surveyId)}/check-step`,
      { method: 'POST', body: JSON.stringify(payload) },
      this.userToken,
      'ss'
    );
  }

  async submitInternalSurvey(surveyId: string, answers: Record<string, string>): Promise<InternalSurveySubmitResult> {
    return this.request<InternalSurveySubmitResult>(
      this.apiBase,
      `/v1/surveys/internal/${encodeURIComponent(surveyId)}/submit`,
      { method: 'POST', body: JSON.stringify({ answers }) },
      this.userToken,
      'ss'
    );
  }

  async getPerks(): Promise<Perk[]> {
    return this.request<Perk[]>(this.apiBase, '/v1/perks', {}, this.userToken, 'ss');
  }

  async claimPerk(
    perkId: string,
    optionValue?: string
  ): Promise<{
    removedPerkId: string;
    creditedReward: number;
    creditedExp: number;
    grantedDropsCount?: number;
    dropTableKey?: string | null;
    awardedBadgeKey?: string | null;
    awardedBadgeTitle?: string | null;
    balance: number;
    xp: number;
    level: number;
  }> {
    return this.request(
      this.apiBase,
      `/v1/perks/${perkId}/claim`,
      { method: 'POST', body: JSON.stringify({ optionValue }) },
      this.userToken,
      'ss'
    );
  }

  async getLeaderboard(period?: LeaderboardPeriod): Promise<TieredLeaderboardResponse> {
    const query = period ? `?period=${encodeURIComponent(period)}` : '';
    return this.request<TieredLeaderboardResponse>(
      this.apiBase,
      `/v1/leaderboard${query}`,
      {},
      this.userToken,
      'ss'
    );
  }

  async getActivityFeed(): Promise<import('../types').ActivityFeedResponse> {
    return this.request<import('../types').ActivityFeedResponse>(
      this.apiBase,
      '/v1/activity-feed',
      {},
      this.userToken,
      'ss'
    );
  }

  async getArenaHallOfFame(): Promise<import('../types').ArenaHallOfFameResponse> {
    return this.request<import('../types').ArenaHallOfFameResponse>(
      this.apiBase,
      '/v1/arena/hall-of-fame',
      {},
      this.userToken,
      'ss'
    );
  }

  async getPayouts(): Promise<PayoutRecord[]> {
    return this.request<PayoutRecord[]>(this.apiBase, '/v1/payouts', {}, this.userToken, 'ss');
  }

  async requestPayout(input: {
    method: 'paypal' | 'bank' | 'crypto';
    destination: string;
    amount: number;
    turnstileToken?: string;
  }): Promise<{ payout: PayoutRecord; balanceAfter: number }> {
    return this.request(
      this.apiBase,
      '/v1/payouts',
      {
        method: 'POST',
        body: JSON.stringify(input),
        headers: input.turnstileToken ? { 'X-Turnstile-Token': input.turnstileToken } : undefined,
      },
      this.userToken,
      'ss'
    );
  }

  async getLedger(): Promise<LedgerEntry[]> {
    return this.request<LedgerEntry[]>(this.apiBase, '/v1/ledger', {}, this.userToken, 'ss');
  }

  async getUserAnalytics(range: AnalyticsTimeframe = '30d'): Promise<UserAnalyticsSnapshot> {
    return this.request<UserAnalyticsSnapshot>(
      this.apiBase,
      `/v1/analytics?range=${encodeURIComponent(range)}`,
      {},
      this.userToken,
      'ss'
    );
  }

  async getLevelsPass(): Promise<MilestonePassResponse> {
    return this.request<MilestonePassResponse>(this.apiBase, '/v1/levels', {}, this.userToken, 'ss');
  }

  async claimLevelReward(
    levelNumber: number,
    rewardId?: string
  ): Promise<{
    creditedReward: number;
    creditedExp: number;
    claimedRewards: Array<{ id: string; title: string; amount: number; exp: number }>;
    balance: number;
    xp: number;
    level: number;
    user: UserProfile;
    milestonePass: MilestonePassResponse;
  }> {
    return this.request(
      this.apiBase,
      `/v1/levels/${levelNumber}/claim`,
      { method: 'POST', body: JSON.stringify(rewardId ? { rewardId } : {}) },
      this.userToken,
      'ss'
    );
  }

  async getChat(): Promise<ChatMessage[]> {
    return this.request<ChatMessage[]>(this.apiBase, '/v1/chat', {}, this.userToken, 'ss');
  }

  async sendChat(body: string): Promise<ChatMessage> {
    return this.request<ChatMessage>(
      this.apiBase,
      '/v1/chat',
      { method: 'POST', body: JSON.stringify({ body }) },
      this.userToken,
      'ss'
    );
  }

  // ==================== Admin / Core API (admin.api.domain) ====================

  async getBootstrapStatus(): Promise<{ needsBootstrap: boolean; requiresPasscode: boolean }> {
    return this.request(this.adminApiBase, '/v1/staff/bootstrap-status');
  }

  async bootstrapAdmin(input: {
    email: string;
    password: string;
    displayName?: string;
    bootstrapPasscode?: string;
  }): Promise<{ accessToken: string; staff: StaffProfile }> {
    const data = await this.request<{ accessToken: string; staff: StaffProfile }>(
      this.adminApiBase,
      '/v1/staff/bootstrap',
      { method: 'POST', body: JSON.stringify(input) }
    );
    this.staffToken = data.accessToken;
    this.persistStaffSession();
    return data;
  }

  async staffLogin(input: {
    email: string;
    password: string;
  }): Promise<{ accessToken: string; staff: StaffProfile }> {
    const data = await this.request<{ accessToken: string; staff: StaffProfile }>(
      this.adminApiBase,
      '/v1/staff/auth/login',
      { method: 'POST', body: JSON.stringify(input) }
    );
    this.staffToken = data.accessToken;
    this.persistStaffSession();
    return data;
  }

  async getStaffMe(): Promise<{ staff: StaffProfile }> {
    return this.request(this.adminApiBase, '/v1/staff/me', {}, this.staffToken);
  }

  async getAdminSystemEnvStatus(): Promise<AdminSystemEnvStatus> {
    return this.request<AdminSystemEnvStatus>(
      this.adminApiBase,
      '/v1/admin/system/env-status',
      {},
      this.staffToken
    );
  }

  async getAdminPlatforms(): Promise<AdminPlatformInfo[]> {
    return this.request<AdminPlatformInfo[]>(this.adminApiBase, '/v1/admin/platforms', {}, this.staffToken);
  }

  async createPlatform(input: {
    id: string;
    name: string;
    apiHost: string;
    webOrigins: string[];
    currencySymbol?: string;
  }): Promise<unknown> {
    return this.request(
      this.adminApiBase,
      '/v1/admin/platforms',
      { method: 'POST', body: JSON.stringify(input) },
      this.staffToken
    );
  }

  async updatePlatformSecurity(
    platformId: string,
    input: {
      accessMode?: PlatformAccessMode;
      requireTurnstile?: boolean;
      rateLimitRpm?: number;
      allowRegistration?: boolean;
      allowLogin?: boolean;
    }
  ): Promise<{
    platformId: string;
    accessMode: PlatformAccessMode;
    requireTurnstile: boolean;
    rateLimitRpm: number;
    allowRegistration?: boolean;
    allowLogin?: boolean;
  }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/platforms/${platformId}/security`,
      { method: 'PATCH', body: JSON.stringify(input) },
      this.staffToken
    );
  }

  async revokePlatformSessions(platformId: string): Promise<{
    platformId: string;
    sessionsRevokedAt: string;
    revokedSessionCount?: number;
    message: string;
  }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/platforms/${platformId}/revoke-sessions`,
      { method: 'POST' },
      this.staffToken
    );
  }

  async getAdminPlatformMaintenance(platformId: string): Promise<AdminPlatformMaintenanceState> {
    return this.request<AdminPlatformMaintenanceState>(
      this.adminApiBase,
      `/v1/admin/platforms/${encodeURIComponent(platformId)}/maintenance`,
      {},
      this.staffToken
    );
  }

  async updateAdminPlatformMaintenance(
    platformId: string,
    input: {
      enabled?: boolean;
      activateNow?: boolean;
      graceMinutes?: number;
      message?: string | null;
      addBypassUserId?: string;
      removeBypassUserId?: string;
      bypassUserIds?: string[];
    }
  ): Promise<AdminPlatformMaintenanceState> {
    return this.request<AdminPlatformMaintenanceState>(
      this.adminApiBase,
      `/v1/admin/platforms/${encodeURIComponent(platformId)}/maintenance`,
      { method: 'PATCH', body: JSON.stringify(input) },
      this.staffToken
    );
  }

  async getModerationBlockedWords(params?: {
    search?: string;
    category?: string;
  }): Promise<{ words: BlockedWordRecord[]; categories: ModerationWordCategory[] }> {
    const qs = new URLSearchParams();
    if (params?.search?.trim()) qs.set('search', params.search.trim());
    if (params?.category?.trim() && params.category !== 'all') qs.set('category', params.category.trim());
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request<{ words: BlockedWordRecord[]; categories: ModerationWordCategory[] }>(
      this.adminApiBase,
      `/v1/admin/moderation/blocked-words${suffix}`,
      {},
      this.staffToken
    );
  }

  async addModerationBlockedWords(input: {
    term?: string;
    terms?: string[];
    category?: ModerationWordCategory;
    matchMode?: ModerationMatchMode;
  }): Promise<{ added: BlockedWordRecord[]; skippedDuplicates: string[] }> {
    return this.request<{ added: BlockedWordRecord[]; skippedDuplicates: string[] }>(
      this.adminApiBase,
      '/v1/admin/moderation/blocked-words',
      { method: 'POST', body: JSON.stringify(input) },
      this.staffToken
    );
  }

  async updateModerationBlockedWord(
    id: string,
    input: {
      term?: string;
      category?: ModerationWordCategory;
      matchMode?: ModerationMatchMode;
      isActive?: boolean;
    }
  ): Promise<BlockedWordRecord> {
    return this.request<BlockedWordRecord>(
      this.adminApiBase,
      `/v1/admin/moderation/blocked-words/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(input) },
      this.staffToken
    );
  }

  async deleteModerationBlockedWord(id: string): Promise<{ deleted: boolean; id: string }> {
    return this.request<{ deleted: boolean; id: string }>(
      this.adminApiBase,
      `/v1/admin/moderation/blocked-words/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      this.staffToken
    );
  }

  async testModerationText(text: string): Promise<ModerationCheckResult> {
    return this.request<ModerationCheckResult>(
      this.adminApiBase,
      '/v1/admin/moderation/test-text',
      { method: 'POST', body: JSON.stringify({ text }) },
      this.staffToken
    );
  }

  async getPlatformApiKeys(platformId: string): Promise<PlatformApiKeyInfo[]> {
    return this.request<PlatformApiKeyInfo[]>(
      this.adminApiBase,
      `/v1/admin/platforms/${platformId}/api-keys`,
      {},
      this.staffToken
    );
  }

  async createPlatformApiKey(
    platformId: string,
    input: { label: string; rotateKeyId?: string; expiresInDays?: number }
  ): Promise<PlatformApiKeyInfo> {
    return this.request<PlatformApiKeyInfo>(
      this.adminApiBase,
      `/v1/admin/platforms/${platformId}/api-keys`,
      { method: 'POST', body: JSON.stringify(input) },
      this.staffToken
    );
  }

  async revokePlatformApiKey(platformId: string, keyId: string): Promise<{ id: string; revoked: boolean }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/platforms/${platformId}/api-keys/${keyId}`,
      { method: 'DELETE' },
      this.staffToken
    );
  }

  async getPlatformExternalKeys(platformId: string): Promise<PlatformExternalKeyInfo[]> {
    return this.request<PlatformExternalKeyInfo[]>(
      this.adminApiBase,
      `/v1/admin/platforms/${platformId}/external-keys`,
      {},
      this.staffToken
    );
  }

  async createPlatformExternalKey(
    platformId: string,
    input: { label: string; permissionScope: 'read_only' | 'read_write'; expiresInDays?: number }
  ): Promise<PlatformExternalKeyInfo> {
    return this.request<PlatformExternalKeyInfo>(
      this.adminApiBase,
      `/v1/admin/platforms/${platformId}/external-keys`,
      { method: 'POST', body: JSON.stringify(input) },
      this.staffToken
    );
  }

  async revokePlatformExternalKey(platformId: string, keyId: string): Promise<{ id: string; revoked: boolean }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/platforms/${platformId}/external-keys/${keyId}`,
      { method: 'DELETE' },
      this.staffToken
    );
  }

  async getGlobalConfig(): Promise<{
    features: DisplaySettings;
    rates: PlatformRates & { defaultBoostPct: number; boostSchedule?: any };
    social?: import('../types').SocialEconomyConfig;
  }> {
    return this.request(this.adminApiBase, '/v1/admin/configs/global', {}, this.staffToken);
  }

  async updateGlobalConfig(input: {
    features?: DisplaySettings;
    rates?: unknown;
    social?: import('../types').SocialEconomyConfig;
  }): Promise<any> {
    return this.request(
      this.adminApiBase,
      '/v1/admin/configs/global',
      { method: 'PUT', body: JSON.stringify(input) },
      this.staffToken
    );
  }

  async getPlatformConfig(platformId: string): Promise<{ global: any; platformOverrides: any; effectivePlatform: any }> {
    return this.request(this.adminApiBase, `/v1/admin/configs/${platformId}`, {}, this.staffToken);
  }

  async updatePlatformConfig(
    platformId: string,
    input: {
      features?: Record<string, unknown>;
      rates?: Record<string, unknown>;
      social?: Record<string, unknown>;
    }
  ): Promise<any> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/configs/${platformId}`,
      { method: 'PUT', body: JSON.stringify(input) },
      this.staffToken
    );
  }

  async resetPlatformConfigKey(platformId: string, key: string): Promise<any> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/configs/${platformId}/${encodeURIComponent(key)}`,
      { method: 'DELETE' },
      this.staffToken
    );
  }

  async getAdminUsers(platformId: string, q = ''): Promise<
    Array<{
      id: string;
      email: string;
      username: string;
      displayName: string;
      balance: number;
      xp: number;
      level: number;
      status: string;
      profileCompletenessPct: number;
      riskScore: number;
      riskStatus: string;
      payoutHold: boolean;
      hasOverrides: boolean;
      overrides: Record<string, unknown>;
    }>
  > {
    const query = q ? `?q=${encodeURIComponent(q)}` : '';
    return this.request(this.adminApiBase, `/v1/admin/${platformId}/users${query}`, {}, this.staffToken);
  }

  async getAdminUserDetail(platformId: string, userId: string): Promise<any> {
    return this.request(this.adminApiBase, `/v1/admin/${platformId}/users/${userId}`, {}, this.staffToken);
  }

  async applyUserRiskAction(
    platformId: string,
    userId: string,
    action: 'clear' | 'watchlist' | 'hold_payouts' | 'release_payouts' | 'block' | 'unblock',
    reason?: string
  ): Promise<UserRiskSummary> {
    return this.request<UserRiskSummary>(
      this.adminApiBase,
      `/v1/admin/${platformId}/users/${userId}/risk`,
      { method: 'PATCH', body: JSON.stringify({ action, reason }) },
      this.staffToken
    );
  }

  async getFraudOverview(platformId: string): Promise<FraudOverviewResponse> {
    return this.request<FraudOverviewResponse>(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/fraud/overview`,
      {},
      this.staffToken
    );
  }

  async getFraudCaseDetail(platformId: string, userId: string): Promise<FraudCaseDetail> {
    return this.request<FraudCaseDetail>(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/fraud/cases/${encodeURIComponent(userId)}`,
      {},
      this.staffToken
    );
  }

  async updateFraudPolicy(
    platformId: string,
    patch: Partial<FraudPolicyConfig>
  ): Promise<FraudPolicyConfig> {
    return this.request<FraudPolicyConfig>(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/fraud/policy`,
      { method: 'PUT', body: JSON.stringify(patch) },
      this.staffToken
    );
  }

  async applyBulkFraudAction(
    platformId: string,
    input: { userIds: string[]; action: BulkFraudAction; reason?: string }
  ): Promise<{ affectedCount: number; action: BulkFraudAction }> {
    return this.request<{ affectedCount: number; action: BulkFraudAction }>(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/fraud/bulk-action`,
      { method: 'POST', body: JSON.stringify(input) },
      this.staffToken
    );
  }

  async updateUserOverrides(
    platformId: string,
    userId: string,
    input: {
      boostPct?: number | null;
      displaySettings?: DisplaySettings;
      payoutMinOverride?: Partial<{ paypal: number; bank: number; crypto: number }>;
      reason?: string;
    }
  ): Promise<any> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${platformId}/users/${userId}/overrides`,
      { method: 'PUT', body: JSON.stringify(input) },
      this.staffToken
    );
  }

  async resetUserOverrideKey(platformId: string, userId: string, key: string): Promise<any> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${platformId}/users/${userId}/overrides/${encodeURIComponent(key)}`,
      { method: 'DELETE' },
      this.staffToken
    );
  }

  async adjustUserLedger(
    platformId: string,
    userId: string,
    input: { amount: number; xpDelta?: number; pool?: FinancePoolKey; reason: string }
  ): Promise<any> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${platformId}/users/${userId}/ledger-adjust`,
      { method: 'POST', body: JSON.stringify(input) },
      this.staffToken
    );
  }

  async resetAdminUserPassword(
    platformId: string,
    userId: string
  ): Promise<{ userId: string; username: string; temporaryPassword: string }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${platformId}/users/${userId}/reset-password`,
      { method: 'POST', body: JSON.stringify({}) },
      this.staffToken
    );
  }

  async getAdminPerks(platformId: string): Promise<AdminPerk[]> {
    return this.request<AdminPerk[]>(this.adminApiBase, `/v1/admin/${platformId}/perks`, {}, this.staffToken);
  }

  async createAdminPerk(platformId: string, input: Record<string, unknown>): Promise<any> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${platformId}/perks`,
      { method: 'POST', body: JSON.stringify(input) },
      this.staffToken
    );
  }

  async updateAdminPerk(platformId: string, perkId: string, input: Record<string, unknown>): Promise<any> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${platformId}/perks/${perkId}`,
      { method: 'PATCH', body: JSON.stringify(input) },
      this.staffToken
    );
  }

  async deleteAdminPerk(platformId: string, perkId: string): Promise<{ id: string; deleted: boolean }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${platformId}/perks/${perkId}`,
      { method: 'DELETE' },
      this.staffToken
    );
  }

  async getAdminInternalSurveys(platformId: string): Promise<AdminInternalSurvey[]> {
    return this.request<AdminInternalSurvey[]>(
      this.adminApiBase,
      `/v1/admin/${platformId}/internal-surveys`,
      {},
      this.staffToken
    );
  }

  async getAdminInternalSurveyResponses(
    platformId: string,
    surveyId: string
  ): Promise<AdminInternalSurveyResponses> {
    return this.request<AdminInternalSurveyResponses>(
      this.adminApiBase,
      `/v1/admin/${platformId}/internal-surveys/${encodeURIComponent(surveyId)}/responses`,
      {},
      this.staffToken
    );
  }

  async createAdminInternalSurvey(
    platformId: string,
    input: Record<string, unknown>
  ): Promise<AdminInternalSurvey> {
    return this.request<AdminInternalSurvey>(
      this.adminApiBase,
      `/v1/admin/${platformId}/internal-surveys`,
      { method: 'POST', body: JSON.stringify(input) },
      this.staffToken
    );
  }

  async updateAdminInternalSurvey(
    platformId: string,
    surveyId: string,
    input: Record<string, unknown>
  ): Promise<AdminInternalSurvey> {
    return this.request<AdminInternalSurvey>(
      this.adminApiBase,
      `/v1/admin/${platformId}/internal-surveys/${encodeURIComponent(surveyId)}`,
      { method: 'PATCH', body: JSON.stringify(input) },
      this.staffToken
    );
  }

  async deleteAdminInternalSurvey(
    platformId: string,
    surveyId: string
  ): Promise<{ id: string; deleted: boolean }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${platformId}/internal-surveys/${encodeURIComponent(surveyId)}`,
      { method: 'DELETE' },
      this.staffToken
    );
  }

  async seedAdminSampleInternalSurveys(
    platformId: string
  ): Promise<{ createdCount: number; skippedCount: number; surveys: AdminInternalSurvey[] }> {
    return this.request<{ createdCount: number; skippedCount: number; surveys: AdminInternalSurvey[] }>(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/internal-surveys/seed-samples`,
      { method: 'POST', body: '{}' },
      this.staffToken
    );
  }

  async getAdminPlatformOnboarding(platformId: string): Promise<AdminOnboardingConfig> {
    return this.request<AdminOnboardingConfig>(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/onboarding`,
      {},
      this.staffToken
    );
  }

  async updateAdminPlatformOnboarding(
    platformId: string,
    payload: {
      onboardingEnabled?: boolean;
      onboardingSurveyId?: string | null;
      onboardingFundingSource?: OnboardingFundingSource;
    }
  ): Promise<AdminOnboardingConfig> {
    return this.request<AdminOnboardingConfig>(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/onboarding`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      this.staffToken
    );
  }

  async seedAdminDefaultOnboardingSurvey(platformId: string): Promise<AdminOnboardingConfig> {
    return this.request<AdminOnboardingConfig>(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/onboarding/seed-default`,
      { method: 'POST', body: '{}' },
      this.staffToken
    );
  }

  async getAdminLevels(platformId: string): Promise<AdminLevelsSnapshot> {
    return this.request<AdminLevelsSnapshot>(
      this.adminApiBase,
      `/v1/admin/${platformId}/levels`,
      {},
      this.staffToken
    );
  }

  async saveAdminLevels(
    platformId: string,
    payload: {
      config: Pick<PlatformLevelConfig, 'isEnabled' | 'curveBaseXp' | 'curveGrowthFactor'>;
      levels: Array<Omit<LevelDefinition, 'platformId'>>;
    }
  ): Promise<AdminLevelsSnapshot> {
    return this.request<AdminLevelsSnapshot>(
      this.adminApiBase,
      `/v1/admin/${platformId}/levels`,
      { method: 'PUT', body: JSON.stringify(payload) },
      this.staffToken
    );
  }

  async getAdminPayouts(platformId: string, status?: string): Promise<PayoutRecord[]> {
    const query = status ? `?status=${encodeURIComponent(status)}` : '';
    return this.request(this.adminApiBase, `/v1/admin/${platformId}/payouts${query}`, {}, this.staffToken);
  }

  async reviewAdminPayout(
    platformId: string,
    payoutId: string,
    input: { status: 'approved' | 'paid' | 'rejected'; note?: string }
  ): Promise<any> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${platformId}/payouts/${payoutId}`,
      { method: 'PATCH', body: JSON.stringify(input) },
      this.staffToken
    );
  }

  async getAuditLogs(platformId?: string): Promise<any[]> {
    const query = platformId ? `?platformId=${encodeURIComponent(platformId)}` : '';
    return this.request(this.adminApiBase, `/v1/admin/audit-logs${query}`, {}, this.staffToken);
  }

  async getAdminFinance(
    platformId: string,
    filters?: { entryType?: string; category?: string; pool?: string; limit?: number }
  ): Promise<PlatformFinanceSummary> {
    const params = new URLSearchParams();
    if (filters?.entryType && filters.entryType !== 'all') params.set('entryType', filters.entryType);
    if (filters?.category && filters.category !== 'all') params.set('category', filters.category);
    if (filters?.pool && filters.pool !== 'all') params.set('pool', filters.pool);
    if (filters?.limit) params.set('limit', String(filters.limit));
    const qs = params.toString();
    return this.request<PlatformFinanceSummary>(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/finance${qs ? `?${qs}` : ''}`,
      {},
      this.staffToken
    );
  }

  async adjustAdminFinance(
    platformId: string,
    payload: {
      mode: 'delta' | 'set_master';
      amountP: number;
      pool?: FinancePoolKey;
      category: FinanceCategory;
      reason: string;
      idempotencyKey?: string;
    }
  ): Promise<PlatformFinanceSummary> {
    return this.request<PlatformFinanceSummary>(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/finance/adjust`,
      { method: 'POST', body: JSON.stringify(payload) },
      this.staffToken
    );
  }

  async transferAdminFinancePool(
    platformId: string,
    payload: {
      fromPool: FinancePoolKey;
      toPool: FinancePoolKey;
      amountP: number;
      reason: string;
      idempotencyKey?: string;
    }
  ): Promise<PlatformFinanceSummary> {
    return this.request<PlatformFinanceSummary>(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/finance/transfer`,
      { method: 'POST', body: JSON.stringify(payload) },
      this.staffToken
    );
  }

  async settleAdminThirdPartyFinance(
    platformId: string,
    payload: {
      amountP: number;
      overflowPool?: FinancePoolKey;
      reason: string;
      idempotencyKey?: string;
    }
  ): Promise<PlatformFinanceSummary> {
    return this.request<PlatformFinanceSummary>(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/finance/settle-3p`,
      { method: 'POST', body: JSON.stringify(payload) },
      this.staffToken
    );
  }

  async updateAdminFinanceThresholds(
    platformId: string,
    payload: {
      gettingLowThresholdP: number;
      lowThresholdP: number;
      warningBasis: TreasuryWarningBasis;
      poolThresholds?: Partial<
        Record<FinancePoolKey, { enabled: boolean; gettingLowThresholdP: number; lowThresholdP: number } | null>
      >;
    }
  ): Promise<PlatformFinanceSummary> {
    return this.request<PlatformFinanceSummary>(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/finance/thresholds`,
      { method: 'PUT', body: JSON.stringify(payload) },
      this.staffToken
    );
  }

  async upsertAdminPoolThreshold(
    platformId: string,
    pool: FinancePoolKey,
    payload: {
      enabled: boolean;
      gettingLowThresholdP: number;
      lowThresholdP: number;
    }
  ): Promise<PlatformFinanceSummary> {
    return this.request<PlatformFinanceSummary>(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/finance/thresholds/pools/${encodeURIComponent(pool)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      this.staffToken
    );
  }

  async deleteAdminPoolThreshold(platformId: string, pool: FinancePoolKey): Promise<PlatformFinanceSummary> {
    return this.request<PlatformFinanceSummary>(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/finance/thresholds/pools/${encodeURIComponent(pool)}`,
      { method: 'DELETE' },
      this.staffToken
    );
  }

  async updateAdminFinanceRates(
    platformId: string,
    payload: { pPerGbp: number; pPerEur: number; pPerUsd: number }
  ): Promise<PlatformFinanceSummary> {
    return this.request<PlatformFinanceSummary>(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/finance/rates`,
      { method: 'PUT', body: JSON.stringify(payload) },
      this.staffToken
    );
  }

  async getAdminPlatformAnalytics(
    platformId: string,
    range: AnalyticsTimeframe = '30d'
  ): Promise<PlatformAnalyticsSnapshot> {
    return this.request<PlatformAnalyticsSnapshot>(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/analytics?range=${encodeURIComponent(range)}`,
      {},
      this.staffToken
    );
  }

  async getAdminGlobalAnalytics(range: AnalyticsTimeframe = '30d'): Promise<GlobalAnalyticsSnapshot> {
    return this.request<GlobalAnalyticsSnapshot>(
      this.adminApiBase,
      `/v1/admin/analytics/global?range=${encodeURIComponent(range)}`,
      {},
      this.staffToken
    );
  }

  // Challenge Arena Core (User)
  async getArenaOverview(): Promise<UserArenaOverview> {
    return this.request<UserArenaOverview>(this.apiBase, '/v1/arena/overview', {}, this.userToken, 'ss');
  }

  async acceptArenaLegalDocs(docIds: string[]): Promise<{ acceptedCount: number; overview: UserArenaOverview }> {
    return this.request<{ acceptedCount: number; overview: UserArenaOverview }>(
      this.apiBase,
      '/v1/arena/legal-accept',
      { method: 'POST', body: JSON.stringify({ docIds }) },
      this.userToken,
      'ss'
    );
  }

  async getArenaTournamentTerms(
    tournamentId: string
  ): Promise<{ tournament: ArenaTournament | null; terms: ArenaSignificantTerms }> {
    return this.request<{ tournament: ArenaTournament | null; terms: ArenaSignificantTerms }>(
      this.apiBase,
      `/v1/arena/tournaments/${encodeURIComponent(tournamentId)}/terms`,
      {},
      this.userToken,
      'ss'
    );
  }

  async getArenaTierTerms(
    tierId: string
  ): Promise<{ tournament: ArenaTournament | null; terms: ArenaSignificantTerms }> {
    return this.request<{ tournament: ArenaTournament | null; terms: ArenaSignificantTerms }>(
      this.apiBase,
      `/v1/arena/tiers/${encodeURIComponent(tierId)}/terms`,
      {},
      this.userToken,
      'ss'
    );
  }

  async enterArenaTournament(
    tournamentId: string,
    input: { acceptedDocIds?: string[]; idempotencyKey?: string } = {}
  ): Promise<{ entry: ArenaEntryRecord; balanceAfter: number }> {
    return this.request<{ entry: ArenaEntryRecord; balanceAfter: number }>(
      this.apiBase,
      `/v1/arena/tournaments/${encodeURIComponent(tournamentId)}/enter`,
      { method: 'POST', body: JSON.stringify(input) },
      this.userToken,
      'ss'
    );
  }

  async enterArenaTier(
    tierId: string,
    input: { acceptedDocIds?: string[]; idempotencyKey?: string } = {}
  ): Promise<{ entry: ArenaEntryRecord; balanceAfter: number; tournamentId: string }> {
    return this.request<{ entry: ArenaEntryRecord; balanceAfter: number; tournamentId: string }>(
      this.apiBase,
      `/v1/arena/tiers/${encodeURIComponent(tierId)}/enter`,
      { method: 'POST', body: JSON.stringify(input) },
      this.userToken,
      'ss'
    );
  }

  async startArenaSession(
    entryId: string,
    clientEngineVersion?: string
  ): Promise<ArenaSessionStateResponse> {
    return this.request<ArenaSessionStateResponse>(
      this.apiBase,
      `/v1/arena/entries/${encodeURIComponent(entryId)}/start`,
      {
        method: 'POST',
        body: JSON.stringify(clientEngineVersion ? { clientEngineVersion } : {}),
      },
      this.userToken,
      'ss'
    );
  }

  async checkpointArenaSession(
    entryId: string,
    payload: { moves: TileBlitzMove[]; clientEngineVersion?: string }
  ): Promise<{ savedCount: number; checkpointUpdatedAt: string; remainingMs: number }> {
    return this.request<{ savedCount: number; checkpointUpdatedAt: string; remainingMs: number }>(
      this.apiBase,
      `/v1/arena/entries/${encodeURIComponent(entryId)}/checkpoint`,
      { method: 'POST', body: JSON.stringify(payload) },
      this.userToken,
      'ss'
    );
  }

  async submitArenaSession(
    entryId: string,
    payload: {
      moves: TileBlitzMove[];
      clientReportedScore: number;
      clientEngineVersion?: string;
      finishReason?: 'completed' | 'leave_early' | 'disconnect' | 'timeout';
    }
  ): Promise<ArenaSessionSubmitResponse> {
    return this.request<ArenaSessionSubmitResponse>(
      this.apiBase,
      `/v1/arena/entries/${encodeURIComponent(entryId)}/submit`,
      { method: 'POST', body: JSON.stringify(payload) },
      this.userToken,
      'ss'
    );
  }

  submitArenaSessionKeepalive(
    entryId: string,
    payload: {
      moves: TileBlitzMove[];
      clientReportedScore: number;
      clientEngineVersion?: string;
      finishReason?: 'disconnect' | 'leave_early';
    }
  ): void {
    if (typeof fetch === 'undefined' || !this.userToken) return;
    try {
      void fetch(`${this.apiBase}/v1/arena/entries/${encodeURIComponent(entryId)}/submit`, {
        method: 'POST',
        keepalive: true,
        headers: {
          'Content-Type': 'application/json',
          'X-Platform-Id': 'ss',
          Authorization: `Bearer ${this.userToken}`,
          ...(this.deviceFingerprint ? { 'X-Device-Fingerprint': this.deviceFingerprint } : {}),
          ...(this.timezone ? { 'X-Timezone': this.timezone } : {}),
        },
        body: JSON.stringify(payload),
      });
    } catch {
      // Ignore network errors during page teardown
    }
  }

  async getArenaTournamentLeaderboard(
    tournamentId: string
  ): Promise<{ leaderboard: ArenaLeaderboardRow[]; tournament?: import('../types').ArenaLeaderboardRoomMeta }> {
    return this.request<{ leaderboard: ArenaLeaderboardRow[]; tournament?: import('../types').ArenaLeaderboardRoomMeta }>(
      this.apiBase,
      `/v1/arena/tournaments/${encodeURIComponent(tournamentId)}/leaderboard`,
      {},
      this.userToken,
      'ss'
    );
  }

  // Challenge Arena Core Studio (Admin)
  async getAdminArenaStudio(platformId: string): Promise<AdminArenaStudioSnapshot> {
    return this.request<AdminArenaStudioSnapshot>(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/arena`,
      {},
      this.staffToken
    );
  }

  async updateAdminArenaGovernance(
    platformId: string,
    payload: {
      globalKillSwitchPaused?: boolean;
      refundUnstartedLobbies?: boolean;
      minInputIntervalMs?: number;
      autoHoldAnomalies?: boolean;
      autoSettleExpiredRooms?: boolean;
      sweepIntervalSec?: number;
      extraGraceBufferSec?: number;
      expiredPlayingEntryPolicy?: 'auto_submit_checkpoint' | 'forfeit';
      autoSettleAfterReplayReview?: boolean;
    }
  ): Promise<{ cancelledRoomsCount: number; refundedTotalP: number; snapshot: AdminArenaStudioSnapshot }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/arena/governance`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      this.staffToken
    );
  }

  async sweepExpiredAdminArenaTournaments(platformId: string): Promise<{
    platformId: string;
    sweptAt: string;
    checkedCount: number;
    settledCount: number;
    refundedCount: number;
    cancelledEmptyCount: number;
    heldCount: number;
    errorCount: number;
    outcomes: Array<{
      tournamentId: string;
      title: string;
      outcome: string;
      paidP?: number;
      refundedP?: number;
      entrantsCount?: number;
      reason?: string;
    }>;
    snapshot: AdminArenaStudioSnapshot;
  }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/arena/sweep-expired`,
      { method: 'POST', body: JSON.stringify({}) },
      this.staffToken
    );
  }

  async updateAdminArenaGame(
    platformId: string,
    gameId: string,
    payload: Partial<ArenaGame>
  ): Promise<{ game: ArenaGame; snapshot: AdminArenaStudioSnapshot }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/arena/games/${encodeURIComponent(gameId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      this.staffToken
    );
  }

  async saveAdminArenaMode(
    platformId: string,
    payload: Record<string, unknown>
  ): Promise<{ mode: ArenaMode; snapshot: AdminArenaStudioSnapshot }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/arena/modes`,
      { method: 'POST', body: JSON.stringify(payload) },
      this.staffToken
    );
  }

  async deleteAdminArenaMode(
    platformId: string,
    modeId: string
  ): Promise<{ deleted: boolean; archived?: boolean; snapshot: AdminArenaStudioSnapshot }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/arena/modes/${encodeURIComponent(modeId)}`,
      { method: 'DELETE' },
      this.staffToken
    );
  }

  async saveAdminArenaTier(
    platformId: string,
    payload: Record<string, unknown>
  ): Promise<{ tier: ArenaEntryTier; snapshot: AdminArenaStudioSnapshot }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/arena/tiers`,
      { method: 'POST', body: JSON.stringify(payload) },
      this.staffToken
    );
  }

  async deleteAdminArenaTier(
    platformId: string,
    tierId: string
  ): Promise<{ deleted: boolean; archived?: boolean; snapshot: AdminArenaStudioSnapshot }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/arena/tiers/${encodeURIComponent(tierId)}`,
      { method: 'DELETE' },
      this.staffToken
    );
  }

  async spawnAdminArenaTournament(
    platformId: string,
    payload: { tierId: string; title?: string }
  ): Promise<{ tournament: ArenaTournament; snapshot: AdminArenaStudioSnapshot }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/arena/tournaments`,
      { method: 'POST', body: JSON.stringify(payload) },
      this.staffToken
    );
  }

  async cancelRefundAdminArenaTournament(
    platformId: string,
    tournamentId: string,
    reason?: string
  ): Promise<{
    tournament: ArenaTournament;
    refundedCount: number;
    refundedTotalP: number;
    snapshot: AdminArenaStudioSnapshot;
  }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/arena/tournaments/${encodeURIComponent(tournamentId)}/cancel-refund`,
      { method: 'POST', body: JSON.stringify({ reason }) },
      this.staffToken
    );
  }

  async forceSettleAdminArenaTournament(
    platformId: string,
    tournamentId: string,
    payload: { note?: string } = {}
  ): Promise<{
    tournament: ArenaTournament;
    paidP: number;
    releasedP: number;
    rakeP: number;
    subsidyUsedP: number;
    snapshot: AdminArenaStudioSnapshot;
  }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/arena/tournaments/${encodeURIComponent(tournamentId)}/force-settle`,
      { method: 'POST', body: JSON.stringify(payload) },
      this.staffToken
    );
  }

  async reviewAdminArenaReplay(
    platformId: string,
    replayId: string,
    payload: { decision: 'approve' | 'void'; note?: string }
  ): Promise<{ replay: ArenaReplayRecord; snapshot: AdminArenaStudioSnapshot }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/arena/replays/${encodeURIComponent(replayId)}/review`,
      { method: 'POST', body: JSON.stringify(payload) },
      this.staffToken
    );
  }

  async publishAdminArenaLegalDoc(
    platformId: string,
    payload: {
      docType: string;
      gameId?: string | null;
      title: string;
      bodyMarkdown: string;
      requireReconsent?: boolean;
    }
  ): Promise<{ doc: ArenaLegalDoc; snapshot: AdminArenaStudioSnapshot }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/arena/legal-docs`,
      { method: 'POST', body: JSON.stringify(payload) },
      this.staffToken
    );
  }

  async getAdminThirdPartyOverview(scope: 'global' | string): Promise<AdminThirdPartySurveysOverview> {
    return this.request<AdminThirdPartySurveysOverview>(
      this.adminApiBase,
      `/v1/admin/3p-surveys/overview?scope=${encodeURIComponent(scope)}`,
      { method: 'GET' },
      this.staffToken
    );
  }

  async updateAdminThirdPartyConfig(payload: {
    scope: 'global' | string;
    masterGate?: { type: 'display' | 'disabled' | 'hidden'; unlockRequirement?: string } | null;
    masterXp?: { successXp?: number; screenoutXp?: number } | null;
    providers?: Record<
      string,
      {
        gate?: { type: 'display' | 'disabled' | 'hidden'; unlockRequirement?: string } | null;
        xp?: { successXp?: number; screenoutXp?: number } | null;
      }
    >;
  }): Promise<AdminThirdPartySurveysOverview> {
    return this.request<AdminThirdPartySurveysOverview>(
      this.adminApiBase,
      `/v1/admin/3p-surveys/config`,
      { method: 'PUT', body: JSON.stringify(payload) },
      this.staffToken
    );
  }

  async getAdminPostbackEvents(params?: {
    platformId?: string;
    provider?: string;
    status?: string;
    search?: string;
    limit?: number;
  }): Promise<AdminPostbackLogResponse> {
    const qs = new URLSearchParams();
    if (params?.platformId) qs.set('platformId', params.platformId);
    if (params?.provider) qs.set('provider', params.provider);
    if (params?.status) qs.set('status', params.status);
    if (params?.search) qs.set('search', params.search);
    if (params?.limit) qs.set('limit', String(params.limit));
    const query = qs.toString();
    return this.request<AdminPostbackLogResponse>(
      this.adminApiBase,
      `/v1/admin/3p-surveys/postbacks${query ? `?${query}` : ''}`,
      { method: 'GET' },
      this.staffToken
    );
  }

  // Temporary Alpha Feedback (one-time per signed-in user)
  async getAlphaFeedbackStatus(): Promise<AlphaFeedbackStatusResponse> {
    return this.request<AlphaFeedbackStatusResponse>(
      this.apiBase,
      '/v1/alpha-feedback',
      { method: 'GET' },
      this.userToken,
      'ss'
    );
  }

  async submitAlphaFeedback(payload: {
    answers: Record<string, AlphaFeedbackAnswerValue>;
    appVersion?: string;
  }): Promise<{ submitted: boolean; id: string; submittedAt: string }> {
    return this.request<{ submitted: boolean; id: string; submittedAt: string }>(
      this.apiBase,
      '/v1/alpha-feedback',
      { method: 'POST', body: JSON.stringify(payload) },
      this.userToken,
      'ss'
    );
  }

  async getAdminAlphaFeedback(platformId: string): Promise<AdminAlphaFeedbackResponse> {
    return this.request<AdminAlphaFeedbackResponse>(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/alpha-feedback`,
      { method: 'GET' },
      this.staffToken
    );
  }

  async deleteAdminAlphaFeedback(
    platformId: string,
    submissionId: string
  ): Promise<{ deleted: boolean; id: string }> {
    return this.request<{ deleted: boolean; id: string }>(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/alpha-feedback/${encodeURIComponent(submissionId)}`,
      { method: 'DELETE' },
      this.staffToken
    );
  }

  async getDrops(): Promise<import('../types').UserDropsSummary> {
    return this.request<import('../types').UserDropsSummary>(
      this.apiBase,
      '/v1/drops',
      {},
      this.userToken,
      'ss'
    );
  }

  async openDrop(grantId: string): Promise<{
    grant: import('../types').DropGrant;
    rollResult: import('../types').DropRollResult;
    alreadyOpened: boolean;
    user: UserProfile | null;
    summary: import('../types').UserDropsSummary;
  }> {
    return this.request(
      this.apiBase,
      `/v1/drops/${encodeURIComponent(grantId)}/open`,
      { method: 'POST' },
      this.userToken,
      'ss'
    );
  }

  async activateDropBoost(itemId: string): Promise<{
    item: import('../types').UserInventoryItem;
    user: UserProfile | null;
    summary: import('../types').UserDropsSummary;
  }> {
    return this.request(
      this.apiBase,
      `/v1/drops/inventory/${encodeURIComponent(itemId)}/activate-boost`,
      { method: 'POST' },
      this.userToken,
      'ss'
    );
  }

  async getAdminDropAudit(
    platformId: string,
    limit = 50
  ): Promise<{
    poolKey: 'perks' | 'reserve';
    poolBalanceP: number;
    poolFloorP: number;
    pausedBelowFloor: boolean;
    recentBreachCount: number;
    logs: import('../types').DropAuditLogEntry[];
  }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/drops/audit?limit=${encodeURIComponent(String(limit))}`,
      { method: 'GET' },
      this.staffToken
    );
  }

  async grantAdminDrop(
    platformId: string,
    input: { userIdentifier: string; quantity?: number; note?: string; tableKey?: string }
  ): Promise<{ userId: string; username: string; grantedCount: number; grantIds: string[] }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/drops/grant`,
      { method: 'POST', body: JSON.stringify(input) },
      this.staffToken
    );
  }

  async getCommunitySurveys(): Promise<{
    surveys: import('../types').CommunitySurveySummary[];
    hostQuota: import('../types').CommunitySurveyHostQuota;
    handleDisplayMode: 'masked' | 'public_username';
  }> {
    return this.request(
      this.apiBase,
      '/v1/community-surveys',
      { method: 'GET' },
      this.userToken,
      'ss'
    );
  }

  async getMyCommunitySurveys(): Promise<{
    surveys: import('../types').CommunitySurveyMine[];
  }> {
    return this.request(
      this.apiBase,
      '/v1/community-surveys/mine',
      { method: 'GET' },
      this.userToken,
      'ss'
    );
  }

  async getCommunitySurveyDetail(surveyId: string): Promise<{
    survey: import('../types').CommunitySurveyDetail;
  }> {
    return this.request(
      this.apiBase,
      `/v1/community-surveys/${encodeURIComponent(surveyId)}`,
      { method: 'GET' },
      this.userToken,
      'ss'
    );
  }

  async createCommunitySurvey(input: {
    title: string;
    description: string;
    isBoosted: boolean;
    quota?: number | null;
    questions: import('../types').CommunitySurveyQuestionInput[];
  }): Promise<{
    survey: import('../types').CommunitySurveyMine;
    hostQuota: import('../types').CommunitySurveyHostQuota;
    user: UserProfile | null;
  }> {
    return this.request(
      this.apiBase,
      '/v1/community-surveys',
      { method: 'POST', body: JSON.stringify(input) },
      this.userToken,
      'ss'
    );
  }

  async submitCommunitySurvey(
    surveyId: string,
    answers: Record<string, string>
  ): Promise<{
    submitted: boolean;
    xpAwarded: number;
    silent: boolean;
    capped: boolean;
    message: string;
    user: UserProfile | null;
  }> {
    return this.request(
      this.apiBase,
      `/v1/community-surveys/${encodeURIComponent(surveyId)}/submit`,
      { method: 'POST', body: JSON.stringify({ answers }) },
      this.userToken,
      'ss'
    );
  }

  async flagCommunitySurvey(
    surveyId: string,
    reason: import('../types').CommunitySurveyFlagReason,
    details = ''
  ): Promise<{ flagged: boolean; autoHidden: boolean; flagCount: number }> {
    return this.request(
      this.apiBase,
      `/v1/community-surveys/${encodeURIComponent(surveyId)}/flag`,
      { method: 'POST', body: JSON.stringify({ reason, details }) },
      this.userToken,
      'ss'
    );
  }

  async archiveCommunitySurvey(surveyId: string): Promise<{ archived: boolean }> {
    return this.request(
      this.apiBase,
      `/v1/community-surveys/${encodeURIComponent(surveyId)}`,
      { method: 'DELETE' },
      this.userToken,
      'ss'
    );
  }

  async getAdminCommunitySurveys(
    platformId: string,
    status?: string
  ): Promise<{ surveys: import('../types').AdminCommunitySurvey[] }> {
    const qs = status && status !== 'all' ? `?status=${encodeURIComponent(status)}` : '';
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/community-surveys${qs}`,
      { method: 'GET' },
      this.staffToken
    );
  }

  async moderateAdminCommunitySurvey(
    platformId: string,
    surveyId: string,
    action: 'approve' | 'restore' | 'hide' | 'remove',
    note = ''
  ): Promise<{ survey: import('../types').AdminCommunitySurvey }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/community-surveys/${encodeURIComponent(surveyId)}/moderate`,
      { method: 'POST', body: JSON.stringify({ action, note }) },
      this.staffToken
    );
  }

  // Group Drops
  async getGroupDrops(): Promise<import('../types').UserGroupDropsSummary> {
    return this.request(
      this.apiBase,
      '/v1/group-drops',
      { method: 'GET' },
      this.userToken,
      'ss'
    );
  }

  async getAdminGroupDrops(platformId: string): Promise<{
    enabled: boolean;
    boosterPoolP: number;
    boosterFloorP: number;
    pausedBelowFloor: boolean;
    cooldownUntil: string | null;
    uniqueContributorsInCurrent: number;
    activeCycle: import('../types').GroupDropCycle | null;
    recentCycles: import('../types').GroupDropCycle[];
  }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/group-drops`,
      { method: 'GET' },
      this.staffToken
    );
  }

  async resetAdminGroupDropCycle(platformId: string): Promise<{
    previousCycleNumber: number | null;
    newCycle: import('../types').GroupDropCycle | null;
    overview: {
      enabled: boolean;
      boosterPoolP: number;
      boosterFloorP: number;
      pausedBelowFloor: boolean;
      cooldownUntil: string | null;
      uniqueContributorsInCurrent: number;
      activeCycle: import('../types').GroupDropCycle | null;
      recentCycles: import('../types').GroupDropCycle[];
    };
  }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/group-drops/reset`,
      { method: 'POST', body: JSON.stringify({}) },
      this.staffToken
    );
  }

  // Public Profiles & Badges
  async getPublicProfile(username: string): Promise<{ profile: import('../types').PublicProfile }> {
    return this.request(
      this.apiBase,
      `/v1/profiles/${encodeURIComponent(username)}`,
      { method: 'GET' },
      this.userToken,
      'ss'
    );
  }

  async getMyBadges(): Promise<{
    badges: import('../types').UserBadgeCatalogItem[];
    cleanSurveysCompleted: number;
    topPercentileLabel: string | null;
    bio: string | null;
    publicProfileEnabled: boolean;
    featuredBadgeKey: string | null;
  }> {
    return this.request(
      this.apiBase,
      '/v1/me/badges',
      { method: 'GET' },
      this.userToken,
      'ss'
    );
  }

  async updateProfileSettings(input: {
    publicProfileEnabled?: boolean;
    bio?: string | null;
    featuredBadgeKey?: string | null;
  }): Promise<{
    publicProfileEnabled: boolean;
    bio: string | null;
    featuredBadgeKey: string | null;
    user: UserProfile | null;
  }> {
    return this.request(
      this.apiBase,
      '/v1/me/profile-settings',
      { method: 'PATCH', body: JSON.stringify(input) },
      this.userToken,
      'ss'
    );
  }

  async updateAdminUserPublicProfile(
    platformId: string,
    userId: string,
    input: {
      publicProfileEnabled?: boolean;
      bio?: string | null;
      featuredBadgeKey?: string | null;
      revokeBadgeKeys?: string[];
      suppressBadgeKeys?: string[];
      unsuppressBadgeKeys?: string[];
      grantBadgeKeys?: string[];
      reason?: string;
    }
  ): Promise<{
    publicProfile: {
      username: string;
      level: number;
      rankTitle: string;
      memberSince: string;
      bio: string | null;
      publicProfileEnabled: boolean;
      featuredBadgeKey: string | null;
      topPercentileLabel: string | null;
      openReportsCount: number;
      stats: {
        surveysCompleted: number;
        communitySurveysHosted: number;
        podiumFinishes: number;
      };
      badges: Array<
        import('../types').PublicBadge & {
          isSuppressed: boolean;
          suppressedReason: string | null;
        }
      >;
    };
  }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/users/${encodeURIComponent(userId)}/public-profile`,
      { method: 'PATCH', body: JSON.stringify(input) },
      this.staffToken
    );
  }

  async getAdminBadges(platformId: string): Promise<{ badges: import('../types').BadgeDefinition[] }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/badges`,
      { method: 'GET' },
      this.staffToken
    );
  }

  async createAdminBadge(
    platformId: string,
    input: {
      badgeKey: string;
      title: string;
      description: string;
      tier: import('../types').BadgeTier;
      sourceType: import('../types').BadgeSourceType;
      target: number;
      rules?: import('../types').BadgeRules;
      isActive?: boolean;
      sortOrder?: number;
    }
  ): Promise<{ badge: import('../types').BadgeDefinition }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/badges`,
      { method: 'POST', body: JSON.stringify(input) },
      this.staffToken
    );
  }

  async updateAdminBadge(
    platformId: string,
    badgeKey: string,
    input: Partial<{
      title: string;
      description: string;
      tier: import('../types').BadgeTier;
      sourceType: import('../types').BadgeSourceType;
      target: number;
      rules: import('../types').BadgeRules;
      isActive: boolean;
      sortOrder: number;
    }>
  ): Promise<{ badge: import('../types').BadgeDefinition }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/badges/${encodeURIComponent(badgeKey)}`,
      { method: 'PATCH', body: JSON.stringify(input) },
      this.staffToken
    );
  }

  async deleteAdminBadge(
    platformId: string,
    badgeKey: string
  ): Promise<{ deleted: boolean; badgeKey: string }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/badges/${encodeURIComponent(badgeKey)}`,
      { method: 'DELETE' },
      this.staffToken
    );
  }

  async reportPublicProfile(
    username: string,
    reason: 'inappropriate_bio' | 'impersonation' | 'spam_scam' | 'harassment' | 'other',
    details?: string
  ): Promise<{ reportId: string; alreadyOpen: boolean }> {
    return this.request(
      this.apiBase,
      `/v1/profiles/${encodeURIComponent(username)}/report`,
      { method: 'POST', body: JSON.stringify({ reason, details: details ?? '' }) },
      this.userToken,
      'ss'
    );
  }

  async getAdminProfileReports(
    platformId: string,
    status?: 'open' | 'dismissed' | 'actioned'
  ): Promise<{
    reports: Array<{
      id: string;
      reportedUserId: string;
      reportedUsername: string;
      reportedBio: string | null;
      reportedPublicEnabled: boolean;
      reporterUsername: string;
      reason: 'inappropriate_bio' | 'impersonation' | 'spam_scam' | 'harassment' | 'other';
      details: string;
      status: 'open' | 'dismissed' | 'actioned';
      resolutionNote: string | null;
      resolvedBy: string | null;
      resolvedAt: string | null;
      createdAt: string;
    }>;
  }> {
    const query = status ? `?status=${encodeURIComponent(status)}` : '';
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/profile-reports${query}`,
      { method: 'GET' },
      this.staffToken
    );
  }

  async resolveAdminProfileReport(
    platformId: string,
    reportId: string,
    action: 'dismiss' | 'clear_bio' | 'hide_profile' | 'hide_and_clear',
    note?: string
  ): Promise<{ id: string; status: 'dismissed' | 'actioned' }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/profile-reports/${encodeURIComponent(reportId)}/resolve`,
      { method: 'POST', body: JSON.stringify({ action, note: note ?? '' }) },
      this.staffToken
    );
  }

  // ---- Friends, Streaks, Vaults, and Nudges ----
  async getFriends(): Promise<{
    friends: import('../types').FriendPeerSummary[];
    incomingRequests: import('../types').FriendPeerSummary[];
    outgoingRequests: import('../types').FriendPeerSummary[];
    blocked: import('../types').FriendPeerSummary[];
    inviteLinks: import('../types').FriendInviteLink[];
    limits: { maxActiveFriends: number; maxPendingOutgoing: number };
  }> {
    return this.request(this.apiBase, '/v1/friends', { method: 'GET' }, this.userToken, 'ss');
  }

  async sendFriendRequest(payload: {
    username?: string;
    inviteCode?: string;
  }): Promise<{ friendshipId: string; status: 'pending' | 'accepted'; origin: string }> {
    return this.request(
      this.apiBase,
      '/v1/friends/request',
      { method: 'POST', body: JSON.stringify(payload) },
      this.userToken,
      'ss'
    );
  }

  async acceptFriendRequest(friendshipId: string): Promise<{ accepted: boolean }> {
    return this.request(
      this.apiBase,
      `/v1/friends/${encodeURIComponent(friendshipId)}/accept`,
      { method: 'POST' },
      this.userToken,
      'ss'
    );
  }

  async declineFriendRequest(friendshipId: string): Promise<{ declined: boolean }> {
    return this.request(
      this.apiBase,
      `/v1/friends/${encodeURIComponent(friendshipId)}/decline`,
      { method: 'POST' },
      this.userToken,
      'ss'
    );
  }

  async removeFriend(friendshipId: string): Promise<{ removed: boolean }> {
    return this.request(
      this.apiBase,
      `/v1/friends/${encodeURIComponent(friendshipId)}`,
      { method: 'DELETE' },
      this.userToken,
      'ss'
    );
  }

  async blockFriend(friendshipId: string): Promise<{ blocked: boolean }> {
    return this.request(
      this.apiBase,
      `/v1/friends/${encodeURIComponent(friendshipId)}/block`,
      { method: 'POST' },
      this.userToken,
      'ss'
    );
  }

  async unblockFriend(friendshipId: string): Promise<{ unblocked: boolean }> {
    return this.request(
      this.apiBase,
      `/v1/friends/${encodeURIComponent(friendshipId)}/block`,
      { method: 'DELETE' },
      this.userToken,
      'ss'
    );
  }

  async createFriendInviteLink(): Promise<{ invite: import('../types').FriendInviteLink }> {
    return this.request(
      this.apiBase,
      '/v1/friends/invite-link',
      { method: 'POST' },
      this.userToken,
      'ss'
    );
  }

  async getFriendStreaks(): Promise<{
    window: { startIso: string; endIso: string; timezone: string };
    streaks: import('../types').FriendStreakItem[];
  }> {
    return this.request(this.apiBase, '/v1/friends/streaks', { method: 'GET' }, this.userToken, 'ss');
  }

  async getFriendVaults(): Promise<{
    enabled: boolean;
    window: { startIso: string; endIso: string; nextResetIso: string; timezone: string; settlementDayLabel?: string };
    limits?: import('../types').FriendVaultLimits;
    vaults: import('../types').FriendVaultView[];
    pendingInvites: import('../types').FriendVaultView[];
  }> {
    return this.request(this.apiBase, '/v1/friend-vaults', { method: 'GET' }, this.userToken, 'ss');
  }

  async createFriendVault(name: string): Promise<{ vaultId: string }> {
    return this.request(
      this.apiBase,
      '/v1/friend-vaults',
      { method: 'POST', body: JSON.stringify({ name }) },
      this.userToken,
      'ss'
    );
  }

  async inviteFriendToVault(vaultId: string, friendUserId: string): Promise<{ invited: boolean }> {
    return this.request(
      this.apiBase,
      `/v1/friend-vaults/${encodeURIComponent(vaultId)}/invite`,
      { method: 'POST', body: JSON.stringify({ friendUserId }) },
      this.userToken,
      'ss'
    );
  }

  async acceptVaultInvite(vaultId: string): Promise<{ joined: boolean }> {
    return this.request(
      this.apiBase,
      `/v1/friend-vaults/${encodeURIComponent(vaultId)}/accept`,
      { method: 'POST' },
      this.userToken,
      'ss'
    );
  }

  async leaveFriendVault(vaultId: string): Promise<{ left: boolean }> {
    return this.request(
      this.apiBase,
      `/v1/friend-vaults/${encodeURIComponent(vaultId)}/leave`,
      { method: 'POST' },
      this.userToken,
      'ss'
    );
  }

  async kickVaultMember(vaultId: string, userId: string): Promise<{ removed: boolean }> {
    return this.request(
      this.apiBase,
      `/v1/friend-vaults/${encodeURIComponent(vaultId)}/members/${encodeURIComponent(userId)}`,
      { method: 'DELETE' },
      this.userToken,
      'ss'
    );
  }

  async getNudges(): Promise<{
    enabled: boolean;
    nudgesEnabled: boolean;
    snoozeHoursDefault: number;
    nudges: import('../types').InAppNudge[];
  }> {
    return this.request(this.apiBase, '/v1/nudges', { method: 'GET' }, this.userToken, 'ss');
  }

  async updateNudgeState(payload: {
    nudgeKey: string;
    windowStartIso: string;
    action: 'dismiss' | 'snooze';
    snoozeHours?: number;
  }): Promise<{ updated: boolean }> {
    return this.request(
      this.apiBase,
      '/v1/nudges/state',
      { method: 'POST', body: JSON.stringify(payload) },
      this.userToken,
      'ss'
    );
  }

  async updateNudgePreferences(nudgesEnabled: boolean): Promise<{ nudgesEnabled: boolean }> {
    return this.request(
      this.apiBase,
      '/v1/nudges/preferences',
      { method: 'PATCH', body: JSON.stringify({ nudgesEnabled }) },
      this.userToken,
      'ss'
    );
  }

  async getAdminFriendsOverview(platformId: string): Promise<{
    acceptedFriendships: number;
    pendingRequests: number;
    blockedPairs: number;
    activeVaults: number;
    activeInviteLinks: number;
    streakPayoutsCount: number;
    streakTotalAwardedP: number;
    vaultPayoutsCount: number;
    vaultTotalAwardedP: number;
  }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/friends/overview`,
      { method: 'GET' },
      this.staffToken
    );
  }

  async getAdminFriendSettlements(platformId: string, limit = 30): Promise<{
    streaks: Array<{
      id: string;
      friendshipId: string;
      lowUsername: string;
      highUsername: string;
      windowStartIso: string;
      windowEndIso: string;
      status: string;
      lowSurveys: number;
      highSurveys: number;
      streakWeekNum: number;
      awardedLowP: number;
      awardedHighP: number;
      awardedXp: number;
      skipReason: string | null;
      settledBy: string;
      settledAt: string;
    }>;
    vaults: import('../types').FriendVaultSettlementRecord[];
  }> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/friends/settlements?limit=${limit}`,
      { method: 'GET' },
      this.staffToken
    );
  }

  async runAdminFriendSettlement(
    platformId: string,
    payload: { scope: 'streaks' | 'vaults' | 'both'; dryRun?: boolean }
  ): Promise<any> {
    return this.request(
      this.adminApiBase,
      `/v1/admin/${encodeURIComponent(platformId)}/friends/settle`,
      { method: 'POST', body: JSON.stringify(payload) },
      this.staffToken
    );
  }
}

export const dataService = new DataService();
