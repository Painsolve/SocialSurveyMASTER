import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  SkipForward,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import type { ArenaReplayRecord, TileBlitzMove } from '../../types';
import {
  TILE_BLITZ_ENGINE_VERSION,
  TileBlitzEngine,
  normalizeTileBlitzRules,
} from '../../../shared/tileBlitzEngine';
import { getTileTheme, renderTileShape } from '../Sections/tileVisuals';
import InfoHint from './InfoHint';

interface AdminReplayViewerModalProps {
  replay: ArenaReplayRecord | null;
  currencySymbol: string;
  governanceMinInputIntervalMs: number;
  canManageArena: boolean;
  busy?: boolean;
  reviewNote: string;
  onChangeReviewNote: (note: string) => void;
  onReviewDecision: (replayId: string, decision: 'approve' | 'void') => Promise<void>;
  onClose: () => void;
}

interface ReplayFrame {
  step: number;
  preBoard: number[][];
  displayBoard: number[][];
  postBoard: number[][];
  score: number;
  multiplier: number;
  peakMultiplier: number;
  validMoves: number;
  totalClearedTiles: number;
  reshufflesCount: number;
  move: TileBlitzMove | null;
  intervalMs: number | null;
  isSpeedFlag: boolean;
  pointsEarned: number;
  valid: boolean;
  reason?: string;
  clearedSet: Set<string>;
  sourceTheme?: { name: string; bg: string };
  targetTheme?: { name: string; bg: string };
}

const PLAYBACK_SPEEDS = [0.5, 1, 2, 4, 8] as const;

export default function AdminReplayViewerModal({
  replay,
  currencySymbol,
  governanceMinInputIntervalMs,
  canManageArena,
  busy = false,
  reviewNote,
  onChangeReviewNote,
  onReviewDecision,
  onClose,
}: AdminReplayViewerModalProps) {
  const [stepIdx, setStepIdx] = useState<number>(0);
  const [phase, setPhase] = useState<'move' | 'result'>('move');
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [speed, setSpeed] = useState<number>(1);

  const parsedReplay = useMemo(() => {
    if (!replay) return null;
    if (replay.engineType && replay.engineType !== 'tile_blitz') {
      return { unsupported: true as const, frames: [] as ReplayFrame[], flaggedSteps: [] as number[], rules: null };
    }
    if (!replay.deterministicSeed) {
      return { unsupported: true as const, frames: [] as ReplayFrame[], flaggedSteps: [] as number[], rules: null };
    }

    const rules = normalizeTileBlitzRules(
      (replay.rules ?? {}) as unknown as Record<string, unknown>,
      undefined,
      governanceMinInputIntervalMs
    );
    const engineVersion = replay.engineVersion || TILE_BLITZ_ENGINE_VERSION;
    const engine = new TileBlitzEngine(replay.deterministicSeed, engineVersion, rules);

    const initBoard = engine.getBoardSnapshot();
    const frames: ReplayFrame[] = [
      {
        step: 0,
        preBoard: initBoard,
        displayBoard: initBoard,
        postBoard: initBoard,
        score: 0,
        multiplier: 1.0,
        peakMultiplier: 1.0,
        validMoves: 0,
        totalClearedTiles: 0,
        reshufflesCount: 0,
        move: null,
        intervalMs: null,
        isSpeedFlag: false,
        pointsEarned: 0,
        valid: true,
        clearedSet: new Set<string>(),
      },
    ];

    const flaggedSteps: number[] = [];
    let prevElapsed = 0;

    for (let i = 0; i < replay.inputLog.length; i++) {
      const raw = replay.inputLog[i] as Record<string, unknown>;
      const type = raw.type === 'tap' ? 'tap' : 'swap';
      const elapsedMs = Math.max(0, Math.trunc(Number(raw.elapsedMs ?? 0)));
      const move: TileBlitzMove = {
        type,
        r1: Math.trunc(Number(raw.r1 ?? 0)),
        c1: Math.trunc(Number(raw.c1 ?? 0)),
        ...(type === 'swap'
          ? {
              r2: Math.trunc(Number(raw.r2 ?? 0)),
              c2: Math.trunc(Number(raw.c2 ?? 0)),
            }
          : {}),
        elapsedMs,
      };

      const intervalMs = i === 0 ? elapsedMs : elapsedMs - prevElapsed;
      const isSpeedFlag = i > 0 && intervalMs < governanceMinInputIntervalMs;
      prevElapsed = elapsedMs;

      const preBoard = engine.getBoardSnapshot();
      const displayBoard = preBoard.map((row) => [...row]);

      let sourceTheme: { name: string; bg: string } | undefined;
      let targetTheme: { name: string; bg: string } | undefined;

      if (displayBoard[move.r1]?.[move.c1] !== undefined) {
        sourceTheme = getTileTheme(displayBoard[move.r1][move.c1]);
      }

      if (move.type === 'swap' && move.r2 !== undefined && move.c2 !== undefined) {
        if (displayBoard[move.r2]?.[move.c2] !== undefined) {
          targetTheme = getTileTheme(displayBoard[move.r2][move.c2]);
        }
        // Tentatively execute the swap visually on displayBoard so matched run is directly visible
        const a = displayBoard[move.r1][move.c1];
        const b = displayBoard[move.r2][move.c2];
        displayBoard[move.r1][move.c1] = b;
        displayBoard[move.r2][move.c2] = a;
      }

      const res = engine.applyMove(move);
      const postBoard = engine.getBoardSnapshot();
      const stats = engine.getStats();

      const clearedSet = new Set<string>();
      for (const cs of res.cascadeSteps) {
        for (const pt of cs.cleared) {
          clearedSet.add(`${pt.r},${pt.c}`);
        }
      }

      if (isSpeedFlag || !res.valid) {
        flaggedSteps.push(i + 1);
      }

      frames.push({
        step: i + 1,
        preBoard,
        displayBoard,
        postBoard,
        score: engine.getScore(),
        multiplier: engine.getCurrentMultiplier(),
        peakMultiplier: engine.getPeakMultiplier(),
        validMoves: stats.validMoves,
        totalClearedTiles: stats.totalClearedTiles,
        reshufflesCount: stats.reshufflesCount,
        move,
        intervalMs,
        isSpeedFlag,
        pointsEarned: res.pointsEarned,
        valid: res.valid,
        reason: res.reason,
        clearedSet,
        sourceTheme,
        targetTheme,
      });
    }

    return {
      unsupported: false as const,
      frames,
      flaggedSteps,
      rules,
    };
  }, [replay, governanceMinInputIntervalMs]);

  useEffect(() => {
    setStepIdx(0);
    setPhase('move');
    setIsPlaying(false);
    setSpeed(1);
  }, [replay?.id]);

  useEffect(() => {
    if (!isPlaying || !parsedReplay || parsedReplay.unsupported) return;
    if (stepIdx >= parsedReplay.frames.length - 1) {
      setIsPlaying(false);
      return;
    }

    const nextFrame = parsedReplay.frames[stepIdx + 1];
    const baseDelay =
      nextFrame?.intervalMs !== null && nextFrame?.intervalMs !== undefined
        ? Math.max(90, Math.min(800, nextFrame.intervalMs))
        : 350;
    const delayMs = Math.max(50, Math.round(baseDelay / speed));

    setPhase('move');
    const midTimer = window.setTimeout(() => {
      setPhase('result');
    }, Math.round(delayMs * 0.45));

    const endTimer = window.setTimeout(() => {
      setStepIdx((cur) => Math.min(parsedReplay.frames.length - 1, cur + 1));
    }, delayMs);

    return () => {
      window.clearTimeout(midTimer);
      window.clearTimeout(endTimer);
    };
  }, [isPlaying, stepIdx, speed, parsedReplay]);

  if (typeof document === 'undefined' || !replay || !parsedReplay) return null;

  const frames = parsedReplay.frames;
  const activeFrame = frames[Math.min(stepIdx, Math.max(0, frames.length - 1))] ?? null;
  const n = parsedReplay.rules?.gridSize ?? 8;
  const denseGrid = n >= 20;
  const ultraDense = n >= 26;

  const jumpToNextFlag = () => {
    if (parsedReplay.flaggedSteps.length === 0) return;
    setIsPlaying(false);
    const nextFlag = parsedReplay.flaggedSteps.find((s) => s > stepIdx) ?? parsedReplay.flaggedSteps[0];
    setStepIdx(nextFlag);
  };

  return (
    <>
      {createPortal(
        <div className="fixed inset-0 z-[4750] h-[100dvh] w-screen bg-[#05010a]/92 backdrop-blur-xl flex items-center justify-center p-3 sm:p-5">
          <div className="w-full max-w-6xl max-h-[94dvh] flex flex-col rounded-[24px] bg-[#0d0517] border border-[#00d4ff]/40 shadow-2xl overflow-hidden">
            {/* Header */}
            <div className="shrink-0 px-5 py-3.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-3 bg-[#110820]">
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <Eye size={16} className="text-[#00d4ff]" />
                  <h3 className="text-sm sm:text-base font-extrabold uppercase tracking-wider text-white">
                    Visual Session Replay Audit
                  </h3>
                  <span className="px-2 py-0.5 rounded border border-white/15 bg-white/5 text-[0.6rem] font-mono text-[#00d4ff]">
                    {replay.username || replay.userId}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded border text-[0.6rem] font-extrabold uppercase ${
                      replay.reviewStatus === 'held_for_staff'
                        ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                        : replay.reviewStatus === 'staff_voided'
                          ? 'bg-red-500/20 border-red-500/40 text-red-300'
                          : 'bg-[#00ff88]/15 border-[#00ff88]/35 text-[#00ff88]'
                    }`}
                  >
                    {replay.reviewStatus.replace(/_/g, ' ')}
                  </span>
                </div>
                <p className="text-[0.68rem] text-gray-400 truncate">
                  {replay.gameTitle || 'Tile Blitz'} · {replay.tournamentTitle} · Seed{' '}
                  <span className="font-mono text-gray-300">{replay.deterministicSeed?.slice(0, 12) || 'N/A'}</span> ·{' '}
                  {parsedReplay.rules
                    ? `${parsedReplay.rules.gridSize}×${parsedReplay.rules.gridSize} (${parsedReplay.rules.controlMode === 'tap' ? 'Tap' : 'Swipe'})`
                    : 'Unsupported Engine'}
                </p>
              </div>

              <button
                type="button"
                onClick={onClose}
                className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 hover:text-white"
                aria-label="Close visual replay viewer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5">
              {parsedReplay.unsupported || !activeFrame ? (
                <div className="py-12 text-center space-y-2 text-xs text-amber-300">
                  <AlertTriangle size={28} className="mx-auto" />
                  <p>
                    Deterministic visual reconstruction is not available for this replay record (missing seed or non-Tile Blitz engine).
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                  {/* Left: Reconstructed Board + Transport Controls */}
                  <div className="lg:col-span-7 space-y-3">
                    {/* Verification Comparison Strip */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      <div className="bg-black/45 border border-white/10 rounded-xl p-2.5">
                        <span className="text-[0.58rem] uppercase text-gray-400 block">Frame Score</span>
                        <span className="text-base font-mono font-extrabold text-[#00ff88] tabular-nums">
                          {activeFrame.score.toLocaleString()}
                        </span>
                      </div>
                      <div className="bg-black/45 border border-white/10 rounded-xl p-2.5">
                        <span className="text-[0.58rem] uppercase text-gray-400 flex items-center gap-1">
                          <span>Final Client / Server</span>
                          <InfoHint
                            label="Client vs Server Score info"
                            text="Compares the score reported by the player's browser against the authoritative score recalculated by deterministic server replay from the room seed and input log. Mismatches highlight red."
                          />
                        </span>
                        <span
                          className={`text-sm font-mono font-extrabold tabular-nums ${
                            replay.scoreMismatch ? 'text-red-400' : 'text-white'
                          }`}
                        >
                          {replay.clientReportedScore.toLocaleString()} / {replay.serverReplayedScore.toLocaleString()}
                        </span>
                      </div>
                      <div className="bg-black/45 border border-white/10 rounded-xl p-2.5">
                        <span className="text-[0.58rem] uppercase text-gray-400 block">Multiplier</span>
                        <span className="text-base font-mono font-extrabold text-[#eb008b] tabular-nums">
                          {activeFrame.multiplier.toFixed(2)}x
                        </span>
                      </div>
                      <div className="bg-black/45 border border-white/10 rounded-xl p-2.5">
                        <span className="text-[0.58rem] uppercase text-gray-400 flex items-center gap-1">
                          <span>Min Input / Floor</span>
                          <InfoHint
                            label="Min Input vs Floor info"
                            text="Fastest consecutive input gap (ms) recorded in this run vs the platform's configured human reaction floor. Gaps below the floor flag potential bots or macro scripts."
                          />
                        </span>
                        <span
                          className={`text-sm font-mono font-extrabold tabular-nums ${
                            replay.minInputIntervalMs < governanceMinInputIntervalMs
                              ? 'text-red-400'
                              : 'text-[#00d4ff]'
                          }`}
                        >
                          {replay.minInputIntervalMs}ms / {governanceMinInputIntervalMs}ms
                        </span>
                      </div>
                    </div>

                    {/* Board Frame Viewport */}
                    <div className="relative mx-auto w-full max-w-[min(56dvh,470px)] rounded-2xl bg-[#07020e] border border-[#00d4ff]/30 p-2 select-none space-y-2">
                      {/* Move Details & Phase Toggle Bar */}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-1.5">
                        <div className="min-w-0">
                          {activeFrame.move ? (
                            <div className="flex items-center gap-1.5 flex-wrap text-[0.65rem] font-mono">
                              <span className="text-[#00d4ff] font-extrabold">Move #{activeFrame.step}:</span>
                              {activeFrame.move.type === 'swap' ? (
                                <span className="text-white">
                                  Swapped{' '}
                                  <span className="font-bold text-gray-200">
                                    {activeFrame.sourceTheme?.name || 'Tile'} ({activeFrame.move.r1},{activeFrame.move.c1})
                                  </span>{' '}
                                  ↔{' '}
                                  <span className="font-bold text-gray-200">
                                    {activeFrame.targetTheme?.name || 'Tile'} ({activeFrame.move.r2},{activeFrame.move.c2})
                                  </span>
                                </span>
                              ) : (
                                <span className="text-white">
                                  Tapped{' '}
                                  <span className="font-bold text-gray-200">
                                    {activeFrame.sourceTheme?.name || 'Tile'} ({activeFrame.move.r1},{activeFrame.move.c1})
                                  </span>
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-[0.65rem] font-mono text-gray-400">Step 0: Initial Seed Board</span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          {activeFrame.move && (
                            <span
                              className={`px-1.5 py-0.5 rounded text-[0.6rem] font-bold ${
                                activeFrame.isSpeedFlag
                                  ? 'bg-red-500/25 border border-red-400/50 text-red-200'
                                  : !activeFrame.valid
                                    ? 'bg-amber-500/20 border border-amber-400/40 text-amber-200'
                                    : 'bg-[#00ff88]/20 border border-[#00ff88]/40 text-[#00ff88]'
                              }`}
                            >
                              {activeFrame.valid ? `+${activeFrame.pointsEarned} pts` : `Invalid (${activeFrame.reason})`}
                              {activeFrame.intervalMs !== null ? ` · Δ ${activeFrame.intervalMs}ms` : ''}
                            </span>
                          )}

                          {activeFrame.step > 0 && (
                            <div className="flex items-center gap-1">
                              <div className="flex items-center rounded-lg bg-black/60 p-0.5 border border-white/10 text-[0.6rem]">
                                <button
                                  type="button"
                                  onClick={() => setPhase('move')}
                                  className={`px-2 py-0.5 rounded font-bold transition-colors ${
                                    phase === 'move' ? 'bg-[#00d4ff] text-black shadow' : 'text-gray-400 hover:text-white'
                                  }`}
                                >
                                  1. Action
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPhase('result')}
                                  className={`px-2 py-0.5 rounded font-bold transition-colors ${
                                    phase === 'result' ? 'bg-[#00d4ff] text-black shadow' : 'text-gray-400 hover:text-white'
                                  }`}
                                >
                                  2. Refill
                                </button>
                              </div>
                              <InfoHint
                                label="Board Phase Toggle info"
                                text="1. Action highlights the player's tapped/swapped tile(s) (A/B) and all tiles cleared before gravity. 2. Refill shows the settled board after gravity and deterministic new tiles drop in."
                              />
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Interactive Square Tile Grid */}
                      <div
                        className="w-full aspect-square grid"
                        style={{
                          gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))`,
                          gridTemplateRows: `repeat(${n}, minmax(0, 1fr))`,
                          gap: ultraDense ? '1px' : denseGrid ? '2px' : '4px',
                        }}
                      >
                        {(phase === 'move' ? activeFrame.displayBoard : activeFrame.postBoard).map((row, r) =>
                          row.map((colorIdx, c) => {
                            const theme = getTileTheme(colorIdx);
                            const key = `${r},${c}`;
                            const isSource = activeFrame.move?.r1 === r && activeFrame.move?.c1 === c;
                            const isTarget = activeFrame.move?.r2 === r && activeFrame.move?.c2 === c;
                            const isClearedPos = activeFrame.clearedSet.has(key);
                            const isActionPhase = phase === 'move';

                            return (
                              <div
                                key={key}
                                className={`relative w-full h-full flex items-center justify-center ${
                                  ultraDense ? 'rounded-[2px]' : denseGrid ? 'rounded-[4px]' : 'rounded-lg'
                                } ${
                                  isActionPhase && (isSource || isTarget)
                                    ? 'ring-2 ring-white z-20 scale-[0.96] shadow-lg'
                                    : ''
                                } ${
                                  isActionPhase && isClearedPos
                                    ? activeFrame.valid
                                      ? 'ring-2 ring-[#00ff88] brightness-125 z-10 shadow-[0_0_12px_rgba(0,255,136,0.5)]'
                                      : 'ring-2 ring-red-400 z-10'
                                    : ''
                                }`}
                                style={{
                                  backgroundColor: theme.bg,
                                  border: ultraDense ? `1px solid ${theme.border}` : `1.5px solid ${theme.border}`,
                                  boxShadow:
                                    isActionPhase && (isSource || isTarget)
                                      ? `0 0 16px ${theme.glow}`
                                      : undefined,
                                }}
                              >
                                <svg
                                  viewBox="0 0 24 24"
                                  className={ultraDense ? 'w-[78%] h-[78%]' : denseGrid ? 'w-[70%] h-[70%]' : 'w-[58%] h-[58%]'}
                                >
                                  {renderTileShape(theme.shape)}
                                </svg>
                                {isActionPhase && isSource && (
                                  <span className="absolute -top-1 -left-1 px-1 rounded bg-black/80 text-[0.5rem] font-mono font-bold text-white leading-none py-0.5 border border-white/30">
                                    A
                                  </span>
                                )}
                                {isActionPhase && isTarget && (
                                  <span className="absolute -top-1 -right-1 px-1 rounded bg-black/80 text-[0.5rem] font-mono font-bold text-[#00d4ff] leading-none py-0.5 border border-[#00d4ff]/40">
                                    B
                                  </span>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>

                    {/* Timeline Scrubber & Transport Controls */}
                    <div className="bg-black/45 border border-white/10 rounded-2xl p-3 space-y-2.5">
                      <div className="flex items-center gap-3">
                        <span className="text-[0.68rem] font-mono text-gray-300 tabular-nums whitespace-nowrap">
                          Step {stepIdx} / {Math.max(0, frames.length - 1)}
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(0, frames.length - 1)}
                          value={stepIdx}
                          onChange={(e) => {
                            setIsPlaying(false);
                            setStepIdx(Number(e.target.value));
                          }}
                          className="flex-1 accent-[#00d4ff]"
                        />
                        <span className="text-[0.68rem] font-mono text-[#00d4ff] tabular-nums whitespace-nowrap">
                          {activeFrame.move ? `${(activeFrame.move.elapsedMs / 1000).toFixed(2)}s` : '0.00s'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setIsPlaying(false);
                              setStepIdx(0);
                            }}
                            className="p-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-gray-200"
                            title="Reset to start board"
                          >
                            <RotateCcw size={13} />
                          </button>
                          <button
                            type="button"
                            disabled={stepIdx <= 0}
                            onClick={() => {
                              setIsPlaying(false);
                              setStepIdx((s) => Math.max(0, s - 1));
                            }}
                            className="p-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-gray-200 disabled:opacity-35"
                            title="Previous move"
                          >
                            <ChevronLeft size={14} />
                          </button>
                          <button
                            type="button"
                            disabled={frames.length <= 1}
                            onClick={() => {
                              if (stepIdx >= frames.length - 1) setStepIdx(0);
                              setIsPlaying((p) => !p);
                            }}
                            className="px-3.5 py-2 rounded-lg bg-[#00d4ff] text-black text-xs font-extrabold uppercase flex items-center gap-1.5 disabled:opacity-40"
                          >
                            {isPlaying ? <Pause size={13} /> : <Play size={13} />}
                            {isPlaying ? 'Pause' : 'Play'}
                          </button>
                          <button
                            type="button"
                            disabled={stepIdx >= frames.length - 1}
                            onClick={() => {
                              setIsPlaying(false);
                              setStepIdx((s) => Math.min(frames.length - 1, s + 1));
                            }}
                            className="p-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-gray-200 disabled:opacity-35"
                            title="Next move"
                          >
                            <ChevronRight size={14} />
                          </button>
                          <button
                            type="button"
                            disabled={frames.length <= 1}
                            onClick={() => {
                              setIsPlaying(false);
                              setStepIdx(frames.length - 1);
                            }}
                            className="p-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-gray-200 disabled:opacity-35"
                            title="Jump to final board"
                          >
                            <SkipForward size={13} />
                          </button>
                        </div>

                        <div className="flex items-center gap-1">
                          {PLAYBACK_SPEEDS.map((spd) => (
                            <button
                              key={spd}
                              type="button"
                              onClick={() => setSpeed(spd)}
                              className={`px-2 py-1 rounded text-[0.65rem] font-mono font-bold border ${
                                speed === spd
                                  ? 'bg-[#eb008b] border-[#eb008b] text-white'
                                  : 'bg-white/5 border-white/10 text-gray-300 hover:text-white'
                              }`}
                            >
                              {spd}x
                            </button>
                          ))}
                          {parsedReplay.flaggedSteps.length > 0 && (
                            <button
                              type="button"
                              onClick={jumpToNextFlag}
                              className="ml-1 px-2.5 py-1 rounded bg-red-500/20 border border-red-500/40 text-red-200 text-[0.65rem] font-bold uppercase flex items-center gap-1"
                            >
                              <Zap size={11} /> Next Flagged ({parsedReplay.flaggedSteps.length})
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Right: Anti-Cheat Flags, Clickable Move Log & Staff Review */}
                  <div className="lg:col-span-5 space-y-3 text-xs">
                    {/* Flags & Telemetry Box */}
                    <div className="bg-black/45 border border-white/10 rounded-2xl p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[0.65rem] font-extrabold uppercase text-[#00d4ff] flex items-center gap-1.5">
                          <ShieldAlert size={13} />
                          <span>Anti-Cheat Signals</span>
                          <InfoHint
                            label="Anti-Cheat Signals info"
                            text="Flags generated during server replay verification (e.g., score mismatch, sub-threshold input intervals, or invalid board moves). Reshuffles shows automatic deadlock board resets."
                          />
                        </span>
                        <span className="text-[0.65rem] font-mono text-gray-400">
                          Entry: {currencySymbol}
                          {(replay.entryFeeP ?? 0).toLocaleString()}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {replay.antiCheatFlags.length === 0 ? (
                          <span className="px-2 py-0.5 rounded bg-[#00ff88]/15 border border-[#00ff88]/30 text-[#00ff88] text-[0.65rem] font-bold">
                            No Anomaly Flags
                          </span>
                        ) : (
                          replay.antiCheatFlags.map((flag) => (
                            <span
                              key={flag}
                              className="px-2 py-0.5 rounded bg-red-500/20 border border-red-500/40 text-red-200 text-[0.65rem] font-mono font-bold"
                            >
                              {flag}
                            </span>
                          ))
                        )}
                      </div>
                      <div className="text-[0.68rem] text-gray-400 font-mono tabular-nums">
                        Cleared: {activeFrame.totalClearedTiles} tiles · Valid Moves: {activeFrame.validMoves}/
                        {replay.inputLog.length} · Reshuffles: {activeFrame.reshufflesCount}
                      </div>
                    </div>

                    {/* Clickable Input Log */}
                    <div className="bg-black/45 border border-white/10 rounded-2xl overflow-hidden">
                      <div className="px-3.5 py-2 border-b border-white/10 flex items-center justify-between">
                        <span className="text-[0.65rem] font-extrabold uppercase text-gray-300 flex items-center gap-1">
                          <span>Move Input Log ({replay.inputLog.length} inputs)</span>
                          <InfoHint
                            label="Move Input Log info"
                            text="Chronological log of every recorded move, elapsed time, and +Δms gap since the prior input. Red rows indicate inputs faster than the human reaction floor."
                          />
                        </span>
                        <span className="text-[0.6rem] text-gray-500">Click any row to inspect frame</span>
                      </div>
                      <div className="max-h-[300px] overflow-y-auto divide-y divide-white/5">
                        {frames.slice(1).map((f) => {
                          const selected = f.step === stepIdx;
                          return (
                            <button
                              key={f.step}
                              type="button"
                              onClick={() => {
                                setIsPlaying(false);
                                setStepIdx(f.step);
                              }}
                              className={`w-full text-left px-3.5 py-2 flex items-center justify-between gap-2 text-[0.68rem] font-mono transition-colors ${
                                selected
                                  ? 'bg-[#00d4ff]/15 text-white'
                                  : f.isSpeedFlag
                                    ? 'bg-red-500/10 text-red-200 hover:bg-red-500/20'
                                    : 'text-gray-300 hover:bg-white/[0.04]'
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-gray-500 w-7 shrink-0">#{f.step}</span>
                                <span className="text-gray-400 w-12 shrink-0">
                                  {((f.move?.elapsedMs ?? 0) / 1000).toFixed(2)}s
                                </span>
                                <span className="truncate">
                                  {f.move?.type === 'swap'
                                    ? `(${f.move.r1},${f.move.c1})↔(${f.move.r2},${f.move.c2})`
                                    : `Tap(${f.move?.r1},${f.move?.c1})`}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                {f.intervalMs !== null && (
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[0.58rem] ${
                                      f.isSpeedFlag
                                        ? 'bg-red-500/30 text-red-200 font-extrabold'
                                        : 'bg-white/5 text-gray-400'
                                    }`}
                                  >
                                    +{f.intervalMs}ms
                                  </span>
                                )}
                                <span className={f.valid ? 'text-[#00ff88] font-bold' : 'text-amber-300'}>
                                  {f.valid ? `+${f.pointsEarned}` : 'Invalid'}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                        {frames.length <= 1 && (
                          <p className="p-4 text-center text-gray-500">No moves recorded in this session.</p>
                        )}
                      </div>
                    </div>

                    {/* Inline Staff Decision Panel */}
                    {canManageArena && replay.reviewStatus === 'held_for_staff' ? (
                      <div className="bg-amber-500/10 border border-amber-500/35 rounded-2xl p-3.5 space-y-2.5">
                        <span className="text-[0.65rem] font-extrabold uppercase text-amber-300 flex items-center gap-1">
                          <span>Held For Staff Verification</span>
                          <InfoHint
                            label="Staff Replay Decision info"
                            text="Approve Run clears the server-replayed score into tournament standings (and triggers auto-settlement if enabled). Void Entry disqualifies the run and forfeits any prize claim."
                          />
                        </span>
                        <input
                          value={reviewNote}
                          onChange={(e) => onChangeReviewNote(e.target.value)}
                          placeholder="Staff audit note..."
                          className="w-full bg-black/50 border border-white/15 rounded-lg px-3 py-1.5 text-xs text-white outline-none"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void onReviewDecision(replay.id, 'approve')}
                            className="flex-1 bg-[#00ff88] text-black py-2 rounded-xl text-xs font-extrabold uppercase flex items-center justify-center gap-1.5 disabled:opacity-40"
                          >
                            <CheckCircle2 size={13} /> Approve Run
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void onReviewDecision(replay.id, 'void')}
                            className="flex-1 bg-red-500 text-white py-2 rounded-xl text-xs font-extrabold uppercase flex items-center justify-center gap-1.5 disabled:opacity-40"
                          >
                            <XCircle size={13} /> Void Entry
                          </button>
                        </div>
                      </div>
                    ) : replay.reviewNote ? (
                      <div className="bg-white/5 border border-white/10 rounded-xl p-3 text-[0.68rem] text-gray-300">
                        <strong className="text-white uppercase block text-[0.6rem] mb-0.5">Staff Review Note</strong>
                        {replay.reviewNote}
                      </div>
                    ) : null}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
