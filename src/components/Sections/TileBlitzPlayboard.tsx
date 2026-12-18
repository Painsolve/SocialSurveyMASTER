import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Flame,
  LogOut,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Swords,
  Target,
  Trophy,
  User,
  Users,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { dataService } from '../../services/dataService';
import type {
  ArenaLeaderboardRow,
  ArenaModeFormat,
  ArenaSessionStateResponse,
  ArenaSessionSubmitResponse,
  TileBlitzMove,
} from '../../types';
import {
  TILE_BLITZ_ENGINE_VERSION,
  TileBlitzEngine,
  findTapCluster,
} from '../../../shared/tileBlitzEngine';

import { TILE_THEMES, type TileTheme, getTileTheme, renderTileShape } from './tileVisuals';

interface TileBlitzPlayboardProps {
  session: ArenaSessionStateResponse;
  currencySymbol: string;
  onNotify: (message: string, type?: 'success' | 'info' | 'error') => void;
  onClose: () => void;
  onSessionCompleted: () => void;
  onPlayAgain?: (tournamentId: string, tierId: string) => void;
  canPlayAgain?: (session: ArenaSessionStateResponse, submitResult: ArenaSessionSubmitResponse) => boolean;
}

interface DispersalBurst {
  id: number;
  r: number;
  c: number;
  bg: string;
  border: string;
  glow: string;
  shape: TileTheme['shape'];
  delaySec: number;
}

const BURST_PARTICLE_ANGLES = [0, 60, 120, 180, 240, 300];

function playClearSound(audioCtxRef: React.MutableRefObject<AudioContext | null>, chain: number, muted: boolean) {
  if (muted || typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!audioCtxRef.current) {
      audioCtxRef.current = new AudioCtx();
    }
    const ctx = audioCtxRef.current;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const baseFreq = 392 * Math.pow(1.12, Math.min(chain, 10));
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(baseFreq, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.35, ctx.currentTime + 0.09);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.14);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
  } catch {
    // Ignore audio context restriction errors
  }
}

function formatClock(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalSec = Math.floor(clamped / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const tenths = Math.floor((clamped % 1000) / 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

interface TileBlitzLiveClockProps {
  sessionStartClientWallMs: number;
  durationMs: number;
  durationSec: number;
  speedWindowMs: number;
  multiplierStep: number;
  maxMultiplier: number;
  peakMultiplier: number;
  score: number;
  validMovesCount: number;
  totalCleared: number;
  reshufflesCount: number;
  engineRef: React.MutableRefObject<TileBlitzEngine | null>;
  submittedRef: React.MutableRefObject<boolean>;
  remainingMsRef: React.MutableRefObject<number>;
  frozen: boolean;
  isSolo: boolean;
  isDuel: boolean;
  targetScore: number;
  topPrizeP: number;
  currencySymbol: string;
  onTimeExpired: () => void;
}

interface TileBlitzSpeedMultiplierProps {
  sessionStartClientWallMs: number;
  speedWindowMs: number;
  peakMultiplier: number;
  engineRef: React.MutableRefObject<TileBlitzEngine | null>;
  submittedRef: React.MutableRefObject<boolean>;
  frozen: boolean;
}

const TileBlitzSpeedMultiplier = React.memo(function TileBlitzSpeedMultiplier({
  sessionStartClientWallMs,
  speedWindowMs,
  peakMultiplier,
  engineRef,
  submittedRef,
  frozen,
}: TileBlitzSpeedMultiplierProps) {
  const [liveMultiplier, setLiveMultiplier] = useState<number>(() => engineRef.current?.getCurrentMultiplier() ?? 1.0);
  const [speedMeterPct, setSpeedMeterPct] = useState<number>(0);

  useEffect(() => {
    if (frozen || submittedRef.current) return;

    let timerId = 0;
    const tick = () => {
      if (submittedRef.current) {
        window.clearInterval(timerId);
        return;
      }
      const elapsed = Math.max(0, Date.now() - sessionStartClientWallMs);
      const eng = engineRef.current;
      if (eng) {
        const lastValidElapsed = eng.getLastValidMoveElapsedMs();
        if (lastValidElapsed !== null) {
          const sinceValid = elapsed - lastValidElapsed;
          if (sinceValid <= speedWindowMs) {
            const pct = Math.max(0, Math.min(100, (1 - sinceValid / speedWindowMs) * 100));
            setSpeedMeterPct(pct);
            setLiveMultiplier(eng.getCurrentMultiplier());
            return;
          }
        }
      }
      setSpeedMeterPct(0);
      setLiveMultiplier(1.0);
    };

    tick();
    timerId = window.setInterval(tick, 50);
    return () => window.clearInterval(timerId);
  }, [sessionStartClientWallMs, speedWindowMs, frozen, engineRef, submittedRef]);

  return (
    <div className="w-full max-w-[min(68dvh,580px)] rounded-xl bg-[#0f071a]/95 border border-[#eb008b]/35 overflow-hidden">
      <div className="h-1.5 w-full bg-white/10 overflow-hidden">
        <div
          className="h-full bg-gradient-to-r from-[#eb008b] to-[#00d4ff] transition-all duration-75"
          style={{ width: `${speedMeterPct}%` }}
        />
      </div>
      <div className="px-3 py-1.5 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
        <span className="text-[0.58rem] sm:text-[0.65rem] uppercase font-bold text-[#eb008b] flex items-center gap-1 min-w-0 truncate">
          <Flame size={12} className="shrink-0" />
          <span className="truncate">
            <span className="sm:hidden">Speed Mult</span>
            <span className="hidden sm:inline">Speed Multiplier</span>
          </span>
        </span>
        <span className="text-base sm:text-lg font-mono font-extrabold text-white tabular-nums text-center leading-none">
          {liveMultiplier.toFixed(2)}x
        </span>
        <span className="text-[0.6rem] sm:text-xs font-mono text-gray-300 tabular-nums text-right whitespace-nowrap">
          Peak: <strong className="text-white">{peakMultiplier.toFixed(2)}x</strong>
        </span>
      </div>
    </div>
  );
});

const TileBlitzLiveClock = React.memo(function TileBlitzLiveClock({
  sessionStartClientWallMs,
  durationMs,
  durationSec,
  score,
  validMovesCount,
  totalCleared,
  reshufflesCount,
  submittedRef,
  remainingMsRef,
  frozen,
  isSolo,
  isDuel,
  targetScore,
  topPrizeP,
  currencySymbol,
  onTimeExpired,
}: TileBlitzLiveClockProps) {
  const [remainingMs, setRemainingMs] = useState<number>(() => remainingMsRef.current);
  const onTimeExpiredRef = useRef(onTimeExpired);
  onTimeExpiredRef.current = onTimeExpired;

  useEffect(() => {
    if (frozen || submittedRef.current) return;

    let timerId = 0;
    const tick = () => {
      if (submittedRef.current) {
        window.clearInterval(timerId);
        return;
      }
      const elapsed = Math.max(0, Date.now() - sessionStartClientWallMs);
      const rem = Math.max(0, durationMs - elapsed);
      remainingMsRef.current = rem;
      setRemainingMs(rem);

      if (rem <= 0) {
        window.clearInterval(timerId);
        onTimeExpiredRef.current();
      }
    };

    tick();
    timerId = window.setInterval(tick, 50);
    return () => window.clearInterval(timerId);
  }, [sessionStartClientWallMs, durationMs, frozen, submittedRef, remainingMsRef]);

  return (
    <div className="grid grid-cols-2 lg:grid-cols-1 gap-2">
      {/* Compact Countdown Card */}
      <div
        className={`rounded-xl p-2.5 sm:p-3 border ${
          remainingMs <= 10000
            ? 'bg-red-500/10 border-red-500/45'
            : 'bg-[#0f071a]/90 border-white/10'
        }`}
      >
        <div className="flex items-center justify-between gap-1 text-[0.58rem] sm:text-[0.65rem] uppercase font-bold text-gray-400">
          <span className="flex items-center gap-1 min-w-0 truncate">
            <Clock size={11} className={`shrink-0 ${remainingMs <= 10000 ? 'text-red-400' : 'text-[#00d4ff]'}`} />
            <span className="truncate">Time</span>
          </span>
          <span className="font-mono shrink-0">{durationSec}s</span>
        </div>
        <div
          className={`text-xl sm:text-2xl font-mono font-extrabold tabular-nums mt-0.5 leading-tight ${
            remainingMs <= 10000 ? 'text-red-300' : 'text-white'
          }`}
        >
          {formatClock(remainingMs)}
        </div>
        <div className="h-1 w-full bg-white/10 rounded-full overflow-hidden mt-1.5">
          <div
            className={`h-full transition-all duration-100 ${
              remainingMs <= 10000 ? 'bg-red-400' : 'bg-[#00d4ff]'
            }`}
            style={{
              width: `${Math.max(0, Math.min(100, (remainingMs / Math.max(1, durationMs)) * 100))}%`,
            }}
          />
        </div>
      </div>

      {/* Compact Live Score Card */}
      <div className="rounded-xl p-2.5 sm:p-3 bg-[#0f071a]/90 border border-[#00ff88]/30">
        <div className="flex items-center justify-between gap-1 text-[0.58rem] sm:text-[0.65rem] uppercase font-bold text-gray-400">
          <span className="truncate">{isSolo ? 'Score' : 'Live Score'}</span>
          <span className="font-mono text-[#00ff88] shrink-0">{validMovesCount} moves</span>
        </div>
        <div className="flex items-baseline justify-between gap-1 mt-0.5 leading-tight">
          <span className="text-xl sm:text-2xl font-mono font-extrabold tabular-nums text-[#00ff88]">
            {score.toLocaleString()}
          </span>
          {isSolo && targetScore > 0 && (
            <span className="text-[0.6rem] sm:text-[0.68rem] font-mono text-gray-400 tabular-nums shrink-0">
              / {targetScore.toLocaleString()}
            </span>
          )}
        </div>
        {isSolo && targetScore > 0 && (
          <div className="mt-1.5 space-y-0.5">
            <div className="h-1 w-full bg-white/10 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-150 ${
                  score >= targetScore ? 'bg-[#00ff88]' : 'bg-[#00d4ff]'
                }`}
                style={{ width: `${Math.min(100, Math.round((score / targetScore) * 100))}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[0.55rem] sm:text-[0.6rem] font-bold">
              <span className={score >= targetScore ? 'text-[#00ff88]' : 'text-[#00d4ff]'}>
                {score >= targetScore
                  ? `Cleared (+${currencySymbol}${topPrizeP})`
                  : `${(targetScore - score).toLocaleString()} left`}
              </span>
              <span className="font-mono text-gray-400">
                {Math.min(100, Math.round((score / targetScore) * 100))}%
              </span>
            </div>
          </div>
        )}
        {isSolo && targetScore <= 0 && (
          <div className="text-[0.58rem] text-[#00d4ff] mt-1 font-bold truncate">
            Reward {currencySymbol}{topPrizeP}
          </div>
        )}
        {isDuel && (
          <div className="text-[0.58rem] text-amber-300 mt-1 font-bold flex items-center gap-1 truncate">
            <Swords size={10} className="shrink-0" /> Winner {currencySymbol}{topPrizeP}
          </div>
        )}
        <div className="text-[0.55rem] sm:text-[0.6rem] text-gray-400 mt-1 font-mono tabular-nums truncate">
          {totalCleared} Cleared · {reshufflesCount} Reshuffles
        </div>
      </div>
    </div>
  );
});

export default function TileBlitzPlayboard({
  session,
  currencySymbol,
  onNotify,
  onClose,
  onSessionCompleted,
  onPlayAgain,
  canPlayAgain,
}: TileBlitzPlayboardProps) {
  const engineRef = useRef<TileBlitzEngine | null>(null);
  const entryIdRef = useRef<string>(session.entry.id);
  const movesRef = useRef<TileBlitzMove[]>([]);
  const lastCheckpointCountRef = useRef<number>(0);
  const lastMoveWallMsRef = useRef<number>(0);
  const submittedRef = useRef<boolean>(Boolean(session.autoFinalized));
  const audioCtxRef = useRef<AudioContext | null>(null);
  const onSessionCompletedRef = useRef(onSessionCompleted);
  onSessionCompletedRef.current = onSessionCompleted;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  // Align client wall clock cleanly with server session start time
  const sessionStartClientWallMs = useMemo(() => {
    const serverNow = Date.parse(session.serverNowIso);
    const startedAt = Date.parse(session.startedAtIso);
    if (Number.isFinite(serverNow) && Number.isFinite(startedAt)) {
      return Date.now() - Math.max(0, serverNow - startedAt);
    }
    return Date.now() - Math.max(0, session.durationMs - session.remainingMs);
  }, [session.entry.id, session.serverNowIso, session.startedAtIso, session.durationMs, session.remainingMs]);

  const computeInitialEngine = useCallback(() => {
    const eng = new TileBlitzEngine(
      session.deterministicSeed,
      session.game.engineVersion || TILE_BLITZ_ENGINE_VERSION,
      session.rules
    );
    const hydrated: TileBlitzMove[] = [];
    for (const m of session.savedMoves ?? []) {
      eng.applyMove(m);
      hydrated.push(m);
    }
    return { eng, hydrated };
  }, [session]);

  const initialState = useMemo(() => computeInitialEngine(), [computeInitialEngine]);

  if (!engineRef.current || entryIdRef.current !== session.entry.id) {
    entryIdRef.current = session.entry.id;
    engineRef.current = initialState.eng;
    movesRef.current = initialState.hydrated;
    lastCheckpointCountRef.current = initialState.hydrated.length;
    submittedRef.current = Boolean(session.autoFinalized);
  }

  const [board, setBoard] = useState<number[][]>(() => initialState.eng.getBoardSnapshot());
  const [score, setScore] = useState<number>(() => initialState.eng.getScore());
  const [peakMultiplier, setPeakMultiplier] = useState<number>(() => initialState.eng.getPeakMultiplier());
  const [reshufflesCount, setReshufflesCount] = useState<number>(() => initialState.eng.getStats().reshufflesCount);
  const [totalCleared, setTotalCleared] = useState<number>(() => initialState.eng.getStats().totalClearedTiles);
  const [validMovesCount, setValidMovesCount] = useState<number>(() => initialState.eng.getStats().validMoves);

  const remainingMsRef = useRef<number>(session.autoFinalized ? 0 : session.remainingMs);
  const [timeExpired, setTimeExpired] = useState<boolean>(() => Boolean(session.autoFinalized) || session.remainingMs <= 0);

  const [selectedCell, setSelectedCell] = useState<{ r: number; c: number } | null>(null);
  const [hoveredClusterSet, setHoveredClusterSet] = useState<Set<string>>(() => new Set());
  const [invalidFlashSet, setInvalidFlashSet] = useState<Set<string>>(() => new Set());
  const [clearedFlashSet, setClearedFlashSet] = useState<Set<string>>(() => new Set());
  const [droppedCellSet, setDroppedCellSet] = useState<Set<string>>(() => new Set());
  const [bouncingSwap, setBouncingSwap] = useState<{
    r1: number;
    c1: number;
    r2: number;
    c2: number;
    dc: number;
    dr: number;
  } | null>(null);
  const [dragVisual, setDragVisual] = useState<{
    r: number;
    c: number;
    dx: number;
    dy: number;
    targetR: number | null;
    targetC: number | null;
  } | null>(null);
  const [dispersalBursts, setDispersalBursts] = useState<DispersalBurst[]>([]);
  const [calloutToast, setCalloutToast] = useState<{ id: number; label: string; tone: 'cyan' | 'green' | 'amber' } | null>(null);
  const [muted, setMuted] = useState<boolean>(false);
  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const scoreRef = useRef<number>(score);
  scoreRef.current = score;

  const [submitResult, setSubmitResult] = useState<ArenaSessionSubmitResponse | null>(() => {
    if (!session.autoFinalized) return null;
    const stats = initialState.eng.getStats();
    return {
      entry: session.entry,
      replay: {
        id: '',
        clientReportedScore: session.entry.serverScore ?? stats.score,
        serverReplayedScore: session.entry.serverScore ?? stats.score,
        scoreMismatch: false,
        minInputIntervalMs: 0,
        antiCheatFlags: [],
        reviewStatus: session.entry.status === 'flagged_review' ? 'held_for_staff' : 'clean',
        peakMultiplier: session.entry.tieBreakerPrimary ?? stats.peakMultiplier,
        lastScoreChangeElapsedMs: session.entry.tieBreakerSecondary ?? stats.lastScoreChangeElapsedMs,
        maxChain: stats.maxChain,
        totalMoves: stats.totalMoves,
        validMoves: stats.validMoves,
        totalClearedTiles: stats.totalClearedTiles,
        reshufflesCount: stats.reshufflesCount,
      },
      leaderboard: session.leaderboard ?? [],
      tournamentSettled: session.tournament.status === 'settled',
    };
  });

  const boardGridRef = useRef<HTMLDivElement | null>(null);
  const dragStartRef = useRef<{
    r: number;
    c: number;
    x: number;
    y: number;
    pointerId: number;
    moved: boolean;
  } | null>(null);
  const dragPendingTargetRef = useRef<{ r2: number; c2: number } | null>(null);
  const lastDragCommitAtRef = useRef<number>(0);

  const finalizeRun = useCallback(
    async (finishReason: 'completed' | 'leave_early' | 'disconnect' | 'timeout') => {
      if (submittedRef.current) return;
      submittedRef.current = true;
      setConfirmLeaveOpen(false);
      setSubmitError(null);
      setSubmitting(true);

      const currentScore = engineRef.current?.getScore() ?? scoreRef.current;
      try {
        const res = await dataService.submitArenaSession(session.entry.id, {
          moves: movesRef.current,
          clientReportedScore: currentScore,
          clientEngineVersion: session.game.engineVersion || TILE_BLITZ_ENGINE_VERSION,
          finishReason,
        });
        setSubmitResult(res);
        onSessionCompletedRef.current();
      } catch (err) {
        submittedRef.current = false;
        const msg = err instanceof Error ? err.message : 'Failed to submit competition run.';
        setSubmitError(msg);
        onNotifyRef.current(msg, 'error');
      } finally {
        setSubmitting(false);
      }
    },
    [session.entry.id, session.game.engineVersion]
  );

  const handleClockExpired = useCallback(() => {
    setTimeExpired(true);
    void finalizeRun('completed');
  }, [finalizeRun]);

  // Periodic checkpoint every 4s if moves changed
  useEffect(() => {
    if (submitResult) return;
    const interval = window.setInterval(() => {
      if (submittedRef.current) return;
      if (movesRef.current.length > lastCheckpointCountRef.current) {
        const targetCount = movesRef.current.length;
        void dataService
          .checkpointArenaSession(session.entry.id, {
            moves: movesRef.current,
            clientEngineVersion: session.game.engineVersion || TILE_BLITZ_ENGINE_VERSION,
          })
          .then(() => {
            lastCheckpointCountRef.current = targetCount;
          })
          .catch(() => {
            // Silent retry next cycle
          });
      }
    }, 4000);
    return () => window.clearInterval(interval);
  }, [session.entry.id, session.game.engineVersion, submitResult]);

  // Unexpected tab close / disconnect score preservation (`pagehide` + `beforeunload` keepalive POST)
  useEffect(() => {
    if (submitResult) return;

    const handleDisconnectFlush = () => {
      if (submittedRef.current) return;
      submittedRef.current = true;
      dataService.submitArenaSessionKeepalive(session.entry.id, {
        moves: movesRef.current,
        clientReportedScore: engineRef.current?.getScore() ?? 0,
        clientEngineVersion: session.game.engineVersion || TILE_BLITZ_ENGINE_VERSION,
        finishReason: 'disconnect',
      });
    };

    window.addEventListener('pagehide', handleDisconnectFlush);
    window.addEventListener('beforeunload', handleDisconnectFlush);
    return () => {
      window.removeEventListener('pagehide', handleDisconnectFlush);
      window.removeEventListener('beforeunload', handleDisconnectFlush);
    };
  }, [session.entry.id, session.game.engineVersion, submitResult]);

  const showToast = useCallback((label: string, tone: 'cyan' | 'green' | 'amber' = 'green') => {
    const id = Date.now() + Math.random();
    setCalloutToast({ id, label, tone });
    window.setTimeout(() => {
      setCalloutToast((cur) => (cur && cur.id === id ? null : cur));
    }, 950);
  }, []);

  const flashCells = useCallback(
    (cells: Array<{ r: number; c: number }>, kind: 'invalid' | 'clear') => {
      const next = new Set(cells.map((p) => `${p.r},${p.c}`));
      if (kind === 'invalid') {
        setInvalidFlashSet(next);
        window.setTimeout(() => setInvalidFlashSet(new Set()), 220);
      } else {
        setClearedFlashSet(next);
        window.setTimeout(() => setClearedFlashSet(new Set()), 180);
      }
    },
    []
  );

  const executeMove = useCallback(
    (moveCore: Omit<TileBlitzMove, 'elapsedMs'>) => {
      if (submittedRef.current || submitResult || remainingMsRef.current <= 0) return;
      const eng = engineRef.current;
      if (!eng) return;

      const nowWall = Date.now();
      // Pace guard: ensure monotonic interval satisfies server anti-cheat floor gently during fast inputs
      if (nowWall - lastMoveWallMsRef.current < Math.max(20, session.rules.minInputIntervalMs)) {
        return;
      }

      const lastLoggedElapsed =
        movesRef.current.length > 0 ? movesRef.current[movesRef.current.length - 1].elapsedMs : -session.rules.minInputIntervalMs;
      const rawElapsed = Math.max(0, Math.min(session.durationMs, nowWall - sessionStartClientWallMs));
      const elapsedMs = Math.max(rawElapsed, lastLoggedElapsed + session.rules.minInputIntervalMs);
      if (elapsedMs > session.durationMs) {
        setTimeExpired(true);
        void finalizeRun('completed');
        return;
      }

      const move: TileBlitzMove = {
        ...moveCore,
        elapsedMs,
      };

      setBouncingSwap(null);
      const preBoard = eng.getBoardSnapshot();
      const res = eng.applyMove(move);

      if (!res.valid) {
        setSelectedCell(null);
        if (move.type === 'swap' && move.r2 !== undefined && move.c2 !== undefined) {
          flashCells(
            [
              { r: move.r1, c: move.c1 },
              { r: move.r2, c: move.c2 },
            ],
            'invalid'
          );
          setBouncingSwap({
            r1: move.r1,
            c1: move.c1,
            r2: move.r2,
            c2: move.c2,
            dc: move.c2 - move.c1,
            dr: move.r2 - move.r1,
          });
          window.setTimeout(() => setBouncingSwap(null), 260);
        } else {
          flashCells([{ r: move.r1, c: move.c1 }], 'invalid');
        }
        return;
      }

      lastMoveWallMsRef.current = nowWall;
      movesRef.current.push(move);
      setBoard(eng.getBoardSnapshot());
      setScore(eng.getScore());
      setPeakMultiplier(eng.getPeakMultiplier());
      const stats = eng.getStats();
      setReshufflesCount(stats.reshufflesCount);
      setTotalCleared(stats.totalClearedTiles);
      setValidMovesCount(stats.validMoves);
      setSelectedCell(null);
      setHoveredClusterSet(new Set());

      // Collect dispersal burst effects for all cleared tiles (preserving original tile colors on step 0)
      const bursts: DispersalBurst[] = [];
      const maxClearedRowByCol = new Map<number, number>();
      res.cascadeSteps.forEach((step, stepIdx) => {
        step.cleared.forEach((pt, tileIdx) => {
          const prevMax = maxClearedRowByCol.get(pt.c) ?? -1;
          if (pt.r > prevMax) maxClearedRowByCol.set(pt.c, pt.r);
          const colorIdx =
            stepIdx === 0 && preBoard[pt.r]?.[pt.c] !== undefined
              ? preBoard[pt.r][pt.c]
              : TILE_THEMES.length > 0
                ? (pt.r * 3 + pt.c + stepIdx) % session.rules.colorCount
                : 0;
          const theme = getTileTheme(colorIdx);
          bursts.push({
            id: nowWall + stepIdx * 1000 + tileIdx + Math.random(),
            r: pt.r,
            c: pt.c,
            bg: theme.bg,
            border: theme.border,
            glow: theme.glow,
            shape: theme.shape,
            delaySec: Math.min(0.24, stepIdx * 0.075),
          });
        });
      });

      if (bursts.length > 0) {
        setDispersalBursts((prev) => [...prev.slice(-60), ...bursts]);
        const burstIds = new Set(bursts.map((b) => b.id));
        window.setTimeout(() => {
          setDispersalBursts((prev) => prev.filter((b) => !burstIds.has(b.id)));
        }, 560);
      }

      if (maxClearedRowByCol.size > 0) {
        const dropped = new Set<string>();
        maxClearedRowByCol.forEach((maxRow, col) => {
          for (let row = 0; row <= maxRow; row++) {
            dropped.add(`${row},${col}`);
          }
        });
        setDroppedCellSet(dropped);
        window.setTimeout(() => setDroppedCellSet(new Set()), 240);
      }

      if (res.cascadeSteps[0]?.cleared) {
        flashCells(res.cascadeSteps[0].cleared, 'clear');
      }
      playClearSound(audioCtxRef, Math.max(1, res.cascadeSteps.length), muted);

      const firstSize = res.cascadeSteps[0]?.cleared.length ?? 0;
      const firstSizeMult = res.cascadeSteps[0]?.sizeMultiplier ?? 1;
      if (res.reshuffled) {
        showToast(`+${res.pointsEarned} · Board Reshuffled!`, 'amber');
      } else if (res.cascadeSteps.length > 1) {
        showToast(`+${res.pointsEarned} · ${res.cascadeSteps.length}x Cascade!`, 'cyan');
      } else if (firstSizeMult > 1.01) {
        showToast(`+${res.pointsEarned} · ${firstSize} Tiles (${firstSizeMult.toFixed(2)}x)!`, 'cyan');
      } else {
        showToast(`+${res.pointsEarned}`, 'green');
      }

      // Eager checkpoint every 10 valid moves
      if (movesRef.current.length - lastCheckpointCountRef.current >= 10) {
        const targetCount = movesRef.current.length;
        void dataService
          .checkpointArenaSession(session.entry.id, {
            moves: movesRef.current,
            clientEngineVersion: session.game.engineVersion || TILE_BLITZ_ENGINE_VERSION,
          })
          .then(() => {
            lastCheckpointCountRef.current = targetCount;
          })
          .catch(() => {});
      }
    },
    [
      submitResult,
      session.rules.minInputIntervalMs,
      session.rules.colorCount,
      session.durationMs,
      session.entry.id,
      session.game.engineVersion,
      sessionStartClientWallMs,
      finalizeRun,
      flashCells,
      muted,
      showToast,
    ]
  );

  const executeMoveRef = useRef(executeMove);
  executeMoveRef.current = executeMove;

  // Global pointer tracking for reliable swipe gestures (even across top/edge borders)
  useEffect(() => {
    if (session.rules.controlMode !== 'swipe' || submitResult) return;

    const handleWindowPointerMove = (e: PointerEvent) => {
      const start = dragStartRef.current;
      if (!start || e.pointerId !== start.pointerId) return;

      const rawDx = e.clientX - start.x;
      const rawDy = e.clientY - start.y;
      if (Math.abs(rawDx) > 5 || Math.abs(rawDy) > 5) {
        start.moved = true;
      }

      const rect = boardGridRef.current?.getBoundingClientRect();
      const cellStep = rect ? rect.width / session.rules.gridSize : 46;
      const maxOffset = Math.max(18, cellStep * 0.92);
      const swapThreshold = Math.max(10, Math.min(20, cellStep * 0.3));
      const releaseCommitMin = Math.max(7, Math.min(14, cellStep * 0.16));

      const horizontal = Math.abs(rawDx) >= Math.abs(rawDy);
      let clampedDx = 0;
      let clampedDy = 0;
      let targetR: number | null = null;
      let targetC: number | null = null;

      if (horizontal) {
        const dir = rawDx >= 0 ? 1 : -1;
        const nextC = start.c + dir;
        if (nextC >= 0 && nextC < session.rules.gridSize) {
          clampedDx = Math.max(-maxOffset, Math.min(maxOffset, rawDx));
          if (Math.abs(rawDx) >= 4) {
            targetR = start.r;
            targetC = nextC;
          }
          if (Math.abs(rawDx) >= releaseCommitMin) {
            dragPendingTargetRef.current = { r2: start.r, c2: nextC };
          } else {
            dragPendingTargetRef.current = null;
          }
        } else {
          clampedDx = Math.max(-maxOffset * 0.25, Math.min(maxOffset * 0.25, rawDx * 0.3));
          dragPendingTargetRef.current = null;
        }
      } else {
        const dir = rawDy >= 0 ? 1 : -1;
        const nextR = start.r + dir;
        if (nextR >= 0 && nextR < session.rules.gridSize) {
          clampedDy = Math.max(-maxOffset, Math.min(maxOffset, rawDy));
          if (Math.abs(rawDy) >= 4) {
            targetR = nextR;
            targetC = start.c;
          }
          if (Math.abs(rawDy) >= releaseCommitMin) {
            dragPendingTargetRef.current = { r2: nextR, c2: start.c };
          } else {
            dragPendingTargetRef.current = null;
          }
        } else {
          clampedDy = Math.max(-maxOffset * 0.25, Math.min(maxOffset * 0.25, rawDy * 0.3));
          dragPendingTargetRef.current = null;
        }
      }

      setDragVisual({
        r: start.r,
        c: start.c,
        dx: clampedDx,
        dy: clampedDy,
        targetR,
        targetC,
      });

      if (Math.abs(rawDx) < swapThreshold && Math.abs(rawDy) < swapThreshold) return;

      const r2 = horizontal ? start.r : start.r + (rawDy > 0 ? 1 : -1);
      const c2 = horizontal ? start.c + (rawDx > 0 ? 1 : -1) : start.c;

      dragStartRef.current = null;
      dragPendingTargetRef.current = null;
      lastDragCommitAtRef.current = Date.now();
      setDragVisual(null);
      if (r2 >= 0 && r2 < session.rules.gridSize && c2 >= 0 && c2 < session.rules.gridSize) {
        executeMoveRef.current({ type: 'swap', r1: start.r, c1: start.c, r2, c2 });
      }
    };

    const handleWindowPointerEnd = (e: PointerEvent) => {
      const start = dragStartRef.current;
      if (!start || e.pointerId !== start.pointerId) return;

      const pending = dragPendingTargetRef.current;
      const moved = start.moved;
      dragStartRef.current = null;
      dragPendingTargetRef.current = null;
      setDragVisual(null);

      if (pending) {
        lastDragCommitAtRef.current = Date.now();
        executeMoveRef.current({
          type: 'swap',
          r1: start.r,
          c1: start.c,
          r2: pending.r2,
          c2: pending.c2,
        });
      } else if (moved) {
        lastDragCommitAtRef.current = Date.now();
      }
    };

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerEnd);
    window.addEventListener('pointercancel', handleWindowPointerEnd);
    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerEnd);
      window.removeEventListener('pointercancel', handleWindowPointerEnd);
    };
  }, [session.rules.controlMode, session.rules.gridSize, submitResult]);

  const handleTilePointerDown = (r: number, c: number, e: React.PointerEvent<HTMLButtonElement>) => {
    if (submitResult || submittedRef.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    if (session.rules.controlMode === 'tap') {
      executeMove({ type: 'tap', r1: r, c1: c });
      return;
    }

    // Swipe mode: track live pointer drag start
    dragStartRef.current = {
      r,
      c,
      x: e.clientX,
      y: e.clientY,
      pointerId: e.pointerId,
      moved: false,
    };
    dragPendingTargetRef.current = null;
    setDragVisual({ r, c, dx: 0, dy: 0, targetR: null, targetC: null });
  };

  const handleTileClick = (r: number, c: number) => {
    if (session.rules.controlMode !== 'swipe' || submitResult || submittedRef.current) return;
    // Suppress synthetic click generated immediately on release of a completed drag
    if (Date.now() - lastDragCommitAtRef.current < 120) {
      return;
    }
    dragStartRef.current = null;
    dragPendingTargetRef.current = null;
    setDragVisual(null);

    if (!selectedCell) {
      setSelectedCell({ r, c });
      return;
    }
    if (selectedCell.r === r && selectedCell.c === c) {
      setSelectedCell(null);
      return;
    }
    const dist = Math.abs(selectedCell.r - r) + Math.abs(selectedCell.c - c);
    if (dist === 1) {
      executeMove({ type: 'swap', r1: selectedCell.r, c1: selectedCell.c, r2: r, c2: c });
    } else {
      setSelectedCell({ r, c });
    }
  };

  const handleTileMouseEnter = (r: number, c: number) => {
    if (session.rules.controlMode !== 'tap' || submitResult) return;
    const cluster = findTapCluster(board, r, c);
    if (cluster.length >= session.rules.minTapGroup) {
      setHoveredClusterSet(new Set(cluster.map((p) => `${p.r},${p.c}`)));
    } else {
      setHoveredClusterSet(new Set());
    }
  };

  const n = session.rules.gridSize;
  const denseGrid = n >= 20;
  const ultraDense = n >= 26;

  const snapMode = (session.tournament.snapshotConfig?.mode ?? {}) as Record<string, unknown>;
  const modeFormat: ArenaModeFormat =
    session.tournament.modeFormat ??
    (snapMode.format as ArenaModeFormat) ??
    'async_leaderboard';
  const isSolo = modeFormat === 'solo_pve_ladder';
  const isDuel = modeFormat === 'duel_1v1_live' || modeFormat === 'duel_1v1_async';
  const isElimination = modeFormat === 'live_elimination';
  const targetScore = Math.max(
    0,
    Math.trunc(
      Number(
        session.tournament.targetScore ??
          (snapMode.ruleOverrides as Record<string, unknown> | undefined)?.targetScore ??
          0
      )
    )
  );
  const topPrizeP = session.tournament.basePayouts?.[0]?.prizeP ?? 0;

  if (typeof document === 'undefined') return null;

  return (
    <>
      {createPortal(
        <div className="fixed inset-0 z-[4700] h-[100dvh] w-screen bg-[#05010a] flex flex-col overflow-hidden">
      {/* Scrollable Screen Container (header scrolls with page) */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden flex flex-col">
        {/* Top Competition HUD */}
        <div className="shrink-0 border-b border-white/10 bg-[#0d0517] px-3 sm:px-4 py-2.5">
          <div className="w-full flex items-center justify-between gap-2 flex-nowrap">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-[#00d4ff]/15 border border-[#00d4ff]/40 flex items-center justify-center shrink-0">
                {isSolo ? (
                  <Target size={16} className="text-[#00d4ff]" />
                ) : isDuel ? (
                  <Swords size={16} className="text-amber-300" />
                ) : (
                  <Zap size={16} className="text-[#00d4ff]" />
                )}
              </div>
              <div className="min-w-0">
                <h2 className="text-xs sm:text-base font-extrabold uppercase tracking-wider text-white truncate">
                  {session.game.title}
                </h2>
                <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded border border-white/15 bg-white/5 text-[0.55rem] sm:text-[0.6rem] font-bold uppercase text-gray-300 whitespace-nowrap">
                  {n}×{n} · {session.rules.controlMode === 'tap' ? 'Tap Clear' : 'Swipe Match'} · {session.rules.colorCount} Colors
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {!submitResult && (
                <>
                  <button
                    type="button"
                    onClick={() => setMuted((m) => !m)}
                    aria-label={muted ? 'Unmute audio' : 'Mute audio'}
                    className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-white/5 border border-white/10 text-gray-300 hover:text-white"
                    title={muted ? 'Unmute audio' : 'Mute audio'}
                  >
                    {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setConfirmLeaveOpen(true)}
                    aria-label="Leave and save score"
                    title="Leave & Save Score"
                    className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-amber-500/15 border border-amber-500/40 hover:bg-amber-500/25 text-amber-300"
                  >
                    <LogOut size={16} />
                  </button>
                </>
              )}
              {submitResult && (
                <button
                  type="button"
                  onClick={onClose}
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-white/5 border border-white/10 text-gray-300 hover:text-white"
                  aria-label="Close playboard"
                >
                  <X size={16} />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Main Content Area */}
        <div className="flex-1 p-2.5 sm:p-5 flex flex-col items-center">
        {!submitResult ? (
          <div className="w-full my-auto grid grid-cols-1 lg:grid-cols-12 gap-2.5 sm:gap-4 items-center">
            {/* Left / Bottom Compact Telemetry Rail */}
            <div className="lg:col-span-4 space-y-2.5 order-2 lg:order-1">
              <TileBlitzLiveClock
                sessionStartClientWallMs={sessionStartClientWallMs}
                durationMs={session.durationMs}
                durationSec={session.rules.durationSec}
                speedWindowMs={session.rules.speedWindowMs}
                multiplierStep={session.rules.multiplierStep}
                maxMultiplier={session.rules.maxMultiplier}
                peakMultiplier={peakMultiplier}
                score={score}
                validMovesCount={validMovesCount}
                totalCleared={totalCleared}
                reshufflesCount={reshufflesCount}
                engineRef={engineRef}
                submittedRef={submittedRef}
                remainingMsRef={remainingMsRef}
                frozen={Boolean(submitResult || submitError)}
                isSolo={isSolo}
                isDuel={isDuel}
                targetScore={targetScore}
                topPrizeP={topPrizeP}
                currencySymbol={currencySymbol}
                onTimeExpired={handleClockExpired}
              />

              {/* Quick Controls Guide */}
              <div className="rounded-xl p-3 bg-black/40 border border-white/10 text-[0.65rem] text-gray-300 space-y-0.5">
                <div className="font-extrabold uppercase text-[#00d4ff] text-[0.58rem]">
                  How to Score ({session.rules.controlMode === 'tap' ? 'Tap Cluster Mode' : 'Swipe Match Mode'})
                </div>
                {session.rules.controlMode === 'tap' ? (
                  <p>
                    Tap any connected group of <strong>{session.rules.minTapGroup}+ matching tiles</strong> to clear &amp; cascade. Larger groups award bonus multipliers.
                  </p>
                ) : (
                  <p>
                    Drag or click two adjacent tiles to swap and line up <strong>3+ matching tiles</strong> horizontally or vertically (larger clears boost your group multiplier!).
                  </p>
                )}
              </div>
            </div>

            {/* Right / Top Interactive Square Board + Compact Multiplier Directly Below */}
            <div className="lg:col-span-8 flex flex-col items-center justify-center gap-2 order-1 lg:order-2 relative">
              <div
                onPointerLeave={() => {
                  if (hoveredClusterSet.size > 0) setHoveredClusterSet(new Set());
                }}
                className="relative w-full aspect-square max-w-[min(68dvh,580px)] rounded-2xl bg-[#0b0414] border border-[#00d4ff]/30 shadow-[0_0_50px_rgba(0,212,255,0.14)] p-1.5 sm:p-2.5 select-none touch-none"
              >
                {/* Floating Score / Cascade Callout */}
                <AnimatePresence>
                  {calloutToast && (
                    <motion.div
                      key={calloutToast.id}
                      initial={{ opacity: 0, y: 8, scale: 0.92 }}
                      animate={{ opacity: 1, y: -10, scale: 1 }}
                      exit={{ opacity: 0, y: -20 }}
                      className={`pointer-events-none absolute top-3 right-3 z-30 px-3 py-1 rounded-lg border font-mono text-xs font-extrabold shadow-lg ${
                        calloutToast.tone === 'amber'
                          ? 'bg-amber-500/90 border-amber-200 text-black'
                          : calloutToast.tone === 'cyan'
                            ? 'bg-[#00d4ff]/90 border-white text-black'
                            : 'bg-[#00ff88]/90 border-white text-black'
                      }`}
                    >
                      {calloutToast.label}
                    </motion.div>
                  )}
                </AnimatePresence>

                <div ref={boardGridRef} className="relative w-full h-full">
                  <div
                    className="w-full h-full grid"
                    style={{
                      gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))`,
                      gridTemplateRows: `repeat(${n}, minmax(0, 1fr))`,
                      gap: ultraDense ? '1px' : denseGrid ? '2px' : '4px',
                    }}
                  >
                    {board.map((row, r) =>
                      row.map((colorIdx, c) => {
                        const theme = getTileTheme(colorIdx);
                        const key = `${r},${c}`;
                        const isSelected = selectedCell?.r === r && selectedCell?.c === c;
                        const isHoveredCluster = hoveredClusterSet.has(key);
                        const isInvalid = invalidFlashSet.has(key);
                        const isCleared = clearedFlashSet.has(key);
                        const isDropped = droppedCellSet.has(key);

                        const isDragged = dragVisual?.r === r && dragVisual?.c === c;
                        const isDragTarget = dragVisual?.targetR === r && dragVisual?.targetC === c;
                        const isBounceSource = bouncingSwap?.r1 === r && bouncingSwap?.c1 === c;
                        const isBounceTarget = bouncingSwap?.r2 === r && bouncingSwap?.c2 === c;

                        let animX: number | number[] = 0;
                        let animY: number | number[] = 0;
                        let animDuration = 0.16;

                        if (isDragged && dragVisual) {
                          animX = dragVisual.dx;
                          animY = dragVisual.dy;
                          animDuration = 0;
                        } else if (isDragTarget && dragVisual) {
                          animX = -dragVisual.dx * 0.48;
                          animY = -dragVisual.dy * 0.48;
                          animDuration = 0.08;
                        } else if (isBounceSource && bouncingSwap) {
                          animX = [0, bouncingSwap.dc * 14, -bouncingSwap.dc * 4, 0];
                          animY = [0, bouncingSwap.dr * 14, -bouncingSwap.dr * 4, 0];
                          animDuration = 0.24;
                        } else if (isBounceTarget && bouncingSwap) {
                          animX = [0, -bouncingSwap.dc * 14, bouncingSwap.dc * 4, 0];
                          animY = [0, -bouncingSwap.dr * 14, bouncingSwap.dr * 4, 0];
                          animDuration = 0.24;
                        } else if (isInvalid && session.rules.controlMode === 'tap') {
                          animX = [0, -5, 5, -3, 3, 0];
                          animDuration = 0.24;
                        } else if (isDropped) {
                          animY = [-16, 0];
                          animDuration = 0.18;
                        }

                        return (
                          <motion.button
                            key={key}
                            type="button"
                            initial={false}
                            animate={{
                              x: animX,
                              y: animY,
                              scale: isDragged ? 1.07 : isSelected ? 0.94 : isHoveredCluster ? 0.96 : isInvalid ? 0.92 : isCleared ? 1.08 : 1,
                            }}
                            transition={{
                              duration: animDuration,
                              ease: 'easeOut',
                            }}
                            onPointerDown={(e) => handleTilePointerDown(r, c, e)}
                            onClick={() => handleTileClick(r, c)}
                            onMouseEnter={() => handleTileMouseEnter(r, c)}
                            aria-label={`Tile ${r + 1},${c + 1} ${theme.name}`}
                            className={`relative w-full h-full flex items-center justify-center focus:outline-none ${
                              ultraDense ? 'rounded-[2px]' : denseGrid ? 'rounded-[4px]' : 'rounded-lg'
                            } ${isDragged ? 'z-30 ring-2 ring-white shadow-2xl' : ''} ${
                              isSelected && !isDragged ? 'ring-2 ring-white z-10' : ''
                            } ${isHoveredCluster ? 'brightness-125' : ''} ${
                              isInvalid ? 'ring-2 ring-red-400 z-20' : ''
                            } ${isCleared ? 'brightness-150' : ''}`}
                            style={{
                              backgroundColor: theme.bg,
                              border: ultraDense ? `1px solid ${theme.border}` : `1.5px solid ${theme.border}`,
                              boxShadow: isDragged
                                ? `0 10px 24px ${theme.glow}`
                                : isSelected
                                  ? `0 0 12px ${theme.glow}`
                                  : undefined,
                            }}
                          >
                            <svg
                              viewBox="0 0 24 24"
                              className={ultraDense ? 'w-[78%] h-[78%]' : denseGrid ? 'w-[70%] h-[70%]' : 'w-[58%] h-[58%]'}
                            >
                              {renderTileShape(theme.shape)}
                            </svg>
                          </motion.button>
                        );
                      })
                    )}
                  </div>

                  {/* Cleared Tile Dispersal Shatter / Particle Bursts Overlay */}
                  <div className="pointer-events-none absolute inset-0 overflow-hidden z-20">
                    {dispersalBursts.map((burst) => (
                      <div
                        key={burst.id}
                        className="absolute flex items-center justify-center"
                        style={{
                          left: `${(burst.c / n) * 100}%`,
                          top: `${(burst.r / n) * 100}%`,
                          width: `${100 / n}%`,
                          height: `${100 / n}%`,
                        }}
                      >
                        {/* Expanding Tile Echo */}
                        <motion.div
                          initial={{ scale: 0.95, opacity: 0.92, rotate: 0 }}
                          animate={{ scale: 1.35, opacity: 0, rotate: 16 }}
                          transition={{ duration: 0.28, delay: burst.delaySec, ease: 'easeOut' }}
                          className="absolute inset-0.5 rounded-lg flex items-center justify-center"
                          style={{
                            backgroundColor: burst.bg,
                            border: `1.5px solid ${burst.border}`,
                            boxShadow: `0 0 14px ${burst.glow}`,
                          }}
                        >
                          <svg viewBox="0 0 24 24" className="w-[58%] h-[58%]">
                            {renderTileShape(burst.shape)}
                          </svg>
                        </motion.div>

                        {/* Shockwave Ring */}
                        <motion.div
                          initial={{ scale: 0.45, opacity: 0.9 }}
                          animate={{ scale: 1.75, opacity: 0 }}
                          transition={{ duration: 0.34, delay: burst.delaySec, ease: 'easeOut' }}
                          className="absolute inset-1 rounded-full border-2"
                          style={{ borderColor: burst.border }}
                        />

                        {/* 6 Radial Spark Particles */}
                        {BURST_PARTICLE_ANGLES.map((deg) => {
                          const rad = (deg * Math.PI) / 180;
                          const dist = n >= 20 ? 14 : 24;
                          return (
                            <motion.span
                              key={deg}
                              initial={{ x: 0, y: 0, scale: 1, opacity: 1 }}
                              animate={{
                                x: Math.cos(rad) * dist,
                                y: Math.sin(rad) * dist,
                                scale: 0,
                                opacity: 0,
                              }}
                              transition={{ duration: 0.36, delay: burst.delaySec, ease: 'easeOut' }}
                              className="absolute w-1.5 h-1.5 rounded-full"
                              style={{ backgroundColor: burst.border }}
                            />
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Leave Early Confirmation Overlay */}
                {confirmLeaveOpen && (
                  <div className="absolute inset-0 z-40 rounded-2xl bg-[#05010a]/90 backdrop-blur-sm flex items-center justify-center p-6">
                    <div className="max-w-sm w-full bg-[#120822] border border-amber-500/40 rounded-2xl p-5 space-y-3 text-center">
                      <AlertTriangle size={28} className="text-amber-300 mx-auto" />
                      <h3 className="text-sm font-extrabold uppercase text-white">
                        {isSolo ? 'Finish Solo Challenge Now?' : 'End Run & Record Score?'}
                      </h3>
                      <p className="text-xs text-gray-300 leading-relaxed">
                        {isSolo ? (
                          <>
                            Saving &amp; exiting now locks in your score of{' '}
                            <strong className="text-[#00ff88] font-mono">{score.toLocaleString()}</strong>.{' '}
                            {targetScore > 0
                              ? score >= targetScore
                                ? `You have cleared the ${targetScore.toLocaleString()} pt target!`
                                : `You are ${(targetScore - score).toLocaleString()} pts short of the ${targetScore.toLocaleString()} pt target — exiting now will forfeit the reward.`
                              : 'Your solo challenge settles immediately.'}
                          </>
                        ) : (
                          <>
                            Leaving now immediately records and verifies your current score of{' '}
                            <strong className="text-[#00ff88] font-mono">{score.toLocaleString()}</strong> (Peak{' '}
                            {peakMultiplier.toFixed(2)}x) for this competition entry.
                          </>
                        )}
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setConfirmLeaveOpen(false)}
                          className="px-4 min-h-[44px] py-2 rounded-xl bg-white/5 border border-white/15 text-xs font-bold uppercase text-gray-200"
                        >
                          Keep Playing
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void finalizeRun('leave_early')}
                          className="px-4 min-h-[44px] py-2 rounded-xl bg-amber-400 text-black text-xs font-extrabold uppercase"
                        >
                          {submitting ? 'Saving...' : 'Save & Exit Run'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
                {/* Submit Retry Overlay if time expired during network outage */}
                {submitError && timeExpired && !submitResult && (
                  <div className="absolute inset-0 z-40 rounded-2xl bg-[#05010a]/92 backdrop-blur-sm flex items-center justify-center p-6">
                    <div className="max-w-sm w-full bg-[#120822] border border-red-500/40 rounded-2xl p-5 space-y-3 text-center">
                      <AlertTriangle size={28} className="text-red-400 mx-auto" />
                      <h3 className="text-sm font-extrabold uppercase text-white">Time Expired · Submission Pending</h3>
                      <p className="text-xs text-gray-300 leading-relaxed">{submitError}</p>
                      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={onClose}
                          className="px-4 min-h-[44px] py-2 rounded-xl bg-white/5 border border-white/15 text-xs font-bold uppercase text-gray-200"
                        >
                          Back to Arena
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void finalizeRun('completed')}
                          className="px-4 min-h-[44px] py-2 rounded-xl bg-[#00ff88] text-black text-xs font-extrabold uppercase"
                        >
                          {submitting ? 'Submitting...' : 'Retry Submit Score'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Compact Speed Multiplier Bar Directly Under Game Board */}
              <TileBlitzSpeedMultiplier
                sessionStartClientWallMs={sessionStartClientWallMs}
                speedWindowMs={session.rules.speedWindowMs}
                peakMultiplier={peakMultiplier}
                engineRef={engineRef}
                submittedRef={submittedRef}
                frozen={Boolean(submitResult || submitError)}
              />
            </div>
          </div>
        ) : (
          /* POST-RUN SERVER VERIFICATION & FORMAT-AWARE OUTCOME */
          (() => {
            const verifiedScore = submitResult.replay.serverReplayedScore;
            const myRow =
              submitResult.leaderboard.find((r) => r.entryId === submitResult.entry.id) ??
              submitResult.leaderboard.find((r) => r.isCurrentUser) ??
              null;
            const myPrizeP = myRow?.prizeAwardedP ?? submitResult.entry.prizeAwardedP ?? 0;
            const myXpAwarded = myRow?.xpAwarded ?? submitResult.entry.xpAwarded ?? 0;
            const soloCleared = targetScore <= 0 || verifiedScore >= targetScore;
            const soloPct = targetScore > 0 ? Math.min(100, Math.round((verifiedScore / targetScore) * 100)) : 100;

            return (
              <div className="w-full max-w-3xl my-auto bg-[#0f071a] border border-[#00d4ff]/35 rounded-[24px] p-4 sm:p-5 space-y-4 shadow-2xl">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3.5">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <ShieldCheck size={18} className="text-[#00ff88]" />
                      <span className="text-[0.65rem] font-extrabold uppercase tracking-widest text-[#00ff88]">
                        {isSolo
                          ? 'Solo Challenge Verified'
                          : isDuel
                            ? '1v1 Duel Verified'
                            : 'Server Replay Verified'}{' '}
                        · Engine v{session.game.engineVersion}
                      </span>
                    </div>
                    <h3 className="text-lg sm:text-xl font-extrabold text-white">{session.tournament.title}</h3>
                  </div>

                  <div className="px-3 py-1.5 rounded-xl bg-[#00ff88]/15 border border-[#00ff88]/35 text-right">
                    <span className="text-[0.58rem] uppercase font-bold text-[#00ff88] block">
                      Verified Final Score
                    </span>
                    <span className="text-xl font-mono font-extrabold text-white tabular-nums">
                      {verifiedScore.toLocaleString()}
                    </span>
                  </div>
                </div>

                {submitResult.replay.reviewStatus === 'held_for_staff' && (
                  <div className="bg-amber-500/10 border border-amber-500/40 rounded-xl p-3 text-xs text-amber-200 flex items-center gap-2">
                    <AlertTriangle size={15} className="text-amber-300 shrink-0" />
                    <span>
                      This run was flagged for routine anti-cheat verification (
                      {submitResult.replay.antiCheatFlags.join(', ') || 'telemetry check'}). Staff review will confirm
                      placement prior to payout.
                    </span>
                  </div>
                )}

                {/* Format-Specific Primary Outcome Card */}
                {isSolo ? (
                  <div
                    className={`rounded-2xl border p-4 space-y-3 ${
                      submitResult.replay.reviewStatus === 'held_for_staff'
                        ? 'bg-amber-500/10 border-amber-500/35'
                        : soloCleared
                          ? 'bg-[#00ff88]/10 border-[#00ff88]/40'
                          : 'bg-red-500/10 border-red-500/35'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div
                          className={`w-10 h-10 rounded-xl flex items-center justify-center border ${
                            submitResult.replay.reviewStatus === 'held_for_staff'
                              ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                              : soloCleared
                                ? 'bg-[#00ff88]/20 border-[#00ff88]/45 text-[#00ff88]'
                                : 'bg-red-500/20 border-red-500/40 text-red-300'
                          }`}
                        >
                          {submitResult.replay.reviewStatus === 'held_for_staff' ? (
                            <AlertTriangle size={20} />
                          ) : soloCleared ? (
                            <Trophy size={20} />
                          ) : (
                            <Target size={20} />
                          )}
                        </div>
                        <div>
                          <div className="text-sm font-extrabold uppercase tracking-wide text-white">
                            {submitResult.replay.reviewStatus === 'held_for_staff'
                              ? 'Solo Run Pending Verification'
                              : targetScore > 0
                                ? soloCleared
                                  ? 'Target Score Cleared!'
                                  : 'Target Score Missed'
                                : 'Solo Challenge Complete!'}
                          </div>
                          <p className="text-xs text-gray-300">
                            {submitResult.replay.reviewStatus === 'held_for_staff'
                              ? 'Awaiting staff verification before wallet settlement.'
                              : targetScore > 0
                                ? soloCleared
                                  ? `You cleared the ${targetScore.toLocaleString()} pt goal with ${verifiedScore.toLocaleString()} pts.`
                                  : `Scored ${verifiedScore.toLocaleString()} of ${targetScore.toLocaleString()} pts (${(targetScore - verifiedScore).toLocaleString()} short).`
                                : 'Your solo run has been verified and settled.'}
                          </p>
                        </div>
                      </div>

                      {submitResult.tournamentSettled && (
                        <div className="text-right flex flex-wrap justify-end gap-2">
                          {myPrizeP > 0 || myXpAwarded > 0 ? (
                            <>
                              {myPrizeP > 0 && (
                                <div className="px-3 py-1.5 rounded-xl bg-[#00ff88]/20 border border-[#00ff88]/45">
                                  <span className="text-[0.55rem] uppercase font-bold text-[#00ff88] block">
                                    Wallet Credited
                                  </span>
                                  <span className="text-base font-mono font-extrabold text-[#00ff88]">
                                    +{currencySymbol}
                                    {myPrizeP.toLocaleString()}
                                  </span>
                                </div>
                              )}
                              {myXpAwarded > 0 && (
                                <div className="px-3 py-1.5 rounded-xl bg-[#eb008b]/20 border border-[#eb008b]/45">
                                  <span className="text-[0.55rem] uppercase font-bold text-[#eb008b] block">
                                    XP Earned
                                  </span>
                                  <span className="text-base font-mono font-extrabold text-[#eb008b]">
                                    +{myXpAwarded.toLocaleString()} XP
                                  </span>
                                </div>
                              )}
                            </>
                          ) : (
                            <div className="px-3 py-1.5 rounded-xl bg-black/40 border border-white/10">
                              <span className="text-[0.55rem] uppercase font-bold text-gray-400 block">Outcome</span>
                              <span className="text-xs font-bold text-gray-300">No Payout</span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {targetScore > 0 && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[0.65rem] font-mono text-gray-300">
                          <span>Target Progress</span>
                          <span>
                            {verifiedScore.toLocaleString()} / {targetScore.toLocaleString()} Pts ({soloPct}%)
                          </span>
                        </div>
                        <div className="h-2 w-full bg-black/50 rounded-full overflow-hidden">
                          <div
                            className={`h-full transition-all ${soloCleared ? 'bg-[#00ff88]' : 'bg-red-400'}`}
                            style={{ width: `${soloPct}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                ) : isDuel ? (
                  /* 1v1 HEAD-TO-HEAD DUEL RESULT */
                  <div className="space-y-2.5">
                    {submitResult.tournamentSettled && (
                      <div className="bg-[#00ff88]/10 border border-[#00ff88]/35 rounded-xl p-3 text-xs text-[#00ff88] flex items-center gap-2 font-bold">
                        <CheckCircle2 size={16} />
                        {myPrizeP > 0 || myXpAwarded > 0
                          ? `1v1 Duel settled — ${[
                              myPrizeP > 0 ? `+${currencySymbol}${myPrizeP.toLocaleString()}` : '',
                              myXpAwarded > 0 ? `+${myXpAwarded.toLocaleString()} XP` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')} credited!`
                          : '1v1 Duel settled! Opponent finished ahead on score/tie-breakers.'}
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-xs font-extrabold uppercase text-amber-300 flex items-center gap-1.5">
                        <Swords size={14} /> 1v1 Head-to-Head Matchup
                      </span>
                      <span className="text-[0.65rem] text-gray-400">
                        Tie-Break: Peak Multiplier ↓ · Elapsed Time ↑
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {[0, 1].map((slotIdx) => {
                        const row = submitResult.leaderboard[slotIdx];
                        if (!row) {
                          return (
                            <div
                              key={slotIdx}
                              className="rounded-2xl border border-dashed border-white/15 bg-black/30 p-4 flex flex-col items-center justify-center text-center gap-1 min-h-[104px]"
                            >
                              <Users size={18} className="text-gray-500" />
                              <span className="text-xs font-bold text-gray-300">Awaiting Challenger</span>
                              <span className="text-[0.65rem] text-gray-500">
                                Your score is locked in. Duel settles once opponent plays or window closes.
                              </span>
                            </div>
                          );
                        }
                        const isWinner = row.rank === 1 && row.score !== null;
                        return (
                          <div
                            key={row.entryId}
                            className={`rounded-2xl border p-3.5 space-y-2 ${
                              row.isCurrentUser
                                ? 'bg-[#00d4ff]/10 border-[#00d4ff]/45'
                                : 'bg-black/45 border-white/10'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <User size={14} className={row.isCurrentUser ? 'text-[#00d4ff]' : 'text-gray-400'} />
                                <span className="text-xs font-extrabold text-white truncate">{row.username}</span>
                                {row.isCurrentUser && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#00d4ff]/20 text-[#00d4ff] text-[0.55rem] font-extrabold uppercase">
                                    You
                                  </span>
                                )}
                              </div>
                              <span
                                className={`text-[0.6rem] font-extrabold uppercase px-2 py-0.5 rounded ${
                                  row.prizeAwardedP > 0
                                    ? 'bg-[#00ff88]/20 text-[#00ff88]'
                                    : isWinner
                                      ? 'bg-amber-400/15 text-amber-300'
                                      : 'bg-white/5 text-gray-400'
                                }`}
                              >
                                {row.prizeAwardedP > 0 || (row.xpAwarded ?? 0) > 0
                                  ? `Winner${row.prizeAwardedP > 0 ? ` +${currencySymbol}${row.prizeAwardedP}` : ''}${(row.xpAwarded ?? 0) > 0 ? `${row.prizeAwardedP > 0 ? ' · ' : ' '}+${(row.xpAwarded ?? 0).toLocaleString()} XP` : ''}`
                                  : isWinner
                                    ? 'Leading'
                                    : row.status === 'playing' || row.status === 'held'
                                      ? 'In Progress'
                                      : 'Runner-Up'}
                              </span>
                            </div>
                            <div className="flex items-baseline justify-between font-mono tabular-nums">
                              <span className="text-lg font-extrabold text-white">
                                {row.score !== null ? row.score.toLocaleString() : '—'}
                              </span>
                              <span className="text-[0.65rem] text-gray-400">
                                {row.peakMultiplier !== null ? `${row.peakMultiplier.toFixed(2)}x` : ''}
                                {row.elapsedMs !== null ? ` · ${(row.elapsedMs / 1000).toFixed(1)}s` : ''}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  /* MULTI-PLAYER / BRACKET LEADERBOARD */
                  <>
                    {submitResult.tournamentSettled && (
                      <div className="bg-[#00ff88]/10 border border-[#00ff88]/35 rounded-xl p-3 text-xs text-[#00ff88] flex items-center gap-2 font-bold">
                        <CheckCircle2 size={16} /> Room cap reached &amp; settled automatically! Check standings &amp;
                        your wallet below.
                      </div>
                    )}

                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-xs font-extrabold uppercase text-[#00d4ff] flex items-center gap-1.5">
                          <Trophy size={14} />{' '}
                          {isElimination
                            ? 'Elimination Bracket Standings'
                            : modeFormat === 'lobby_fixed' || modeFormat === 'lobby_flexible'
                              ? 'Lobby Standings'
                              : 'Current Bracket Standings'}
                        </span>
                        <span className="text-[0.65rem] text-gray-400">
                          Tie-Break: Peak Multiplier ↓ · Elapsed Time ↑
                        </span>
                      </div>

                      <div className="bg-black/45 border border-white/10 rounded-2xl overflow-hidden">
                        <div className="max-h-[34dvh] overflow-y-auto divide-y divide-white/5">
                          {submitResult.leaderboard.map((row: ArenaLeaderboardRow) => (
                            <div
                              key={row.entryId}
                              className={`px-4 py-2.5 flex items-center justify-between gap-3 text-xs ${
                                row.isCurrentUser ? 'bg-[#00d4ff]/10' : ''
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span className="w-7 font-mono font-extrabold text-[#00d4ff]">#{row.rank}</span>
                                <span className="font-bold text-white truncate">
                                  {row.username}
                                  {row.attemptNumber > 1 ? ` (Run #${row.attemptNumber})` : ''}
                                </span>
                                {row.isCurrentUser && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#00d4ff]/20 text-[#00d4ff] text-[0.58rem] font-extrabold uppercase">
                                    You
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-4 font-mono tabular-nums shrink-0">
                                {row.peakMultiplier !== null && (
                                  <span className="text-[0.68rem] text-gray-400">{row.peakMultiplier.toFixed(2)}x</span>
                                )}
                                {row.elapsedMs !== null && (
                                  <span className="text-[0.68rem] text-gray-400">
                                    {(row.elapsedMs / 1000).toFixed(1)}s
                                  </span>
                                )}
                                <span className="font-extrabold text-white">
                                  {row.score !== null ? row.score.toLocaleString() : row.status}
                                </span>
                                {row.prizeAwardedP > 0 && (
                                  <span className="text-[#00ff88] font-extrabold">
                                    +{currencySymbol}
                                    {row.prizeAwardedP}
                                  </span>
                                )}
                                {(row.xpAwarded ?? 0) > 0 && (
                                  <span className="text-[#eb008b] font-extrabold">
                                    +{(row.xpAwarded ?? 0).toLocaleString()} XP
                                  </span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </>
                )}

                {/* Verified Run Telemetry Summary */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="bg-black/40 border border-white/10 rounded-xl p-2.5">
                    <span className="text-[0.6rem] uppercase text-gray-400 block">Peak Multiplier</span>
                    <span className="text-base font-mono font-extrabold text-[#eb008b] tabular-nums">
                      {submitResult.replay.peakMultiplier.toFixed(2)}x
                    </span>
                  </div>
                  <div className="bg-black/40 border border-white/10 rounded-xl p-2.5">
                    <span className="text-[0.6rem] uppercase text-gray-400 block">
                      {isSolo ? 'Last Clear Time' : 'Elapsed Tie-Break'}
                    </span>
                    <span className="text-base font-mono font-extrabold text-[#00d4ff] tabular-nums">
                      {(submitResult.replay.lastScoreChangeElapsedMs / 1000).toFixed(2)}s
                    </span>
                  </div>
                  <div className="bg-black/40 border border-white/10 rounded-xl p-2.5">
                    <span className="text-[0.6rem] uppercase text-gray-400 block">Tiles Cleared</span>
                    <span className="text-base font-mono font-extrabold text-white tabular-nums">
                      {submitResult.replay.totalClearedTiles}
                    </span>
                  </div>
                  <div className="bg-black/40 border border-white/10 rounded-xl p-2.5">
                    <span className="text-[0.6rem] uppercase text-gray-400 block">Reshuffles</span>
                    <span className="text-base font-mono font-extrabold text-white tabular-nums">
                      {submitResult.replay.reshufflesCount}
                    </span>
                  </div>
                </div>

                {(() => {
                  const maxEntriesPerUserBracket = Number(snapMode.maxEntriesPerUserBracket ?? 1);
                  const canReenterSameRoomByConfig =
                    !submitResult.tournamentSettled &&
                    (maxEntriesPerUserBracket === 0 ||
                      submitResult.entry.attemptNumber < maxEntriesPerUserBracket);
                  const showPlayAgain = Boolean(
                    onPlayAgain &&
                      (canPlayAgain
                        ? canPlayAgain(session, submitResult)
                        : canReenterSameRoomByConfig ||
                          (submitResult.tournamentSettled && (isSolo || isDuel)))
                  );
                  const retryLabel = isSolo
                    ? soloCleared
                      ? 'Play Again'
                      : 'Retry'
                    : isDuel && submitResult.tournamentSettled
                      ? 'New Duel'
                      : 'Play Again';

                  return (
                    <div
                      className={
                        showPlayAgain ? 'grid grid-cols-2 gap-2.5 pt-1' : 'flex justify-end pt-1'
                      }
                    >
                      {showPlayAgain && (
                        <button
                          type="button"
                          onClick={() => onPlayAgain!(session.tournament.id, session.tournament.tierId)}
                          className="w-full px-3 sm:px-4 min-h-[44px] py-2.5 rounded-xl bg-[#00d4ff]/15 border border-[#00d4ff]/45 text-[#00d4ff] text-[0.68rem] sm:text-xs font-extrabold uppercase flex items-center justify-center gap-1.5 hover:bg-[#00d4ff]/25 whitespace-nowrap"
                        >
                          <RotateCcw size={14} className="shrink-0" />
                          <span className="truncate">{retryLabel}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={onClose}
                        className={`${
                          showPlayAgain ? 'w-full' : 'w-full sm:w-auto sm:px-6'
                        } px-3 sm:px-5 min-h-[44px] py-2.5 rounded-xl bg-[#00ff88] text-black text-[0.68rem] sm:text-xs font-extrabold uppercase tracking-wider flex items-center justify-center gap-1.5 whitespace-nowrap`}
                      >
                        <Sparkles size={14} className="shrink-0" />
                        <span className="truncate">Back to Arena</span>
                      </button>
                    </div>
                  );
                })()}
              </div>
            );
          })()
        )}
        </div>
      </div>
    </div>,
    document.body
      )}
    </>
  );
}
