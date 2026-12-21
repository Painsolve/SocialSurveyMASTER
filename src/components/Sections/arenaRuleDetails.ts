import type { ArenaEngineType } from '../../types';
import { normalizeTileBlitzRules } from '../../../shared/tileBlitzEngine';

export interface ArenaGameRuleSpec {
  label: string;
  value: string;
  accent?: 'cyan' | 'pink' | 'green' | 'amber' | 'default';
}

export function formatDurationCompact(seconds: number): string {
  const sec = Math.max(0, Math.trunc(seconds));
  if (sec < 60) return `${sec}s`;
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem === 0 ? `${mins}m` : `${mins}m ${rem}s`;
}

export function resolveEffectiveTileBlitzRules(
  defaultRules?: Record<string, unknown> | null,
  ruleOverrides?: Record<string, unknown> | null
) {
  return normalizeTileBlitzRules(
    defaultRules ?? {},
    ruleOverrides ?? undefined
  );
}

export function buildArenaModeDescription(params: {
  engineType?: ArenaEngineType;
  fallbackDescription?: string;
  defaultRules?: Record<string, unknown> | null;
  ruleOverrides?: Record<string, unknown> | null;
  targetScore?: number;
}): string {
  const { engineType, fallbackDescription, defaultRules, ruleOverrides, targetScore } = params;

  if (engineType !== 'tile_blitz') {
    return fallbackDescription || '';
  }

  const rules = resolveEffectiveTileBlitzRules(defaultRules, ruleOverrides);
  const controlLabel =
    rules.controlMode === 'tap'
      ? `Tap mode (min ${rules.minTapGroup} matching tiles)`
      : 'Swipe mode (match-3 swap)';

  let sentence = `Clear and cascade matching tiles on an ${rules.gridSize}×${rules.gridSize} board with ${rules.colorCount} tile colors in ${controlLabel} for ${formatDurationCompact(rules.durationSec)}, earning ${rules.baseTilePoints} pts/tile.`;

  const resolvedTarget = Number(targetScore ?? ruleOverrides?.targetScore ?? 0);
  if (resolvedTarget > 0) {
    sentence += ` Reach at least ${resolvedTarget.toLocaleString()} pts to clear this solo target.`;
  }

  return sentence;
}

export function buildArenaGameRuleSpecs(params: {
  engineType?: ArenaEngineType;
  gameRules?: Record<string, unknown> | null;
  targetScore?: number;
}): ArenaGameRuleSpec[] {
  const { engineType, gameRules, targetScore } = params;
  if (!gameRules && !targetScore) return [];

  if (engineType === 'tile_blitz') {
    const rules = normalizeTileBlitzRules(gameRules ?? {});
    const specs: ArenaGameRuleSpec[] = [
      {
        label: 'Time Limit',
        value: formatDurationCompact(rules.durationSec),
        accent: 'amber',
      },
      {
        label: 'Board & Colors',
        value: `${rules.gridSize}×${rules.gridSize} · ${rules.colorCount} colors`,
        accent: 'cyan',
      },
      {
        label: 'Controls',
        value:
          rules.controlMode === 'tap'
            ? `Tap (${rules.minTapGroup}+ group)`
            : 'Swipe (Match-3)',
        accent: 'pink',
      },
      {
        label: 'Base Score',
        value: `${rules.baseTilePoints} pts / tile`,
      },
    ];

    const resolvedTarget = Math.max(0, Math.trunc(Number(targetScore ?? gameRules?.targetScore ?? 0)));
    if (resolvedTarget > 0) {
      specs.push({
        label: 'Target Score',
        value: `${resolvedTarget.toLocaleString()} pts`,
        accent: 'cyan',
      });
    }

    return specs;
  }

  const fallbackSpecs: ArenaGameRuleSpec[] = [];
  if (gameRules?.durationSec !== undefined) {
    fallbackSpecs.push({
      label: 'Time Limit',
      value: formatDurationCompact(Number(gameRules.durationSec)),
      accent: 'amber',
    });
  }
  const resolvedTarget = Math.max(0, Math.trunc(Number(targetScore ?? gameRules?.targetScore ?? 0)));
  if (resolvedTarget > 0) {
    fallbackSpecs.push({
      label: 'Target Score',
      value: `${resolvedTarget.toLocaleString()} pts`,
      accent: 'cyan',
    });
  }
  return fallbackSpecs;
}
