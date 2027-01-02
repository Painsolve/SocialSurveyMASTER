import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import {
  AlertTriangle,
  Award,
  ChevronDown,
  CheckCircle2,
  Clock,
  Cpu,
  FileText,
  Grid3X3,
  History,
  Lock,
  Play,
  RefreshCw,
  ShieldCheck,
  Swords,
  Target,
  Trophy,
  User,
  Users,
  X,
  Zap,
} from 'lucide-react';
import MobileTileDropdown from '../Common/MobileTileDropdown';
import { dataService } from '../../services/dataService';
import {
  isArenaPerkMetric,
  type ArenaEngineType,
  type ArenaEntryTier,
  type ArenaGame,
  type ArenaLeaderboardRoomMeta,
  type ArenaLeaderboardRow,
  type ArenaLegalDoc,
  type ArenaMode,
  type ArenaModeFormat,
  type ArenaSessionStateResponse,
  type ArenaSignificantTerms,
  type ArenaTournament,
  type DisplaySettings,
  type Perk,
  type UserArenaOverview,
} from '../../types';
import DisplayWrapper from '../DisplayWrapper';
import IncentiveCard from '../IncentiveCard';
import ArenaEntryModal from './ArenaEntryModal';
import TileBlitzPlayboard from './TileBlitzPlayboard';
import { buildArenaModeDescription } from './arenaRuleDetails';
import MarkdownRenderer from '../Common/MarkdownRenderer';

interface ArenaProps {
  onNotify: (message: string, type?: 'success' | 'info' | 'error') => void;
  displaySettings?: DisplaySettings;
  userBalance?: number;
  onBalanceUpdated?: (newBalance: number) => void;
  onUserSync?: () => void | Promise<void>;
  perks?: Perk[];
  onClaimPerk?: (amount: number, exp: number, perkId: string, data?: any) => void;
  previewData?: UserArenaOverview;
  onOpenProfile?: (username: string) => void;
  publicProfilesEnabled?: boolean;
}

const ENGINE_ICONS: Record<ArenaEngineType, typeof Zap> = {
  tile_blitz: Zap,
  grid_recall: Grid3X3,
  circuit_rush: Cpu,
  combo_duel: Swords,
};

function buildFallbackTerms(
  overview: UserArenaOverview,
  game: ArenaGame,
  mode: ArenaMode,
  tier: ArenaEntryTier
): ArenaSignificantTerms {
  const sym = overview.currencySymbol || 'P';
  const feePct = Math.round((tier.platformFeeBps / 100) * 100) / 100;
  const guaranteed = tier.basePayouts.reduce((s, r) => s + r.prizeP, 0);
  const targetScore = Math.max(0, Math.trunc(Number(mode.ruleOverrides?.targetScore ?? 0)));
  const isSolo = mode.format === 'solo_pve_ladder';
  const isDuel = mode.format === 'duel_1v1_live' || mode.format === 'duel_1v1_async';

  const refundPolicyText = isSolo
    ? `100% automatic full refund (${sym}${tier.entryFeeP} including platform service fee) if a verified technical fault occurs. Solo runs settle immediately on submission (no under-minimum cancellation); reward unlocks upon clearing${targetScore > 0 ? ` the ${targetScore.toLocaleString()} pts target score` : ' the run'}.`
    : isDuel
      ? mode.underMinimumPolicy === 'sponsor_and_settle'
        ? `No under-minimum cancellation: if no 1v1 challenger joins before the deadline, the match settles with ${guaranteed > 0 ? 'guaranteed fixed prizes' : 'fixed rewards'}. Verified technical faults still receive a 100% full refund (${sym}${tier.entryFeeP}).`
        : `100% automatic full refund (${sym}${tier.entryFeeP} including platform service fee) returned immediately if a 1v1 challenger does not join before the deadline or if a verified technical fault occurs.`
      : mode.underMinimumPolicy === 'auto_refund_cancel'
        ? `100% automatic full refund (${sym}${tier.entryFeeP} including platform service fee) returned immediately to your balance if minimum ${mode.minEntrants} entrants is not reached or if a verified technical fault occurs.`
        : `No under-minimum cancellation: ${guaranteed > 0 ? 'guaranteed fixed prizes still settle' : 'fixed rewards still settle'} even if fewer than ${mode.minEntrants} entrants join before the deadline; verified technical faults still receive a 100% full refund (${sym}${tier.entryFeeP}).`;

  return {
    gameTitle: game.title,
    modeTitle: mode.title,
    modeFormat: mode.format,
    tierLabel: tier.tierLabel,
    currencySymbol: sym,
    pPerGbp: overview.pPerGbp,
    entryFeeP: tier.entryFeeP,
    prizeShareP: tier.prizeShareP,
    feeShareP: tier.feeShareP,
    platformFeePct: feePct,
    itemizedBreakdownText: `${sym}${tier.prizeShareP} Entry + ${sym}${tier.feeShareP} Fee = ${sym}${tier.entryFeeP}`,
    basePayouts: tier.basePayouts,
    milestoneTables: tier.milestoneTables,
    bounties: tier.bounties,
    guaranteedPrizeTotalP: guaranteed,
    minEntrants: mode.minEntrants,
    maxEntrants: mode.maxEntrants,
    registrationClosesAt: null,
    submissionDeadlineAt: null,
    refundPolicyText,
    tieBreakerText:
      mode.tieBreakerSummary ||
      (isSolo
        ? 'Solo challenge is verified strictly against your final replayed score.'
        : 'Deterministic tie-breaker criteria locked for this competition.'),
    disconnectPolicyText: mode.disconnectPolicySummary || 'Deterministic disconnect & timeout rules apply.',
    maxEntriesPerUserBracket: mode.maxEntriesPerUserBracket,
    ...(targetScore > 0 ? { targetScore } : {}),
    requiredLegalDocs: overview.legalDocs
      .filter((d) => d.docType === 'master_terms' || (d.docType === 'game_rules' && d.gameId === game.id))
      .map((d) => ({
        docId: d.id,
        docType: d.docType,
        version: d.version,
        title: d.title,
        requireReconsent: d.requireReconsent,
        acceptedByUser: d.acceptedByUser,
      })),
    needsConsent: overview.pendingConsentDocs.length > 0,
  };
}

function formatRoomCountdownBadge(
  roomMeta: ArenaLeaderboardRoomMeta | null | undefined,
  nowMs: number
): { label: string; className: string; title: string } | null {
  if (!roomMeta) return null;
  if (roomMeta.status === 'settled') {
    return {
      label: 'Settled',
      className: 'bg-[#00ff88]/10 border-[#00ff88]/30 text-[#00ff88]',
      title: 'Room settled',
    };
  }
  if (roomMeta.status === 'cancelled_refunded') {
    return {
      label: 'Expired',
      className: 'bg-white/5 border-white/15 text-gray-400',
      title: 'Room expired and refunded',
    };
  }

  const expiryIso = roomMeta.submissionDeadlineAt || roomMeta.registrationClosesAt;
  const expiryMs = expiryIso ? Date.parse(expiryIso) : NaN;
  if (!Number.isFinite(expiryMs)) {
    if (roomMeta.status === 'settling' || roomMeta.status === 'flagged_hold') {
      return {
        label: roomMeta.status === 'flagged_hold' ? 'In Review' : 'Settling',
        className: 'bg-amber-500/10 border-amber-500/30 text-amber-300',
        title: 'Awaiting final settlement',
      };
    }
    return null;
  }

  const remainingMs = expiryMs - nowMs;
  if (remainingMs <= 0) {
    return {
      label: roomMeta.status === 'flagged_hold' ? 'In Review' : 'Closing',
      className: 'bg-amber-500/10 border-amber-500/30 text-amber-300',
      title: 'Room window ended; awaiting final settlement',
    };
  }

  const totalSec = Math.ceil(remainingMs / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  let formatted: string;
  if (days > 0) {
    formatted = `${days}d ${String(hours).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m`;
  } else if (hours > 0) {
    formatted = `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  } else {
    formatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  const isUrgent = remainingMs <= 15 * 60 * 1000;
  return {
    label: formatted,
    className: isUrgent
      ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
      : 'bg-[#00d4ff]/10 border-[#00d4ff]/25 text-[#00d4ff]',
    title: `Room expires ${new Date(expiryMs).toLocaleString()}`,
  };
}

export default function Arena({
  onNotify,
  displaySettings,
  userBalance = 0,
  onBalanceUpdated,
  onUserSync,
  perks,
  onClaimPerk,
  previewData,
  onOpenProfile,
  publicProfilesEnabled,
}: ArenaProps) {
  const profileGate = displaySettings?.['feature.public_profiles'];
  const canOpenProfiles = Boolean(
    onOpenProfile && (publicProfilesEnabled ?? (!profileGate || profileGate.type === 'display'))
  );
  const [overview, setOverview] = useState<UserArenaOverview | null>(previewData ?? null);
  const [loading, setLoading] = useState(!previewData);
  const [refreshing, setRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState<'browse' | 'matches'>('browse');
  const [challengesOpen, setChallengesOpen] = useState(false);

  const [selectedGameId, setSelectedGameId] = useState<string>('');
  const [selectedModeId, setSelectedModeId] = useState<string>('');

  // Pre-entry Significant Terms modal state
  const [entryModalState, setEntryModalState] = useState<{
    isOpen: boolean;
    tournamentId: string | null;
    tierId: string | null;
    canAutoSpawn: boolean;
    terms: ArenaSignificantTerms | null;
    engineReady: boolean;
    submitting: boolean;
  }>({
    isOpen: false,
    tournamentId: null,
    tierId: null,
    canAutoSpawn: false,
    terms: null,
    engineReady: false,
    submitting: false,
  });

  // Active playable session + standings modal state
  const [activeSession, setActiveSession] = useState<ArenaSessionStateResponse | null>(null);
  const [launchingEntryId, setLaunchingEntryId] = useState<string | null>(null);
  const [standingsModal, setStandingsModal] = useState<{
    isOpen: boolean;
    tournamentTitle: string;
    modeFormat?: ArenaModeFormat;
    roomMeta?: ArenaLeaderboardRoomMeta | null;
    rows: ArenaLeaderboardRow[];
    loading: boolean;
  }>({
    isOpen: false,
    tournamentTitle: '',
    modeFormat: undefined,
    roomMeta: null,
    rows: [],
    loading: false,
  });
  const [standingsNowMs, setStandingsNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!standingsModal.isOpen) return;
    setStandingsNowMs(Date.now());
    const timer = window.setInterval(() => {
      setStandingsNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [standingsModal.isOpen]);

  // Legal Docs Reader modal state
  const [isLegalOpen, setIsLegalOpen] = useState(false);
  const [selectedDocId, setSelectedDocId] = useState<string>('');
  const [acceptingLegal, setAcceptingLegal] = useState(false);
  const [isGameDropdownOpen, setIsGameDropdownOpen] = useState(false);

  const isGameDisplayEnabled = (game: { displaySettingKey: string }) => {
    const setting = displaySettings?.[game.displaySettingKey];
    return !setting || setting.type === 'display';
  };

  const loadArena = async (silent = false): Promise<UserArenaOverview | null> => {
    if (previewData) {
      setOverview(previewData);
      const firstEnabled = previewData.games.find(isGameDisplayEnabled) ?? null;
      if (firstEnabled) {
        setSelectedGameId(firstEnabled.id);
        const firstMode = previewData.modes.find((m) => m.gameId === firstEnabled.id) ?? null;
        setSelectedModeId(firstMode?.id ?? '');
      } else {
        setSelectedGameId('');
        setSelectedModeId('');
      }
      setLoading(false);
      return previewData;
    }
    if (!silent && !overview) {
      setLoading(true);
    } else {
      setRefreshing(true);
    }
    try {
      const data = await dataService.getArenaOverview();
      setOverview(data);
      const firstGame =
        data.games.find((g) => g.id === selectedGameId && isGameDisplayEnabled(g)) ??
        data.games.find(isGameDisplayEnabled) ??
        null;
      if (firstGame) {
        setSelectedGameId(firstGame.id);
        const gameModes = data.modes.filter((m) => m.gameId === firstGame.id);
        const firstMode = gameModes.find((m) => m.id === selectedModeId) ?? gameModes[0] ?? null;
        setSelectedModeId(firstMode?.id ?? '');
      } else {
        setSelectedGameId('');
        setSelectedModeId('');
      }
      if (data.legalDocs[0] && !selectedDocId) {
        setSelectedDocId(data.legalDocs[0].id);
      }
      return data;
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load Challenge Arena.', 'error');
      return null;
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void loadArena(false);
  }, [previewData]);

  const selectedGame = useMemo(
    () =>
      overview?.games.find((g) => g.id === selectedGameId && isGameDisplayEnabled(g)) ??
      overview?.games.find(isGameDisplayEnabled) ??
      null,
    [overview, selectedGameId, displaySettings]
  );

  const modesForGame = useMemo(
    () => (overview && selectedGame ? overview.modes.filter((m) => m.gameId === selectedGame.id) : []),
    [overview, selectedGame]
  );

  const selectedMode = useMemo(
    () => modesForGame.find((m) => m.id === selectedModeId) ?? modesForGame[0] ?? null,
    [modesForGame, selectedModeId]
  );

  const tiersForMode = useMemo(
    () => (overview && selectedMode ? overview.tiers.filter((t) => t.modeId === selectedMode.id) : []),
    [overview, selectedMode]
  );

  const isAsyncFormat = (format?: string) =>
    format !== 'duel_1v1_live' && format !== 'live_elimination';

  const isTournamentJoinable = (t: ArenaTournament, format?: string) => {
    if (t.entrantsCount >= t.maxEntrants) return false;
    if (t.registrationClosesAt) {
      const closesMs = Date.parse(t.registrationClosesAt);
      if (Number.isFinite(closesMs) && Date.now() >= closesMs) return false;
    }
    if (t.status === 'open' || t.status === 'countdown') return true;
    if (t.status === 'in_progress' && isAsyncFormat(format)) return true;
    return false;
  };

  const openRoomsForTier = (tierId: string, format?: string) =>
    (overview?.tournaments ?? []).filter(
      (t) => t.tierId === tierId && isTournamentJoinable(t, format ?? selectedMode?.format)
    );

  const getActiveLeaderboardForMode = (mode: ArenaMode, currentTier: ArenaEntryTier) => {
    const modeActiveEntries = (overview?.myEntries ?? []).filter(
      (e) =>
        e.status !== 'refunded' &&
        e.tournamentStatus !== 'settled' &&
        e.tournamentStatus !== 'cancelled_refunded' &&
        (e.modeId ? e.modeId === mode.id : e.modeTitle === mode.title)
    );
    const activeTournamentId = modeActiveEntries[0]?.tournamentId ?? null;
    const entriesInActiveTournament = activeTournamentId
      ? modeActiveEntries.filter((e) => e.tournamentId === activeTournamentId)
      : [];
    const activeEntryFeeP = entriesInActiveTournament[0]?.entryFeeP ?? null;
    const activeTierId = entriesInActiveTournament[0]?.tierId ?? null;
    const isThisTierActive =
      modeActiveEntries.length > 0 &&
      (activeTierId ? activeTierId === currentTier.id : activeEntryFeeP === currentTier.entryFeeP);
    const isLockedByOtherTier = modeActiveEntries.length > 0 && !isThisTierActive;

    const activeTournament = activeTournamentId
      ? (overview?.tournaments ?? []).find((t) => t.id === activeTournamentId) ?? null
      : null;
    const playableEntry =
      entriesInActiveTournament.find((e) => e.status === 'held' || e.status === 'playing') ?? null;
    const canReenterActiveRoom = Boolean(
      isThisTierActive &&
        activeTournament &&
        isTournamentJoinable(activeTournament, mode.format) &&
        (mode.maxEntriesPerUserBracket === 0 ||
          entriesInActiveTournament.length < mode.maxEntriesPerUserBracket)
    );

    return {
      hasActiveLeaderboard: modeActiveEntries.length > 0,
      isThisTierActive,
      isLockedByOtherTier,
      activeEntries: entriesInActiveTournament,
      activeTournamentId,
      activeTournamentTitle: entriesInActiveTournament[0]?.tournamentTitle ?? null,
      activeEntryFeeP,
      playableEntry,
      canReenterActiveRoom,
    };
  };

  const handleSelectTier = async (
    tier: ArenaEntryTier,
    preferredTournamentId?: string | null,
    overrideOverview?: UserArenaOverview | null,
    excludeTournamentId?: string | null
  ) => {
    const activeOverview = overrideOverview ?? overview;
    if (!activeOverview || !selectedGame || !selectedMode) return;
    const rooms = (activeOverview.tournaments ?? []).filter(
      (t) =>
        t.tierId === tier.id &&
        t.id !== excludeTournamentId &&
        isTournamentJoinable(t, selectedMode.format)
    );
    const targetRoom = preferredTournamentId
      ? rooms.find((r) => r.id === preferredTournamentId) ??
        (activeOverview.tournaments.find((t) => t.id === preferredTournamentId) ?? null)
      : rooms[0] ?? null;

    if (previewData) {
      setEntryModalState({
        isOpen: true,
        tournamentId: targetRoom?.id ?? null,
        tierId: tier.id,
        canAutoSpawn: selectedMode.autoSpawnEnabled,
        terms: buildFallbackTerms(activeOverview, selectedGame, selectedMode, tier),
        engineReady: selectedGame.engineReady,
        submitting: false,
      });
      return;
    }

    try {
      const res = targetRoom
        ? await dataService.getArenaTournamentTerms(targetRoom.id)
        : await dataService.getArenaTierTerms(tier.id);
      setEntryModalState({
        isOpen: true,
        tournamentId: res.tournament?.id ?? null,
        tierId: tier.id,
        canAutoSpawn: selectedMode.autoSpawnEnabled,
        terms: res.terms,
        engineReady: selectedGame.engineReady,
        submitting: false,
      });
    } catch {
      setEntryModalState({
        isOpen: true,
        tournamentId: targetRoom?.id ?? null,
        tierId: tier.id,
        canAutoSpawn: selectedMode.autoSpawnEnabled,
        terms: buildFallbackTerms(activeOverview, selectedGame, selectedMode, tier),
        engineReady: selectedGame.engineReady,
        submitting: false,
      });
    }
  };

  const handleLaunchSession = async (entryId: string, expectedVersion?: string) => {
    if (previewData) return;
    setLaunchingEntryId(entryId);
    try {
      const session = await dataService.startArenaSession(entryId, expectedVersion);
      setActiveSession(session);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to start competition session.', 'error');
    } finally {
      setLaunchingEntryId(null);
    }
  };

  const handleOpenStandings = async (
    tournamentId: string,
    tournamentTitle: string,
    modeFormat?: ArenaModeFormat
  ) => {
    if (previewData) return;
    const knownRoom = overview?.tournaments?.find((t) => t.id === tournamentId);
    const initialRoomMeta: ArenaLeaderboardRoomMeta | null = knownRoom
      ? {
          id: knownRoom.id,
          status: knownRoom.status,
          modeFormat: knownRoom.modeFormat ?? modeFormat,
          registrationClosesAt: knownRoom.registrationClosesAt,
          submissionDeadlineAt: knownRoom.submissionDeadlineAt,
          countdownStartsAt: knownRoom.countdownStartsAt,
          settledAt: knownRoom.settledAt,
        }
      : null;
    setStandingsNowMs(Date.now());
    setStandingsModal({
      isOpen: true,
      tournamentTitle,
      modeFormat,
      roomMeta: initialRoomMeta,
      rows: [],
      loading: true,
    });
    try {
      const res = await dataService.getArenaTournamentLeaderboard(tournamentId);
      setStandingsModal({
        isOpen: true,
        tournamentTitle,
        modeFormat: res.tournament?.modeFormat ?? modeFormat,
        roomMeta: res.tournament ?? initialRoomMeta,
        rows: res.leaderboard,
        loading: false,
      });
    } catch (err) {
      setStandingsModal((prev) => ({ ...prev, loading: false }));
      onNotify(err instanceof Error ? err.message : 'Could not load leaderboard.', 'error');
    }
  };

  const handleConfirmEnter = async (acceptedDocIds: string[]) => {
    if (!entryModalState.tournamentId && !(entryModalState.canAutoSpawn && entryModalState.tierId)) return;
    setEntryModalState((prev) => ({ ...prev, submitting: true }));
    try {
      const res = entryModalState.tournamentId
        ? await dataService.enterArenaTournament(entryModalState.tournamentId, { acceptedDocIds })
        : await dataService.enterArenaTier(entryModalState.tierId!, { acceptedDocIds });
      onBalanceUpdated?.(res.balanceAfter);
      setEntryModalState((prev) => ({ ...prev, isOpen: false, submitting: false }));
      onNotify('Competition entry confirmed & held in escrow!', 'success');
      void loadArena(true);
      void onUserSync?.();
      if (entryModalState.engineReady && res.entry?.id) {
        await handleLaunchSession(res.entry.id, selectedGame?.engineVersion);
      }
    } catch (err) {
      setEntryModalState((prev) => ({ ...prev, submitting: false }));
      onNotify(err instanceof Error ? err.message : 'Unable to enter competition.', 'error');
    }
  };

  const handleAcceptPendingLegalDocs = async () => {
    if (!overview || previewData) return;
    const ids = overview.pendingConsentDocs.map((d) => d.docId);
    if (ids.length === 0) return;
    setAcceptingLegal(true);
    try {
      const res = await dataService.acceptArenaLegalDocs(ids);
      setOverview(res.overview);
      onNotify('Arena Terms & Rules accepted.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to record acceptance.', 'error');
    } finally {
      setAcceptingLegal(false);
    }
  };

  if (loading && !overview) {
    return (
      <div className="glass-card-purple rounded-2xl sm:rounded-[20px] p-5 sm:p-8 mb-5 text-center text-xs text-gray-400">
        Loading Challenge Arena Hub...
      </div>
    );
  }
  if (!overview) return null;

  const sym = overview.currencySymbol || 'P';
  const activeDoc: (ArenaLegalDoc & { acceptedByUser: boolean }) | undefined =
    overview.legalDocs.find((d) => d.id === selectedDocId) ?? overview.legalDocs[0];

  return (
    <div className="glass-card-purple rounded-2xl sm:rounded-[20px] p-3 sm:p-5 mb-5 space-y-3.5 sm:space-y-5">
      {/* Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3 sm:pb-4">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="font-extrabold uppercase tracking-widest text-[#eb008b] text-xl flex items-center gap-2">
              <Trophy size={20} className="text-[#00d4ff]" />
              Challenge Arena
            </h2>
          </div>
          <p className="text-xs text-gray-400">
            Deterministic skill-based competitions with fixed entry fees, pre-funded guaranteed prizes, and full refund protection.
          </p>
        </div>
      </div>

      {/* Global Kill-Switch Pause Banner */}
      {overview.globalKillSwitchPaused && (
        <div className="bg-amber-500/10 border border-amber-500/35 rounded-xl sm:rounded-2xl p-3 sm:p-4 flex items-center gap-3 text-xs text-amber-200">
          <AlertTriangle size={18} className="text-amber-300 shrink-0" />
          <div>
            <strong className="uppercase block text-amber-300">Challenge Arena Temporarily Paused</strong>
            New entries are paused while maintenance is underway. All unstarted rooms are automatically refunded.
          </div>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
        <div className="glass-card p-2.5 sm:p-3.5 rounded-xl border border-white/10">
          <span className="text-[0.6rem] uppercase font-bold text-gray-400 block">Matches Entered</span>
          <span className="text-lg font-extrabold text-white tabular-nums">
            {overview.stats.matchesEntered}
          </span>
        </div>
        <div className="glass-card p-2.5 sm:p-3.5 rounded-xl border border-white/10">
          <span className="text-[0.6rem] uppercase font-bold text-gray-400 block">Total Prizes Won</span>
          <span className="text-lg font-extrabold text-[#00ff88] tabular-nums">
            {sym}
            {overview.stats.totalPrizesWonP.toLocaleString()}
          </span>
        </div>
        <div className="glass-card p-2.5 sm:p-3.5 rounded-xl border border-white/10">
          <span className="text-[0.6rem] uppercase font-bold text-gray-400 block">Held Entry Fees</span>
          <span className="text-lg font-extrabold text-[#00d4ff] tabular-nums">
            {sym}
            {overview.stats.activeHeldEntriesP.toLocaleString()}
          </span>
        </div>
        <div className="glass-card p-2.5 sm:p-3.5 rounded-xl border border-white/10">
          <span className="text-[0.6rem] uppercase font-bold text-gray-400 block">Win Rate</span>
          <span className="text-lg font-extrabold text-white tabular-nums">
            {overview.stats.winRatePct}%
          </span>
        </div>
      </div>

      {overview.stats.matchesEntered > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-2.5">
          <div className="glass-card px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl border border-white/10 flex items-center justify-between gap-2">
            <span className="text-[0.6rem] uppercase font-bold text-gray-400">XP Won</span>
            <span className="text-xs font-extrabold text-[#eb008b] tabular-nums">
              +{(overview.stats.totalXpWon ?? 0).toLocaleString()} XP
            </span>
          </div>
          <div className="glass-card px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl border border-white/10 flex items-center justify-between gap-2">
            <span className="text-[0.6rem] uppercase font-bold text-gray-400">Net P</span>
            <span
              className={`text-xs font-extrabold tabular-nums ${
                (overview.stats.netP ?? 0) >= 0 ? 'text-[#00ff88]' : 'text-red-400'
              }`}
            >
              {(overview.stats.netP ?? 0) < 0 ? '-' : ''}
              {sym}
              {Math.abs(overview.stats.netP ?? 0).toLocaleString()}
            </span>
          </div>
          <div className="glass-card px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl border border-white/10 flex items-center justify-between gap-2">
            <span className="text-[0.6rem] uppercase font-bold text-gray-400">Best Score</span>
            <span className="text-xs font-extrabold text-[#00d4ff] tabular-nums">
              {overview.stats.bestScore !== null && overview.stats.bestScore !== undefined
                ? overview.stats.bestScore.toLocaleString()
                : '—'}
            </span>
          </div>
          <div className="glass-card px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl border border-white/10 flex items-center justify-between gap-2">
            <span className="text-[0.6rem] uppercase font-bold text-gray-400">Accuracy</span>
            <span className="text-xs font-extrabold text-white tabular-nums">
              {overview.stats.moveAccuracyPct !== null && overview.stats.moveAccuracyPct !== undefined
                ? `${overview.stats.moveAccuracyPct}%`
                : '—'}
            </span>
          </div>
        </div>
      )}

      {/* Collapsible Arena Challenges (active missions containing Arena metrics) */}
      {(() => {
        const missionsEnabled = displaySettings?.['section.incentives']?.type !== 'hidden';
        const arenaChallenges = missionsEnabled
          ? (perks ?? []).filter((p) => (p.criteria ?? []).some((c) => isArenaPerkMetric(c.metric)))
          : [];
        if (arenaChallenges.length === 0 || !onClaimPerk) return null;
        const claimableCount = arenaChallenges.filter((p) => p.isClaimable).length;
        return (
          <div className="glass-card rounded-xl sm:rounded-2xl border border-[#b500ff]/35 overflow-hidden">
            <button
              type="button"
              onClick={() => setChallengesOpen((prev) => !prev)}
              className="w-full px-3 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-3 hover:bg-white/[0.03] transition-colors text-left"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Target size={15} className="text-[#b500ff] shrink-0" />
                <span className="text-xs font-extrabold uppercase tracking-wider text-white truncate">
                  Arena Challenges ({arenaChallenges.length})
                </span>
                {claimableCount > 0 && (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#00ff88]/20 border border-[#00ff88]/40 text-[#00ff88] text-[0.58rem] font-extrabold uppercase whitespace-nowrap">
                    <span
                      aria-hidden="true"
                      className="w-2 h-2 rounded-full bg-[#00ff88] shadow-[0_0_8px_#00ff88] shrink-0"
                    />
                    {claimableCount} Ready to Claim
                  </span>
                )}
              </div>
              <ChevronDown
                size={16}
                className={`text-gray-400 shrink-0 transition-transform ${challengesOpen ? 'rotate-180' : ''}`}
              />
            </button>
            {challengesOpen && (
              <div className="p-2.5 sm:p-4 pt-1 border-t border-white/10 grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
                {arenaChallenges.map((perk) => (
                  <IncentiveCard key={perk.id} perk={perk} onClaim={onClaimPerk} />
                ))}
              </div>
            )}
          </div>
        );
      })()}

      {/* Browse vs My Active Matches Toggle + Rules & Refresh Controls */}
      <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
        <button
          type="button"
          onClick={() => setActiveTab('browse')}
          className={`px-1 sm:px-3 min-h-[44px] py-1.5 rounded-xl text-[0.58rem] sm:text-xs font-extrabold uppercase flex flex-col sm:flex-row items-center justify-center gap-1 border transition-colors ${
            activeTab === 'browse'
              ? 'bg-[#00d4ff]/15 border-[#00d4ff]/50 text-[#00d4ff]'
              : 'bg-black/30 border-white/10 text-gray-400 hover:text-white'
          }`}
        >
          <Award size={13} className="shrink-0" /> <span className="text-center leading-tight">Competitions</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('matches')}
          className={`px-1 sm:px-3 min-h-[44px] py-1.5 rounded-xl text-[0.58rem] sm:text-xs font-extrabold uppercase flex flex-col sm:flex-row items-center justify-center gap-1 border transition-colors tabular-nums ${
            activeTab === 'matches'
              ? 'bg-[#00d4ff]/15 border-[#00d4ff]/50 text-[#00d4ff]'
              : 'bg-black/30 border-white/10 text-gray-400 hover:text-white'
          }`}
        >
          <History size={13} className="shrink-0" /> <span className="font-sans text-center leading-tight">My Matches ({overview.myEntries.length})</span>
        </button>
        <button
          type="button"
          onClick={() => {
            if (!selectedDocId && overview.legalDocs[0]) setSelectedDocId(overview.legalDocs[0].id);
            setIsLegalOpen(true);
          }}
          className="glass-card px-1 sm:px-3 min-h-[44px] py-1.5 rounded-xl border border-white/15 hover:border-[#00d4ff]/40 text-[0.58rem] sm:text-xs font-bold uppercase text-gray-200 flex flex-col sm:flex-row items-center justify-center gap-1"
        >
          <FileText size={13} className="text-[#00d4ff] shrink-0" />
          <span className="text-center leading-tight">Rules &amp; T&amp;Cs</span>
          {overview.pendingConsentDocs.length > 0 && (
            <span className="px-1 rounded bg-amber-500/20 text-amber-300 text-[0.5rem] font-extrabold">
              !
            </span>
          )}
        </button>
      </div>

      {activeTab === 'browse' && (
        <div className="space-y-3.5 sm:space-y-5 relative">
          {overview.pendingConsentDocs.length > 0 && (
            <div className="absolute inset-0 bg-black/85 backdrop-blur-md z-20 rounded-2xl flex flex-col items-center justify-center p-4 sm:p-6 text-center space-y-3.5 border border-amber-500/40">
              <AlertTriangle size={38} className="text-amber-400" />
              <div className="space-y-1">
                <h3 className="text-base font-extrabold text-amber-300 uppercase">Arena Rules Acceptance Required</h3>
                <p className="text-xs text-gray-300 max-w-md">
                  You must review and accept the updated Arena Master Rules &amp; T&amp;Cs above before you can browse competition brackets, view rooms, or enter matches.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!selectedDocId && overview.legalDocs[0]) setSelectedDocId(overview.legalDocs[0].id);
                  setIsLegalOpen(true);
                }}
                className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-extrabold text-xs uppercase tracking-wider"
              >
                Review &amp; Accept Rules Now
              </button>
            </div>
          )}

          {/* Mobile Game Selection Dropdown Overlay */}
          <div className="relative md:hidden">
            <button
              type="button"
              onClick={() => setIsGameDropdownOpen(!isGameDropdownOpen)}
              className="w-full glass-card p-3 sm:p-3.5 rounded-xl sm:rounded-2xl border border-[#00d4ff]/40 flex items-center justify-between gap-2.5 sm:gap-3 text-left"
            >
              {selectedGame ? (() => {
                const SelectedIcon = ENGINE_ICONS[selectedGame.engineType] ?? Trophy;
                return (
                  <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
                    <div className="bg-[#b500ff]/20 p-2 sm:p-2.5 rounded-xl text-[#00d4ff] border border-[#b500ff]/30 shrink-0">
                      <SelectedIcon size={20} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[0.6rem] uppercase font-bold text-[#00d4ff]">Selected Game</div>
                      <h3 className="text-xs font-extrabold uppercase text-white truncate">{selectedGame.title}</h3>
                      <p className="text-[0.65rem] text-gray-400 truncate">{selectedGame.subtitle}</p>
                    </div>
                  </div>
                );
              })() : (
                <span className="text-xs text-gray-400">Select Game...</span>
              )}
              <ChevronDown size={18} className={`text-[#00d4ff] transition-transform ${isGameDropdownOpen ? 'rotate-180' : ''}`} />
            </button>

            {isGameDropdownOpen && (
              <div className="absolute top-full left-0 right-0 mt-1.5 sm:mt-2 z-30 p-2 sm:p-3 rounded-xl sm:rounded-2xl border border-white/30 shadow-2xl space-y-1.5 sm:space-y-2 bg-[#0d0d12]">
                {overview.games
                  .filter((game) => displaySettings?.[game.displaySettingKey]?.type !== 'hidden')
                  .map((game) => {
                  const Icon = ENGINE_ICONS[game.engineType] ?? Trophy;
                  const gameSetting = displaySettings?.[game.displaySettingKey];
                  const isLocked = gameSetting?.type === 'disabled';
                  const isSelected = selectedGame?.id === game.id && !isLocked;
                  return (
                    <button
                      key={game.id}
                      type="button"
                      disabled={isLocked}
                      aria-disabled={isLocked}
                      onClick={() => {
                        if (isLocked || !isGameDisplayEnabled(game)) return;
                        setSelectedGameId(game.id);
                        const firstMode = overview.modes.find((m) => m.gameId === game.id);
                        setSelectedModeId(firstMode?.id ?? '');
                        setIsGameDropdownOpen(false);
                      }}
                      className={`w-full text-left p-2.5 sm:p-3 rounded-xl border transition-colors flex items-center justify-between gap-2.5 sm:gap-3 ${
                        isLocked
                          ? 'bg-black/30 border-white/10 text-gray-500 opacity-60 cursor-not-allowed'
                          : isSelected
                            ? 'bg-[#00d4ff]/15 border-[#00d4ff]/60 text-white'
                            : 'bg-black/40 border-white/10 hover:border-white/25 text-gray-300'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="bg-[#b500ff]/20 p-2 rounded-lg text-[#00d4ff] border border-[#b500ff]/30 shrink-0">
                          <Icon size={18} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <h3 className="text-xs font-extrabold uppercase truncate flex items-center gap-1.5">
                            {game.title}
                            {isLocked && <Lock size={11} className="text-amber-300 shrink-0" />}
                          </h3>
                          <p className="text-[0.6rem] text-[#00d4ff] font-bold truncate">
                            {isLocked ? gameSetting?.unlockRequirement || 'Locked' : game.subtitle}
                          </p>
                        </div>
                      </div>
                      <span className={`text-[0.6rem] uppercase font-bold shrink-0 ${isLocked ? 'text-gray-500' : isSelected ? 'text-[#00ff88]' : 'text-gray-400'}`}>
                        {isLocked ? 'Locked' : isSelected ? 'Selected' : 'Select'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Desktop 4 Game Slot Cards Grid */}
          <div className="hidden md:grid md:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {overview.games.map((game) => {
              const Icon = ENGINE_ICONS[game.engineType] ?? Trophy;
              const isSelected = selectedGame?.id === game.id;
              return (
                <DisplayWrapper key={game.id} settings={displaySettings?.[game.displaySettingKey]}>
                  <motion.button
                    type="button"
                    whileHover={{ scale: 1.015 }}
                    onClick={() => {
                      if (!isGameDisplayEnabled(game)) return;
                      setSelectedGameId(game.id);
                      const firstMode = overview.modes.find((m) => m.gameId === game.id);
                      setSelectedModeId(firstMode?.id ?? '');
                    }}
                    className={`w-full h-full text-left p-4 rounded-2xl border transition-colors flex flex-col justify-between gap-3 ${
                      isSelected
                        ? 'bg-[#00d4ff]/10 border-[#00d4ff]/60'
                        : 'glass-card border-white/10 hover:border-white/25'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="bg-[#b500ff]/20 p-2.5 rounded-xl text-[#00d4ff] border border-[#b500ff]/30 shrink-0">
                        <Icon size={20} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3 className="text-xs font-extrabold uppercase text-white truncate">{game.title}</h3>
                        <p className="text-[0.65rem] text-[#00d4ff] font-bold truncate">{game.subtitle}</p>
                      </div>
                    </div>

                    <div className="text-[0.6rem] uppercase font-bold text-gray-500 pt-1 border-t border-white/10 flex items-center justify-between">
                      <span>{game.skillCategory}</span>
                      <span className={isSelected ? 'text-[#00d4ff]' : 'text-gray-400'}>
                        {isSelected ? 'Selected' : 'Select →'}
                      </span>
                    </div>
                  </motion.button>
                </DisplayWrapper>
              );
            })}
          </div>

          {/* Mode Tabs & Entry Tier Matrix */}
          {selectedGame && isGameDisplayEnabled(selectedGame) && (
            <div className="pt-3 border-t border-white/10 space-y-3 sm:bg-[#0c0c12]/85 sm:p-5 sm:rounded-2xl sm:border sm:border-white/10 sm:shadow-[0_6px_20px_rgba(0,0,0,0.35)] sm:space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <h3 className="text-sm font-extrabold uppercase text-white">{selectedGame.title} · Competition Modes</h3>
                  <p className="text-xs text-gray-400">
                    Choose a competition bracket and entry tier to inspect fixed prizes and significant terms before entering.
                  </p>
                </div>
              </div>

              {modesForGame.length === 0 ? (
                <p className="text-xs text-gray-500 py-4">No active competition modes configured for this game yet.</p>
              ) : (
                <>
                  {/* Mobile Competition Mode Large-Tile Dropdown */}
                  <MobileTileDropdown
                    label="Selected Mode"
                    ariaLabel="Select competition mode"
                    triggerClassName="glass-card border-[#eb008b]/40"
                    chevronClassName="text-[#eb008b]"
                    zIndexClassName="z-20"
                    triggerContent={
                      selectedMode ? (() => {
                        const modeControl =
                          selectedGame.engineType === 'tile_blitz'
                            ? selectedMode.ruleOverrides?.controlMode === 'tap' || selectedMode.ruleOverrides?.controlMode === 'swipe'
                              ? String(selectedMode.ruleOverrides.controlMode)
                              : typeof selectedGame.defaultRules?.controlMode === 'string'
                                ? String(selectedGame.defaultRules.controlMode)
                                : 'swipe'
                            : null;
                        const isModeSolo = selectedMode.format === 'solo_pve_ladder';
                        const isModeDuel = selectedMode.format === 'duel_1v1_live' || selectedMode.format === 'duel_1v1_async';
                        const modeTargetScore = Number(selectedMode.ruleOverrides?.targetScore ?? 0);
                        return (
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-extrabold uppercase text-white truncate">
                                {selectedMode.title}
                              </span>
                              {modeControl && (
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[0.55rem] font-extrabold uppercase border ${
                                    modeControl === 'tap'
                                      ? 'bg-[#eb008b]/15 border-[#eb008b]/40 text-[#eb008b]'
                                      : 'bg-[#00d4ff]/15 border-[#00d4ff]/40 text-[#00d4ff]'
                                  }`}
                                >
                                  {modeControl === 'tap' ? 'Tap' : 'Swipe'}
                                </span>
                              )}
                            </div>
                            <div className="text-[0.65rem] text-[#00d4ff]">
                              {isModeSolo ? (
                                <>
                                  <Target size={11} className="inline mr-1 text-[#00ff88]" />
                                  Solo{modeTargetScore > 0 ? ` · ${modeTargetScore.toLocaleString()} pts` : ''}
                                </>
                              ) : isModeDuel ? (
                                <>
                                  <Swords size={11} className="inline mr-1 text-[#eb008b]" />
                                  1v1 Duel
                                </>
                              ) : (
                                <>
                                  <Users size={11} className="inline mr-1" />
                                  {selectedMode.minEntrants}–{selectedMode.maxEntrants}
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })() : (
                        <span className="text-xs text-gray-400">Select Mode...</span>
                      )
                    }
                  >
                    {(close) =>
                      modesForGame.map((m) => {
                        const modeControl =
                          selectedGame.engineType === 'tile_blitz'
                            ? m.ruleOverrides?.controlMode === 'tap' || m.ruleOverrides?.controlMode === 'swipe'
                              ? String(m.ruleOverrides.controlMode)
                              : typeof selectedGame.defaultRules?.controlMode === 'string'
                                ? String(selectedGame.defaultRules.controlMode)
                                : 'swipe'
                            : null;
                        const isModeSolo = m.format === 'solo_pve_ladder';
                        const isModeDuel = m.format === 'duel_1v1_live' || m.format === 'duel_1v1_async';
                        const modeTargetScore = Number(m.ruleOverrides?.targetScore ?? 0);
                        const isSelected = selectedMode?.id === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => {
                              setSelectedModeId(m.id);
                              close();
                            }}
                            className={`w-full text-left p-2.5 sm:p-3 rounded-xl border transition-colors flex items-center justify-between gap-2.5 sm:gap-3 ${
                              isSelected
                                ? 'bg-[#eb008b]/15 border-[#eb008b]/60 text-white'
                                : 'bg-black/40 border-white/10 hover:border-white/25 text-gray-300'
                            }`}
                          >
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-bold truncate">{m.title}</span>
                                {modeControl && (
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[0.55rem] font-extrabold uppercase border ${
                                      modeControl === 'tap'
                                        ? 'bg-[#eb008b]/15 border-[#eb008b]/40 text-[#eb008b]'
                                        : 'bg-[#00d4ff]/15 border-[#00d4ff]/40 text-[#00d4ff]'
                                    }`}
                                  >
                                    {modeControl === 'tap' ? 'Tap' : 'Swipe'}
                                  </span>
                                )}
                              </div>
                              <div className="text-[0.62rem] text-[#00d4ff]">
                                {isModeSolo ? (
                                  <>
                                    <Target size={11} className="inline mr-1 text-[#00ff88]" />
                                    Solo{modeTargetScore > 0 ? ` · ${modeTargetScore.toLocaleString()} pts` : ''}
                                  </>
                                ) : isModeDuel ? (
                                  <>
                                    <Swords size={11} className="inline mr-1 text-[#eb008b]" />
                                    1v1 Duel
                                  </>
                                ) : (
                                  <>
                                    <Users size={11} className="inline mr-1" />
                                    {m.minEntrants}–{m.maxEntrants}
                                  </>
                                )}
                              </div>
                            </div>
                            <span
                              className={`text-[0.6rem] uppercase font-bold shrink-0 ${
                                isSelected ? 'text-[#00ff88]' : 'text-gray-400'
                              }`}
                            >
                              {isSelected ? 'Selected' : 'Select'}
                            </span>
                          </button>
                        );
                      })
                    }
                  </MobileTileDropdown>

                  {/* Desktop Competition Mode Row */}
                  <div className="hidden md:flex md:flex-wrap gap-2">
                    {modesForGame.map((m) => {
                      const modeControl =
                        selectedGame.engineType === 'tile_blitz'
                          ? m.ruleOverrides?.controlMode === 'tap' || m.ruleOverrides?.controlMode === 'swipe'
                            ? String(m.ruleOverrides.controlMode)
                            : typeof selectedGame.defaultRules?.controlMode === 'string'
                              ? String(selectedGame.defaultRules.controlMode)
                              : 'swipe'
                          : null;
                      const isModeSolo = m.format === 'solo_pve_ladder';
                      const isModeDuel = m.format === 'duel_1v1_live' || m.format === 'duel_1v1_async';
                      const modeTargetScore = Number(m.ruleOverrides?.targetScore ?? 0);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setSelectedModeId(m.id)}
                          className={`px-3.5 min-h-[44px] py-2 rounded-xl border text-xs font-bold transition-colors flex flex-wrap items-center gap-2 ${
                            selectedMode?.id === m.id
                              ? 'bg-[#eb008b]/15 border-[#eb008b]/50 text-white'
                              : 'bg-black/35 border-white/10 text-gray-400 hover:text-white'
                          }`}
                        >
                          <span>{m.title}</span>
                          {modeControl && (
                            <span
                              className={`px-1.5 py-0.5 rounded text-[0.55rem] font-extrabold uppercase border ${
                                modeControl === 'tap'
                                  ? 'bg-[#eb008b]/15 border-[#eb008b]/40 text-[#eb008b]'
                                  : 'bg-[#00d4ff]/15 border-[#00d4ff]/40 text-[#00d4ff]'
                              }`}
                            >
                              {modeControl === 'tap' ? 'Tap' : 'Swipe'}
                            </span>
                          )}
                          <span className="text-[0.62rem] text-[#00d4ff]">
                            {isModeSolo ? (
                              <>
                                <Target size={11} className="inline mr-1 text-[#00ff88]" />
                                Solo{modeTargetScore > 0 ? ` · ${modeTargetScore.toLocaleString()} pts` : ''}
                              </>
                            ) : isModeDuel ? (
                              <>
                                <Swords size={11} className="inline mr-1 text-[#eb008b]" />
                                1v1 Duel
                              </>
                            ) : (
                              <>
                                <Users size={11} className="inline mr-1" />
                                {m.minEntrants}–{m.maxEntrants}
                              </>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {selectedMode && (
                    <div className="space-y-3 pt-1">
                      {(() => {
                        const modeDescription = buildArenaModeDescription({
                          engineType: selectedGame.engineType,
                          fallbackDescription: selectedGame.description,
                          defaultRules: selectedGame.defaultRules,
                          ruleOverrides: selectedMode.ruleOverrides,
                        });
                        if (!modeDescription) return null;
                        return (
                          <div className="rounded-xl bg-black/35 border border-white/10 px-3.5 py-2.5">
                            <p className="text-xs text-gray-300 leading-relaxed">{modeDescription}</p>
                          </div>
                        );
                      })()}

                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-4">
                      {tiersForMode.length === 0 ? (
                        <p className="text-xs text-gray-500 col-span-full py-4">
                          No active entry tiers configured for this mode yet.
                        </p>
                      ) : (
                        tiersForMode.map((tier) => {
                          const rooms = openRoomsForTier(tier.id, selectedMode.format);
                          const guaranteedTotal = tier.basePayouts.reduce((s, r) => s + r.prizeP, 0);
                          const guaranteedTotalXp = tier.basePayouts.reduce(
                            (s, r) => s + Math.max(0, Math.trunc(Number(r.prizeXp ?? 0))),
                            0
                          );
                          const activeState = getActiveLeaderboardForMode(selectedMode, tier);
                          const isSelectedModeSolo = selectedMode.format === 'solo_pve_ladder';
                          const isSelectedModeDuel =
                            selectedMode.format === 'duel_1v1_live' || selectedMode.format === 'duel_1v1_async';
                          const selectedModeTargetScore = Number(selectedMode.ruleOverrides?.targetScore ?? 0);
                          const soloClearRewardP = tier.basePayouts[0]?.prizeP ?? guaranteedTotal;
                          const soloClearRewardXp = Math.max(
                            0,
                            Math.trunc(Number(tier.basePayouts[0]?.prizeXp ?? guaranteedTotalXp))
                          );

                          return (
                            <div
                              key={tier.id}
                              className={`bg-black/40 border rounded-xl sm:rounded-2xl p-3 sm:p-4 flex flex-col justify-between gap-3 sm:gap-4 ${
                                activeState.isThisTierActive
                                  ? 'border-[#00d4ff]/45'
                                  : activeState.isLockedByOtherTier
                                    ? 'border-white/10 opacity-75'
                                    : 'border-white/10'
                              }`}
                            >
                              <div className="space-y-3">
                                <div className="flex items-start justify-between gap-2">
                                  <div>
                                    <span className="text-[0.6rem] uppercase font-bold text-[#00d4ff] block">
                                      {selectedMode.title}
                                    </span>
                                    <h4 className="text-sm font-extrabold text-white">{tier.tierLabel}</h4>
                                  </div>
                                </div>

                                {activeState.isThisTierActive && (
                                  <div className="rounded-xl bg-[#00d4ff]/10 border border-[#00d4ff]/35 px-3 py-2 text-[0.65rem] text-[#00d4ff] flex items-center justify-between gap-2">
                                    <span className="font-bold uppercase tracking-wide">
                                      {isSelectedModeSolo
                                        ? 'Solo Run In Progress'
                                        : isSelectedModeDuel
                                          ? '1v1 Duel In Progress'
                                          : 'Pending Finish'}
                                    </span>
                                    {!previewData && !isSelectedModeSolo && activeState.activeTournamentId && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleOpenStandings(
                                            activeState.activeTournamentId!,
                                            activeState.activeTournamentTitle || tier.tierLabel,
                                            selectedMode.format
                                          )
                                        }
                                        className="underline font-extrabold text-white hover:text-[#00d4ff] shrink-0"
                                      >
                                        {isSelectedModeDuel ? 'Duel Status' : 'Leaderboard'}
                                      </button>
                                    )}
                                  </div>
                                )}

                                {activeState.isLockedByOtherTier && (
                                  <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-[0.65rem] text-amber-200 flex items-center justify-between gap-2">
                                    <span className="font-bold">
                                      Active {sym}
                                      {activeState.activeEntryFeeP} entry in this mode
                                    </span>
                                    {!previewData && !isSelectedModeSolo && activeState.activeTournamentId && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleOpenStandings(
                                            activeState.activeTournamentId!,
                                            activeState.activeTournamentTitle || selectedMode.title,
                                            selectedMode.format
                                          )
                                        }
                                        className="underline font-extrabold text-white hover:text-[#00d4ff] shrink-0"
                                      >
                                        {isSelectedModeDuel ? 'Duel Matchup' : 'Leaderboard'}
                                      </button>
                                    )}
                                  </div>
                                )}

                                {/* Format-Specific Prize / Solo Target Section */}
                                {isSelectedModeSolo ? (
                                  <div className="space-y-1">
                                    <span className="text-[0.6rem] uppercase font-bold text-gray-400 block">
                                      Solo Target Reward
                                    </span>
                                    <div className="flex flex-wrap gap-1.5">
                                      {soloClearRewardP > 0 && (
                                        <span className="px-2 py-0.5 rounded bg-[#00ff88]/10 border border-[#00ff88]/25 text-[0.65rem] text-[#00ff88] font-bold tabular-nums">
                                          Clear Reward: {sym}{soloClearRewardP.toLocaleString()}
                                        </span>
                                      )}
                                      {soloClearRewardXp > 0 && (
                                        <span className="px-2 py-0.5 rounded bg-[#eb008b]/10 border border-[#eb008b]/30 text-[0.65rem] text-[#eb008b] font-bold tabular-nums">
                                          +{soloClearRewardXp.toLocaleString()} XP
                                        </span>
                                      )}
                                      {selectedModeTargetScore > 0 && (
                                        <span className="px-2 py-0.5 rounded bg-[#00d4ff]/10 border border-[#00d4ff]/25 text-[0.65rem] text-[#00d4ff] font-bold tabular-nums">
                                          Target: {selectedModeTargetScore.toLocaleString()} pts
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                ) : (
                                  <div className="space-y-1">
                                    <span className="text-[0.6rem] uppercase font-bold text-gray-400 block">
                                      {isSelectedModeDuel ? '1v1 Duel Payout' : 'Guaranteed Fixed Prizes'}
                                    </span>
                                    <div className="flex flex-wrap gap-1.5">
                                      {tier.basePayouts.map((p) => {
                                        const xp = Math.max(0, Math.trunc(Number(p.prizeXp ?? 0)));
                                        const rankLabel = isSelectedModeDuel
                                          ? p.rank === 1
                                            ? 'Winner'
                                            : p.rank === 2
                                              ? 'Runner-Up'
                                              : `#${p.rank}`
                                          : `#${p.rank}`;
                                        const isXpOnly = p.prizeP <= 0 && xp > 0;
                                        return (
                                          <span
                                            key={p.rank}
                                            className={`px-2 py-0.5 rounded border text-[0.65rem] font-bold tabular-nums ${
                                              isXpOnly
                                                ? 'bg-[#eb008b]/10 border-[#eb008b]/30 text-[#eb008b]'
                                                : 'bg-[#00ff88]/10 border-[#00ff88]/25 text-[#00ff88]'
                                            }`}
                                          >
                                            {rankLabel}:{' '}
                                            {p.prizeP > 0 ? `${sym}${p.prizeP.toLocaleString()}` : ''}
                                            {p.prizeP > 0 && xp > 0 ? ' · ' : ''}
                                            {xp > 0 ? (
                                              <span className={isXpOnly ? '' : 'text-[#eb008b]'}>
                                                {xp.toLocaleString()} XP
                                              </span>
                                            ) : null}
                                          </span>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}

                                <div className="text-[0.65rem] text-gray-400 flex flex-wrap items-center justify-between gap-2">
                                  <span>
                                    {isSelectedModeSolo ? (
                                      <>
                                        Solo Challenge ·{' '}
                                        <strong className="text-white">
                                          {selectedMode.autoSpawnEnabled ? 'Instant Start' : `${rooms.length} Rooms`}
                                        </strong>
                                      </>
                                    ) : (
                                      <>
                                        Open {isSelectedModeDuel ? 'Duels' : 'Rooms'}:{' '}
                                        <strong className="text-white">{rooms.length}</strong>
                                      </>
                                    )}
                                  </span>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="text-amber-300/85 font-bold uppercase tracking-wider text-[0.62rem]">
                                      Entry
                                    </span>
                                    <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-xs font-extrabold text-amber-300 tabular-nums">
                                      {sym}
                                      {tier.entryFeeP}
                                    </span>
                                  </div>
                                </div>
                              </div>

                              {activeState.isThisTierActive && !previewData ? (
                                <div className="space-y-2">
                                  {activeState.playableEntry && selectedGame.engineReady ? (
                                    <button
                                      type="button"
                                      disabled={launchingEntryId === activeState.playableEntry.id}
                                      onClick={() =>
                                        void handleLaunchSession(
                                          activeState.playableEntry!.id,
                                          activeState.playableEntry!.engineVersion || selectedGame.engineVersion
                                        )
                                      }
                                      className="w-full min-h-[44px] py-2.5 rounded-xl bg-[#00ff88] hover:brightness-110 text-black font-extrabold text-xs uppercase tracking-wider transition-colors flex items-center justify-center gap-1.5"
                                    >
                                      <Play size={13} />
                                      {launchingEntryId === activeState.playableEntry.id
                                        ? 'Loading...'
                                        : activeState.playableEntry.status === 'playing'
                                          ? 'Resume Active Run'
                                          : 'Play Active Run'}
                                    </button>
                                  ) : isSelectedModeSolo ? (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        void loadArena(true);
                                        void onUserSync?.();
                                      }}
                                      className="w-full min-h-[44px] py-2.5 rounded-xl bg-white/10 border border-[#00d4ff]/40 hover:border-[#00d4ff] text-white font-extrabold text-xs uppercase tracking-wider transition-colors"
                                    >
                                      Solo Run Verifying · Refresh
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleOpenStandings(
                                          activeState.activeTournamentId!,
                                          activeState.activeTournamentTitle || tier.tierLabel,
                                          selectedMode.format
                                        )
                                      }
                                      className="w-full min-h-[44px] py-2.5 rounded-xl bg-white/10 border border-[#00d4ff]/40 hover:border-[#00d4ff] text-white font-extrabold text-xs uppercase tracking-wider transition-colors"
                                    >
                                      {isSelectedModeDuel
                                        ? 'Awaiting Opponent · View 1v1 Matchup'
                                        : 'Awaiting Settlement · View Leaderboard'}
                                    </button>
                                  )}

                                  {activeState.canReenterActiveRoom && (
                                    <button
                                      type="button"
                                      onClick={() => handleSelectTier(tier, activeState.activeTournamentId)}
                                      className="w-full min-h-[44px] py-2 rounded-xl bg-[#b500ff]/25 border border-[#b500ff]/50 hover:bg-[#eb008b]/30 text-white font-extrabold text-[0.68rem] uppercase tracking-wider transition-colors"
                                    >
                                      Enter Another Run in Active Room ({sym}
                                      {tier.entryFeeP})
                                    </button>
                                  )}
                                </div>
                              ) : activeState.isLockedByOtherTier && !previewData ? (
                                <button
                                  type="button"
                                  disabled
                                  className="w-full min-h-[44px] py-2.5 rounded-xl bg-white/5 border border-white/10 text-gray-400 font-extrabold text-[0.68rem] uppercase tracking-wider cursor-not-allowed"
                                >
                                  Finish Active {sym}
                                  {activeState.activeEntryFeeP} {isSelectedModeSolo ? 'Solo Run' : 'Competition'} First
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleSelectTier(tier)}
                                  className="w-full min-h-[44px] py-2.5 rounded-xl bg-[#b500ff] hover:bg-[#eb008b] text-white font-extrabold text-xs uppercase tracking-wider transition-colors"
                                >
                                  Enter
                                </button>
                              )}
                            </div>
                          );
                        })
                      )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* MY ACTIVE MATCHES & ENTRY HISTORY */}
      {activeTab === 'matches' && (
        <div className="pt-3 border-t border-white/10 space-y-2.5 sm:bg-[#0c0c12]/85 sm:p-5 sm:rounded-2xl sm:border sm:border-white/10 sm:shadow-[0_6px_20px_rgba(0,0,0,0.35)] sm:space-y-3">
          <h3 className="text-sm font-extrabold uppercase text-[#00d4ff]">My Arena Competition History</h3>
          {overview.myEntries.length === 0 ? (
            <p className="text-xs text-gray-500 py-8 text-center">
              You have not entered any Challenge Arena competitions yet.
            </p>
          ) : (
            <div className="space-y-2">
              {overview.myEntries.map((entry) => {
                const canPlay = Boolean(entry.engineReady) && (entry.status === 'held' || entry.status === 'playing');
                const isSoloEntry = entry.modeFormat === 'solo_pve_ladder';
                const isDuelEntry = entry.modeFormat === 'duel_1v1_live' || entry.modeFormat === 'duel_1v1_async';
                const entryTargetScore = Number(entry.targetScore ?? 0);
                const soloCleared =
                  isSoloEntry && entry.serverScore !== null && entryTargetScore > 0
                    ? entry.serverScore >= entryTargetScore
                    : entry.prizeAwardedP > 0 || (entry.xpAwarded ?? 0) > 0;
                return (
                  <div
                    key={entry.id}
                    className="bg-black/40 border border-white/10 rounded-xl p-2.5 sm:p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3 text-xs"
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-extrabold text-white break-words">{entry.tournamentTitle || entry.gameTitle}</span>
                        {isSoloEntry && (
                          <span className="px-1.5 py-0.5 rounded bg-[#00ff88]/10 border border-[#00ff88]/30 text-[0.55rem] uppercase text-[#00ff88]">
                            Solo
                          </span>
                        )}
                        {isDuelEntry && (
                          <span className="px-1.5 py-0.5 rounded bg-[#eb008b]/10 border border-[#eb008b]/30 text-[0.55rem] uppercase text-[#eb008b]">
                            1v1 Duel
                          </span>
                        )}
                        {!isSoloEntry && entry.attemptNumber > 1 && (
                          <span className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-[0.58rem] text-gray-300">
                            Run #{entry.attemptNumber}
                          </span>
                        )}
                      </div>
                      <div className="text-[0.68rem] text-gray-400 tabular-nums leading-relaxed">
                        <span className="font-sans">{entry.modeTitle} · {entry.tierLabel}</span>
                        {entry.serverScore !== null && (
                          <span className="text-[#00ff88] inline-block ml-1.5">
                            · Score {entry.serverScore.toLocaleString()}
                            {isSoloEntry && entryTargetScore > 0 ? ` / ${entryTargetScore.toLocaleString()} Target` : ''}
                            {entry.tieBreakerPrimary !== null ? ` (${Number(entry.tieBreakerPrimary).toFixed(2)}x)` : ''}
                            {entry.tieBreakerSecondary !== null
                              ? ` · ${(Number(entry.tieBreakerSecondary) / 1000).toFixed(1)}s`
                              : ''}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-between sm:justify-end gap-2 pt-2.5 border-t border-white/10 sm:pt-0 sm:border-t-0 sm:shrink-0 tabular-nums flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        {isSoloEntry ? (
                          (entry.status === 'settled' || entry.tournamentStatus === 'settled') && entry.serverScore !== null && (
                            <span
                              className={`px-2 py-0.5 rounded border text-[0.62rem] font-sans font-extrabold uppercase ${
                                soloCleared
                                  ? 'bg-[#00ff88]/15 border-[#00ff88]/40 text-[#00ff88]'
                                  : 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                              }`}
                            >
                              {entryTargetScore > 0
                                ? soloCleared
                                  ? 'Target Cleared'
                                  : 'Target Missed'
                                : 'Solo Complete'}
                            </span>
                          )
                        ) : isDuelEntry ? (
                          entry.finalRank !== null && (
                            <span
                              className={`px-2 py-0.5 rounded border text-[0.62rem] font-sans font-extrabold uppercase ${
                                entry.finalRank === 1
                                  ? 'bg-[#00ff88]/15 border-[#00ff88]/40 text-[#00ff88]'
                                  : 'bg-white/5 border-white/15 text-gray-300'
                              }`}
                            >
                              {entry.finalRank === 1 ? 'Won Duel' : 'Runner-Up'}
                            </span>
                          )
                        ) : (
                          entry.finalRank !== null && <span className="text-gray-300">Rank #{entry.finalRank}</span>
                        )}
                        {entry.prizeAwardedP > 0 && (
                          <span className="text-[#00ff88] font-extrabold">
                            +{sym}
                            {entry.prizeAwardedP} {isSoloEntry ? 'Reward' : 'Prize'}
                          </span>
                        )}
                        {(entry.xpAwarded ?? 0) > 0 && (
                          <span className="text-[#eb008b] font-extrabold">
                            +{(entry.xpAwarded ?? 0).toLocaleString()} XP
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded border border-white/15 bg-white/5 text-[0.6rem] uppercase font-sans font-bold text-[#00d4ff]">
                          {entry.status}
                        </span>
                      </div>
                      {!previewData && (canPlay || !isSoloEntry) && (
                        <div className="flex items-center gap-2 shrink-0">
                          {canPlay && (
                            <button
                              type="button"
                              disabled={launchingEntryId === entry.id}
                              onClick={() => void handleLaunchSession(entry.id, entry.engineVersion)}
                              className="px-3 min-h-[38px] py-1.5 rounded-lg bg-[#00ff88] text-black text-[0.65rem] font-sans font-extrabold uppercase flex items-center gap-1 hover:brightness-110 whitespace-nowrap"
                            >
                              <Play size={11} />
                              {launchingEntryId === entry.id
                                ? 'Loading...'
                                : entry.status === 'playing'
                                  ? 'Resume Run'
                                  : 'Play Run'}
                            </button>
                          )}
                          {!isSoloEntry && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleOpenStandings(
                                  entry.tournamentId,
                                  entry.tournamentTitle || entry.gameTitle || 'Leaderboard',
                                  entry.modeFormat
                                )
                              }
                              className="px-3 min-h-[38px] py-1.5 rounded-lg bg-white/5 border border-white/15 text-gray-200 hover:border-[#00d4ff]/40 text-[0.65rem] font-sans font-bold uppercase whitespace-nowrap"
                            >
                              {isDuelEntry ? '1v1 Matchup' : 'Leaderboard'}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Pre-Entry Significant Terms Modal */}
      <ArenaEntryModal
        isOpen={entryModalState.isOpen}
        terms={entryModalState.terms}
        engineReady={entryModalState.engineReady}
        hasActiveRoom={Boolean(entryModalState.tournamentId)}
        canAutoSpawn={entryModalState.canAutoSpawn}
        userBalanceP={userBalance}
        submitting={entryModalState.submitting}
        onClose={() => setEntryModalState((prev) => ({ ...prev, isOpen: false }))}
        onConfirmEnter={handleConfirmEnter}
        onOpenLegalDocs={() => {
          setEntryModalState((prev) => ({ ...prev, isOpen: false }));
          setIsLegalOpen(true);
        }}
      />

      {/* Interactive Tile-Clearing Blitz Playboard */}
      {activeSession && (
        <TileBlitzPlayboard
          session={activeSession}
          currencySymbol={sym}
          onNotify={onNotify}
          onClose={() => {
            setActiveSession(null);
            void loadArena(true);
            void onUserSync?.();
          }}
          onSessionCompleted={() => {
            void loadArena(true);
            void onUserSync?.();
          }}
          canPlayAgain={(session, submitResult) => {
            const mode = overview.modes.find((m) => m.id === session.tournament.modeId);
            const tier = overview.tiers.find((t) => t.id === session.tournament.tierId);
            const game = overview.games.find((g) => g.id === session.tournament.gameId);
            if (!mode || !mode.isActive || mode.killSwitchPaused) return false;
            if (tier && (!tier.isActive || tier.killSwitchPaused)) return false;
            if (game && (!game.isActive || game.killSwitchPaused || !game.engineReady)) return false;

            const dailyCap = Number(mode.dailyUserEntryCap ?? 20);
            if (dailyCap > 0) {
              const todayPrefix = new Date().toISOString().slice(0, 10);
              const todayEntries = (overview.myEntries ?? []).filter(
                (e) =>
                  e.status !== 'refunded' &&
                  e.createdAt.slice(0, 10) === todayPrefix &&
                  (e.modeId ? e.modeId === mode.id : e.modeTitle === mode.title)
              );
              const hasCurrentEntry = todayEntries.some((e) => e.id === submitResult.entry.id);
              const effectiveDailyCount = todayEntries.length + (hasCurrentEntry ? 0 : 1);
              if (effectiveDailyCount >= dailyCap) return false;
            }

            if (!submitResult.tournamentSettled) {
              const maxPerBracket = Number(mode.maxEntriesPerUserBracket ?? 1);
              if (maxPerBracket > 0 && submitResult.entry.attemptNumber >= maxPerBracket) {
                return false;
              }
              const currentRoom = (overview.tournaments ?? []).find(
                (t) => t.id === session.tournament.id
              );
              if (!currentRoom) return false;
              return isTournamentJoinable(currentRoom, mode.format);
            }

            if (mode.autoSpawnEnabled) return true;
            return (overview.tournaments ?? []).some(
              (t) =>
                t.tierId === session.tournament.tierId &&
                t.id !== session.tournament.id &&
                isTournamentJoinable(t, mode.format)
            );
          }}
          onPlayAgain={async (tournamentId, tierId) => {
            const matchingTournament = overview.tournaments.find((t) => t.id === tournamentId);
            const resolvedTierId = matchingTournament?.tierId ?? tierId;
            setActiveSession(null);
            const [fresh] = await Promise.all([loadArena(true), onUserSync?.()]);
            const targetOverview = fresh ?? overview;
            const matchingTier = targetOverview.tiers.find((t) => t.id === resolvedTierId);
            if (!matchingTier) return;
            const freshRoom = targetOverview.tournaments.find((t) => t.id === tournamentId);
            const freshMode = targetOverview.modes.find((m) => m.id === matchingTier.modeId);
            const isSameRoomReentry = Boolean(
              freshRoom &&
                freshMode &&
                freshRoom.status !== 'settled' &&
                freshRoom.status !== 'cancelled_refunded' &&
                isTournamentJoinable(freshRoom, freshMode.format)
            );
            if (isSameRoomReentry) {
              void handleSelectTier(matchingTier, tournamentId, targetOverview, null);
            } else {
              void handleSelectTier(matchingTier, null, targetOverview, tournamentId);
            }
          }}
        />
      )}

      {/* Bracket Standings Modal (Portaled to document.body to escape transform container) */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {standingsModal.isOpen && (() => {
              const isDuelModal =
                standingsModal.modeFormat === 'duel_1v1_live' ||
                standingsModal.modeFormat === 'duel_1v1_async';
              const isEliminationModal = standingsModal.modeFormat === 'live_elimination';
              const isLobbyModal =
                standingsModal.modeFormat === 'lobby_fixed' ||
                standingsModal.modeFormat === 'lobby_flexible';
              const roomTimerPill = formatRoomCountdownBadge(standingsModal.roomMeta, standingsNowMs);
              return (
                <div className="fixed inset-0 z-[4620] h-[100dvh] w-screen flex items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-md">
                  <motion.div
                    initial={{ opacity: 0, scale: 0.96 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.96 }}
                    className="w-full max-w-2xl max-h-[90dvh] flex flex-col rounded-2xl sm:rounded-[24px] bg-[#0f071a] border border-[#00d4ff]/35 shadow-2xl overflow-hidden"
                  >
                    <div className="shrink-0 px-3.5 sm:px-5 py-3 sm:py-4 border-b border-white/10 flex items-center justify-between gap-2.5 sm:gap-4">
                      <div className="min-w-0 flex-1">
                        <span className="text-[0.6rem] uppercase font-extrabold tracking-widest text-[#00d4ff] block">
                          {isDuelModal
                            ? '1v1 Head-to-Head Matchup'
                            : isEliminationModal
                              ? 'Elimination Leaderboard'
                              : isLobbyModal
                                ? 'Lobby Leaderboard'
                                : 'Leaderboard'}
                        </span>
                        <h3 className="text-base font-extrabold text-white truncate">{standingsModal.tournamentTitle}</h3>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {roomTimerPill && (
                          <span
                            className={`h-8 px-2.5 rounded-lg border text-[0.68rem] font-bold tabular-nums inline-flex items-center gap-1.5 whitespace-nowrap ${roomTimerPill.className}`}
                            title={roomTimerPill.title}
                          >
                            <Clock size={12} className="shrink-0" />
                            <span>{roomTimerPill.label}</span>
                          </span>
                        )}
                        <button
                          type="button"
                          aria-label="Close leaderboard modal"
                          onClick={() => setStandingsModal((prev) => ({ ...prev, isOpen: false }))}
                          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white shrink-0"
                        >
                          <X size={16} />
                        </button>
                      </div>
                    </div>
                    <div className="flex-1 min-h-0 p-3 sm:p-5 overflow-y-auto space-y-2 text-xs">
                      {standingsModal.loading ? (
                        <p className="text-gray-400 text-center py-8">
                          {isDuelModal ? 'Loading 1v1 matchup...' : 'Loading leaderboard...'}
                        </p>
                      ) : standingsModal.rows.length === 0 ? (
                        <p className="text-gray-400 text-center py-8">
                          {isDuelModal ? 'No players in this 1v1 duel yet.' : 'No entries recorded in this room yet.'}
                        </p>
                      ) : isDuelModal ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
                          {standingsModal.rows.slice(0, 2).map((row) => (
                            <div
                              key={row.entryId}
                              className={`rounded-xl sm:rounded-2xl border p-3 sm:p-4 space-y-2 ${
                                row.isCurrentUser
                                  ? 'bg-[#00d4ff]/10 border-[#00d4ff]/45'
                                  : 'bg-black/40 border-white/10'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[0.6rem] uppercase font-extrabold text-[#00d4ff] flex items-center gap-1">
                                  <User size={11} /> {row.isCurrentUser ? 'You' : 'Opponent'}
                                </span>
                                {row.prizeAwardedP > 0 || (row.xpAwarded ?? 0) > 0 ? (
                                  <span className="px-2 py-0.5 rounded bg-[#00ff88]/15 border border-[#00ff88]/35 text-[0.6rem] font-extrabold text-[#00ff88] uppercase">
                                    Winner
                                    {row.prizeAwardedP > 0 ? ` +${sym}${row.prizeAwardedP}` : ''}
                                    {(row.xpAwarded ?? 0) > 0 ? (
                                      <span className="text-[#eb008b]">
                                        {row.prizeAwardedP > 0 ? ' · ' : ' '}+{(row.xpAwarded ?? 0).toLocaleString()} XP
                                      </span>
                                    ) : null}
                                  </span>
                                ) : (
                                  <span className="text-[0.6rem] uppercase font-bold text-gray-400">
                                    {row.status}
                                  </span>
                                )}
                              </div>
                              <div className="text-sm font-extrabold text-white truncate">
                                {row.publicProfileEnabled !== false && canOpenProfiles && onOpenProfile ? (
                                  <button
                                    type="button"
                                    onClick={() => onOpenProfile(row.username)}
                                    className="text-white hover:text-[#00d4ff] hover:underline transition-colors cursor-pointer text-left truncate max-w-full"
                                  >
                                    {row.username}
                                  </button>
                                ) : (
                                  row.username
                                )}
                              </div>
                              <div className="text-2xl font-extrabold text-white tabular-nums">
                                {row.score !== null ? row.score.toLocaleString() : '—'}
                              </div>
                              <div className="text-[0.65rem] text-gray-400 flex items-center gap-2">
                                {row.peakMultiplier !== null && <span>{row.peakMultiplier.toFixed(2)}x Peak</span>}
                                {row.elapsedMs !== null && <span>· {(row.elapsedMs / 1000).toFixed(1)}s</span>}
                              </div>
                            </div>
                          ))}
                          {standingsModal.rows.length < 2 && (
                            <div className="rounded-xl sm:rounded-2xl border border-dashed border-white/15 bg-black/25 p-3 sm:p-4 flex flex-col items-center justify-center text-center gap-1.5 min-h-[120px]">
                              <Swords size={18} className="text-gray-500" />
                              <span className="text-xs font-extrabold uppercase text-gray-400">
                                Awaiting Challenger
                              </span>
                              <span className="text-[0.65rem] text-gray-500">
                                Matchup settles automatically once an opponent completes their run.
                              </span>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <div className="px-2.5 sm:px-3.5 py-1.5 text-[0.6rem] font-extrabold uppercase tracking-wider text-gray-400 grid grid-cols-12 gap-2 border-b border-white/10">
                            <span className="col-span-2">Rank</span>
                            <span className="col-span-6">Player / Entrant</span>
                            <span className="col-span-2 text-right">Score</span>
                            <span className="col-span-2 text-right">Prize</span>
                          </div>
                          {standingsModal.rows.map((row) => (
                            <div
                              key={row.entryId}
                              className={`px-2.5 sm:px-3.5 py-2 sm:py-2.5 rounded-xl border grid grid-cols-12 gap-2 items-center ${
                                row.isCurrentUser
                                  ? 'bg-[#00d4ff]/10 border-[#00d4ff]/40'
                                  : 'bg-black/40 border-white/10'
                              }`}
                            >
                              <div className="col-span-2 font-extrabold text-[#00d4ff]">#{row.rank}</div>
                              <div className="col-span-6 font-bold text-white truncate">
                                {row.publicProfileEnabled !== false && canOpenProfiles && onOpenProfile ? (
                                  <button
                                    type="button"
                                    onClick={() => onOpenProfile(row.username)}
                                    className="text-white hover:text-[#00d4ff] hover:underline transition-colors cursor-pointer text-left"
                                  >
                                    {row.username}
                                  </button>
                                ) : (
                                  row.username
                                )}
                                {row.attemptNumber > 1 ? ` (Run #${row.attemptNumber})` : ''}
                              </div>
                              <div className="col-span-2 text-right tabular-nums text-white">
                                {row.score !== null ? row.score.toLocaleString() : row.status}
                              </div>
                              <div className="col-span-2 text-right tabular-nums flex flex-col items-end leading-tight">
                                {row.prizeAwardedP > 0 && (
                                  <span className="text-[#00ff88]">+{sym}{row.prizeAwardedP}</span>
                                )}
                                {(row.xpAwarded ?? 0) > 0 && (
                                  <span className="text-[#eb008b] text-[0.65rem]">
                                    +{(row.xpAwarded ?? 0).toLocaleString()} XP
                                  </span>
                                )}
                                {row.prizeAwardedP <= 0 && (row.xpAwarded ?? 0) <= 0 && (
                                  <span className="text-gray-500">—</span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </motion.div>
                </div>
              );
            })()}
          </AnimatePresence>,
          document.body
        )}

      {/* Arena Rules & Legal Docs Modal (Portaled to document.body to escape transform container) */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {isLegalOpen && (
              <div className="fixed inset-0 z-[4650] h-[100dvh] w-screen flex items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-md">
                <motion.div
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  className="w-full max-w-2xl max-h-[90dvh] flex flex-col rounded-2xl sm:rounded-[24px] bg-[#0f071a] border border-white/15 shadow-2xl overflow-hidden"
                >
                  <div className="shrink-0 px-3.5 sm:px-5 py-3 sm:py-4 border-b border-white/10 flex items-center justify-between gap-3 sm:gap-4">
                    <div className="flex items-center gap-2">
                      <ShieldCheck size={18} className="text-[#00d4ff]" />
                      <h3 className="text-sm font-extrabold uppercase tracking-wider text-white">
                        Challenge Arena Rules &amp; Legal Terms
                      </h3>
                    </div>
                    <button
                      type="button"
                      aria-label="Close Arena legal terms modal"
                      onClick={() => setIsLegalOpen(false)}
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white shrink-0"
                    >
                      <X size={16} />
                    </button>
                  </div>

                  <div className="flex-1 min-h-0 p-3 sm:p-5 space-y-3 overflow-y-auto text-xs">
                    {overview.legalDocs.length === 0 ? (
                      <p className="text-gray-400 py-6 text-center">No published Arena legal documents available yet.</p>
                    ) : (
                      <>
                        <div className="flex flex-wrap gap-2">
                          {overview.legalDocs.map((doc) => (
                            <button
                              key={doc.id}
                              type="button"
                              onClick={() => setSelectedDocId(doc.id)}
                              className={`px-3 min-h-[40px] py-1.5 rounded-xl border text-[0.68rem] font-bold flex items-center gap-1.5 ${
                                activeDoc?.id === doc.id
                                  ? 'bg-[#00d4ff]/15 border-[#00d4ff]/50 text-[#00d4ff]'
                                  : 'bg-black/40 border-white/10 text-gray-300'
                              }`}
                            >
                              <span>{doc.title} (v{doc.version})</span>
                              {doc.acceptedByUser && <CheckCircle2 size={12} className="text-[#00ff88]" />}
                            </button>
                          ))}
                        </div>

                        {activeDoc && (
                          <div className="bg-black/45 border border-white/10 rounded-xl sm:rounded-2xl p-3 sm:p-4 space-y-2">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <span className="font-extrabold text-white text-sm">{activeDoc.title}</span>
                              <span className="text-[0.65rem] text-[#00d4ff]">
                                Version {activeDoc.version} · {new Date(activeDoc.publishedAt).toLocaleDateString()}
                              </span>
                            </div>
                            <div className="pt-1 border-t border-white/10">
                              <MarkdownRenderer content={activeDoc.bodyMarkdown} />
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  <div className="shrink-0 px-3.5 sm:px-5 py-3 sm:py-3.5 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 sm:gap-3 bg-black/30">
                    <div className="text-[0.68rem] text-gray-400">
                      {overview.pendingConsentDocs.length > 0
                        ? `${overview.pendingConsentDocs.length} updated policy document(s) require your acceptance.`
                        : 'All current Arena policies accepted.'}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setIsLegalOpen(false)}
                        className="px-4 min-h-[44px] py-2 rounded-xl bg-white/5 border border-white/10 text-xs font-bold uppercase text-gray-300"
                      >
                        Close
                      </button>
                      {overview.pendingConsentDocs.length > 0 && !previewData && (
                        <button
                          type="button"
                          disabled={acceptingLegal}
                          onClick={handleAcceptPendingLegalDocs}
                          className="px-4 min-h-[44px] py-2 rounded-xl bg-[#00ff88] text-black text-xs font-extrabold uppercase"
                        >
                          {acceptingLegal ? 'Saving...' : 'Accept Current Terms'}
                        </button>
                      )}
                    </div>
                  </div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
}
