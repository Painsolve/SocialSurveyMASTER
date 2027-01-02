import type { SocialEconomyConfig } from '../../types';

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export function formatWeekday(dayOfWeek: number): string {
  const idx = ((Math.trunc(dayOfWeek) % 7) + 7) % 7;
  return WEEKDAY_NAMES[idx];
}

export function formatHourMinute(hour: number, minute = 0): string {
  const h = Math.max(0, Math.min(23, Math.trunc(hour)));
  const m = Math.max(0, Math.min(59, Math.trunc(minute)));
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatCadenceWindow(
  dayOfWeek: number,
  hour: number,
  timezone?: string,
  minute = 0
): string {
  const base = `${formatWeekday(dayOfWeek)} ${formatHourMinute(hour, minute)}`;
  return timezone ? `${base} (${timezone})` : base;
}

export function describeSocialCadences(cadences: SocialEconomyConfig['cadences']) {
  const tz = cadences.timezone || 'Europe/London';
  return {
    timezone: tz,
    daily: `${formatHourMinute(cadences.dailyResetHour, cadences.dailyResetMinute)} (${tz})`,
    weekly: formatCadenceWindow(cadences.weeklyResetDayOfWeek, cadences.weeklyResetHour, tz),
    monthly: `Day ${cadences.monthlyResetDayOfMonth} (${tz})`,
    friendStreak: formatCadenceWindow(
      cadences.friendStreakSettlementDayOfWeek,
      cadences.friendStreakSettlementHour,
      tz
    ),
    friendStreakDay: formatWeekday(cadences.friendStreakSettlementDayOfWeek),
    friendVault: formatCadenceWindow(
      cadences.friendVaultSettlementDayOfWeek,
      cadences.friendVaultSettlementHour,
      tz
    ),
    friendVaultDay: formatWeekday(cadences.friendVaultSettlementDayOfWeek),
  };
}
