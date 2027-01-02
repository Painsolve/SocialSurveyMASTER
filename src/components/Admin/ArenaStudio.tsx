import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  FileText,
  Gamepad2,
  Gavel,
  Layers,
  PauseCircle,
  Play,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Target,
  Trash2,
  Trophy,
  User,
  Users,
  XCircle,
} from 'lucide-react';
import MobileTileDropdown from '../Common/MobileTileDropdown';
import { dataService } from '../../services/dataService';
import type {
  AdminArenaStudioSnapshot,
  ArenaBountyRule,
  ArenaEarlyCapBehavior,
  ArenaEntryTier,
  ArenaExpiredPlayingPolicy,
  ArenaGame,
  ArenaLegalDocType,
  ArenaMilestoneTable,
  ArenaMode,
  ArenaModeFormat,
  ArenaPayoutRank,
  ArenaUnderMinimumPolicy,
  BadgeDefinition,
  TileBlitzControlMode,
} from '../../types';
import { DEFAULT_TILE_BLITZ_RULES, normalizeTileBlitzRules } from '../../../shared/tileBlitzEngine';
import AdminReplayViewerModal from './AdminReplayViewerModal';
import InfoHint from './InfoHint';
import MarkdownRenderer from '../Common/MarkdownRenderer';
import NumericInput, { NumericScopeProvider, useNumericValidationScope } from './NumericInput';

interface ArenaStudioProps {
  selectedPlatform: string;
  canManageArena: boolean;
  onNotify: (msg: string, type?: 'success' | 'info' | 'error') => void;
  onTreasuryMutated?: () => void;
}

type StudioSubTab = 'config' | 'rooms' | 'replays' | 'legal';

const MODE_FORMAT_LABELS: Record<ArenaModeFormat, string> = {
  duel_1v1_live: 'Live 1v1 Duel',
  duel_1v1_async: 'Async 1v1 Seeded Duel',
  lobby_fixed: 'Fixed Multi-Player Lobby',
  lobby_flexible: 'Flexible Multi-Player Lobby',
  async_leaderboard: 'Async Timed Leaderboard',
  live_elimination: 'Live Elimination Bracket',
  solo_pve_ladder: 'Solo High-Score Ladder',
};

const DOC_TYPE_LABELS: Record<ArenaLegalDocType, string> = {
  master_terms: 'Master Arena T&Cs',
  game_rules: 'Game-Specific Rules',
  eula: 'End User Licence Agreement (EULA)',
  privacy_policy: 'Privacy & Anti-Cheat Notice',
};

function computeClientTierUnderwrite(params: {
  entryFeeP: number;
  platformFeeBps: number;
  minEntrants: number;
  maxEntrants: number;
  basePayouts: ArenaPayoutRank[];
  milestoneTables: ArenaMilestoneTable[];
  bounties: ArenaBountyRule[];
  allowArenaSubsidy: boolean;
  currentArenaPoolP: number;
}) {
  const px = Math.max(0, Math.trunc(params.entryFeeP));
  const bps = Math.max(0, Math.min(5000, Math.trunc(params.platformFeeBps)));
  const feeShareP = Math.round((px * bps) / 10000);
  const prizeShareP = Math.max(0, px - feeShareP);
  const minCollectedPrizeP = prizeShareP * Math.max(1, params.minEntrants);
  const maxCollectedPrizeP = prizeShareP * Math.max(params.minEntrants, params.maxEntrants);
  const baseGuaranteedTotalP = params.basePayouts.reduce((s, r) => s + Math.max(0, Math.trunc(r.prizeP)), 0);
  const baseGuaranteedTotalXp = params.basePayouts.reduce(
    (s, r) => s + Math.max(0, Math.trunc(Number(r.prizeXp ?? 0))),
    0
  );

  let maxTableP = baseGuaranteedTotalP;
  let maxTableXp = baseGuaranteedTotalXp;
  for (const ms of params.milestoneTables) {
    const tSum = ms.payouts.reduce((s, r) => s + Math.max(0, Math.trunc(r.prizeP)), 0);
    const tXpSum = ms.payouts.reduce((s, r) => s + Math.max(0, Math.trunc(Number(r.prizeXp ?? 0))), 0);
    if (tSum > maxTableP) maxTableP = tSum;
    if (tXpSum > maxTableXp) maxTableXp = tXpSum;
  }
  const bountiesTotalP = params.bounties.reduce((s, b) => s + Math.max(0, Math.trunc(b.bonusP)), 0);
  const maxGuaranteedLiabilityP = maxTableP + bountiesTotalP;
  const worstCaseShortfallP = Math.max(0, baseGuaranteedTotalP - minCollectedPrizeP);
  const isLossMakingAtMin = baseGuaranteedTotalP > minCollectedPrizeP;
  const arenaCoversShortfall = params.currentArenaPoolP >= worstCaseShortfallP;
  const arenaCoversMaxGuaranteed = params.currentArenaPoolP >= maxGuaranteedLiabilityP;

  let validationError: string | null = null;
  if (px < 1) {
    validationError = 'Entry fee must be at least 1 P (0 P practice tiers are disabled).';
  } else if (basePayoutsInvalid(params.basePayouts)) {
    validationError = 'Add at least one rank reward (> 0 P or > 0 XP).';
  } else if (isLossMakingAtMin && !params.allowArenaSubsidy) {
    validationError = `Guaranteed base prize (${baseGuaranteedTotalP} P) exceeds collected prize pool at min entrants (${minCollectedPrizeP} P). Enable "Platform Sponsored" or raise entry/min entrants.`;
  } else if (isLossMakingAtMin && params.allowArenaSubsidy && !arenaCoversShortfall) {
    validationError = `Shortfall of ${worstCaseShortfallP} P exceeds Arena budget pool (${params.currentArenaPoolP} P). Fund Arena pool first.`;
  }

  return {
    entryFeeP: px,
    prizeShareP,
    feeShareP,
    minCollectedPrizeP,
    maxCollectedPrizeP,
    baseGuaranteedTotalP,
    maxGuaranteedLiabilityP,
    baseGuaranteedTotalXp,
    maxGuaranteedTotalXp: maxTableXp,
    worstCaseShortfallP,
    isLossMakingAtMin,
    arenaCoversShortfall,
    arenaCoversMaxGuaranteed,
    valid: validationError === null,
    validationError,
  };
}

function basePayoutsInvalid(basePayouts: ArenaPayoutRank[]): boolean {
  const totalP = basePayouts.reduce((s, r) => s + Math.max(0, Math.trunc(r.prizeP)), 0);
  const totalXp = basePayouts.reduce((s, r) => s + Math.max(0, Math.trunc(Number(r.prizeXp ?? 0))), 0);
  const hasBadge = basePayouts.some((r) => Boolean(r.badgeKey));
  return totalP <= 0 && totalXp <= 0 && !hasBadge;
}

export default function ArenaStudio({
  selectedPlatform,
  canManageArena,
  onNotify,
  onTreasuryMutated,
}: ArenaStudioProps) {
  const [snapshot, setSnapshot] = useState<AdminArenaStudioSnapshot | null>(null);
  const [badgeOptions, setBadgeOptions] = useState<BadgeDefinition[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [subTab, setSubTab] = useState<StudioSubTab>('config');
  const [roomsSubTab, setRoomsSubTab] = useState<'active' | 'archived'>('active');
  const [replaysSubTab, setReplaysSubTab] = useState<'flagged' | 'clean'>('flagged');
  const [viewingReplayId, setViewingReplayId] = useState<string | null>(null);

  // Selection state
  const [selectedGameId, setSelectedGameId] = useState<string>('');
  const [selectedModeId, setSelectedModeId] = useState<string>('');
  const [selectedTierId, setSelectedTierId] = useState<string>('');

  // Kill-Switch confirmation state
  const [showKillConfirm, setShowKillConfirm] = useState(false);
  const [killRefundUnstarted, setKillRefundUnstarted] = useState(true);

  // Game edit draft
  const [gameDraft, setGameDraft] = useState<{
    title: string;
    subtitle: string;
    description: string;
    engineVersion: string;
    isActive: boolean;
    killSwitchPaused: boolean;
    rulesJson: string;
  }>({
    title: '',
    subtitle: '',
    description: '',
    engineVersion: '1.0.0',
    isActive: true,
    killSwitchPaused: false,
    rulesJson: '{}',
  });

  // Mode edit draft
  const [modeDraft, setModeDraft] = useState<{
    id?: string;
    title: string;
    format: ArenaModeFormat;
    minEntrants: number;
    maxEntrants: number;
    windowDurationSec: number;
    settlementBufferSec: number;
    earlyCapBehavior: ArenaEarlyCapBehavior;
    underMinimumPolicy: ArenaUnderMinimumPolicy;
    autoSpawnEnabled: boolean;
    targetOpenRooms: number;
    maxEntriesPerUserBracket: number;
    dailyUserEntryCap: number;
    ruleOverrides: Record<string, unknown>;
    tieBreakerSummary: string;
    disconnectPolicySummary: string;
    isActive: boolean;
    killSwitchPaused: boolean;
  } | null>(null);

  // Tier edit draft
  const [tierDraft, setTierDraft] = useState<{
    id?: string;
    modeId: string;
    tierLabel: string;
    entryFeeP: number;
    platformFeeBps: number;
    basePayouts: ArenaPayoutRank[];
    milestoneTables: ArenaMilestoneTable[];
    bounties: ArenaBountyRule[];
    allowArenaSubsidy: boolean;
    isActive: boolean;
    killSwitchPaused: boolean;
  } | null>(null);

  // Spawn Room form
  const [spawnTierId, setSpawnTierId] = useState<string>('');
  const [spawnTitle, setSpawnTitle] = useState<string>('');
  const [cancelReasonByRoom, setCancelReasonByRoom] = useState<Record<string, string>>({});

  // Anti-cheat & auto-settlement governance draft
  const [minInputIntervalMs, setMinInputIntervalMs] = useState<number>(45);
  const [autoHoldAnomalies, setAutoHoldAnomalies] = useState<boolean>(true);
  const [autoSettleExpiredRooms, setAutoSettleExpiredRooms] = useState<boolean>(true);
  const [sweepIntervalSec, setSweepIntervalSec] = useState<number>(30);
  const [extraGraceBufferSec, setExtraGraceBufferSec] = useState<number>(0);
  const [expiredPlayingEntryPolicy, setExpiredPlayingEntryPolicy] =
    useState<ArenaExpiredPlayingPolicy>('auto_submit_checkpoint');
  const [autoSettleAfterReplayReview, setAutoSettleAfterReplayReview] = useState<boolean>(true);
  const [replayNotes, setReplayNotes] = useState<Record<string, string>>({});

  // Legal CMS form
  const [legalDocType, setLegalDocType] = useState<ArenaLegalDocType>('master_terms');
  const [legalGameId, setLegalGameId] = useState<string>('');
  const [legalTitle, setLegalTitle] = useState<string>('');
  const [legalMarkdown, setLegalMarkdown] = useState<string>('');
  const [legalViewMode, setLegalViewMode] = useState<'edit' | 'preview'>('edit');
  const [legalReconsent, setLegalReconsent] = useState<boolean>(true);
  const [previewTierId, setPreviewTierId] = useState<string>('');

  const modeScope = useNumericValidationScope();
  const tierScope = useNumericValidationScope();
  const sweepScope = useNumericValidationScope();
  const antiCheatScope = useNumericValidationScope();
  const [modeResetTick, setModeResetTick] = useState(0);
  const [tierRowResetTick, setTierRowResetTick] = useState(0);
  const [sweepResetTick, setSweepResetTick] = useState(0);
  const [antiCheatResetTick, setAntiCheatResetTick] = useState(0);

  const applySnapshot = (data: AdminArenaStudioSnapshot) => {
    setSnapshot(data);
    setMinInputIntervalMs(data.governance.minInputIntervalMs);
    setAutoHoldAnomalies(data.governance.autoHoldAnomalies);
    setAutoSettleExpiredRooms(data.governance.autoSettleExpiredRooms ?? true);
    setSweepIntervalSec(data.governance.sweepIntervalSec ?? 30);
    setExtraGraceBufferSec(data.governance.extraGraceBufferSec ?? 0);
    setExpiredPlayingEntryPolicy(data.governance.expiredPlayingEntryPolicy ?? 'auto_submit_checkpoint');
    setAutoSettleAfterReplayReview(data.governance.autoSettleAfterReplayReview ?? true);
    setModeResetTick((t) => t + 1);
    setTierRowResetTick((t) => t + 1);
    setSweepResetTick((t) => t + 1);
    setAntiCheatResetTick((t) => t + 1);

    const activeGame =
      data.games.find((g) => g.id === selectedGameId) ?? data.games[0] ?? null;
    if (activeGame) {
      setSelectedGameId(activeGame.id);
      const gameModes = data.modes.filter((m) => m.gameId === activeGame.id);
      const activeMode = gameModes.find((m) => m.id === selectedModeId) ?? gameModes[0] ?? null;
      setSelectedModeId(activeMode?.id ?? '');
      if (activeMode) {
        const modeTiers = data.tiers.filter((t) => t.modeId === activeMode.id);
        const activeTier = modeTiers.find((t) => t.id === selectedTierId) ?? modeTiers[0] ?? null;
        setSelectedTierId(activeTier?.id ?? '');
      } else {
        setSelectedTierId('');
      }
    }
    if (!spawnTierId && data.tiers[0]) setSpawnTierId(data.tiers[0].id);
    if (!previewTierId && data.tiers[0]) setPreviewTierId(data.tiers[0].id);
    if (!legalGameId && data.games[0]) setLegalGameId(data.games[0].id);
  };

  const loadStudio = async () => {
    setLoading(true);
    try {
      const data = await dataService.getAdminArenaStudio(selectedPlatform);
      applySnapshot(data);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load Arena Studio.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadStudio();
    let cancelled = false;
    dataService
      .getAdminBadges(selectedPlatform)
      .then((res) => {
        if (!cancelled) setBadgeOptions(res.badges);
      })
      .catch(() => {
        if (!cancelled) setBadgeOptions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPlatform]);

  const selectedGame: ArenaGame | null = useMemo(
    () => snapshot?.games.find((g) => g.id === selectedGameId) ?? null,
    [snapshot, selectedGameId]
  );

  const modesForGame: ArenaMode[] = useMemo(
    () => (snapshot ? snapshot.modes.filter((m) => m.gameId === selectedGameId) : []),
    [snapshot, selectedGameId]
  );

  const selectedMode: ArenaMode | null = useMemo(
    () => modesForGame.find((m) => m.id === selectedModeId) ?? modesForGame[0] ?? null,
    [modesForGame, selectedModeId]
  );

  const tiersForMode: ArenaEntryTier[] = useMemo(
    () => (snapshot && selectedMode ? snapshot.tiers.filter((t) => t.modeId === selectedMode.id) : []),
    [snapshot, selectedMode]
  );

  const selectedTier: ArenaEntryTier | null = useMemo(
    () => tiersForMode.find((t) => t.id === selectedTierId) ?? tiersForMode[0] ?? null,
    [tiersForMode, selectedTierId]
  );

  // Sync game draft when game selection changes
  useEffect(() => {
    if (!selectedGame) return;
    setGameDraft({
      title: selectedGame.title,
      subtitle: selectedGame.subtitle,
      description: selectedGame.description,
      engineVersion: selectedGame.engineVersion || '1.0.0',
      isActive: selectedGame.isActive,
      killSwitchPaused: selectedGame.killSwitchPaused,
      rulesJson: JSON.stringify(selectedGame.defaultRules ?? {}, null, 2),
    });
  }, [selectedGame?.id, selectedGame?.updatedAt]);

  // Sync mode draft when mode selection changes
  useEffect(() => {
    if (!selectedMode) {
      setModeDraft(null);
      return;
    }
    setModeDraft({
      id: selectedMode.id,
      title: selectedMode.title,
      format: selectedMode.format,
      minEntrants: selectedMode.minEntrants,
      maxEntrants: selectedMode.maxEntrants,
      windowDurationSec: selectedMode.windowDurationSec,
      settlementBufferSec: selectedMode.settlementBufferSec,
      earlyCapBehavior: selectedMode.earlyCapBehavior,
      underMinimumPolicy: selectedMode.underMinimumPolicy,
      autoSpawnEnabled: selectedMode.autoSpawnEnabled,
      targetOpenRooms: selectedMode.targetOpenRooms,
      maxEntriesPerUserBracket: selectedMode.maxEntriesPerUserBracket,
      dailyUserEntryCap: selectedMode.dailyUserEntryCap,
      ruleOverrides: { ...(selectedMode.ruleOverrides ?? {}) },
      tieBreakerSummary: selectedMode.tieBreakerSummary,
      disconnectPolicySummary: selectedMode.disconnectPolicySummary,
      isActive: selectedMode.isActive,
      killSwitchPaused: selectedMode.killSwitchPaused,
    });
  }, [selectedMode?.id, selectedMode?.updatedAt]);

  // Sync tier draft when tier selection changes
  useEffect(() => {
    if (!selectedTier) {
      setTierDraft(null);
      return;
    }
    setTierDraft({
      id: selectedTier.id,
      modeId: selectedTier.modeId,
      tierLabel: selectedTier.tierLabel,
      entryFeeP: selectedTier.entryFeeP,
      platformFeeBps: selectedTier.platformFeeBps,
      basePayouts: selectedTier.basePayouts.map((p) => ({ ...p })),
      milestoneTables: selectedTier.milestoneTables.map((m) => ({
        ...m,
        payouts: m.payouts.map((p) => ({ ...p })),
      })),
      bounties: selectedTier.bounties.map((b) => ({ ...b })),
      allowArenaSubsidy: selectedTier.allowArenaSubsidy,
      isActive: selectedTier.isActive,
      killSwitchPaused: selectedTier.killSwitchPaused,
    });
  }, [selectedTier?.id, selectedTier?.updatedAt]);

  // Pre-fill legal editor from latest published version of chosen type
  useEffect(() => {
    if (!snapshot) return;
    const match = snapshot.legalDocs.find(
      (d) =>
        d.docType === legalDocType &&
        (legalDocType !== 'game_rules' || !legalGameId || d.gameId === legalGameId)
    );
    if (match) {
      setLegalTitle(match.title);
      setLegalMarkdown(match.bodyMarkdown);
      setLegalReconsent(match.requireReconsent);
    } else {
      setLegalTitle(DOC_TYPE_LABELS[legalDocType]);
      setLegalMarkdown('');
      setLegalReconsent(true);
    }
  }, [legalDocType, legalGameId, snapshot?.legalDocs.length]);

  const liveUnderwrite = useMemo(() => {
    if (!tierDraft || !snapshot) return null;
    const parentMode = snapshot.modes.find((m) => m.id === tierDraft.modeId) ?? selectedMode;
    return computeClientTierUnderwrite({
      entryFeeP: tierDraft.entryFeeP,
      platformFeeBps: tierDraft.platformFeeBps,
      minEntrants: parentMode?.minEntrants ?? 2,
      maxEntrants: parentMode?.maxEntrants ?? 2,
      basePayouts: tierDraft.basePayouts,
      milestoneTables: tierDraft.milestoneTables,
      bounties: tierDraft.bounties,
      allowArenaSubsidy: tierDraft.allowArenaSubsidy,
      currentArenaPoolP: snapshot.treasury.arenaPoolP,
    });
  }, [tierDraft, snapshot, selectedMode]);

  const previewTierObj = useMemo(
    () => snapshot?.tiers.find((t) => t.id === previewTierId) ?? snapshot?.tiers[0] ?? null,
    [snapshot, previewTierId]
  );

  const previewModeObj = useMemo(
    () => (previewTierObj && snapshot ? snapshot.modes.find((m) => m.id === previewTierObj.modeId) ?? null : null),
    [snapshot, previewTierObj]
  );

  const previewGameObj = useMemo(
    () => (previewModeObj && snapshot ? snapshot.games.find((g) => g.id === previewModeObj.gameId) ?? null : null),
    [snapshot, previewModeObj]
  );

  const viewingReplay = useMemo(
    () => (viewingReplayId && snapshot ? snapshot.replays.find((r) => r.id === viewingReplayId) ?? null : null),
    [snapshot, viewingReplayId]
  );

  const sym = snapshot?.currencySymbol || 'P';

  const handleGlobalKillToggle = async () => {
    if (!snapshot || !canManageArena) return;
    const nextPaused = !snapshot.governance.globalKillSwitchPaused;
    if (nextPaused && !showKillConfirm) {
      setShowKillConfirm(true);
      return;
    }
    setBusy(true);
    try {
      const res = await dataService.updateAdminArenaGovernance(selectedPlatform, {
        globalKillSwitchPaused: nextPaused,
        refundUnstartedLobbies: nextPaused ? killRefundUnstarted : false,
      });
      applySnapshot(res.snapshot);
      setShowKillConfirm(false);
      onTreasuryMutated?.();
      onNotify(
        nextPaused
          ? `Global Arena Kill-Switch ON. Cancelled ${res.cancelledRoomsCount} rooms & refunded ${sym}${res.refundedTotalP}.`
          : 'Global Arena Kill-Switch deactivated. Arena Core resumed.',
        nextPaused ? 'info' : 'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update kill-switch.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const parsedTileBlitzRules = useMemo(() => {
    if (selectedGame?.engineType !== 'tile_blitz') return DEFAULT_TILE_BLITZ_RULES;
    try {
      const obj = JSON.parse(gameDraft.rulesJson || '{}');
      return normalizeTileBlitzRules(obj);
    } catch {
      return DEFAULT_TILE_BLITZ_RULES;
    }
  }, [selectedGame?.engineType, gameDraft.rulesJson]);

  const effectiveModeTileBlitzRules = useMemo(() => {
    return normalizeTileBlitzRules(parsedTileBlitzRules, modeDraft?.ruleOverrides ?? {});
  }, [parsedTileBlitzRules, modeDraft?.ruleOverrides]);

  const patchModeTileBlitzRule = (patch: Record<string, unknown>) => {
    setModeDraft((prev) => {
      if (!prev) return prev;
      const base = normalizeTileBlitzRules(parsedTileBlitzRules, prev.ruleOverrides ?? {});
      return {
        ...prev,
        ruleOverrides: {
          ...base,
          ...patch,
        },
      };
    });
  };

  const handleSaveGame = async () => {
    if (!selectedGame || !canManageArena) return;
    let parsedRules: Record<string, unknown> | undefined = undefined;
    if (selectedGame.engineType !== 'tile_blitz') {
      try {
        parsedRules = JSON.parse(gameDraft.rulesJson || '{}');
      } catch {
        onNotify('Default Rules must be valid JSON.', 'error');
        return;
      }
    }
    setBusy(true);
    try {
      const res = await dataService.updateAdminArenaGame(selectedPlatform, selectedGame.id, {
        title: gameDraft.title,
        subtitle: gameDraft.subtitle,
        description: gameDraft.description,
        isActive: gameDraft.isActive,
        killSwitchPaused: gameDraft.killSwitchPaused,
        ...(parsedRules !== undefined ? { defaultRules: parsedRules } : {}),
      });
      applySnapshot(res.snapshot);
      onNotify(`Saved game slot "${res.game.title}" (v${res.game.engineVersion}).`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save game slot.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveMode = async () => {
    if (!modeDraft || !selectedGame || !canManageArena) return;
    if (!modeScope.validateOrNotify(onNotify)) return;
    const isSolo = modeDraft.format === 'solo_pve_ladder';
    const isDuel = modeDraft.format === 'duel_1v1_live' || modeDraft.format === 'duel_1v1_async';
    if (!isSolo && !isDuel && modeDraft.maxEntrants < modeDraft.minEntrants) {
      onNotify('Max Entrants cannot be less than Min Entrants.', 'error');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        ...modeDraft,
        gameId: selectedGame.id,
        minEntrants: isSolo ? 1 : isDuel ? 2 : Math.max(2, modeDraft.minEntrants),
        maxEntrants: isSolo ? 1 : isDuel ? 2 : Math.max(modeDraft.minEntrants, Math.max(2, modeDraft.maxEntrants)),
        earlyCapBehavior: isSolo || isDuel ? 'settle_immediately' : modeDraft.earlyCapBehavior,
        underMinimumPolicy: isSolo ? 'sponsor_and_settle' : modeDraft.underMinimumPolicy,
        maxEntriesPerUserBracket: isDuel ? 1 : modeDraft.maxEntriesPerUserBracket,
      };
      const res = await dataService.saveAdminArenaMode(selectedPlatform, payload);
      applySnapshot(res.snapshot);
      setSelectedModeId(res.mode.id);
      onNotify(`Saved competition mode "${res.mode.title}".`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save competition mode.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteMode = async (modeId: string) => {
    if (!canManageArena) return;
    setBusy(true);
    try {
      const res = await dataService.deleteAdminArenaMode(selectedPlatform, modeId);
      applySnapshot(res.snapshot);
      onNotify(
        res.archived
          ? 'Retired competition mode & archived its tiers (historical rooms and replays preserved).'
          : 'Deleted competition mode.',
        'info'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete mode.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveTier = async () => {
    if (!tierDraft || !canManageArena) return;
    if (!tierScope.validateOrNotify(onNotify)) return;
    setBusy(true);
    try {
      const isSolo = selectedMode?.format === 'solo_pve_ladder';
      const isDuel = selectedMode?.format === 'duel_1v1_live' || selectedMode?.format === 'duel_1v1_async';
      const sanitizedBasePayouts = isSolo
        ? [tierDraft.basePayouts[0] ?? { rank: 1, prizeP: tierDraft.entryFeeP }]
        : isDuel
        ? tierDraft.basePayouts.slice(0, 2)
        : tierDraft.basePayouts;
      const sanitizedMilestones = isSolo || isDuel ? [] : tierDraft.milestoneTables;
      const res = await dataService.saveAdminArenaTier(selectedPlatform, {
        ...tierDraft,
        basePayouts: sanitizedBasePayouts,
        milestoneTables: sanitizedMilestones,
      });
      applySnapshot(res.snapshot);
      setSelectedTierId(res.tier.id);
      onNotify(`Saved entry tier "${res.tier.tierLabel}".`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Tier failed treasury underwrite check.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteTier = async (tierId: string) => {
    if (!canManageArena) return;
    setBusy(true);
    try {
      const res = await dataService.deleteAdminArenaTier(selectedPlatform, tierId);
      applySnapshot(res.snapshot);
      onNotify(
        res.archived
          ? 'Retired entry tier (historical rooms and replays preserved).'
          : 'Deleted entry tier.',
        'info'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete entry tier.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSpawnRoom = async () => {
    if (!spawnTierId || !canManageArena) return;
    setBusy(true);
    try {
      const res = await dataService.spawnAdminArenaTournament(selectedPlatform, {
        tierId: spawnTierId,
        title: spawnTitle.trim() || undefined,
      });
      applySnapshot(res.snapshot);
      setSpawnTitle('');
      onNotify(`Opened competition room "${res.tournament.title}".`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not open competition room.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelRefundRoom = async (roomId: string) => {
    if (!canManageArena) return;
    setBusy(true);
    try {
      const res = await dataService.cancelRefundAdminArenaTournament(
        selectedPlatform,
        roomId,
        cancelReasonByRoom[roomId] || 'Staff Cancelled & 100% Refunded'
      );
      applySnapshot(res.snapshot);
      onTreasuryMutated?.();
      onNotify(
        `Cancelled room & refunded ${res.refundedCount} entry(s) totaling ${sym}${res.refundedTotalP}.`,
        'info'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to cancel room.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleForceSettleRoom = async (roomId: string) => {
    if (!canManageArena) return;
    setBusy(true);
    try {
      const res = await dataService.forceSettleAdminArenaTournament(selectedPlatform, roomId, {
        note: 'Staff Force Settlement',
      });
      applySnapshot(res.snapshot);
      onTreasuryMutated?.();
      onNotify(
        `Settled room: Paid ${sym}${res.paidP}, Released ${sym}${res.releasedP}, Fee Swept ${sym}${res.rakeP}.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Settlement failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAntiCheat = async () => {
    if (!canManageArena) return;
    if (!antiCheatScope.validateOrNotify(onNotify)) return;
    setBusy(true);
    try {
      const res = await dataService.updateAdminArenaGovernance(selectedPlatform, {
        minInputIntervalMs,
        autoHoldAnomalies,
      });
      applySnapshot(res.snapshot);
      onNotify('Saved Arena anti-cheat threshold settings.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save governance.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSweepPolicy = async () => {
    if (!canManageArena) return;
    if (!sweepScope.validateOrNotify(onNotify)) return;
    setBusy(true);
    try {
      const res = await dataService.updateAdminArenaGovernance(selectedPlatform, {
        autoSettleExpiredRooms,
        sweepIntervalSec,
        extraGraceBufferSec,
        expiredPlayingEntryPolicy,
        autoSettleAfterReplayReview,
      });
      applySnapshot(res.snapshot);
      onNotify('Saved automatic room deadline & settlement sweep settings.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save auto-settlement settings.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRunSweepNow = async () => {
    if (!canManageArena) return;
    setBusy(true);
    try {
      const res = await dataService.sweepExpiredAdminArenaTournaments(selectedPlatform);
      applySnapshot(res.snapshot);
      onTreasuryMutated?.();
      if (res.checkedCount === 0) {
        onNotify('Deadline sweep completed: no expired active rooms awaiting settlement.', 'info');
      } else {
        onNotify(
          `Swept ${res.checkedCount} expired room(s): ${res.settledCount} settled, ${res.refundedCount} refunded, ${res.cancelledEmptyCount} empty closed, ${res.heldCount} held.`,
          res.errorCount > 0 ? 'error' : 'success'
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to run deadline sweep.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReviewReplay = async (replayId: string, decision: 'approve' | 'void') => {
    if (!canManageArena) return;
    setBusy(true);
    try {
      const res = await dataService.reviewAdminArenaReplay(selectedPlatform, replayId, {
        decision,
        note: replayNotes[replayId] || '',
      });
      applySnapshot(res.snapshot);
      onNotify(`Replay marked as ${decision === 'approve' ? 'Approved' : 'Voided'}.`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Replay review failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handlePublishLegal = async () => {
    if (!canManageArena) return;
    setBusy(true);
    try {
      const res = await dataService.publishAdminArenaLegalDoc(selectedPlatform, {
        docType: legalDocType,
        gameId: legalDocType === 'game_rules' ? legalGameId : null,
        title: legalTitle,
        bodyMarkdown: legalMarkdown,
        requireReconsent: legalReconsent,
      });
      applySnapshot(res.snapshot);
      onNotify(`Published v${res.doc.version} of "${res.doc.title}".`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to publish legal document.', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (loading || !snapshot) {
    return (
      <div className="glass-card-purple p-10 rounded-2xl text-center text-xs text-gray-400">
        Loading Arena Studio Core for {selectedPlatform.toUpperCase()}...
      </div>
    );
  }

  const isKilled = snapshot.governance.globalKillSwitchPaused;

  return (
    <div className="space-y-5">
      {/* Top Governance & Treasury Readiness Strip */}
      <div className="glass-card-purple p-5 rounded-2xl border border-white/10 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-base font-extrabold uppercase tracking-wide text-white flex items-center gap-2">
                <Trophy size={16} className="text-[#00d4ff]" />
                Challenge Arena Core Studio · {selectedPlatform.toUpperCase()}
              </h2>
              <span
                className={`px-2 py-0.5 rounded border text-[0.6rem] font-extrabold uppercase ${
                  isKilled
                    ? 'bg-red-500/20 border-red-500/40 text-red-300'
                    : 'bg-[#00ff88]/15 border-[#00ff88]/30 text-[#00ff88]'
                }`}
              >
                {isKilled ? 'Global Kill-Switch Active' : 'Core Operational'}
              </span>
              <span className="px-2 py-0.5 rounded border bg-white/5 border-white/15 text-gray-300 text-[0.6rem] font-bold uppercase">
                {snapshot.games.filter((g) => g.engineReady).length} Engine Live ·{' '}
                {snapshot.games.filter((g) => !g.engineReady).length} Coming Soon
              </span>
            </div>
            <p className="text-xs text-gray-400">
              Configure skill competitions, entry tiers, fixed/milestone payouts, treasury underwriting, live rooms, and versioned legal compliance.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={loadStudio}
              disabled={busy}
              className="glass-card px-3 py-2 rounded-xl text-xs font-bold uppercase text-gray-200 hover:border-[#00d4ff]/40 flex items-center gap-1.5"
            >
              <RefreshCw size={13} className={busy ? 'animate-spin' : ''} /> Refresh
            </button>
            {canManageArena && (
              <button
                onClick={handleGlobalKillToggle}
                disabled={busy}
                className={`px-4 py-2 rounded-xl text-xs font-extrabold uppercase flex items-center gap-1.5 border transition-colors ${
                  isKilled
                    ? 'bg-[#00ff88] text-black border-[#00ff88]'
                    : 'bg-red-500/20 text-red-300 border-red-500/40 hover:bg-red-500/30'
                }`}
              >
                {isKilled ? <Play size={13} /> : <PauseCircle size={13} />}
                {isKilled ? 'Resume Arena Core' : 'Global Kill-Switch'}
              </button>
            )}
          </div>
        </div>

        {/* Kill-Switch Confirmation Panel */}
        {showKillConfirm && !isKilled && (
          <div className="bg-red-500/10 border border-red-500/35 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-extrabold uppercase text-red-300">
                <AlertTriangle size={14} /> Confirm Global Arena Pause
              </div>
              <p className="text-xs text-gray-300">
                Halts all new room entries and room launches across {selectedPlatform.toUpperCase()} immediately.
              </p>
              <label className="flex items-center gap-2 text-xs text-gray-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={killRefundUnstarted}
                  onChange={(e) => setKillRefundUnstarted(e.target.checked)}
                  className="accent-red-500"
                />
                Automatically cancel &amp; 100% refund all active, started, and pending unsettled rooms now
              </label>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setShowKillConfirm(false)}
                className="glass-card px-3 py-1.5 rounded-lg text-xs font-bold uppercase text-gray-300"
              >
                Abort
              </button>
              <button
                onClick={handleGlobalKillToggle}
                disabled={busy}
                className="bg-red-500 text-white px-4 py-1.5 rounded-lg text-xs font-extrabold uppercase"
              >
                Confirm Pause
              </button>
            </div>
          </div>
        )}

        {/* Treasury & Operational Metrics Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="glass-card p-3 rounded-xl border border-white/10">
            <span className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1">
              <span>Arena Prize Pool</span>
              <InfoHint
                label="Arena Prize Pool info"
                text="Dedicated Arena budget reserve available to subsidise platform-sponsored tiers and fixed guaranteed prizes when entrants are below full capacity."
              />
            </span>
            <div className="flex items-baseline gap-1.5 flex-wrap">
              <span className="text-lg font-mono font-extrabold tabular-nums text-[#00ff88]">
                {sym}
                {snapshot.treasury.arenaPoolP.toLocaleString()}
              </span>
              <span className="text-[0.65rem] text-gray-400 italic font-mono">
                (£{(snapshot.treasury.arenaPoolP / 100).toFixed(2)})
              </span>
            </div>
          </div>
          <div className="glass-card p-3 rounded-xl border border-white/10">
            <span className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1">
              <span>Arena Held Escrow</span>
              <InfoHint
                label="Arena Held Escrow info"
                text="Player entry fees currently ring-fenced inside unsettled active rooms. Paid out to winners or refunded 100% if a room is cancelled."
              />
            </span>
            <div className="flex items-baseline gap-1.5 flex-wrap">
              <span className="text-lg font-mono font-extrabold tabular-nums text-[#00d4ff]">
                {sym}
                {snapshot.treasury.arenaHeldPoolP.toLocaleString()}
              </span>
              <span className="text-[0.65rem] text-gray-400 italic font-mono">
                (£{(snapshot.treasury.arenaHeldPoolP / 100).toFixed(2)})
              </span>
            </div>
          </div>
          <div className="glass-card p-3 rounded-xl border border-white/10">
            <span className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1">
              <span>Open Liability</span>
              <InfoHint
                label="Open Liability info"
                text="Maximum guaranteed prize P owed across all currently open/active competition rooms. Highlights red if Arena Prize Pool + escrow is below max exposure."
              />
            </span>
            <div className="flex items-baseline gap-1.5 flex-wrap">
              <span
                className={`text-lg font-mono font-extrabold tabular-nums ${
                  snapshot.treasury.arenaPoolP >= snapshot.treasury.openGuaranteedLiabilityP
                    ? 'text-white'
                    : 'text-red-400'
                }`}
              >
                {sym}
                {snapshot.treasury.openGuaranteedLiabilityP.toLocaleString()}
              </span>
              <span className="text-[0.65rem] text-gray-400 italic font-mono">
                (£{(snapshot.treasury.openGuaranteedLiabilityP / 100).toFixed(2)})
              </span>
            </div>
          </div>
          <div className="glass-card p-3 rounded-xl border border-white/10">
            <span className="text-[0.6rem] uppercase font-bold text-gray-400 block">Active Rooms</span>
            <span className="text-lg font-mono font-extrabold tabular-nums text-white">
              {snapshot.treasury.openRoomsCount}
            </span>
          </div>
          <div className="glass-card p-3 rounded-xl border border-white/10">
            <span className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1">
              <span>Held Replays</span>
              <InfoHint
                label="Held Replays info"
                text="Submitted Arena runs flagged for score mismatch or sub-human input timing awaiting staff Approve or Void review."
              />
            </span>
            <span
              className={`text-lg font-mono font-extrabold tabular-nums ${
                snapshot.treasury.pendingReplayCount > 0 ? 'text-amber-300' : 'text-gray-300'
              }`}
            >
              {snapshot.treasury.pendingReplayCount}
            </span>
          </div>
        </div>

        {/* Sub-Tab Selector */}
        <div className="flex flex-wrap gap-2 pt-1">
          {[
            { id: 'config' as StudioSubTab, label: 'Games, Modes & Tiers', icon: Sliders },
            { id: 'rooms' as StudioSubTab, label: `Live Rooms (${snapshot.treasury.openRoomsCount})`, icon: Layers },
            {
              id: 'replays' as StudioSubTab,
              label: `Replay & Anti-Cheat (${
                snapshot.treasury.pendingReplayCount > 0
                  ? `${snapshot.treasury.pendingReplayCount} Held`
                  : snapshot.replays.length
              })`,
              icon: ShieldAlert,
            },
            { id: 'legal' as StudioSubTab, label: 'Legal & ASA Preview', icon: Gavel },
          ].map((item) => {
            const Icon = item.icon;
            const active = subTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setSubTab(item.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-extrabold uppercase flex items-center gap-1.5 border transition-colors ${
                  active
                    ? 'bg-[#00d4ff]/15 border-[#00d4ff]/50 text-[#00d4ff]'
                    : 'bg-black/30 border-white/10 text-gray-400 hover:text-white'
                }`}
              >
                <Icon size={13} />
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* SUB-TAB 1: 3-COLUMN MASTER-DETAIL CONFIGURATOR */}
      {subTab === 'config' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* COLUMN 1: GAME SLOTS */}
          <div className="xl:col-span-3 glass-card-purple p-4 rounded-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-extrabold uppercase text-[#00d4ff] flex items-center gap-1.5">
                <Gamepad2 size={14} /> 1. Game Slots
              </h3>
              <span className="text-[0.6rem] text-gray-400 uppercase">{snapshot.games.length} Registered</span>
            </div>

            {/* Mobile Game Slot Large-Tile Dropdown */}
            <MobileTileDropdown
              label="Selected Game Slot"
              ariaLabel="Select arena game slot"
              triggerClassName="bg-black/30 border-[#00d4ff]/50"
              chevronClassName="text-[#00d4ff]"
              zIndexClassName="z-30"
              triggerContent={
                selectedGame ? (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-white truncate">{selectedGame.title}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[0.55rem] font-mono px-1.5 py-0.5 rounded border bg-white/5 border-white/15 text-gray-300">
                          v{selectedGame.engineVersion || '1.0.0'}
                        </span>
                        <span
                          className={`text-[0.55rem] font-extrabold uppercase px-1.5 py-0.5 rounded border ${
                            selectedGame.engineReady
                              ? 'bg-[#00ff88]/15 border-[#00ff88]/30 text-[#00ff88]'
                              : 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                          }`}
                        >
                          {selectedGame.engineReady ? 'Live' : 'Pending'}
                        </span>
                      </div>
                    </div>
                    <p className="text-[0.65rem] text-gray-400 truncate">{selectedGame.subtitle}</p>
                    <div className="flex items-center gap-2 text-[0.6rem]">
                      <span className={selectedGame.isActive ? 'text-[#00ff88]' : 'text-gray-500'}>
                        {selectedGame.isActive ? 'Active' : 'Inactive'}
                      </span>
                      {selectedGame.killSwitchPaused && (
                        <span className="text-red-400 font-bold uppercase">· Paused</span>
                      )}
                    </div>
                  </div>
                ) : (
                  <span className="text-xs text-gray-400">Select Game Slot...</span>
                )
              }
            >
              {(close) =>
                snapshot.games.map((g) => {
                  const selected = g.id === selectedGameId;
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => {
                        setSelectedGameId(g.id);
                        const firstMode = snapshot.modes.find((m) => m.gameId === g.id);
                        if (firstMode) {
                          setSelectedModeId(firstMode.id);
                          const firstTier = snapshot.tiers.find((t) => t.modeId === firstMode.id);
                          setSelectedTierId(firstTier?.id || '');
                        } else {
                          setSelectedModeId('');
                          setSelectedTierId('');
                        }
                        close();
                      }}
                      className={`w-full text-left p-3 rounded-xl border transition-colors space-y-1 ${
                        selected
                          ? 'bg-[#00d4ff]/10 border-[#00d4ff]/50'
                          : 'bg-black/30 border-white/10 hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-white">{g.title}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          <span className="text-[0.55rem] font-mono px-1.5 py-0.5 rounded border bg-white/5 border-white/15 text-gray-300">
                            v{g.engineVersion || '1.0.0'}
                          </span>
                          <span
                            className={`text-[0.55rem] font-extrabold uppercase px-1.5 py-0.5 rounded border ${
                              g.engineReady
                                ? 'bg-[#00ff88]/15 border-[#00ff88]/30 text-[#00ff88]'
                                : 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                            }`}
                          >
                            {g.engineReady ? 'Live' : 'Pending'}
                          </span>
                        </div>
                      </div>
                      <p className="text-[0.65rem] text-gray-400">{g.subtitle}</p>
                      <div className="flex items-center justify-between gap-2 text-[0.6rem]">
                        <div className="flex items-center gap-2">
                          <span className={g.isActive ? 'text-[#00ff88]' : 'text-gray-500'}>
                            {g.isActive ? 'Active' : 'Inactive'}
                          </span>
                          {g.killSwitchPaused && <span className="text-red-400 font-bold uppercase">· Paused</span>}
                        </div>
                        <span className={`uppercase font-bold ${selected ? 'text-[#00d4ff]' : 'text-gray-400'}`}>
                          {selected ? 'Selected' : 'Select'}
                        </span>
                      </div>
                    </button>
                  );
                })
              }
            </MobileTileDropdown>

            {/* Desktop Game Slots List */}
            <div className="hidden md:block space-y-2">
              {snapshot.games.map((g) => {
                const selected = g.id === selectedGameId;
                return (
                  <button
                    key={g.id}
                    onClick={() => {
                      setSelectedGameId(g.id);
                      const firstMode = snapshot.modes.find((m) => m.gameId === g.id);
                      if (firstMode) {
                        setSelectedModeId(firstMode.id);
                        const firstTier = snapshot.tiers.find((t) => t.modeId === firstMode.id);
                        setSelectedTierId(firstTier?.id || '');
                      } else {
                        setSelectedModeId('');
                        setSelectedTierId('');
                      }
                    }}
                    className={`w-full text-left p-3 rounded-xl border transition-colors space-y-1 ${
                      selected
                        ? 'bg-[#00d4ff]/10 border-[#00d4ff]/50'
                        : 'bg-black/30 border-white/10 hover:border-white/25'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-white">{g.title}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[0.55rem] font-mono px-1.5 py-0.5 rounded border bg-white/5 border-white/15 text-gray-300">
                          v{g.engineVersion || '1.0.0'}
                        </span>
                        <span
                          className={`text-[0.55rem] font-extrabold uppercase px-1.5 py-0.5 rounded border ${
                            g.engineReady
                              ? 'bg-[#00ff88]/15 border-[#00ff88]/30 text-[#00ff88]'
                              : 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                          }`}
                        >
                          {g.engineReady ? 'Live' : 'Pending'}
                        </span>
                      </div>
                    </div>
                    <p className="text-[0.65rem] text-gray-400">{g.subtitle}</p>
                    <div className="flex items-center gap-2 text-[0.6rem]">
                      <span className={g.isActive ? 'text-[#00ff88]' : 'text-gray-500'}>
                        {g.isActive ? 'Active' : 'Inactive'}
                      </span>
                      {g.killSwitchPaused && <span className="text-red-400 font-bold uppercase">· Paused</span>}
                    </div>
                  </button>
                );
              })}
            </div>

            {selectedGame && (
              <div className="pt-3 border-t border-white/10 space-y-2.5">
                <span className="text-[0.6rem] uppercase font-bold text-gray-400 block">
                  Edit Game Slot Settings
                </span>
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <label className="text-[0.58rem] text-gray-400 flex items-center gap-1 mb-0.5">
                      <span>Game Title</span>
                      <InfoHint label="Game Title info" text="Public game name displayed on Challenge Arena cards, entry modals, and leaderboards." />
                    </label>
                    <input
                      value={gameDraft.title}
                      onChange={(e) => setGameDraft({ ...gameDraft, title: e.target.value })}
                      placeholder="Title"
                      className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[0.58rem] text-gray-400 flex items-center gap-1 mb-0.5">
                      <span>Version</span>
                      <InfoHint label="Engine Version info" text="Code-controlled SemVer stamp locked onto spawned rooms so clients and server replays enforce identical rules. Managed in code rather than in-app." />
                    </label>
                    <div
                      title="Engine Version Stamp (Code-Managed)"
                      className="w-full bg-black/25 border border-white/10 rounded-lg px-2 py-1.5 text-xs font-mono text-[#00d4ff] select-none cursor-default"
                    >
                      v{selectedGame.engineVersion || '1.0.0'}
                    </div>
                  </div>
                </div>
                <div>
                  <label className="text-[0.58rem] text-gray-400 flex items-center gap-1 mb-0.5">
                    <span>Subtitle</span>
                    <InfoHint label="Subtitle info" text="Short tagline shown under the game title on the player game slot card." />
                  </label>
                  <input
                    value={gameDraft.subtitle}
                    onChange={(e) => setGameDraft({ ...gameDraft, subtitle: e.target.value })}
                    placeholder="Subtitle"
                    className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                  />
                </div>
                <div>
                  <label className="text-[0.58rem] text-gray-400 flex items-center gap-1 mb-0.5">
                    <span>Description</span>
                    <InfoHint label="Description info" text="Brief summary explaining how the game works before a player selects a competition mode." />
                  </label>
                  <textarea
                    rows={2}
                    value={gameDraft.description}
                    onChange={(e) => setGameDraft({ ...gameDraft, description: e.target.value })}
                    placeholder="Description"
                    className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                  />
                </div>

                {selectedGame.engineType !== 'tile_blitz' && (
                  <div>
                    <label className="text-[0.6rem] uppercase text-gray-400 flex items-center gap-1 mb-1">
                      <span>Default Deterministic Rules (JSON)</span>
                      <InfoHint label="Rules JSON info" text="Placeholder engine configuration JSON for upcoming game slots." />
                    </label>
                    <textarea
                      rows={4}
                      value={gameDraft.rulesJson}
                      onChange={(e) => setGameDraft({ ...gameDraft, rulesJson: e.target.value })}
                      className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-[0.68rem] font-mono text-[#00d4ff] outline-none"
                    />
                  </div>
                )}
                <div className="flex items-center justify-between text-xs">
                  <label className="flex items-center gap-1.5 text-gray-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={gameDraft.isActive}
                      onChange={(e) => setGameDraft({ ...gameDraft, isActive: e.target.checked })}
                      className="accent-[#00ff88]"
                    />
                    <span>Visible & Active</span>
                    <InfoHint label="Visible & Active info" text="When unchecked, hides this game slot from the player Challenge Arena hub." />
                  </label>
                  <label className="flex items-center gap-1.5 text-red-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={gameDraft.killSwitchPaused}
                      onChange={(e) => setGameDraft({ ...gameDraft, killSwitchPaused: e.target.checked })}
                      className="accent-red-500"
                    />
                    <span>Kill-Switch Pause</span>
                    <InfoHint label="Game Kill-Switch info" text="Immediately blocks all new entries across every mode and tier under this game without deleting settings." />
                  </label>
                </div>
                {canManageArena && (
                  <button
                    onClick={handleSaveGame}
                    disabled={busy}
                    className="w-full bg-[#00d4ff] text-black py-2 rounded-xl text-xs font-extrabold uppercase flex items-center justify-center gap-1.5"
                  >
                    <Save size={13} /> Save Game Slot
                  </button>
                )}
              </div>
            )}
          </div>

          {/* COLUMN 2: COMPETITION MODES */}
          <div className="xl:col-span-4 glass-card-purple p-4 rounded-2xl space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-extrabold uppercase text-[#00d4ff]">2. Competition Modes</h3>
              {canManageArena && selectedGame && (
                <button
                  onClick={() => {
                    setSelectedModeId('');
                    const isTileBlitz = selectedGame.engineType === 'tile_blitz';
                    setModeDraft({
                      title: isTileBlitz ? 'Tile Blitz Async Bracket' : 'New Skill Mode',
                      format: 'async_leaderboard',
                      minEntrants: 2,
                      maxEntrants: 10,
                      windowDurationSec: 21600,
                      settlementBufferSec: 120,
                      earlyCapBehavior: 'wait_for_deadline',
                      underMinimumPolicy: 'auto_refund_cancel',
                      autoSpawnEnabled: isTileBlitz,
                      targetOpenRooms: 1,
                      maxEntriesPerUserBracket: 1,
                      dailyUserEntryCap: 20,
                      ruleOverrides: {},
                      tieBreakerSummary: isTileBlitz
                        ? 'Ties broken by: (1) Highest Peak Speed Multiplier, (2) Fastest time to final score, (3) Equal prize rank split.'
                        : 'Tie-breaker criteria finalized when game engine is added.',
                      disconnectPolicySummary: isTileBlitz
                        ? 'Unexpected disconnects or early exits immediately record and verify your score achieved up to that moment.'
                        : 'Disconnect handling finalized when game engine is added.',
                      isActive: true,
                      killSwitchPaused: false,
                    });
                  }}
                  className="bg-[#00ff88]/15 border border-[#00ff88]/30 text-[#00ff88] px-2.5 py-1 rounded-lg text-[0.65rem] font-extrabold uppercase flex items-center gap-1"
                >
                  <Plus size={12} /> New Mode
                </button>
              )}
            </div>

            {/* Mobile Competition Mode Large-Tile Dropdown */}
            <MobileTileDropdown
              label="Selected Mode"
              ariaLabel="Select competition mode to edit"
              triggerClassName="bg-black/30 border-[#00d4ff]/50"
              chevronClassName="text-[#00d4ff]"
              zIndexClassName="z-20"
              triggerContent={
                selectedMode ? (() => {
                  const modeControl =
                    selectedGame?.engineType === 'tile_blitz'
                      ? selectedMode.ruleOverrides?.controlMode === 'tap' || selectedMode.ruleOverrides?.controlMode === 'swipe'
                        ? String(selectedMode.ruleOverrides.controlMode)
                        : parsedTileBlitzRules.controlMode
                      : null;
                  return (
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-extrabold text-white truncate">{selectedMode.title}</span>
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
                      <div className="text-[0.65rem] text-gray-400">
                        {MODE_FORMAT_LABELS[selectedMode.format]} · {selectedMode.minEntrants}–{selectedMode.maxEntrants} players ·{' '}
                        {selectedMode.maxEntriesPerUserBracket === 0 ? 'Unlimited/user' : `${selectedMode.maxEntriesPerUserBracket}x/user`} ·{' '}
                        {Math.round(selectedMode.windowDurationSec / 60)}m + {selectedMode.settlementBufferSec}s buffer
                      </div>
                    </div>
                  );
                })() : (
                  <span className="text-xs text-gray-400">
                    {modesForGame.length === 0 ? 'No modes yet — tap New Mode' : 'Select Competition Mode...'}
                  </span>
                )
              }
            >
              {(close) =>
                modesForGame.length === 0 ? (
                  <p className="text-xs text-gray-400 py-2 text-center">No modes configured for this game.</p>
                ) : (
                  modesForGame.map((m) => {
                    const modeControl =
                      selectedGame?.engineType === 'tile_blitz'
                        ? m.ruleOverrides?.controlMode === 'tap' || m.ruleOverrides?.controlMode === 'swipe'
                          ? String(m.ruleOverrides.controlMode)
                          : parsedTileBlitzRules.controlMode
                        : null;
                    const isSelected = selectedMode?.id === m.id;
                    return (
                      <div
                        key={m.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          setSelectedModeId(m.id);
                          close();
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedModeId(m.id);
                            close();
                          }
                        }}
                        className={`p-3 rounded-xl border cursor-pointer transition-colors flex items-center justify-between gap-2 ${
                          isSelected
                            ? 'bg-[#00d4ff]/10 border-[#00d4ff]/50'
                            : 'bg-black/30 border-white/10 hover:border-white/25'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-extrabold text-white">{m.title}</span>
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
                          <div className="text-[0.65rem] text-gray-400">
                            {MODE_FORMAT_LABELS[m.format]} · {m.minEntrants}–{m.maxEntrants} players ·{' '}
                            {m.maxEntriesPerUserBracket === 0 ? 'Unlimited/user' : `${m.maxEntriesPerUserBracket}x/user`} ·{' '}
                            {Math.round(m.windowDurationSec / 60)}m + {m.settlementBufferSec}s buffer
                          </div>
                        </div>
                        {canManageArena && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteMode(m.id);
                            }}
                            className="text-gray-500 hover:text-red-400 p-1 shrink-0"
                            title="Delete mode"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    );
                  })
                )
              }
            </MobileTileDropdown>

            {/* Desktop Competition Modes List */}
            <div className="hidden md:block space-y-2">
              {modesForGame.map((m) => {
                const modeControl =
                  selectedGame?.engineType === 'tile_blitz'
                    ? m.ruleOverrides?.controlMode === 'tap' || m.ruleOverrides?.controlMode === 'swipe'
                      ? String(m.ruleOverrides.controlMode)
                      : parsedTileBlitzRules.controlMode
                    : null;
                return (
                  <div
                    key={m.id}
                    onClick={() => setSelectedModeId(m.id)}
                    className={`p-3 rounded-xl border cursor-pointer transition-colors flex items-center justify-between gap-2 ${
                      selectedMode?.id === m.id
                        ? 'bg-[#00d4ff]/10 border-[#00d4ff]/50'
                        : 'bg-black/30 border-white/10 hover:border-white/25'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-extrabold text-white">{m.title}</span>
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
                      <div className="text-[0.65rem] text-gray-400">
                        {MODE_FORMAT_LABELS[m.format]} · {m.minEntrants}–{m.maxEntrants} players ·{' '}
                        {m.maxEntriesPerUserBracket === 0 ? 'Unlimited/user' : `${m.maxEntriesPerUserBracket}x/user`} ·{' '}
                        {Math.round(m.windowDurationSec / 60)}m + {m.settlementBufferSec}s buffer
                      </div>
                    </div>
                    {canManageArena && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteMode(m.id);
                        }}
                        className="text-gray-500 hover:text-red-400 p-1 shrink-0"
                        title="Delete mode"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {modeDraft && (
              <NumericScopeProvider scope={modeScope}>
              <div className="pt-3 border-t border-white/10 space-y-2.5 text-xs">
                <span className="text-[0.6rem] uppercase font-bold text-gray-400 block">
                  {modeDraft.id ? 'Edit Competition Mode' : 'Create Competition Mode'}
                </span>
                <div>
                  <label className="text-[0.6rem] text-gray-400 flex items-center gap-1 mb-0.5">
                    <span>Mode Title</span>
                    <InfoHint label="Mode Title info" text="Display name for this bracket shown to players when selecting a competition mode and in entry terms." />
                  </label>
                  <input
                    value={modeDraft.title}
                    onChange={(e) => setModeDraft({ ...modeDraft, title: e.target.value })}
                    placeholder="Mode Title"
                    className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="text-[0.6rem] text-gray-400 flex items-center gap-1 mb-0.5">
                      <span>Format {selectedGame?.engineType === 'tile_blitz' ? '(Async)' : ''}</span>
                      <InfoHint label="Format info" text="Determines the bracket type (Async Leaderboard, Async 1v1 Seeded Duel, Multi-Player Lobby, or Solo Ladder). Live modes are disabled for async games." />
                    </label>
                    <select
                      value={modeDraft.format}
                      onChange={(e) => {
                        const nextFormat = e.target.value as ArenaModeFormat;
                        const nextIsSolo = nextFormat === 'solo_pve_ladder';
                        const nextIsDuel = nextFormat === 'duel_1v1_live' || nextFormat === 'duel_1v1_async';
                        const leavingSolo = modeDraft.format === 'solo_pve_ladder' && !nextIsSolo;
                        setModeDraft({
                          ...modeDraft,
                          format: nextFormat,
                          minEntrants: nextIsSolo ? 1 : nextIsDuel ? 2 : Math.max(2, modeDraft.minEntrants),
                          maxEntrants: nextIsSolo ? 1 : nextIsDuel ? 2 : Math.max(nextIsSolo ? 1 : 2, modeDraft.maxEntrants),
                          earlyCapBehavior: nextIsSolo || nextIsDuel ? 'settle_immediately' : modeDraft.earlyCapBehavior,
                          underMinimumPolicy: nextIsSolo
                            ? 'sponsor_and_settle'
                            : leavingSolo
                              ? 'auto_refund_cancel'
                              : modeDraft.underMinimumPolicy,
                          autoSpawnEnabled: nextIsSolo ? true : modeDraft.autoSpawnEnabled,
                          maxEntriesPerUserBracket: nextIsDuel ? 1 : modeDraft.maxEntriesPerUserBracket,
                        });
                        setModeResetTick((t) => t + 1);
                      }}
                      className="w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white outline-none"
                    >
                      {Object.entries(MODE_FORMAT_LABELS)
                        .filter(
                          ([k]) =>
                            selectedGame?.engineType !== 'tile_blitz' ||
                            (k !== 'duel_1v1_live' && k !== 'live_elimination')
                        )
                        .map(([k, lbl]) => (
                          <option key={k} value={k}>
                            {lbl}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[0.6rem] text-gray-400 flex items-center gap-1 mb-0.5">
                      <span>Lifetime (sec)</span>
                      <InfoHint label="Lifetime info" text="How long entries stay open after room spawn (min 60s; e.g. 21600 = 6 hours). Registration closes at Opens + Lifetime." />
                    </label>
                    <NumericInput
                      min={60}
                      label="Mode Lifetime (sec)"
                      resetToken={`${modeDraft.id ?? 'new'}-${modeDraft.format}-${modeResetTick}`}
                      value={modeDraft.windowDurationSec}
                      onChangeValue={(val) =>
                        setModeDraft((prev) => (prev ? { ...prev, windowDurationSec: val } : prev))
                      }
                      className="w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-xs font-mono text-white outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[0.6rem] text-gray-400 flex items-center gap-1 mb-0.5">
                      <span>Buffer (sec)</span>
                      <InfoHint label="Settlement Buffer info" text="Extra seconds added after registration closes before the auto-settlement sweeper settles or refunds the room (Submission Deadline = Lifetime + Buffer)." />
                    </label>
                    <NumericInput
                      min={0}
                      max={3600}
                      label="Settlement Buffer (sec)"
                      resetToken={`${modeDraft.id ?? 'new'}-${modeDraft.format}-${modeResetTick}`}
                      value={modeDraft.settlementBufferSec}
                      onChangeValue={(val) =>
                        setModeDraft((prev) => (prev ? { ...prev, settlementBufferSec: val } : prev))
                      }
                      className="w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-xs font-mono text-white outline-none"
                    />
                  </div>
                </div>

                {/* Context-Aware Format Banner */}
                {modeDraft.format === 'solo_pve_ladder' && (
                  <div className="bg-[#00d4ff]/10 border border-[#00d4ff]/30 rounded-xl p-2.5 flex items-start gap-2.5">
                    <div className="p-1 rounded-lg bg-[#00d4ff]/20 text-[#00d4ff] mt-0.5">
                      <Target size={14} />
                    </div>
                    <div className="flex-1 text-[0.68rem] space-y-0.5">
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-[#00d4ff] uppercase tracking-wider">
                          Solo Challenge Format (Single Player)
                        </span>
                        <span className="text-[0.55rem] font-mono px-2 py-0.5 rounded-full bg-[#00d4ff]/20 text-[#00d4ff] font-bold">
                          1 Player Goal
                        </span>
                      </div>
                      <p className="text-gray-300 text-[0.62rem] leading-relaxed">
                        Player competes against a Target Score Goal. Rooms spawn per entrant and evaluate immediately upon run submission—no opponent matchmaking or multi-player under-minimum cancellations required.
                      </p>
                    </div>
                  </div>
                )}

                {(modeDraft.format === 'duel_1v1_live' || modeDraft.format === 'duel_1v1_async') && (
                  <div className="bg-amber-400/10 border border-amber-400/30 rounded-xl p-2.5 flex items-start gap-2.5">
                    <div className="p-1 rounded-lg bg-amber-400/20 text-amber-300 mt-0.5">
                      <Users size={14} />
                    </div>
                    <div className="flex-1 text-[0.68rem] space-y-0.5">
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-amber-300 uppercase tracking-wider">
                          1v1 Head-to-Head Duel
                        </span>
                        <span className="text-[0.55rem] font-mono px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-300 font-bold">
                          Fixed 2 Competitors
                        </span>
                      </div>
                      <p className="text-gray-300 text-[0.62rem] leading-relaxed">
                        Two competitors battle head-to-head on the same seeded board. Settle immediately as soon as both players submit scores or registration expires.
                      </p>
                    </div>
                  </div>
                )}

                {/* Entrants & Target Configuration Row */}
                {modeDraft.format === 'solo_pve_ladder' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div>
                      <label className="text-[0.6rem] text-gray-400 flex items-center gap-1 mb-0.5">
                        <span>Entrants</span>
                        <InfoHint label="Solo Entrants info" text="Locked to 1 player for Solo Challenge format." />
                      </label>
                      <div className="w-full bg-black/40 border border-[#00d4ff]/30 rounded-lg px-2.5 py-1.5 text-xs font-mono text-[#00d4ff] flex items-center justify-between">
                        <span>1 Player (Solo)</span>
                        <span className="text-[0.58rem] text-gray-400 font-sans uppercase">Fixed</span>
                      </div>
                    </div>
                    <div>
                      <label className="text-[0.6rem] text-gray-400 flex items-center gap-1 mb-0.5">
                        <span>Target Score Objective (Pts)</span>
                        <InfoHint label="Target Score Goal info" text="Score threshold required to beat this solo challenge and unlock the objective reward. Set to 0 for open high-score ladder." />
                      </label>
                      <NumericInput
                        min={0}
                        label="Target Score Objective"
                        resetToken={`${modeDraft.id ?? 'new'}-${modeDraft.format}-${modeResetTick}`}
                        value={Number(modeDraft.ruleOverrides?.targetScore ?? 0)}
                        onChangeValue={(val) =>
                          setModeDraft((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  ruleOverrides: {
                                    ...prev.ruleOverrides,
                                    targetScore: val,
                                  },
                                }
                              : prev
                          )
                        }
                        placeholder="e.g. 5000"
                        className="w-full bg-black/40 border border-[#00d4ff]/40 rounded-lg px-2.5 py-1.5 text-xs font-mono text-[#00ff88] outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-[0.6rem] text-gray-400 flex items-center gap-1 mb-0.5">
                        <span>
                          Max Runs/User <span className="text-gray-500">(0=Unlim)</span>
                        </span>
                        <InfoHint label="Max Runs info" text="Max attempts one player can enter for this solo room (0 = unlimited). Players pay the tier entry fee for each attempt." />
                      </label>
                      <NumericInput
                        min={0}
                        max={20}
                        label="Max Runs per User"
                        resetToken={`${modeDraft.id ?? 'new'}-${modeDraft.format}-${modeResetTick}`}
                        value={modeDraft.maxEntriesPerUserBracket}
                        onChangeValue={(val) =>
                          setModeDraft((prev) => (prev ? { ...prev, maxEntriesPerUserBracket: val } : prev))
                        }
                        className="w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-xs font-mono text-white outline-none"
                      />
                    </div>
                  </div>
                ) : modeDraft.format === 'duel_1v1_live' || modeDraft.format === 'duel_1v1_async' ? (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[0.6rem] text-gray-400 flex items-center gap-1 mb-0.5">
                        <span>Competitors</span>
                        <InfoHint label="Duel Entrants info" text="Locked to exactly 2 players for 1v1 duels." />
                      </label>
                      <div className="w-full bg-black/40 border border-amber-400/30 rounded-lg px-2.5 py-1.5 text-xs font-mono text-amber-300 flex items-center justify-between">
                        <span>2 Competitors (1v1)</span>
                        <span className="text-[0.58rem] text-gray-400 font-sans uppercase">Fixed</span>
                      </div>
                    </div>
                    <div>
                      <label className="text-[0.6rem] text-gray-400 flex items-center gap-1 mb-0.5">
                        <span>Entries per Competitor</span>
                        <InfoHint label="Duel entries info" text="Each player can enter once per 1v1 duel room." />
                      </label>
                      <div className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs font-mono text-gray-300 flex items-center justify-between">
                        <span>1 Entry per Player</span>
                        <span className="text-[0.58rem] text-gray-500 font-sans uppercase">Locked</span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="text-[0.6rem] text-gray-400 flex items-center gap-1 mb-0.5">
                        <span>Min Entrants</span>
                        <InfoHint label="Min Entrants info" text="Minimum paid entries required for the room to qualify normally. Also used by Entry Tiers to verify guaranteed prize funding." />
                      </label>
                      <NumericInput
                        min={2}
                        label="Min Entrants"
                        resetToken={`${modeDraft.id ?? 'new'}-${modeDraft.format}-${modeResetTick}`}
                        value={modeDraft.minEntrants}
                        onChangeValue={(val) =>
                          setModeDraft((prev) => (prev ? { ...prev, minEntrants: val } : prev))
                        }
                        className="w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-xs font-mono text-white outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-[0.6rem] text-gray-400 flex items-center gap-1 mb-0.5">
                        <span>Max Entrants</span>
                        <InfoHint label="Max Entrants info" text="Maximum total paid entries allowed inside one room before it fills up." />
                      </label>
                      <NumericInput
                        min={Math.max(2, modeDraft.minEntrants)}
                        label="Max Entrants"
                        resetToken={`${modeDraft.id ?? 'new'}-${modeDraft.format}-${modeResetTick}`}
                        value={modeDraft.maxEntrants}
                        onChangeValue={(val) =>
                          setModeDraft((prev) => (prev ? { ...prev, maxEntrants: val } : prev))
                        }
                        className="w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-xs font-mono text-white outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-[0.6rem] text-gray-400 flex items-center gap-1 mb-0.5">
                        <span>
                          Max/User <span className="text-gray-500">(0=Unlim)</span>
                        </span>
                        <InfoHint label="Max Entries per User info" text="Max attempts one player can enter in the same room (0 = unlimited up to room Max Entrants). Players pay the entry fee for every run they enter." />
                      </label>
                      <NumericInput
                        min={0}
                        max={20}
                        label="Max Entries per User"
                        resetToken={`${modeDraft.id ?? 'new'}-${modeDraft.format}-${modeResetTick}`}
                        value={modeDraft.maxEntriesPerUserBracket}
                        onChangeValue={(val) =>
                          setModeDraft((prev) => (prev ? { ...prev, maxEntriesPerUserBracket: val } : prev))
                        }
                        className="w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-xs font-mono text-white outline-none"
                      />
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 bg-black/30 px-2.5 py-2 rounded-lg border border-white/10">
                  <label className="flex items-center gap-1.5 text-gray-300 cursor-pointer text-[0.68rem]">
                    <input
                      type="checkbox"
                      checked={modeDraft.autoSpawnEnabled}
                      onChange={(e) => setModeDraft({ ...modeDraft, autoSpawnEnabled: e.target.checked })}
                      className="accent-[#00d4ff]"
                    />
                    <span>Auto-Spawn Open Rooms</span>
                    <InfoHint label="Auto-Spawn Open Rooms info" text="Automatically creates a fresh room on demand when a player enters a tier with no open space (subject to Arena pool pre-funding)." />
                  </label>
                  <div className="flex items-center gap-1.5 text-[0.65rem] text-gray-400">
                    <span className="flex items-center gap-1">
                      <span>Daily Cap</span>
                      <InfoHint label="Daily Cap info" text="Maximum non-refunded entries a single player can make in this competition mode per UTC calendar day (1–200)." />
                    </span>
                    <NumericInput
                      min={1}
                      max={200}
                      label="Daily User Entry Cap"
                      resetToken={`${modeDraft.id ?? 'new'}-${modeDraft.format}-${modeResetTick}`}
                      value={modeDraft.dailyUserEntryCap}
                      onChangeValue={(val) =>
                        setModeDraft((prev) => (prev ? { ...prev, dailyUserEntryCap: val } : prev))
                      }
                      className="w-14 bg-black/40 border border-white/10 rounded px-1.5 py-0.5 text-xs font-mono text-white outline-none"
                    />
                  </div>
                </div>

                {/* Policies Row */}
                {modeDraft.format === 'solo_pve_ladder' ? (
                  <div className="bg-black/30 border border-white/10 rounded-xl p-2.5 flex items-center justify-between text-[0.65rem] text-gray-300">
                    <div className="flex items-center gap-1.5">
                      <span className="text-gray-400">Settlement:</span>
                      <span className="font-bold text-[#00ff88]">Immediate on Run Submission</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-gray-400">Under-Minimum:</span>
                      <span className="font-bold text-white">N/A (Solo Goal Run)</span>
                    </div>
                  </div>
                ) : modeDraft.format === 'duel_1v1_live' || modeDraft.format === 'duel_1v1_async' ? (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[0.6rem] text-gray-400 flex items-center gap-1 mb-0.5">
                        <span>Settlement Trigger</span>
                        <InfoHint label="Duel Settlement info" text="1v1 duels settle immediately once both competitors submit or countdown expires." />
                      </label>
                      <div className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white">
                        Settle Immediately (Both Submitted)
                      </div>
                    </div>
                    <div>
                      <label className="text-[0.6rem] text-gray-400 flex items-center gap-1 mb-0.5">
                        <span>Under-Minimum Policy</span>
                        <InfoHint label="Duel Under-Minimum info" text="Choose whether an unmatched 1v1 duel auto-refunds 100% & cancels, or settles with prizes sponsored from the Arena pool." />
                      </label>
                      <select
                        value={modeDraft.underMinimumPolicy}
                        onChange={(e) =>
                          setModeDraft({ ...modeDraft, underMinimumPolicy: e.target.value as ArenaUnderMinimumPolicy })
                        }
                        className="w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white outline-none"
                      >
                        <option value="auto_refund_cancel">Auto 100% Refund & Cancel</option>
                        <option value="sponsor_and_settle">Sponsor Opponent & Settle</option>
                      </select>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[0.6rem] text-gray-400 flex items-center gap-1 mb-0.5">
                        <span>Early Cap Behavior</span>
                        <InfoHint label="Early Cap Behavior info" text="Wait for Lifetime End holds payouts until the room expires or staff settle. Settle Immediately auto-pays once Max Entrants finish and verify." />
                      </label>
                      <select
                        value={modeDraft.earlyCapBehavior}
                        onChange={(e) =>
                          setModeDraft({ ...modeDraft, earlyCapBehavior: e.target.value as ArenaEarlyCapBehavior })
                        }
                        className="w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white outline-none"
                      >
                        <option value="wait_for_deadline">Wait for Lifetime End</option>
                        <option value="settle_immediately">Settle Immediately</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-[0.6rem] text-gray-400 flex items-center gap-1 mb-0.5">
                        <span>Under-Minimum Policy</span>
                        <InfoHint label="Under-Minimum Policy info" text="Determines whether an under-filled room issues a full 100% refund & cancels, or settles by covering any prize shortfall from the Arena pool." />
                      </label>
                      <select
                        value={modeDraft.underMinimumPolicy}
                        onChange={(e) =>
                          setModeDraft({ ...modeDraft, underMinimumPolicy: e.target.value as ArenaUnderMinimumPolicy })
                        }
                        className="w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white outline-none"
                      >
                        <option value="auto_refund_cancel">Auto 100% Refund & Cancel</option>
                        <option value="sponsor_and_settle">Sponsor Shortfall & Settle</option>
                      </select>
                    </div>
                  </div>
                )}

                <div>
                  <label className="text-[0.6rem] text-gray-400 flex items-center gap-1 mb-0.5">
                    <span>Tie-Breaker Disclosure</span>
                    <InfoHint label="Tie-Breaker Disclosure info" text="Plain-English explanation of tie-breaking order shown to players in Significant Terms before entering." />
                  </label>
                  <input
                    value={modeDraft.tieBreakerSummary}
                    onChange={(e) => setModeDraft({ ...modeDraft, tieBreakerSummary: e.target.value })}
                    className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                  />
                </div>
                <div>
                  <label className="text-[0.6rem] text-gray-400 flex items-center gap-1 mb-0.5">
                    <span>Disconnect Policy Disclosure</span>
                    <InfoHint label="Disconnect Policy Disclosure info" text="Plain-English explanation of how disconnects or early exits are handled, locked into room Significant Terms." />
                  </label>
                  <input
                    value={modeDraft.disconnectPolicySummary}
                    onChange={(e) => setModeDraft({ ...modeDraft, disconnectPolicySummary: e.target.value })}
                    className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                  />
                </div>

                {selectedGame?.engineType === 'tile_blitz' && (
                  <div className="bg-black/35 border border-[#00d4ff]/25 rounded-xl p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[0.6rem] font-extrabold uppercase text-[#00d4ff] flex items-center gap-1">
                        <span>Tile Blitz Match Rules (Swipe / Tap)</span>
                        <InfoHint
                          label="Tile Blitz Match Rules info"
                          text="Configure the exact board size, color count, timer, scoring, and Swipe vs Tap controls for rooms spawned under this competition mode."
                        />
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="text-[0.58rem] font-mono text-gray-400">
                          {effectiveModeTileBlitzRules.gridSize}×{effectiveModeTileBlitzRules.gridSize} ·{' '}
                          {effectiveModeTileBlitzRules.colorCount} Colors
                        </span>
                        <button
                          type="button"
                          onClick={() => setModeDraft({ ...modeDraft, ruleOverrides: { ...DEFAULT_TILE_BLITZ_RULES } })}
                          className="text-[0.58rem] text-gray-400 hover:text-white underline"
                        >
                          Reset Defaults
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[0.58rem] text-gray-400 flex items-center gap-1 mb-0.5">
                          <span>Control Mode</span>
                          <InfoHint label="Control Mode info" text="Swipe lets players swap adjacent tiles to line up 3+ matches. Tap lets players tap connected clusters of matching tiles to clear and cascade." />
                        </label>
                        <select
                          value={effectiveModeTileBlitzRules.controlMode}
                          onChange={(e) =>
                            patchModeTileBlitzRule({ controlMode: e.target.value as TileBlitzControlMode })
                          }
                          className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1 text-[0.68rem] text-white outline-none"
                        >
                          <option value="swipe">Swipe (Match-3+ Swap)</option>
                          <option value="tap">Tap (Cluster Clear)</option>
                        </select>
                      </div>
                      <div>
                        <label className="text-[0.58rem] text-gray-400 flex items-center gap-1 mb-0.5">
                          <span>Grid Size (6–32)</span>
                          <InfoHint label="Grid Size info" text="Width and height of the square board (e.g. 8 = 8×8, 16 = 16×16, up to 32×32 tiles)." />
                        </label>
                        <NumericInput
                          min={6}
                          max={32}
                          label="Grid Size"
                          resetToken={`${modeDraft.id ?? 'new'}-${modeDraft.format}-${modeResetTick}`}
                          value={effectiveModeTileBlitzRules.gridSize}
                          onChangeValue={(val) => patchModeTileBlitzRule({ gridSize: val })}
                          className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1 text-[0.68rem] font-mono text-white outline-none"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="text-[0.58rem] text-gray-400 flex items-center gap-1 mb-0.5">
                          <span>Colors (5–20)</span>
                          <InfoHint label="Colors info" text="Number of distinct tile colors/shapes spawned on the board (5–20). Higher counts increase difficulty." />
                        </label>
                        <NumericInput
                          min={5}
                          max={20}
                          label="Colors"
                          resetToken={`${modeDraft.id ?? 'new'}-${modeDraft.format}-${modeResetTick}`}
                          value={effectiveModeTileBlitzRules.colorCount}
                          onChangeValue={(val) => patchModeTileBlitzRule({ colorCount: val })}
                          className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1 text-[0.68rem] font-mono text-white outline-none"
                        />
                      </div>
                      <div>
                        <label className="text-[0.58rem] text-gray-400 flex items-center gap-1 mb-0.5">
                          <span>Timer (sec)</span>
                          <InfoHint label="Timer info" text="Run duration in seconds for a single match (15–600s). Server enforces this clock against submission timestamps." />
                        </label>
                        <NumericInput
                          min={15}
                          max={600}
                          label="Timer (sec)"
                          resetToken={`${modeDraft.id ?? 'new'}-${modeDraft.format}-${modeResetTick}`}
                          value={effectiveModeTileBlitzRules.durationSec}
                          onChangeValue={(val) => patchModeTileBlitzRule({ durationSec: val })}
                          className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1 text-[0.68rem] font-mono text-white outline-none"
                        />
                      </div>
                      <div>
                        <label className="text-[0.58rem] text-gray-400 flex items-center gap-1 mb-0.5">
                          <span>Base Tile Pts</span>
                          <InfoHint label="Base Tile Points info" text="Base points awarded per cleared tile before applying speed multiplier and cascade bonuses." />
                        </label>
                        <NumericInput
                          min={1}
                          max={1000}
                          label="Base Tile Points"
                          resetToken={`${modeDraft.id ?? 'new'}-${modeDraft.format}-${modeResetTick}`}
                          value={effectiveModeTileBlitzRules.baseTilePoints}
                          onChangeValue={(val) => patchModeTileBlitzRule({ baseTilePoints: val })}
                          className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1 text-[0.68rem] font-mono text-white outline-none"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="text-[0.58rem] text-gray-400 flex items-center gap-1 mb-0.5">
                          <span>Speed Win (ms)</span>
                          <InfoHint label="Speed Window info" text="Time window (in milliseconds) within which consecutive valid clears keep building the Speed Multiplier." />
                        </label>
                        <NumericInput
                          min={500}
                          max={15000}
                          label="Speed Window (ms)"
                          resetToken={`${modeDraft.id ?? 'new'}-${modeDraft.format}-${modeResetTick}`}
                          value={effectiveModeTileBlitzRules.speedWindowMs}
                          onChangeValue={(val) => patchModeTileBlitzRule({ speedWindowMs: val })}
                          className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1 text-[0.68rem] font-mono text-white outline-none"
                        />
                      </div>
                      <div>
                        <label className="text-[0.58rem] text-gray-400 flex items-center gap-1 mb-0.5">
                          <span>Mult Step</span>
                          <InfoHint label="Multiplier Step info" text="Multiplier added per fast move made inside the Speed Window (e.g. +0.25x per quick clear)." />
                        </label>
                        <NumericInput
                          min={0.05}
                          max={2}
                          integer={false}
                          label="Multiplier Step"
                          resetToken={`${modeDraft.id ?? 'new'}-${modeDraft.format}-${modeResetTick}`}
                          value={effectiveModeTileBlitzRules.multiplierStep}
                          onChangeValue={(val) => patchModeTileBlitzRule({ multiplierStep: val })}
                          className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1 text-[0.68rem] font-mono text-white outline-none"
                        />
                      </div>
                      <div>
                        <label className="text-[0.58rem] text-gray-400 flex items-center gap-1 mb-0.5">
                          <span>Max Mult (x)</span>
                          <InfoHint label="Max Multiplier info" text="Highest Speed Multiplier cap players can reach (1.0x–10.0x). Peak multiplier also acts as tie-breaker #1." />
                        </label>
                        <NumericInput
                          min={1}
                          max={10}
                          integer={false}
                          label="Max Multiplier"
                          resetToken={`${modeDraft.id ?? 'new'}-${modeDraft.format}-${modeResetTick}`}
                          value={effectiveModeTileBlitzRules.maxMultiplier}
                          onChangeValue={(val) => patchModeTileBlitzRule({ maxMultiplier: val })}
                          className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1 text-[0.68rem] font-mono text-white outline-none"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      <div>
                        <label className="text-[0.58rem] text-gray-400 flex items-center gap-1 mb-0.5">
                          <span>Size Bonus Step</span>
                          <InfoHint
                            label="Size Bonus Step info"
                            text="Multiplier added for each extra tile cleared above 3 in Swipe (or min group in Tap). e.g. 0.25 makes 6 tiles award 1.75x base score."
                          />
                        </label>
                        <NumericInput
                          min={0}
                          max={2}
                          integer={false}
                          label="Size Bonus Step"
                          resetToken={`${modeDraft.id ?? 'new'}-${modeDraft.format}-${modeResetTick}`}
                          value={effectiveModeTileBlitzRules.sizeBonusStep}
                          onChangeValue={(val) => patchModeTileBlitzRule({ sizeBonusStep: val })}
                          className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1 text-[0.68rem] font-mono text-white outline-none"
                        />
                      </div>
                      <div>
                        <label className="text-[0.58rem] text-gray-400 flex items-center gap-1 mb-0.5">
                          <span>Chain Bonus</span>
                          <InfoHint label="Chain Bonus info" text="Extra score factor added for each successive gravity cascade triggered by a single move." />
                        </label>
                        <NumericInput
                          min={0}
                          max={2}
                          integer={false}
                          label="Chain Bonus"
                          resetToken={`${modeDraft.id ?? 'new'}-${modeDraft.format}-${modeResetTick}`}
                          value={effectiveModeTileBlitzRules.cascadeChainBonus}
                          onChangeValue={(val) => patchModeTileBlitzRule({ cascadeChainBonus: val })}
                          className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1 text-[0.68rem] font-mono text-white outline-none"
                        />
                      </div>
                      {effectiveModeTileBlitzRules.controlMode === 'tap' && (
                        <div>
                          <label className="text-[0.58rem] text-gray-400 flex items-center gap-1 mb-0.5">
                            <span>Min Tap Group (2–5)</span>
                            <InfoHint label="Min Tap Group info" text="Minimum connected matching tiles required to clear on a single tap (2–5)." />
                          </label>
                          <NumericInput
                            min={2}
                            max={5}
                            label="Min Tap Group"
                            resetToken={`${modeDraft.id ?? 'new'}-${modeDraft.format}-${modeResetTick}`}
                            value={effectiveModeTileBlitzRules.minTapGroup}
                            onChangeValue={(val) => patchModeTileBlitzRule({ minTapGroup: val })}
                            className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1 text-[0.68rem] font-mono text-white outline-none"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-1.5 text-gray-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={modeDraft.isActive}
                      onChange={(e) => setModeDraft({ ...modeDraft, isActive: e.target.checked })}
                      className="accent-[#00ff88]"
                    />
                    <span>Active</span>
                    <InfoHint label="Mode Active info" text="Shows or hides this competition mode and its entry tiers in the player Challenge Arena hub." />
                  </label>
                  <label className="flex items-center gap-1.5 text-red-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={modeDraft.killSwitchPaused}
                      onChange={(e) => setModeDraft({ ...modeDraft, killSwitchPaused: e.target.checked })}
                      className="accent-red-500"
                    />
                    <span>Mode Kill-Switch</span>
                    <InfoHint label="Mode Kill-Switch info" text="Immediately blocks new player entries into this mode while keeping existing history and settings intact." />
                  </label>
                </div>

                {canManageArena && (
                  <button
                    onClick={handleSaveMode}
                    disabled={busy}
                    className="w-full bg-[#00d4ff] text-black py-2 rounded-xl text-xs font-extrabold uppercase flex items-center justify-center gap-1.5"
                  >
                    <Save size={13} /> Save Mode
                  </button>
                )}
              </div>
              </NumericScopeProvider>
            )}
          </div>

          {/* COLUMN 3: ENTRY TIERS & UNDERWRITE GUARDRAIL */}
          <div className="xl:col-span-5 glass-card-purple p-4 rounded-2xl space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-extrabold uppercase text-[#00d4ff] flex items-center gap-1.5">
                <span>3. Entry Tiers & Fixed Payouts</span>
                <InfoHint
                  label="Entry Tiers & Fixed Payouts info"
                  text="Configure entry amounts, platform fees, and guaranteed fixed prizes for the selected Section 2 mode. Players can only have 1 active unsettled leaderboard competition at a time per Section 2 mode across all Section 3 entry amounts."
                />
              </h3>
              {canManageArena && selectedMode && (
                <button
                  onClick={() => {
                    setSelectedTierId('');
                    const isSolo = selectedMode.format === 'solo_pve_ladder';
                    const isDuel = selectedMode.format.startsWith('duel_1v1');
                    setTierDraft({
                      modeId: selectedMode.id,
                      tierLabel: isSolo ? 'Solo Challenge Run' : isDuel ? '1v1 Duel Stakes' : 'New Entry Tier',
                      entryFeeP: 100,
                      platformFeeBps: 500,
                      basePayouts: [{ rank: 1, prizeP: isSolo ? 95 : 190 }],
                      milestoneTables: [],
                      bounties: [],
                      allowArenaSubsidy: false,
                      isActive: true,
                      killSwitchPaused: false,
                    });
                  }}
                  className="bg-[#00ff88]/15 border border-[#00ff88]/30 text-[#00ff88] px-2.5 py-1 rounded-lg text-[0.65rem] font-extrabold uppercase flex items-center gap-1"
                >
                  <Plus size={12} /> New Tier
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              {tiersForMode.map((t) => (
                <div
                  key={t.id}
                  onClick={() => setSelectedTierId(t.id)}
                  className={`px-3 py-2 rounded-xl border cursor-pointer flex items-center gap-2 text-xs ${
                    selectedTier?.id === t.id
                      ? 'bg-[#00d4ff]/15 border-[#00d4ff]/50 text-white'
                      : t.underwrite && !t.underwrite.valid
                        ? 'bg-red-500/10 border-red-500/40 text-red-200'
                        : 'bg-black/30 border-white/10 text-gray-300'
                  }`}
                >
                  <span className="font-extrabold">{t.tierLabel}</span>
                  <span className="font-mono text-[#00ff88]">
                    {sym}
                    {t.entryFeeP}
                  </span>
                  {t.underwrite && !t.underwrite.valid && (
                    <span
                      className="px-1.5 py-0.5 rounded bg-red-500/20 border border-red-500/40 text-[0.55rem] font-extrabold uppercase text-red-300"
                      title={t.underwrite.validationError || 'Needs treasury underwrite re-save'}
                    >
                      Check
                    </span>
                  )}
                  {canManageArena && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteTier(t.id);
                      }}
                      className="text-gray-500 hover:text-red-400"
                      title="Delete or archive tier"
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              ))}
            </div>

            {tierDraft && liveUnderwrite && (
              <NumericScopeProvider scope={tierScope}>
              <div className="pt-3 border-t border-white/10 space-y-3 text-xs">
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-1">
                    <label className="text-[0.6rem] text-gray-400 flex items-center gap-1 mb-0.5">
                      <span>Tier Label</span>
                      <InfoHint
                        label="Tier Label info"
                        text="Display name shown on the player entry tier card (for example Bronze Entry or High Stakes)."
                      />
                    </label>
                    <input
                      value={tierDraft.tierLabel}
                      onChange={(e) => setTierDraft({ ...tierDraft, tierLabel: e.target.value })}
                      className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[0.6rem] text-gray-400 flex items-center gap-1 mb-0.5">
                      <span>Entry Fee (min 1 P)</span>
                      <InfoHint
                        label="Entry Fee info"
                        text="Total balance held per entry into this tier. Once a player enters an amount in this Section 2 mode, other Section 3 entry amounts in the same mode are locked until that competition concludes."
                      />
                    </label>
                    <NumericInput
                      min={1}
                      label="Entry Fee"
                      resetToken={`${tierDraft.id ?? 'new'}-${selectedMode?.format ?? ''}-${tierRowResetTick}`}
                      value={tierDraft.entryFeeP}
                      onChangeValue={(val) =>
                        setTierDraft((prev) => (prev ? { ...prev, entryFeeP: val } : prev))
                      }
                      className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[0.6rem] text-gray-400 flex items-center gap-1 mb-0.5">
                      <span>Platform Fee (bps)</span>
                      <InfoHint
                        label="Platform Fee info"
                        text="Service fee in basis points (100 bps = 1%, 500 bps = 5%, max 5000 = 50%). Deducted from Entry Fee to separate prize pool share and platform fee."
                      />
                    </label>
                    <NumericInput
                      min={0}
                      max={5000}
                      label="Platform Fee (bps)"
                      resetToken={`${tierDraft.id ?? 'new'}-${selectedMode?.format ?? ''}-${tierRowResetTick}`}
                      value={tierDraft.platformFeeBps}
                      onChangeValue={(val) =>
                        setTierDraft((prev) => (prev ? { ...prev, platformFeeBps: val } : prev))
                      }
                      className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white outline-none"
                    />
                  </div>
                </div>

                {/* Live Itemized Breakdown */}
                <div className="bg-black/35 border border-white/10 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[0.68rem] text-gray-300 flex flex-wrap items-center gap-1">
                    <span>Displayed to Players:</span>
                    <InfoHint
                      label="Displayed to Players info"
                      text="Live preview of the exact itemized fee split and currency equivalent displayed in the player entry modal before confirming."
                    />
                    <strong className="text-white">
                      {sym}
                      {liveUnderwrite.prizeShareP} Entry Fee + {sym}
                      {liveUnderwrite.feeShareP} Platform Fee (
                      {Math.round((tierDraft.platformFeeBps / 100) * 100) / 100}%) = {sym}
                      {liveUnderwrite.entryFeeP}{' '}
                      <span className="text-gray-400 font-normal italic font-mono">
                        (£{(liveUnderwrite.entryFeeP / 100).toFixed(2)})
                      </span>
                    </strong>
                  </span>
                </div>

                {/* Base Fixed Payouts - Context Adapted */}
                {selectedMode?.format === 'solo_pve_ladder' ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1">
                        <Target size={12} className="text-[#00d4ff]" />
                        <span>
                          Solo Target Clear Reward ({sym}
                          {liveUnderwrite.baseGuaranteedTotalP.toLocaleString()}{' '}
                          <span className="italic font-normal font-mono">
                            (£{(liveUnderwrite.baseGuaranteedTotalP / 100).toFixed(2)})
                          </span>
                          {liveUnderwrite.baseGuaranteedTotalXp > 0 && (
                            <span className="text-[#eb008b] font-mono">
                              {' '}· {liveUnderwrite.baseGuaranteedTotalXp.toLocaleString()} XP
                            </span>
                          )}
                          )
                        </span>
                        <InfoHint
                          label="Solo Target Clear Reward info"
                          text="Guaranteed fixed reward (P, XP, or both) paid to the player upon achieving the target score or completing the solo objective run. Solo challenges have 1 payout rank."
                        />
                      </span>
                      <span className="text-[0.6rem] text-[#00d4ff] font-mono font-bold px-2 py-0.5 rounded bg-[#00d4ff]/10 border border-[#00d4ff]/30">
                        Solo Win Goal
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 bg-black/30 p-2.5 rounded-xl border border-white/5">
                      <span className="w-28 text-[0.65rem] font-mono text-[#00d4ff] font-bold">
                        Target Clear Prize:
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[0.6rem] text-gray-400 font-bold uppercase">{sym}</span>
                        <NumericInput
                          min={0}
                          label="Target Clear Prize"
                          resetToken={`${tierDraft.id ?? 'new'}-${selectedMode?.format ?? ''}-${tierRowResetTick}`}
                          value={tierDraft.basePayouts[0]?.prizeP ?? 0}
                          onChangeValue={(val) =>
                            setTierDraft((prev) => {
                              if (!prev) return prev;
                              const currentXp = Math.max(0, Math.trunc(Number(prev.basePayouts[0]?.prizeXp ?? 0)));
                              return {
                                ...prev,
                                basePayouts: [{ rank: 1, prizeP: val, prizeXp: currentXp }],
                              };
                            })
                          }
                          className="w-24 bg-black/40 border border-[#00d4ff]/40 rounded-lg px-2.5 py-1 text-xs font-mono text-[#00ff88] outline-none"
                        />
                        <span className="text-[0.65rem] text-gray-400 italic font-mono">
                          (£{((tierDraft.basePayouts[0]?.prizeP ?? 0) / 100).toFixed(2)})
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[0.6rem] text-[#eb008b] font-bold uppercase">XP</span>
                        <NumericInput
                          min={0}
                          label="Target Clear XP"
                          resetToken={`${tierDraft.id ?? 'new'}-${selectedMode?.format ?? ''}-${tierRowResetTick}`}
                          value={tierDraft.basePayouts[0]?.prizeXp ?? 0}
                          onChangeValue={(xpVal) =>
                            setTierDraft((prev) => {
                              if (!prev) return prev;
                              const currentP = Math.max(0, Math.trunc(Number(prev.basePayouts[0]?.prizeP ?? 0)));
                              return {
                                ...prev,
                                basePayouts: [
                                  {
                                    rank: 1,
                                    prizeP: currentP,
                                    prizeXp: xpVal,
                                    ...(prev.basePayouts[0]?.badgeKey ? { badgeKey: prev.basePayouts[0].badgeKey } : {}),
                                  },
                                ],
                              };
                            })
                          }
                          className="w-24 bg-black/40 border border-[#eb008b]/40 rounded-lg px-2.5 py-1 text-xs font-mono text-[#eb008b] outline-none"
                        />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[0.6rem] text-amber-300 font-bold uppercase">Badge</span>
                        <select
                          value={tierDraft.basePayouts[0]?.badgeKey ?? ''}
                          onChange={(e) => {
                            const nextBadge = e.target.value;
                            setTierDraft((prev) => {
                              if (!prev) return prev;
                              const cur = prev.basePayouts[0] ?? { rank: 1, prizeP: 0 };
                              return {
                                ...prev,
                                basePayouts: [
                                  {
                                    rank: 1,
                                    prizeP: cur.prizeP,
                                    prizeXp: cur.prizeXp ?? 0,
                                    ...(nextBadge ? { badgeKey: nextBadge } : {}),
                                  },
                                ],
                              };
                            });
                          }}
                          className="bg-black/50 border border-amber-400/30 rounded-lg px-2 py-1 text-[0.68rem] text-white outline-none max-w-[160px]"
                        >
                          <option value="">None</option>
                          {badgeOptions.map((b) => (
                            <option key={b.badgeKey} value={b.badgeKey}>
                              {b.title} ({b.tier})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                ) : selectedMode?.format === 'duel_1v1_live' || selectedMode?.format === 'duel_1v1_async' ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1">
                        <Users size={12} className="text-amber-300" />
                        <span>
                          1v1 Duel Payouts ({sym}
                          {liveUnderwrite.baseGuaranteedTotalP.toLocaleString()}{' '}
                          <span className="italic font-normal font-mono">
                            (£{(liveUnderwrite.baseGuaranteedTotalP / 100).toFixed(2)})
                          </span>
                          {liveUnderwrite.baseGuaranteedTotalXp > 0 && (
                            <span className="text-[#eb008b] font-mono">
                              {' '}· {liveUnderwrite.baseGuaranteedTotalXp.toLocaleString()} XP
                            </span>
                          )}{' '}
                          total)
                        </span>
                        <InfoHint
                          label="1v1 Duel Payouts info"
                          text="Fixed rewards (P, XP, or both) for Winner (Rank #1) and optional Runner-Up (Rank #2) in head-to-head duels."
                        />
                      </span>
                      {tierDraft.basePayouts.length < 2 && (
                        <button
                          onClick={() =>
                            setTierDraft({
                              ...tierDraft,
                              basePayouts: [
                                ...tierDraft.basePayouts,
                                { rank: 2, prizeP: 0, prizeXp: 0 },
                              ],
                            })
                          }
                          className="text-[0.65rem] text-amber-300 font-bold uppercase flex items-center gap-1"
                        >
                          <Plus size={11} /> Add Runner-Up
                        </button>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      {tierDraft.basePayouts.slice(0, 2).map((row, idx) => (
                        <div key={idx} className="flex flex-wrap items-center gap-2">
                          <span className="w-24 text-[0.65rem] font-mono text-gray-400">
                            {row.rank === 1 ? 'Winner (#1)' : 'Runner-Up (#2)'}
                          </span>
                          <span className="text-[0.6rem] text-gray-400 font-bold uppercase">{sym}</span>
                          <NumericInput
                            min={0}
                            label={`${row.rank === 1 ? 'Winner' : 'Runner-Up'} Prize`}
                            resetToken={`${tierDraft.id ?? 'new'}-${selectedMode?.format ?? ''}-${tierRowResetTick}`}
                            value={row.prizeP}
                            onChangeValue={(val) =>
                              setTierDraft((prev) => {
                                if (!prev) return prev;
                                const next = [...prev.basePayouts];
                                next[idx] = { ...next[idx], prizeP: val };
                                return { ...prev, basePayouts: next };
                              })
                            }
                            className="w-24 bg-black/40 border border-white/10 rounded-lg px-2.5 py-1 text-xs font-mono text-[#00ff88] outline-none"
                          />
                          <span className="text-[0.65rem] text-gray-400 italic font-mono">
                            (£{(row.prizeP / 100).toFixed(2)})
                          </span>
                          <span className="text-[0.6rem] text-[#eb008b] font-bold uppercase ml-1">XP</span>
                          <NumericInput
                            min={0}
                            label={`${row.rank === 1 ? 'Winner' : 'Runner-Up'} XP`}
                            resetToken={`${tierDraft.id ?? 'new'}-${selectedMode?.format ?? ''}-${tierRowResetTick}`}
                            value={row.prizeXp ?? 0}
                            onChangeValue={(val) =>
                              setTierDraft((prev) => {
                                if (!prev) return prev;
                                const next = [...prev.basePayouts];
                                next[idx] = { ...next[idx], prizeXp: val };
                                return { ...prev, basePayouts: next };
                              })
                            }
                            className="w-20 bg-black/40 border border-[#eb008b]/30 rounded-lg px-2.5 py-1 text-xs font-mono text-[#eb008b] outline-none"
                          />
                          <select
                            value={row.badgeKey ?? ''}
                            onChange={(e) => {
                              const nextBadge = e.target.value;
                              setTierDraft((prev) => {
                                if (!prev) return prev;
                                const next = [...prev.basePayouts];
                                next[idx] = {
                                  ...next[idx],
                                  badgeKey: nextBadge || undefined,
                                };
                                return { ...prev, basePayouts: next };
                              });
                            }}
                            title="Optional badge awarded to this rank"
                            className="bg-black/50 border border-amber-400/30 rounded-lg px-2 py-1 text-[0.68rem] text-white outline-none max-w-[140px]"
                          >
                            <option value="">No badge</option>
                            {badgeOptions.map((b) => (
                              <option key={b.badgeKey} value={b.badgeKey}>
                                {b.title}
                              </option>
                            ))}
                          </select>
                          {tierDraft.basePayouts.length > 1 && idx === 1 && (
                            <button
                              onClick={() => {
                                setTierDraft({
                                  ...tierDraft,
                                  basePayouts: [tierDraft.basePayouts[0]],
                                });
                                setTierRowResetTick((t) => t + 1);
                              }}
                              className="text-gray-500 hover:text-red-400"
                              title="Remove 2nd place"
                            >
                              <Trash2 size={12} />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1">
                        <span>
                          Base Guaranteed Fixed Prizes ({sym}
                          {liveUnderwrite.baseGuaranteedTotalP.toLocaleString()}{' '}
                          <span className="italic font-normal font-mono">
                            (£{(liveUnderwrite.baseGuaranteedTotalP / 100).toFixed(2)})
                          </span>
                          {liveUnderwrite.baseGuaranteedTotalXp > 0 && (
                            <span className="text-[#eb008b] font-mono">
                              {' '}· {liveUnderwrite.baseGuaranteedTotalXp.toLocaleString()} XP
                            </span>
                          )}{' '}
                          total)
                        </span>
                        <InfoHint
                          label="Base Guaranteed Fixed Prizes info"
                          text="Guaranteed P and/or XP rewards for finishing leaderboard ranks when a room settles. Set P to 0 for XP-only ranks (e.g., 5th place XP reward)."
                        />
                      </span>
                      <button
                        onClick={() =>
                          setTierDraft({
                            ...tierDraft,
                            basePayouts: [
                              ...tierDraft.basePayouts,
                              { rank: tierDraft.basePayouts.length + 1, prizeP: 0, prizeXp: 50 },
                            ],
                          })
                        }
                        className="text-[0.65rem] text-[#00d4ff] font-bold uppercase flex items-center gap-1"
                      >
                        <Plus size={11} /> Add Rank
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      {tierDraft.basePayouts.map((row, idx) => (
                        <div key={idx} className="flex flex-wrap items-center gap-2">
                          <span className="w-16 text-[0.65rem] font-mono text-gray-400">Rank #{row.rank}</span>
                          <span className="text-[0.6rem] text-gray-400 font-bold uppercase">{sym}</span>
                          <NumericInput
                            min={0}
                            label={`Rank #${row.rank} Prize`}
                            resetToken={`${tierDraft.id ?? 'new'}-${selectedMode?.format ?? ''}-${tierRowResetTick}`}
                            value={row.prizeP}
                            onChangeValue={(val) =>
                              setTierDraft((prev) => {
                                if (!prev) return prev;
                                const next = [...prev.basePayouts];
                                next[idx] = { ...next[idx], prizeP: val };
                                return { ...prev, basePayouts: next };
                              })
                            }
                            className="w-24 bg-black/40 border border-white/10 rounded-lg px-2.5 py-1 text-xs font-mono text-[#00ff88] outline-none"
                          />
                          <span className="text-[0.65rem] text-gray-400 italic font-mono">
                            (£{(row.prizeP / 100).toFixed(2)})
                          </span>
                          <span className="text-[0.6rem] text-[#eb008b] font-bold uppercase ml-1">XP</span>
                          <NumericInput
                            min={0}
                            label={`Rank #${row.rank} XP`}
                            resetToken={`${tierDraft.id ?? 'new'}-${selectedMode?.format ?? ''}-${tierRowResetTick}`}
                            value={row.prizeXp ?? 0}
                            onChangeValue={(val) =>
                              setTierDraft((prev) => {
                                if (!prev) return prev;
                                const next = [...prev.basePayouts];
                                next[idx] = { ...next[idx], prizeXp: val };
                                return { ...prev, basePayouts: next };
                              })
                            }
                            className="w-20 bg-black/40 border border-[#eb008b]/30 rounded-lg px-2.5 py-1 text-xs font-mono text-[#eb008b] outline-none"
                          />
                          <select
                            value={row.badgeKey ?? ''}
                            onChange={(e) => {
                              const nextBadge = e.target.value;
                              setTierDraft((prev) => {
                                if (!prev) return prev;
                                const next = [...prev.basePayouts];
                                next[idx] = {
                                  ...next[idx],
                                  badgeKey: nextBadge || undefined,
                                };
                                return { ...prev, basePayouts: next };
                              });
                            }}
                            title="Optional badge awarded to this rank"
                            className="bg-black/50 border border-amber-400/30 rounded-lg px-2 py-1 text-[0.68rem] text-white outline-none max-w-[140px]"
                          >
                            <option value="">No badge</option>
                            {badgeOptions.map((b) => (
                              <option key={b.badgeKey} value={b.badgeKey}>
                                {b.title}
                              </option>
                            ))}
                          </select>
                          {tierDraft.basePayouts.length > 1 && (
                            <button
                              onClick={() => {
                                setTierDraft({
                                  ...tierDraft,
                                  basePayouts: tierDraft.basePayouts
                                    .filter((_, i) => i !== idx)
                                    .map((item, i) => ({ ...item, rank: i + 1 })),
                                });
                                setTierRowResetTick((t) => t + 1);
                              }}
                              className="text-gray-500 hover:text-red-400"
                            >
                              <Trash2 size={12} />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Milestone Escalation Tables - Context Adapted */}
                {selectedMode?.format === 'solo_pve_ladder' ? (
                  <div className="bg-black/25 border border-white/5 rounded-xl p-2.5 flex items-center justify-between text-[0.62rem] text-gray-400">
                    <span className="flex items-center gap-1.5">
                      <span className="text-gray-500 font-bold uppercase">Milestones:</span>
                      <span>Not Applicable to Solo Challenge</span>
                    </span>
                    <span className="text-gray-500 italic">Single-player evaluation</span>
                  </div>
                ) : selectedMode?.format === 'duel_1v1_live' || selectedMode?.format === 'duel_1v1_async' ? (
                  <div className="bg-black/25 border border-white/5 rounded-xl p-2.5 flex items-center justify-between text-[0.62rem] text-gray-400">
                    <span className="flex items-center gap-1.5">
                      <span className="text-gray-500 font-bold uppercase">Milestones:</span>
                      <span>Not Applicable to 1v1 Duels</span>
                    </span>
                    <span className="text-gray-500 italic">Fixed 2-competitor bracket</span>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1">
                        <span>Milestone Escalation Tables ({tierDraft.milestoneTables.length})</span>
                        <InfoHint
                          label="Milestone Escalation Tables info"
                          text="Optional boosted fixed payout tables that automatically replace the base prizes once a room hits the milestone's entrant threshold (Label + Min Entrants)."
                        />
                      </span>
                      <button
                        onClick={() =>
                          setTierDraft({
                            ...tierDraft,
                            milestoneTables: [
                              ...tierDraft.milestoneTables,
                              {
                                minEntrants: Math.max(2, (selectedMode?.minEntrants ?? 2) + 4),
                                label: 'Boosted Bracket Milestone',
                                payouts: tierDraft.basePayouts.map((p) => ({
                                  ...p,
                                  prizeP: Math.round(p.prizeP * 1.5),
                                  prizeXp: Math.round(Number(p.prizeXp ?? 0) * 1.5),
                                })),
                              },
                            ],
                          })
                        }
                        className="text-[0.65rem] text-[#00d4ff] font-bold uppercase flex items-center gap-1"
                      >
                        <Plus size={11} /> Add Milestone
                      </button>
                    </div>
                    {tierDraft.milestoneTables.map((ms, mIdx) => (
                      <div key={mIdx} className="bg-black/30 border border-white/10 rounded-xl p-2.5 space-y-2">
                        <div className="flex items-center gap-2">
                          <input
                            value={ms.label}
                            onChange={(e) => {
                              const next = [...tierDraft.milestoneTables];
                              next[mIdx] = { ...next[mIdx], label: e.target.value };
                              setTierDraft({ ...tierDraft, milestoneTables: next });
                            }}
                            placeholder="Milestone Label"
                            className="flex-grow bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-xs text-white outline-none"
                          />
                          <div className="flex items-center gap-1">
                            <InfoHint
                              label="Milestone Entrant Threshold info"
                              text="Minimum number of entrants required in the room to unlock this boosted payout table."
                            />
                            <NumericInput
                              min={2}
                              label="Milestone Entrants Threshold"
                              resetToken={`${tierDraft.id ?? 'new'}-${selectedMode?.format ?? ''}-${tierRowResetTick}`}
                              value={ms.minEntrants}
                              onChangeValue={(val) =>
                                setTierDraft((prev) => {
                                  if (!prev) return prev;
                                  const next = [...prev.milestoneTables];
                                  next[mIdx] = { ...next[mIdx], minEntrants: val };
                                  return { ...prev, milestoneTables: next };
                                })
                              }
                              className="w-20 bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-xs font-mono text-white outline-none"
                              title="Entrants threshold"
                            />
                          </div>
                          <button
                            onClick={() => {
                              setTierDraft({
                                ...tierDraft,
                                milestoneTables: tierDraft.milestoneTables.filter((_, i) => i !== mIdx),
                              });
                              setTierRowResetTick((t) => t + 1);
                            }}
                            className="text-gray-500 hover:text-red-400"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {ms.payouts.map((p, pIdx) => (
                            <div key={pIdx} className="flex items-center gap-1.5 bg-black/40 border border-white/5 px-2 py-1 rounded-lg">
                              <span className="text-[0.6rem] text-gray-400 font-mono">#{p.rank}</span>
                              <span className="text-[0.58rem] text-gray-500 uppercase">{sym}</span>
                              <NumericInput
                                min={0}
                                label={`Milestone Rank #${p.rank} Prize`}
                                resetToken={`${tierDraft.id ?? 'new'}-${selectedMode?.format ?? ''}-${tierRowResetTick}`}
                                value={p.prizeP}
                                onChangeValue={(val) =>
                                  setTierDraft((prev) => {
                                    if (!prev) return prev;
                                    const next = [...prev.milestoneTables];
                                    const payoutsCopy = [...next[mIdx].payouts];
                                    payoutsCopy[pIdx] = { ...payoutsCopy[pIdx], prizeP: val };
                                    next[mIdx] = { ...next[mIdx], payouts: payoutsCopy };
                                    return { ...prev, milestoneTables: next };
                                  })
                                }
                                className="w-14 bg-transparent border border-transparent rounded px-1 text-xs font-mono text-[#00ff88] outline-none"
                              />
                              <span className="text-[0.58rem] text-[#eb008b] uppercase font-bold">XP</span>
                              <NumericInput
                                min={0}
                                label={`Milestone Rank #${p.rank} XP`}
                                resetToken={`${tierDraft.id ?? 'new'}-${selectedMode?.format ?? ''}-${tierRowResetTick}`}
                                value={p.prizeXp ?? 0}
                                onChangeValue={(val) =>
                                  setTierDraft((prev) => {
                                    if (!prev) return prev;
                                    const next = [...prev.milestoneTables];
                                    const payoutsCopy = [...next[mIdx].payouts];
                                    payoutsCopy[pIdx] = { ...payoutsCopy[pIdx], prizeXp: val };
                                    next[mIdx] = { ...next[mIdx], payouts: payoutsCopy };
                                    return { ...prev, milestoneTables: next };
                                  })
                                }
                                className="w-14 bg-transparent border border-transparent rounded px-1 text-xs font-mono text-[#eb008b] outline-none"
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Underwrite Guardrail & Platform Sponsored Toggle */}
                <div
                  className={`p-3 rounded-xl border space-y-2 ${
                    liveUnderwrite.valid
                      ? 'bg-[#00ff88]/5 border-[#00ff88]/30'
                      : 'bg-red-500/10 border-red-500/35'
                  }`}
                >
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="font-extrabold uppercase text-[0.65rem] flex items-center gap-1.5 text-white">
                      {liveUnderwrite.valid ? (
                        <ShieldCheck size={14} className="text-[#00ff88]" />
                      ) : (
                        <AlertTriangle size={14} className="text-red-400" />
                      )}
                      <span>Treasury Underwrite Guardrail</span>
                      <InfoHint
                        label="Treasury Underwrite Guardrail info"
                        text="Verifies that guaranteed prizes do not exceed the minimum collected prize share at Min Entrants unless Platform Sponsored is turned on."
                      />
                    </span>
                    <label className="flex items-center gap-1.5 text-xs font-bold text-[#00d4ff] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={tierDraft.allowArenaSubsidy}
                        onChange={(e) => setTierDraft({ ...tierDraft, allowArenaSubsidy: e.target.checked })}
                        className="accent-[#00d4ff]"
                      />
                      <span>Platform Sponsored (Allow Loss-Making Boost)</span>
                      <InfoHint
                        label="Platform Sponsored info"
                        text="Allows saving a tier whose guaranteed payouts exceed minimum collected fees. Any shortfall is funded out of the Arena Subsidy Reserve."
                      />
                    </label>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[0.65rem] font-mono tabular-nums">
                    <div>
                      <span className="text-gray-400 font-sans flex items-center gap-1">
                        <span>Min Collected Prize Share</span>
                        <InfoHint
                          label="Min Collected Prize Share info"
                          text="Guaranteed prize pool funds collected when the room reaches Min Entrants (Entrants × Entry Share after platform fee)."
                        />
                      </span>
                      <span className="text-white font-bold">
                        {sym}
                        {liveUnderwrite.minCollectedPrizeP.toLocaleString()}
                      </span>
                    </div>
                    <div>
                      <span className="text-gray-400 font-sans flex items-center gap-1">
                        <span>Max Guaranteed Payout</span>
                        <InfoHint
                          label="Max Guaranteed Payout info"
                          text="Highest total P prize payout across Base Guaranteed Prizes and any configured Milestone Escalation Tables."
                        />
                      </span>
                      <span className="text-white font-bold">
                        {sym}
                        {liveUnderwrite.maxGuaranteedLiabilityP.toLocaleString()}
                      </span>
                    </div>
                    <div>
                      <span className="text-gray-400 font-sans flex items-center gap-1">
                        <span>Worst-Case Subsidy</span>
                        <InfoHint
                          label="Worst-Case Subsidy info"
                          text="Maximum platform subsidy required from the Arena Subsidy Reserve if guaranteed P payouts exceed collected prize share."
                        />
                      </span>
                      <span className={liveUnderwrite.worstCaseShortfallP > 0 ? 'text-amber-300 font-bold' : 'text-[#00ff88] font-bold'}>
                        {sym}
                        {liveUnderwrite.worstCaseShortfallP.toLocaleString()}
                      </span>
                    </div>
                    <div>
                      <span className="text-gray-400 font-sans flex items-center gap-1">
                        <span>Max XP Rewards</span>
                        <InfoHint
                          label="Max XP Rewards info"
                          text="Highest total XP awarded across Base and Milestone tables. XP does not affect P treasury solvency."
                        />
                      </span>
                      <span className="text-[#eb008b] font-bold">
                        {liveUnderwrite.maxGuaranteedTotalXp.toLocaleString()} XP
                      </span>
                    </div>
                  </div>
                  {liveUnderwrite.validationError && (
                    <p className="text-[0.68rem] text-red-300">{liveUnderwrite.validationError}</p>
                  )}
                </div>

                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-1.5 text-gray-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={tierDraft.isActive}
                      onChange={(e) => setTierDraft({ ...tierDraft, isActive: e.target.checked })}
                      className="accent-[#00ff88]"
                    />
                    <span>Tier Active</span>
                    <InfoHint
                      label="Tier Active info"
                      text="Controls whether players can see and enter this entry tier in the Challenge Arena."
                    />
                  </label>
                  <label className="flex items-center gap-1.5 text-red-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={tierDraft.killSwitchPaused}
                      onChange={(e) => setTierDraft({ ...tierDraft, killSwitchPaused: e.target.checked })}
                      className="accent-red-500"
                    />
                    <span>Tier Kill-Switch</span>
                    <InfoHint
                      label="Tier Kill-Switch info"
                      text="Emergency pause for this specific entry tier. Immediately blocks new entries and session launches without deleting settings."
                    />
                  </label>
                </div>

                {canManageArena && (
                  <button
                    onClick={handleSaveTier}
                    disabled={busy || !liveUnderwrite.valid}
                    className="w-full bg-[#00ff88] disabled:opacity-40 text-black py-2 rounded-xl text-xs font-extrabold uppercase flex items-center justify-center gap-1.5"
                  >
                    <Save size={13} /> Save Entry Tier
                  </button>
                )}
              </div>
              </NumericScopeProvider>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 2: LIVE ROOMS, AUTO-SWEEP POLICY & KILL-SWITCHES */}
      {subTab === 'rooms' && (
        <div className="space-y-4">
          {/* Auto-Settlement & Deadline Sweep Policy */}
          <div className="glass-card-purple p-4 rounded-2xl border border-white/10 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-extrabold uppercase text-[#00d4ff] flex items-center gap-1.5">
                  <ShieldCheck size={14} /> Automatic Room Deadline &amp; Settlement Sweep
                </h3>
                <p className="text-[0.68rem] text-gray-400 mt-0.5">
                  Automatically settles qualified rooms, refunds under-minimum rooms 100%, and closes unsubmitted runs when room deadlines + grace buffer expire.
                </p>
              </div>
              {canManageArena && (
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={handleRunSweepNow}
                    disabled={busy}
                    className="bg-white/10 hover:bg-white/15 border border-white/15 text-white px-3 py-1.5 rounded-xl text-[0.68rem] font-extrabold uppercase flex items-center gap-1.5"
                  >
                    <RefreshCw size={12} className={busy ? 'animate-spin' : ''} /> Run Deadline Sweep Now
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveSweepPolicy}
                    disabled={busy}
                    className="bg-[#00d4ff] text-black px-3.5 py-1.5 rounded-xl text-[0.68rem] font-extrabold uppercase flex items-center gap-1.5"
                  >
                    <Save size={12} /> Save Sweep Policy
                  </button>
                </div>
              )}
            </div>

            <NumericScopeProvider scope={sweepScope}>
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end text-xs">
              <div className="md:col-span-3">
                <label className="flex items-center gap-2 bg-black/35 border border-white/10 rounded-xl px-3 py-2 cursor-pointer text-gray-200">
                  <input
                    type="checkbox"
                    checked={autoSettleExpiredRooms}
                    onChange={(e) => setAutoSettleExpiredRooms(e.target.checked)}
                    disabled={!canManageArena}
                    className="accent-[#00ff88]"
                  />
                  <span className="font-bold text-[0.7rem] flex items-center gap-1">
                    <span>Auto-Settle / Refund Expired Rooms</span>
                    <InfoHint
                      label="Auto-Settle Expired Rooms info"
                      text="Enables the background deadline worker to automatically settle qualified expired rooms and 100% refund rooms that closed under their minimum entrant count."
                    />
                  </span>
                </label>
              </div>

              <div className="md:col-span-2">
                <label className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1 mb-1">
                  <span>Sweep Interval (s)</span>
                  <InfoHint label="Sweep Interval info" text="How frequently the server worker scans expired rooms on this platform (10–300 seconds)." />
                </label>
                <NumericInput
                  min={10}
                  max={300}
                  label="Sweep Interval (s)"
                  resetToken={`${selectedPlatform}-${sweepResetTick}`}
                  value={sweepIntervalSec}
                  onChangeValue={setSweepIntervalSec}
                  disabled={!canManageArena}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs font-mono text-white outline-none"
                />
              </div>

              <div className="md:col-span-2">
                <label className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1 mb-1">
                  <span>Extra Grace (s)</span>
                  <InfoHint label="Extra Grace info" text="Global safety buffer seconds waited after every room's Submission Deadline (Mode Lifetime + Mode Buffer + Extra Grace) before auto-settling." />
                </label>
                <NumericInput
                  min={0}
                  max={3600}
                  label="Extra Grace (s)"
                  resetToken={`${selectedPlatform}-${sweepResetTick}`}
                  value={extraGraceBufferSec}
                  onChangeValue={setExtraGraceBufferSec}
                  disabled={!canManageArena}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs font-mono text-white outline-none"
                />
              </div>

              <div className="md:col-span-3">
                <label className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1 mb-1">
                  <span>Unsubmitted In-Progress Runs</span>
                  <InfoHint label="Unsubmitted In-Progress Runs info" text="What happens if a player is still marked 'playing' when the room deadline expires: Auto-Submit saves & verifies their checkpointed moves; Forfeit disqualifies the unsubmitted run." />
                </label>
                <select
                  value={expiredPlayingEntryPolicy}
                  onChange={(e) => setExpiredPlayingEntryPolicy(e.target.value as ArenaExpiredPlayingPolicy)}
                  disabled={!canManageArena}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
                >
                  <option value="auto_submit_checkpoint">Auto-Submit Checkpointed Moves</option>
                  <option value="forfeit">Forfeit Unsubmitted Runs</option>
                </select>
              </div>

              <div className="md:col-span-2">
                <label className="flex items-center gap-2 bg-black/35 border border-white/10 rounded-xl px-2.5 py-2 cursor-pointer text-gray-200">
                  <input
                    type="checkbox"
                    checked={autoSettleAfterReplayReview}
                    onChange={(e) => setAutoSettleAfterReplayReview(e.target.checked)}
                    disabled={!canManageArena}
                    className="accent-[#00d4ff]"
                  />
                  <span className="text-[0.65rem] leading-tight flex items-center gap-1">
                    <span>Auto-Settle After Replay Review</span>
                    <InfoHint
                      label="Auto-Settle After Replay Review info"
                      text="When checked, approving or voiding the last held replay on an expired room immediately settles payouts without waiting for the next sweep tick."
                    />
                  </span>
                </label>
              </div>
            </div>
            </NumericScopeProvider>
          </div>

          {canManageArena && (
            <div className="glass-card-purple p-4 rounded-2xl flex flex-wrap items-end gap-3">
              <div className="flex-grow min-w-[220px]">
                <label className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1 mb-1">
                  <span>Open Competition Room from Entry Tier (Pre-Funded Liquidity Check Enforced)</span>
                  <InfoHint
                    label="Pre-Funded Liquidity Check info"
                    text="Manually spawns a new room immediately. Refuses creation if worst-case prize guarantees cannot be covered by Arena Prize Pool + projected entry share."
                  />
                </label>
                <select
                  value={spawnTierId}
                  onChange={(e) => setSpawnTierId(e.target.value)}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
                >
                  {snapshot.tiers.map((t) => {
                    const m = snapshot.modes.find((md) => md.id === t.modeId);
                    const g = m ? snapshot.games.find((gm) => gm.id === m.gameId) : undefined;
                    return (
                      <option key={t.id} value={t.id}>
                        {g?.title} · {m?.title} · {t.tierLabel} ({sym}
                        {t.entryFeeP} · Guarantee {sym}
                        {t.maxGuaranteedLiabilityP})
                      </option>
                    );
                  })}
                </select>
              </div>
              <div className="min-w-[200px]">
                <label className="text-[0.6rem] uppercase font-bold text-gray-400 block mb-1">
                  Optional Custom Room Title
                </label>
                <input
                  value={spawnTitle}
                  onChange={(e) => setSpawnTitle(e.target.value)}
                  placeholder="e.g. Evening 100P Qualifier"
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
                />
              </div>
              <button
                onClick={handleSpawnRoom}
                disabled={busy || !spawnTierId}
                className="bg-[#00ff88] text-black px-4 py-2 rounded-xl text-xs font-extrabold uppercase flex items-center gap-1.5"
              >
                <Plus size={14} /> Open Room
              </button>
            </div>
          )}

          <div className="glass-card-purple p-4 rounded-2xl space-y-3">
            {(() => {
              const activeRooms = snapshot.tournaments.filter(
                (r) => r.status !== 'settled' && r.status !== 'cancelled_refunded'
              );
              const archivedRooms = snapshot.tournaments.filter(
                (r) => r.status === 'settled' || r.status === 'cancelled_refunded'
              );
              const visibleRooms = roomsSubTab === 'active' ? activeRooms : archivedRooms;
              return (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-extrabold uppercase text-[#00d4ff] flex items-center gap-1.5">
                      <span>Competition Rooms Monitor</span>
                      <InfoHint
                        label="Rooms Monitor info"
                        text="Live oversight of open and archived rooms. Force Settle immediately finalizes rankings and distributes prizes; Cancel & 100% Refund returns full entry + fee to every entrant."
                      />
                    </h3>
                    <div className="flex items-center gap-1 p-1 bg-black/50 border border-white/10 rounded-xl text-[0.65rem] font-extrabold uppercase">
                      <button
                        type="button"
                        onClick={() => setRoomsSubTab('active')}
                        className={`px-3 py-1 rounded-lg transition-colors ${
                          roomsSubTab === 'active'
                            ? 'bg-[#00d4ff] text-black'
                            : 'text-gray-400 hover:text-white'
                        }`}
                      >
                        Active Rooms ({activeRooms.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setRoomsSubTab('archived')}
                        className={`px-3 py-1 rounded-lg transition-colors ${
                          roomsSubTab === 'archived'
                            ? 'bg-[#eb008b] text-white'
                            : 'text-gray-400 hover:text-white'
                        }`}
                      >
                        Archived / Settled ({archivedRooms.length})
                      </button>
                    </div>
                  </div>

                  {visibleRooms.length === 0 ? (
                    <p className="text-xs text-gray-500 py-8 text-center">
                      {roomsSubTab === 'active'
                        ? 'No active competition rooms open right now.'
                        : 'No settled or archived rooms yet.'}
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {visibleRooms.map((room) => {
                        const canAction =
                          canManageArena && room.status !== 'settled' && room.status !== 'cancelled_refunded';
                        const deadlineMs = room.submissionDeadlineAt ? Date.parse(room.submissionDeadlineAt) : NaN;
                        const isExpired =
                          canAction &&
                          Number.isFinite(deadlineMs) &&
                          Date.now() >= deadlineMs + extraGraceBufferSec * 1000;
                        return (
                          <div
                            key={room.id}
                            className="glass-card p-3.5 rounded-xl border border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs"
                          >
                            <div className="space-y-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-extrabold text-white">{room.title}</span>
                                <span className="px-2 py-0.5 rounded border border-white/15 bg-white/5 text-[0.6rem] font-extrabold uppercase text-[#00d4ff]">
                                  {room.status}
                                </span>
                                {isExpired && (
                                  <span className="px-2 py-0.5 rounded border border-amber-500/40 bg-amber-500/15 text-[0.58rem] font-extrabold uppercase text-amber-300">
                                    Deadline Reached
                                  </span>
                                )}
                                {room.engineVersion && (
                                  <span className="px-1.5 py-0.5 rounded border border-white/10 bg-white/5 text-[0.58rem] font-mono text-gray-300">
                                    v{room.engineVersion}
                                  </span>
                                )}
                                {!room.engineReady && (
                                  <span className="px-2 py-0.5 rounded border border-amber-500/35 bg-amber-500/15 text-[0.6rem] font-bold uppercase text-amber-300">
                                    Engine Pending
                                  </span>
                                )}
                              </div>
                              <div className="text-[0.68rem] text-gray-400 font-mono tabular-nums">
                                Entrants: {room.entrantsCount}/{room.maxEntrants} (min {room.minEntrants}) · Held: {sym}
                                {room.totalHeldP.toLocaleString()} · Paid: {sym}
                                {room.totalPrizesPaidP.toLocaleString()} · Fee Swept: {sym}
                                {room.platformFeeSweptP.toLocaleString()}
                              </div>
                              {room.submissionDeadlineAt && (
                                <div className="text-[0.62rem] text-gray-500 font-mono">
                                  Closes: {room.registrationClosesAt ? new Date(room.registrationClosesAt).toLocaleString() : '—'} ·{' '}
                                  Settlement Deadline: {new Date(room.submissionDeadlineAt).toLocaleString()}
                                </div>
                              )}
                            </div>

                            {canAction && (
                              <div className="flex items-center gap-2 flex-wrap">
                                <input
                                  value={cancelReasonByRoom[room.id] || ''}
                                  onChange={(e) =>
                                    setCancelReasonByRoom({ ...cancelReasonByRoom, [room.id]: e.target.value })
                                  }
                                  placeholder="Refund reason..."
                                  className="w-36 bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-[0.68rem] text-white outline-none"
                                />
                                <button
                                  onClick={() => handleCancelRefundRoom(room.id)}
                                  disabled={busy}
                                  className="bg-red-500/20 border border-red-500/35 text-red-300 px-3 py-1.5 rounded-lg text-[0.65rem] font-extrabold uppercase"
                                >
                                  Cancel & 100% Refund
                                </button>
                                <button
                                  onClick={() => handleForceSettleRoom(room.id)}
                                  disabled={busy}
                                  className="bg-[#00d4ff]/20 border border-[#00d4ff]/40 text-[#00d4ff] px-3 py-1.5 rounded-lg text-[0.65rem] font-extrabold uppercase"
                                >
                                  Force Settle
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: REPLAY & ANTI-CHEAT QUEUE */}
      {subTab === 'replays' && (
        <div className="space-y-4">
          <NumericScopeProvider scope={antiCheatScope}>
          <div className="glass-card-purple p-4 rounded-2xl flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-wrap items-end gap-4">
              <div>
                <label className="text-[0.6rem] uppercase font-bold text-gray-400 flex items-center gap-1 mb-1">
                  <span>Human Min Input Interval Floor (ms)</span>
                  <InfoHint
                    label="Min Input Interval Floor info"
                    text="Minimum milliseconds between consecutive moves expected from human players (15–500ms). Runs with faster input bursts are flagged during deterministic server replay."
                  />
                </label>
                <NumericInput
                  min={15}
                  max={500}
                  label="Min Input Interval (ms)"
                  resetToken={`${selectedPlatform}-${antiCheatResetTick}`}
                  value={minInputIntervalMs}
                  onChangeValue={setMinInputIntervalMs}
                  disabled={!canManageArena}
                  className="w-36 bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs font-mono text-white outline-none"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-gray-200 pb-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoHoldAnomalies}
                  onChange={(e) => setAutoHoldAnomalies(e.target.checked)}
                  className="accent-[#00d4ff]"
                />
                <span className="flex items-center gap-1">
                  <span>Auto-Hold Score Mismatch or Sub-Threshold Inputs for Staff Review</span>
                  <InfoHint
                    label="Auto-Hold Anomalies info"
                    text="Automatically quarantines anomalous runs in Held For Staff status so room prizes wait for manual replay inspection instead of auto-paying out."
                  />
                </span>
              </label>
            </div>
            {canManageArena && (
              <button
                onClick={handleSaveAntiCheat}
                disabled={busy}
                className="bg-[#00d4ff] text-black px-4 py-2 rounded-xl text-xs font-extrabold uppercase flex items-center gap-1.5"
              >
                <Save size={13} /> Save Anti-Cheat Policy
              </button>
            )}
          </div>
          </NumericScopeProvider>

          <div className="glass-card-purple p-4 rounded-2xl space-y-3">
            {(() => {
              const flaggedReplays = snapshot.replays.filter(
                (r) => r.reviewStatus === 'held_for_staff' || r.reviewStatus === 'staff_voided'
              );
              const cleanReplays = snapshot.replays.filter(
                (r) => r.reviewStatus === 'clean' || r.reviewStatus === 'staff_approved'
              );
              const visibleReplays = replaysSubTab === 'flagged' ? flaggedReplays : cleanReplays;
              return (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-extrabold uppercase text-[#00d4ff]">Replay Verification &amp; Audit Queue</h3>
                    <div className="flex items-center gap-1 p-1 bg-black/50 border border-white/10 rounded-xl text-[0.65rem] font-extrabold uppercase">
                      <button
                        type="button"
                        onClick={() => setReplaysSubTab('flagged')}
                        className={`px-3 py-1 rounded-lg transition-colors ${
                          replaysSubTab === 'flagged'
                            ? 'bg-amber-400 text-black'
                            : 'text-gray-400 hover:text-white'
                        }`}
                      >
                        Flagged / Held ({flaggedReplays.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setReplaysSubTab('clean')}
                        className={`px-3 py-1 rounded-lg transition-colors ${
                          replaysSubTab === 'clean'
                            ? 'bg-[#00ff88] text-black'
                            : 'text-gray-400 hover:text-white'
                        }`}
                      >
                        Clean / Passed ({cleanReplays.length})
                      </button>
                    </div>
                  </div>

                  {visibleReplays.length === 0 ? (
                    <p className="text-xs text-gray-500 py-8 text-center">
                      {replaysSubTab === 'flagged'
                        ? 'No flagged or held replay submissions right now.'
                        : 'No clean passed replay sessions recorded yet.'}
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {visibleReplays.map((rp) => {
                        const summary = rp.replaySummary ?? {};
                        return (
                          <div
                            key={rp.id}
                            className="glass-card p-3.5 rounded-xl border border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs"
                          >
                            <div className="space-y-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-extrabold text-white">{rp.username || rp.userId}</span>
                                <span className="text-gray-400">· {rp.tournamentTitle}</span>
                                {rp.engineVersion && (
                                  <span className="px-1.5 py-0.5 rounded border border-white/10 bg-white/5 text-[0.58rem] font-mono text-gray-300">
                                    v{rp.engineVersion}
                                  </span>
                                )}
                                <span
                                  className={`px-2 py-0.5 rounded border text-[0.6rem] uppercase font-bold ${
                                    rp.reviewStatus === 'held_for_staff'
                                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                                      : rp.reviewStatus === 'staff_voided'
                                        ? 'border-red-500/40 bg-red-500/15 text-red-300'
                                        : 'border-[#00ff88]/35 bg-[#00ff88]/10 text-[#00ff88]'
                                  }`}
                                >
                                  {rp.reviewStatus.replace(/_/g, ' ')}
                                </span>
                              </div>
                              <div className="text-[0.68rem] text-gray-400 font-mono tabular-nums">
                                Client Score: {rp.clientReportedScore} · Server Replayed: {rp.serverReplayedScore} · Min Input:{' '}
                                {rp.minInputIntervalMs}ms · Flags: {rp.antiCheatFlags.join(', ') || 'None'}
                              </div>
                              {summary.peakMultiplier !== undefined && (
                                <div className="text-[0.64rem] text-gray-500 font-mono tabular-nums">
                                  Peak Mult: {Number(summary.peakMultiplier).toFixed(2)}x · Elapsed:{' '}
                                  {(Number(summary.lastScoreChangeElapsedMs ?? 0) / 1000).toFixed(1)}s · Cleared:{' '}
                                  {Number(summary.totalClearedTiles ?? 0)} · Reshuffles: {Number(summary.reshufflesCount ?? 0)} · Reason:{' '}
                                  {String(summary.finishReason ?? 'completed')}
                                </div>
                              )}
                            </div>

                            <div className="flex items-center gap-2 flex-wrap">
                              <button
                                type="button"
                                onClick={() => setViewingReplayId(rp.id)}
                                className="bg-[#00d4ff]/15 border border-[#00d4ff]/40 hover:bg-[#00d4ff]/25 text-[#00d4ff] px-3 py-1.5 rounded-lg text-[0.65rem] font-extrabold uppercase flex items-center gap-1"
                              >
                                <Eye size={12} /> Watch Replay
                              </button>
                              {canManageArena && rp.reviewStatus === 'held_for_staff' && (
                                <>
                                  <input
                                    value={replayNotes[rp.id] || ''}
                                    onChange={(e) => setReplayNotes({ ...replayNotes, [rp.id]: e.target.value })}
                                    placeholder="Review note..."
                                    className="w-36 bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-[0.68rem] text-white outline-none"
                                  />
                                  <button
                                    onClick={() => handleReviewReplay(rp.id, 'approve')}
                                    className="bg-[#00ff88]/20 border border-[#00ff88]/35 text-[#00ff88] px-3 py-1.5 rounded-lg text-[0.65rem] font-extrabold uppercase flex items-center gap-1"
                                  >
                                    <CheckCircle2 size={12} /> Approve
                                  </button>
                                  <button
                                    onClick={() => handleReviewReplay(rp.id, 'void')}
                                    className="bg-red-500/20 border border-red-500/35 text-red-300 px-3 py-1.5 rounded-lg text-[0.65rem] font-extrabold uppercase flex items-center gap-1"
                                  >
                                    <XCircle size={12} /> Void
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* SUB-TAB 4: LEGAL CMS & LIVE ASA SIGNIFICANT TERMS PREVIEW */}
      {subTab === 'legal' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-7 glass-card-purple p-4 rounded-2xl space-y-3 text-xs">
            <h3 className="text-xs font-extrabold uppercase text-[#00d4ff] flex items-center gap-1.5">
              <FileText size={14} /> Versioned Legal & Competition Rules CMS
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="text-[0.6rem] uppercase text-gray-400 block mb-1">Document Type</label>
                <select
                  value={legalDocType}
                  onChange={(e) => setLegalDocType(e.target.value as ArenaLegalDocType)}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
                >
                  {Object.entries(DOC_TYPE_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>
              {legalDocType === 'game_rules' && (
                <div>
                  <label className="text-[0.6rem] uppercase text-gray-400 block mb-1">Target Game</label>
                  <select
                    value={legalGameId}
                    onChange={(e) => setLegalGameId(e.target.value)}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
                  >
                    {snapshot.games.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div>
              <label className="text-[0.6rem] uppercase text-gray-400 block mb-1">Document Title</label>
              <input
                value={legalTitle}
                onChange={(e) => setLegalTitle(e.target.value)}
                className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="text-[0.6rem] uppercase text-gray-400">Content (Markdown)</label>
                <div className="inline-flex rounded-lg bg-black/50 border border-white/10 p-0.5 text-[0.6rem] font-extrabold uppercase">
                  <button
                    type="button"
                    onClick={() => setLegalViewMode('edit')}
                    className={`px-2.5 py-1 rounded-md transition-colors ${
                      legalViewMode === 'edit'
                        ? 'bg-[#00d4ff]/20 text-[#00d4ff]'
                        : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    Edit Markdown
                  </button>
                  <button
                    type="button"
                    onClick={() => setLegalViewMode('preview')}
                    className={`px-2.5 py-1 rounded-md transition-colors flex items-center gap-1 ${
                      legalViewMode === 'preview'
                        ? 'bg-[#00ff88]/20 text-[#00ff88]'
                        : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    <Eye size={11} /> Preview Rendered
                  </button>
                </div>
              </div>
              {legalViewMode === 'edit' ? (
                <textarea
                  rows={9}
                  value={legalMarkdown}
                  onChange={(e) => setLegalMarkdown(e.target.value)}
                  className="w-full bg-black/45 border border-white/10 rounded-xl px-3 py-2 text-xs font-mono text-gray-200 outline-none"
                />
              ) : (
                <div className="min-h-[198px] max-h-72 overflow-y-auto bg-black/45 border border-[#00ff88]/25 rounded-xl p-3.5">
                  {legalMarkdown.trim() ? (
                    <MarkdownRenderer content={legalMarkdown} />
                  ) : (
                    <p className="text-gray-500 italic text-xs">Nothing to preview yet.</p>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-gray-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={legalReconsent}
                  onChange={(e) => setLegalReconsent(e.target.checked)}
                  className="accent-[#00ff88]"
                />
                <span className="flex items-center gap-1">
                  <span>Require fresh player consent before next competition entry</span>
                  <InfoHint
                    label="Require Fresh Consent info"
                    text="Prompts players to re-accept the updated legal document version before they can enter their next Arena match."
                  />
                </span>
              </label>
              {canManageArena && (
                <button
                  onClick={handlePublishLegal}
                  disabled={busy}
                  className="bg-[#00ff88] text-black px-4 py-2 rounded-xl text-xs font-extrabold uppercase flex items-center gap-1.5"
                >
                  <Save size={13} /> Publish New Version
                </button>
              )}
            </div>

            <div className="pt-3 border-t border-white/10 space-y-1.5">
              <span className="text-[0.6rem] uppercase font-bold text-gray-400 block">Published Version Ledger</span>
              <div className="space-y-1 max-h-44 overflow-y-auto">
                {snapshot.legalDocs.map((d) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between bg-black/30 px-3 py-2 rounded-lg border border-white/5"
                  >
                    <div>
                      <span className="font-bold text-white">{d.title}</span>{' '}
                      <span className="text-[0.65rem] text-[#00d4ff] font-mono">v{d.version}</span>
                    </div>
                    <span className="text-[0.62rem] text-gray-500">
                      {new Date(d.publishedAt).toLocaleDateString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* RIGHT: LIVE ASA SIGNIFICANT TERMS PREVIEW CARD */}
          <div className="lg:col-span-5 glass-card-purple p-4 rounded-2xl space-y-3 text-xs">
            <h3 className="text-xs font-extrabold uppercase text-[#00ff88] flex items-center gap-1.5">
              <span>Live ASA Significant Terms Card Preview</span>
              <InfoHint
                label="ASA Significant Terms Preview info"
                text="Live preview of the mandatory UK ASA significant-terms summary card shown to players inside the Arena confirmation sheet before any entry fee is debited."
              />
            </h3>
            <div>
              <label className="text-[0.6rem] uppercase text-gray-400 block mb-1">Preview Entry Tier</label>
              <select
                value={previewTierId}
                onChange={(e) => setPreviewTierId(e.target.value)}
                className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
              >
                {snapshot.tiers.map((t) => {
                  const m = snapshot.modes.find((md) => md.id === t.modeId);
                  const g = m ? snapshot.games.find((gm) => gm.id === m.gameId) : undefined;
                  return (
                    <option key={t.id} value={t.id}>
                      {g?.title} · {m?.title} · {t.tierLabel} ({sym}
                      {t.entryFeeP})
                    </option>
                  );
                })}
              </select>
            </div>

            {previewTierObj && previewModeObj && previewGameObj && (() => {
              const pIsSolo = previewModeObj.format === 'solo_pve_ladder';
              const pIsDuel =
                previewModeObj.format === 'duel_1v1_live' || previewModeObj.format === 'duel_1v1_async';
              const pTargetScore = Math.max(
                0,
                Math.trunc(Number((previewModeObj.ruleOverrides as Record<string, unknown> | undefined)?.targetScore ?? 0))
              );
              const pGuaranteed = previewTierObj.basePayouts.reduce((s, r) => s + r.prizeP, 0);
              const pRefundText = pIsSolo
                ? `100% automatic full refund (${sym}${previewTierObj.entryFeeP} including platform service fee) if a verified technical fault occurs. Solo runs settle immediately on submission (no under-minimum cancellation); reward unlocks upon clearing${pTargetScore > 0 ? ` the ${pTargetScore.toLocaleString()} pts target score` : ' the run'}.`
                : pIsDuel
                  ? previewModeObj.underMinimumPolicy === 'sponsor_and_settle'
                    ? `No under-minimum cancellation: if no 1v1 challenger joins before the deadline, the match settles with ${pGuaranteed > 0 ? 'guaranteed fixed prizes' : 'fixed rewards'}. Verified technical faults still receive a 100% full refund (${sym}${previewTierObj.entryFeeP}).`
                    : `100% automatic full refund (${sym}${previewTierObj.entryFeeP} including platform service fee) returned immediately if a 1v1 challenger does not join before the deadline or if a verified technical fault occurs.`
                  : previewModeObj.underMinimumPolicy === 'auto_refund_cancel'
                    ? `100% automatic full refund (${sym}${previewTierObj.entryFeeP} including platform service fee) returned immediately to your balance if minimum ${previewModeObj.minEntrants} entrants is not reached or if a verified technical fault occurs.`
                    : `No under-minimum cancellation: ${pGuaranteed > 0 ? 'guaranteed fixed prizes still settle' : 'fixed rewards still settle'} even if fewer than ${previewModeObj.minEntrants} entrants join before the deadline; verified technical faults still receive a 100% full refund (${sym}${previewTierObj.entryFeeP}).`;
              return (
              <div className="bg-[#05010a] border border-[#00d4ff]/30 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[0.65rem] uppercase font-extrabold tracking-wider text-[#00d4ff]">
                    {pIsSolo
                      ? 'Solo Challenge · Significant Terms'
                      : pIsDuel
                        ? '1v1 Head-to-Head Duel · Significant Terms'
                        : 'Skill Competition · Significant Terms'}
                  </span>
                </div>
                <div>
                  <div className="text-sm font-extrabold text-white">{previewGameObj.title}</div>
                  <div className="text-xs text-gray-400">
                    {previewModeObj.title} · {previewTierObj.tierLabel}
                  </div>
                </div>
                <div className="bg-white/5 border border-white/10 rounded-xl p-3 space-y-1">
                  <span className="text-[0.6rem] uppercase font-bold text-gray-400 block">Entry Breakdown</span>
                  <div className="font-mono font-bold text-white">
                    {sym}{previewTierObj.prizeShareP} Entry + {sym}{previewTierObj.feeShareP} Fee = {sym}
                    {previewTierObj.entryFeeP}
                  </div>
                </div>
                <div className="space-y-1">
                  <span className="text-[0.6rem] uppercase font-bold text-gray-400 block">
                    {pIsSolo ? 'Solo Target Reward' : 'Guaranteed Fixed Prizes'}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {previewTierObj.basePayouts.map((p) => {
                      const xp = Math.max(0, Math.trunc(Number(p.prizeXp ?? 0)));
                      return (
                        <span
                          key={p.rank}
                          className="px-2.5 py-1 rounded-lg bg-[#00ff88]/10 border border-[#00ff88]/30 font-mono text-[#00ff88] font-bold"
                        >
                          {pIsSolo ? 'Target Clear: ' : `#${p.rank}: `}
                          {p.prizeP > 0 ? `${sym}${p.prizeP.toLocaleString()}` : ''}
                          {p.prizeP > 0 && xp > 0 ? ' · ' : ''}
                          {xp > 0 ? <span className="text-[#eb008b]">{xp.toLocaleString()} XP</span> : null}
                        </span>
                      );
                    })}
                  </div>
                </div>
                <div className="text-[0.68rem] text-gray-300 space-y-1 border-t border-white/10 pt-2.5">
                  <p>
                    <strong className="text-white">Players:</strong>{' '}
                    {pIsSolo
                      ? 'Solo Challenge (1 Player)'
                      : `Min ${previewModeObj.minEntrants} · Max ${previewModeObj.maxEntrants}`}
                  </p>
                  <p>
                    <strong className="text-white">Refund Guarantee:</strong> {pRefundText}
                  </p>
                  {pIsSolo && pTargetScore > 0 ? (
                    <p>
                      <strong className="text-white">Target Goal Rule:</strong> Achieve at least{' '}
                      <span className="text-[#00d4ff] font-mono font-bold">{pTargetScore.toLocaleString()} pts</span>{' '}
                      during your solo run to unlock the{' '}
                      <span className="text-[#00ff88] font-mono font-bold">
                        {sym}{(previewTierObj.basePayouts[0]?.prizeP ?? 0).toLocaleString()}
                      </span>{' '}
                      payout.
                    </p>
                  ) : (
                    <p>
                      <strong className="text-white">Tie-Breaker:</strong> {previewModeObj.tieBreakerSummary}
                    </p>
                  )}
                </div>
              </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Visual Session Replay Audit Modal */}
      <AdminReplayViewerModal
        replay={viewingReplay}
        currencySymbol={sym}
        governanceMinInputIntervalMs={snapshot.governance.minInputIntervalMs}
        canManageArena={canManageArena}
        busy={busy}
        reviewNote={viewingReplay ? replayNotes[viewingReplay.id] || '' : ''}
        onChangeReviewNote={(note) => {
          if (viewingReplay) {
            setReplayNotes((prev) => ({ ...prev, [viewingReplay.id]: note }));
          }
        }}
        onReviewDecision={handleReviewReplay}
        onClose={() => setViewingReplayId(null)}
      />
    </div>
  );
}
