import type { TileBlitzControlMode, TileBlitzMove, TileBlitzRules } from '../src/types.ts';

export const TILE_BLITZ_ENGINE_VERSION = '1.0.0';

export const DEFAULT_TILE_BLITZ_RULES: TileBlitzRules = {
  gridSize: 8,
  controlMode: 'swipe',
  minTapGroup: 2,
  durationSec: 90,
  colorCount: 6,
  baseTilePoints: 25,
  speedWindowMs: 2500,
  multiplierStep: 0.25,
  maxMultiplier: 4.0,
  cascadeChainBonus: 0.25,
  sizeBonusStep: 0.25,
  minInputIntervalMs: 45,
};

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  const n = Math.trunc(Number(raw));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function clampFloat2(raw: unknown, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.max(min, Math.min(max, n));
  return Math.round(clamped * 100) / 100;
}

export function normalizeTileBlitzRules(
  defaultRules: Record<string, unknown> | undefined | null,
  ruleOverrides?: Record<string, unknown> | null,
  governanceMinIntervalMs?: number
): TileBlitzRules {
  const merged: Record<string, unknown> = {
    ...(defaultRules ?? {}),
    ...(ruleOverrides ?? {}),
  };

  const controlMode: TileBlitzControlMode = merged.controlMode === 'tap' ? 'tap' : 'swipe';
  const gridSize = clampInt(merged.gridSize, DEFAULT_TILE_BLITZ_RULES.gridSize, 6, 32);
  const minTapGroup = clampInt(merged.minTapGroup, DEFAULT_TILE_BLITZ_RULES.minTapGroup, 2, 5);
  const durationSec = clampInt(merged.durationSec, DEFAULT_TILE_BLITZ_RULES.durationSec, 15, 600);
  const colorCount = clampInt(merged.colorCount, DEFAULT_TILE_BLITZ_RULES.colorCount, 5, 20);
  const baseTilePoints = clampInt(merged.baseTilePoints, DEFAULT_TILE_BLITZ_RULES.baseTilePoints, 1, 1000);
  const speedWindowMs = clampInt(merged.speedWindowMs, DEFAULT_TILE_BLITZ_RULES.speedWindowMs, 500, 15000);
  const multiplierStep = clampFloat2(merged.multiplierStep, DEFAULT_TILE_BLITZ_RULES.multiplierStep, 0.05, 2.0);
  const maxMultiplier = clampFloat2(merged.maxMultiplier, DEFAULT_TILE_BLITZ_RULES.maxMultiplier, 1.0, 10.0);
  const cascadeChainBonus = clampFloat2(
    merged.cascadeChainBonus,
    DEFAULT_TILE_BLITZ_RULES.cascadeChainBonus,
    0,
    2.0
  );
  const sizeBonusStep = clampFloat2(
    merged.sizeBonusStep,
    DEFAULT_TILE_BLITZ_RULES.sizeBonusStep,
    0,
    2.0
  );
  const baseMinInterval = clampInt(
    merged.minInputIntervalMs,
    DEFAULT_TILE_BLITZ_RULES.minInputIntervalMs,
    15,
    500
  );
  const minInputIntervalMs =
    typeof governanceMinIntervalMs === 'number' && Number.isFinite(governanceMinIntervalMs)
      ? Math.max(baseMinInterval, clampInt(governanceMinIntervalMs, baseMinInterval, 15, 500))
      : baseMinInterval;

  return {
    gridSize,
    controlMode,
    minTapGroup,
    durationSec,
    colorCount,
    baseTilePoints,
    speedWindowMs,
    multiplierStep,
    maxMultiplier,
    cascadeChainBonus,
    sizeBonusStep,
    minInputIntervalMs,
  };
}

/**
 * Deterministic 32-bit FNV-1a hash + Mulberry32 PRNG.
 * Pure JS implementation ensures 100% identical outputs on Node server and browser clients.
 */
function hashSeedToUint32(seedStr: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export class DeterministicPrng {
  private state: number;

  constructor(seedStr: string) {
    this.state = hashSeedToUint32(seedStr) || 0x9e3779b9;
  }

  nextUint32(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }

  nextInt(maxExclusive: number): number {
    if (maxExclusive <= 1) return 0;
    return this.nextUint32() % maxExclusive;
  }
}

export interface TileCoord {
  r: number;
  c: number;
}

export interface TileBlitzCascadeStep {
  chainIndex: number;
  cleared: TileCoord[];
  pointsEarned: number;
  sizeMultiplier?: number;
}

export interface TileBlitzStepResult {
  valid: boolean;
  reason?: string;
  pointsEarned: number;
  clearedCount: number;
  cascadeSteps: TileBlitzCascadeStep[];
  reshuffled: boolean;
  scoreAfter: number;
  currentMultiplier: number;
  peakMultiplier: number;
}

export interface TileBlitzSimulationSummary {
  finalScore: number;
  peakMultiplier: number;
  lastScoreChangeElapsedMs: number;
  maxChain: number;
  totalMoves: number;
  validMoves: number;
  totalClearedTiles: number;
  reshufflesCount: number;
  minObservedIntervalMs: number;
  antiCheatFlags: string[];
  board: number[][];
}

function cloneBoard(board: number[][]): number[][] {
  return board.map((row) => [...row]);
}

export function findSwipeMatchGroups(board: number[][]): TileCoord[] {
  const n = board.length;
  const matched = new Set<number>();

  // Horizontal runs >= 3
  for (let r = 0; r < n; r++) {
    let runStart = 0;
    while (runStart < n) {
      const color = board[r][runStart];
      if (color < 0) {
        runStart++;
        continue;
      }
      let runEnd = runStart + 1;
      while (runEnd < n && board[r][runEnd] === color) {
        runEnd++;
      }
      if (runEnd - runStart >= 3) {
        for (let c = runStart; c < runEnd; c++) {
          matched.add(r * n + c);
        }
      }
      runStart = runEnd;
    }
  }

  // Vertical runs >= 3
  for (let c = 0; c < n; c++) {
    let runStart = 0;
    while (runStart < n) {
      const color = board[runStart][c];
      if (color < 0) {
        runStart++;
        continue;
      }
      let runEnd = runStart + 1;
      while (runEnd < n && board[runEnd][c] === color) {
        runEnd++;
      }
      if (runEnd - runStart >= 3) {
        for (let r = runStart; r < runEnd; r++) {
          matched.add(r * n + c);
        }
      }
      runStart = runEnd;
    }
  }

  const out: TileCoord[] = [];
  matched.forEach((idx) => {
    out.push({ r: Math.floor(idx / n), c: idx % n });
  });
  return out;
}

export function findTapCluster(board: number[][], startR: number, startC: number): TileCoord[] {
  const n = board.length;
  if (startR < 0 || startR >= n || startC < 0 || startC >= n) return [];
  const targetColor = board[startR][startC];
  if (targetColor < 0) return [];

  const visited = new Uint8Array(n * n);
  const queue: TileCoord[] = [{ r: startR, c: startC }];
  visited[startR * n + startC] = 1;
  const cluster: TileCoord[] = [];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    cluster.push(cur);
    const dirs = [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ];
    for (let i = 0; i < 4; i++) {
      const nr = cur.r + dirs[i][0];
      const nc = cur.c + dirs[i][1];
      if (nr >= 0 && nr < n && nc >= 0 && nc < n) {
        const idx = nr * n + nc;
        if (!visited[idx] && board[nr][nc] === targetColor) {
          visited[idx] = 1;
          queue.push({ r: nr, c: nc });
        }
      }
    }
  }

  return cluster;
}

function createsSwipeMatchAt(board: number[][], r: number, c: number, color: number): boolean {
  const n = board.length;
  // Horizontal check around (r,c)
  let hCount = 1;
  for (let dc = c - 1; dc >= 0 && board[r][dc] === color; dc--) hCount++;
  for (let dc = c + 1; dc < n && board[r][dc] === color; dc++) hCount++;
  if (hCount >= 3) return true;

  // Vertical check around (r,c)
  let vCount = 1;
  for (let dr = r - 1; dr >= 0 && board[dr][c] === color; dr--) vCount++;
  for (let dr = r + 1; dr < n && board[dr][c] === color; dr++) vCount++;
  return vCount >= 3;
}

export function findFirstValidSwipeMove(board: number[][]): { r1: number; c1: number; r2: number; c2: number } | null {
  const n = board.length;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      // Try right
      if (c + 1 < n && board[r][c] !== board[r][c + 1]) {
        const a = board[r][c];
        const b = board[r][c + 1];
        board[r][c] = b;
        board[r][c + 1] = a;
        const ok = createsSwipeMatchAt(board, r, c, b) || createsSwipeMatchAt(board, r, c + 1, a);
        board[r][c] = a;
        board[r][c + 1] = b;
        if (ok) return { r1: r, c1: c, r2: r, c2: c + 1 };
      }
      // Try down
      if (r + 1 < n && board[r][c] !== board[r + 1][c]) {
        const a = board[r][c];
        const b = board[r + 1][c];
        board[r][c] = b;
        board[r + 1][c] = a;
        const ok = createsSwipeMatchAt(board, r, c, b) || createsSwipeMatchAt(board, r + 1, c, a);
        board[r][c] = a;
        board[r + 1][c] = b;
        if (ok) return { r1: r, c1: c, r2: r + 1, c2: c };
      }
    }
  }
  return null;
}

export function findFirstValidTapMove(board: number[][], minTapGroup: number): TileCoord | null {
  const n = board.length;
  const visited = new Uint8Array(n * n);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const idx = r * n + c;
      if (visited[idx]) continue;
      const color = board[r][c];
      if (color < 0) continue;

      const queue: TileCoord[] = [{ r, c }];
      visited[idx] = 1;
      let count = 0;
      while (queue.length > 0) {
        const cur = queue.shift()!;
        count++;
        const dirs = [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
        ];
        for (let i = 0; i < 4; i++) {
          const nr = cur.r + dirs[i][0];
          const nc = cur.c + dirs[i][1];
          if (nr >= 0 && nr < n && nc >= 0 && nc < n) {
            const nIdx = nr * n + nc;
            if (!visited[nIdx] && board[nr][nc] === color) {
              visited[nIdx] = 1;
              queue.push({ r: nr, c: nc });
            }
          }
        }
      }
      if (count >= minTapGroup) return { r, c };
    }
  }
  return null;
}

export function hasLegalMove(board: number[][], rules: TileBlitzRules): boolean {
  if (rules.controlMode === 'tap') {
    return findFirstValidTapMove(board, rules.minTapGroup) !== null;
  }
  return findFirstValidSwipeMove(board) !== null;
}

/**
 * Guarantees a playable board (with >= 1 legal move and no pre-matched 3-in-a-row in swipe mode)
 * in bounded O(N^2) time even on 32x32 grids with 20 colors.
 */
function generateCleanBoard(rng: DeterministicPrng, rules: TileBlitzRules): number[][] {
  const n = rules.gridSize;
  const k = rules.colorCount;

  for (let attempt = 0; attempt < 8; attempt++) {
    const board: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        let color = rng.nextInt(k);
        if (rules.controlMode === 'swipe') {
          let guard = 0;
          while (
            guard < k &&
            ((c >= 2 && board[r][c - 1] === color && board[r][c - 2] === color) ||
              (r >= 2 && board[r - 1][c] === color && board[r - 2][c] === color))
          ) {
            color = (color + 1) % k;
            guard++;
          }
        }
        board[r][c] = color;
      }
    }

    if (hasLegalMove(board, rules)) {
      return board;
    }

    // Deterministically plant a guaranteed playable move if high colorCount caused zero matches
    if (rules.controlMode === 'tap') {
      const r0 = rng.nextInt(Math.max(1, n - 1));
      const c0 = rng.nextInt(Math.max(1, n - 1));
      const targetColor = board[r0][c0];
      for (let step = 1; step < rules.minTapGroup && c0 + step < n; step++) {
        board[r0][c0 + step] = targetColor;
      }
      if (hasLegalMove(board, rules)) return board;
    } else {
      // Plant pattern: (r, c), (r, c+1) same color `x`, and (r+1, c+2) = `x` so swapping (r,c+2)<->(r+1,c+2) yields 3-in-a-row
      for (let plantTry = 0; plantTry < 16; plantTry++) {
        const r = rng.nextInt(Math.max(1, n - 1));
        const c = rng.nextInt(Math.max(1, n - 2));
        const color = rng.nextInt(k);
        const alt = (color + 1) % k;
        board[r][c] = color;
        board[r][c + 1] = color;
        board[r][c + 2] = alt;
        board[r + 1][c + 2] = color;
        if (findSwipeMatchGroups(board).length === 0 && hasLegalMove(board, rules)) {
          return board;
        }
      }
    }
  }

  // Ultimate fallback: construct deterministic valid board directly
  const fallback: number[][] = Array.from({ length: n }, (_, r) =>
    Array.from({ length: n }, (_, c) => (r * 2 + c) % k)
  );
  if (rules.controlMode === 'tap') {
    for (let step = 0; step < Math.min(n, rules.minTapGroup); step++) {
      fallback[0][step] = 0;
    }
  } else {
    fallback[0][0] = 0;
    fallback[0][1] = 0;
    fallback[0][2] = 1;
    fallback[1][2] = 0;
    // Ensure no accidental 3-in-a-row exists around planted cells or elsewhere on fallback board
    for (let guard = 0; guard < n * n; guard++) {
      const preMatches = findSwipeMatchGroups(fallback);
      if (preMatches.length === 0) break;
      for (const m of preMatches) {
        if ((m.r === 0 && m.c <= 2) || (m.r === 1 && m.c === 2)) continue;
        fallback[m.r][m.c] = (fallback[m.r][m.c] + 1) % k;
      }
    }
  }
  return fallback;
}

export class TileBlitzEngine {
  readonly rules: TileBlitzRules;
  private rng: DeterministicPrng;
  private board: number[][];
  private score = 0;
  private currentMultBps = 100; // 1.00x = 100 bps
  private peakMultBps = 100;
  private lastValidMoveElapsedMs: number | null = null;
  private lastScoreChangeElapsedMs = 0;
  private maxChain = 0;
  private totalMoves = 0;
  private validMoves = 0;
  private totalClearedTiles = 0;
  private reshufflesCount = 0;

  constructor(deterministicSeed: string, engineVersion: string, rules: TileBlitzRules) {
    this.rules = rules;
    this.rng = new DeterministicPrng(`${deterministicSeed}:tile_blitz:${engineVersion}`);
    this.board = generateCleanBoard(this.rng, this.rules);
  }

  getBoardSnapshot(): number[][] {
    return cloneBoard(this.board);
  }

  getScore(): number {
    return this.score;
  }

  getCurrentMultiplier(): number {
    return Math.round(this.currentMultBps) / 100;
  }

  getPeakMultiplier(): number {
    return Math.round(this.peakMultBps) / 100;
  }

  getLastScoreChangeElapsedMs(): number {
    return this.lastScoreChangeElapsedMs;
  }

  getLastValidMoveElapsedMs(): number | null {
    return this.lastValidMoveElapsedMs;
  }

  getStats() {
    return {
      score: this.score,
      currentMultiplier: this.getCurrentMultiplier(),
      peakMultiplier: this.getPeakMultiplier(),
      lastScoreChangeElapsedMs: this.lastScoreChangeElapsedMs,
      maxChain: this.maxChain,
      totalMoves: this.totalMoves,
      validMoves: this.validMoves,
      totalClearedTiles: this.totalClearedTiles,
      reshufflesCount: this.reshufflesCount,
    };
  }

  private applyGravityAndRefill(cleared: TileCoord[]): void {
    const n = this.rules.gridSize;
    const colsAffected = new Set<number>();
    for (const cell of cleared) {
      this.board[cell.r][cell.c] = -1;
      colsAffected.add(cell.c);
    }

    colsAffected.forEach((c) => {
      let writeR = n - 1;
      for (let readR = n - 1; readR >= 0; readR--) {
        if (this.board[readR][c] >= 0) {
          this.board[writeR][c] = this.board[readR][c];
          writeR--;
        }
      }
      while (writeR >= 0) {
        this.board[writeR][c] = this.rng.nextInt(this.rules.colorCount);
        writeR--;
      }
    });
  }

  private computeNextMultiplierBps(elapsedMs: number): number {
    const maxBps = Math.round(this.rules.maxMultiplier * 100);
    const stepBps = Math.round(this.rules.multiplierStep * 100);
    if (this.lastValidMoveElapsedMs === null) {
      return 100;
    }
    const delta = elapsedMs - this.lastValidMoveElapsedMs;
    if (delta >= 0 && delta <= this.rules.speedWindowMs) {
      return Math.min(maxBps, this.currentMultBps + stepBps);
    }
    return 100;
  }

  /**
   * Effective multiplier displayed if the next valid clear happens at elapsedMs.
   */
  previewLiveMultiplierAt(elapsedMs: number): number {
    if (this.lastValidMoveElapsedMs === null) return 1.0;
    if (elapsedMs - this.lastValidMoveElapsedMs > this.rules.speedWindowMs) return 1.0;
    return this.getCurrentMultiplier();
  }

  applyMove(move: TileBlitzMove): TileBlitzStepResult {
    this.totalMoves++;
    const n = this.rules.gridSize;
    const elapsedMs = Math.max(0, Math.trunc(move.elapsedMs));
    const durationLimitMs = this.rules.durationSec * 1000 + 250; // slight frame tolerance for clock expiration, checked strictly in replay

    if (elapsedMs > durationLimitMs) {
      return {
        valid: false,
        reason: 'TIME_EXPIRED',
        pointsEarned: 0,
        clearedCount: 0,
        cascadeSteps: [],
        reshuffled: false,
        scoreAfter: this.score,
        currentMultiplier: this.getCurrentMultiplier(),
        peakMultiplier: this.getPeakMultiplier(),
      };
    }

    if (this.rules.controlMode === 'tap') {
      if (move.type !== 'tap' || move.r1 < 0 || move.r1 >= n || move.c1 < 0 || move.c1 >= n) {
        return {
          valid: false,
          reason: 'INVALID_TAP',
          pointsEarned: 0,
          clearedCount: 0,
          cascadeSteps: [],
          reshuffled: false,
          scoreAfter: this.score,
          currentMultiplier: this.getCurrentMultiplier(),
          peakMultiplier: this.getPeakMultiplier(),
        };
      }

      const cluster = findTapCluster(this.board, move.r1, move.c1);
      if (cluster.length < this.rules.minTapGroup) {
        return {
          valid: false,
          reason: 'GROUP_TOO_SMALL',
          pointsEarned: 0,
          clearedCount: 0,
          cascadeSteps: [],
          reshuffled: false,
          scoreAfter: this.score,
          currentMultiplier: this.getCurrentMultiplier(),
          peakMultiplier: this.getPeakMultiplier(),
        };
      }

      this.currentMultBps = this.computeNextMultiplierBps(elapsedMs);
      if (this.currentMultBps > this.peakMultBps) {
        this.peakMultBps = this.currentMultBps;
      }
      this.lastValidMoveElapsedMs = elapsedMs;
      this.validMoves++;

      const sizeBonusFactor =
        Math.round((1 + Math.max(0, cluster.length - this.rules.minTapGroup) * this.rules.sizeBonusStep) * 100) / 100;
      const multRatio = this.currentMultBps / 100;
      const pointsEarned = Math.max(1, Math.round(cluster.length * this.rules.baseTilePoints * multRatio * sizeBonusFactor));

      this.score += pointsEarned;
      this.lastScoreChangeElapsedMs = elapsedMs;
      this.totalClearedTiles += cluster.length;
      if (cluster.length > this.maxChain) {
        this.maxChain = cluster.length;
      }

      this.applyGravityAndRefill(cluster);
      let reshuffled = false;
      if (!hasLegalMove(this.board, this.rules)) {
        this.board = generateCleanBoard(this.rng, this.rules);
        this.reshufflesCount++;
        reshuffled = true;
      }

      return {
        valid: true,
        pointsEarned,
        clearedCount: cluster.length,
        cascadeSteps: [{ chainIndex: 0, cleared: cluster, pointsEarned, sizeMultiplier: sizeBonusFactor }],
        reshuffled,
        scoreAfter: this.score,
        currentMultiplier: this.getCurrentMultiplier(),
        peakMultiplier: this.getPeakMultiplier(),
      };
    }

    // Swipe / swap mode
    if (
      move.type !== 'swap' ||
      move.r2 === undefined ||
      move.c2 === undefined ||
      move.r1 < 0 ||
      move.r1 >= n ||
      move.c1 < 0 ||
      move.c1 >= n ||
      move.r2 < 0 ||
      move.r2 >= n ||
      move.c2 < 0 ||
      move.c2 >= n
    ) {
      return {
        valid: false,
        reason: 'INVALID_SWAP_COORDS',
        pointsEarned: 0,
        clearedCount: 0,
        cascadeSteps: [],
        reshuffled: false,
        scoreAfter: this.score,
        currentMultiplier: this.getCurrentMultiplier(),
        peakMultiplier: this.getPeakMultiplier(),
      };
    }

    const manhattan = Math.abs(move.r1 - move.r2) + Math.abs(move.c1 - move.c2);
    if (manhattan !== 1) {
      return {
        valid: false,
        reason: 'NOT_ADJACENT',
        pointsEarned: 0,
        clearedCount: 0,
        cascadeSteps: [],
        reshuffled: false,
        scoreAfter: this.score,
        currentMultiplier: this.getCurrentMultiplier(),
        peakMultiplier: this.getPeakMultiplier(),
      };
    }

    const a = this.board[move.r1][move.c1];
    const b = this.board[move.r2][move.c2];

    if (a === b) {
      return {
        valid: false,
        reason: 'SAME_COLOR_SWAP',
        pointsEarned: 0,
        clearedCount: 0,
        cascadeSteps: [],
        reshuffled: false,
        scoreAfter: this.score,
        currentMultiplier: this.getCurrentMultiplier(),
        peakMultiplier: this.getPeakMultiplier(),
      };
    }

    // Perform tentative swap
    this.board[move.r1][move.c1] = b;
    this.board[move.r2][move.c2] = a;

    let initialMatches = findSwipeMatchGroups(this.board);
    if (initialMatches.length === 0) {
      // Revert swap
      this.board[move.r1][move.c1] = a;
      this.board[move.r2][move.c2] = b;
      return {
        valid: false,
        reason: 'NO_MATCH_FORMED',
        pointsEarned: 0,
        clearedCount: 0,
        cascadeSteps: [],
        reshuffled: false,
        scoreAfter: this.score,
        currentMultiplier: this.getCurrentMultiplier(),
        peakMultiplier: this.getPeakMultiplier(),
      };
    }

    // Valid swipe clear -> update multiplier
    this.currentMultBps = this.computeNextMultiplierBps(elapsedMs);
    if (this.currentMultBps > this.peakMultBps) {
      this.peakMultBps = this.currentMultBps;
    }
    this.lastValidMoveElapsedMs = elapsedMs;
    this.validMoves++;

    const multRatio = this.currentMultBps / 100;
    const cascadeSteps: TileBlitzCascadeStep[] = [];
    let totalPointsThisMove = 0;
    let totalClearedThisMove = 0;
    let chainIndex = 0;
    let currentMatches = initialMatches;

    while (currentMatches.length > 0 && chainIndex < 40) {
      const chainFactor = 1 + chainIndex * this.rules.cascadeChainBonus;
      const sizeBonusFactor =
        Math.round((1 + Math.max(0, currentMatches.length - 3) * this.rules.sizeBonusStep) * 100) / 100;
      const stepPoints = Math.max(
        1,
        Math.round(currentMatches.length * this.rules.baseTilePoints * multRatio * chainFactor * sizeBonusFactor)
      );
      cascadeSteps.push({
        chainIndex,
        cleared: currentMatches,
        pointsEarned: stepPoints,
        sizeMultiplier: sizeBonusFactor,
      });
      totalPointsThisMove += stepPoints;
      totalClearedThisMove += currentMatches.length;

      this.applyGravityAndRefill(currentMatches);
      chainIndex++;
      currentMatches = findSwipeMatchGroups(this.board);
    }

    this.score += totalPointsThisMove;
    this.lastScoreChangeElapsedMs = elapsedMs;
    this.totalClearedTiles += totalClearedThisMove;
    if (chainIndex > this.maxChain) {
      this.maxChain = chainIndex;
    }

    let reshuffled = false;
    if (!hasLegalMove(this.board, this.rules)) {
      this.board = generateCleanBoard(this.rng, this.rules);
      this.reshufflesCount++;
      reshuffled = true;
    }

    return {
      valid: true,
      pointsEarned: totalPointsThisMove,
      clearedCount: totalClearedThisMove,
      cascadeSteps,
      reshuffled,
      scoreAfter: this.score,
      currentMultiplier: this.getCurrentMultiplier(),
      peakMultiplier: this.getPeakMultiplier(),
    };
  }
}

export function replayTileBlitzMoves(params: {
  deterministicSeed: string;
  engineVersion: string;
  rules: TileBlitzRules;
  moves: unknown[];
}): TileBlitzSimulationSummary {
  const { deterministicSeed, engineVersion, rules, moves } = params;
  const engine = new TileBlitzEngine(deterministicSeed, engineVersion, rules);
  const flags = new Set<string>();

  const maxElapsedMs = rules.durationSec * 1000 + 250;
  let prevElapsedMs: number | null = null;
  let minObservedIntervalMs = 999999;
  let fastInputCount = 0;

  const safeMoves = Array.isArray(moves) ? moves.slice(0, 5000) : [];
  if (Array.isArray(moves) && moves.length > 5000) {
    flags.add('excessive_move_count');
  }

  for (const rawMove of safeMoves) {
    if (!rawMove || typeof rawMove !== 'object') {
      flags.add('malformed_move_entry');
      continue;
    }
    const m = rawMove as Record<string, unknown>;
    const elapsedMs = Math.trunc(Number(m.elapsedMs));
    if (!Number.isFinite(elapsedMs) || elapsedMs < 0) {
      flags.add('invalid_timestamp');
      continue;
    }
    if (elapsedMs > maxElapsedMs) {
      flags.add('post_deadline_input');
      continue;
    }
    if (prevElapsedMs !== null) {
      if (elapsedMs < prevElapsedMs) {
        flags.add('non_monotonic_timestamp');
        continue;
      }
      const interval = elapsedMs - prevElapsedMs;
      if (interval < minObservedIntervalMs) {
        minObservedIntervalMs = interval;
      }
      if (interval < rules.minInputIntervalMs) {
        fastInputCount++;
      }
    }
    prevElapsedMs = elapsedMs;

    const cleanMove: TileBlitzMove = {
      type: m.type === 'tap' ? 'tap' : 'swap',
      r1: Math.trunc(Number(m.r1)),
      c1: Math.trunc(Number(m.c1)),
      ...(m.r2 !== undefined ? { r2: Math.trunc(Number(m.r2)) } : {}),
      ...(m.c2 !== undefined ? { c2: Math.trunc(Number(m.c2)) } : {}),
      elapsedMs,
    };

    engine.applyMove(cleanMove);
  }

  if (fastInputCount >= 3) {
    flags.add(`sub_threshold_interval_x${fastInputCount}`);
  }

  const stats = engine.getStats();
  return {
    finalScore: stats.score,
    peakMultiplier: stats.peakMultiplier,
    lastScoreChangeElapsedMs: stats.lastScoreChangeElapsedMs,
    maxChain: stats.maxChain,
    totalMoves: stats.totalMoves,
    validMoves: stats.validMoves,
    totalClearedTiles: stats.totalClearedTiles,
    reshufflesCount: stats.reshufflesCount,
    minObservedIntervalMs: minObservedIntervalMs === 999999 ? 0 : minObservedIntervalMs,
    antiCheatFlags: Array.from(flags),
    board: engine.getBoardSnapshot(),
  };
}
