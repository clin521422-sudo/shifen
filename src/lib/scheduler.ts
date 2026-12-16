import type { StreakState, StudyRating } from '../types';

export const DAY_MS = 24 * 60 * 60 * 1000;
const CORRECT_INTERVALS_DAYS = [1, 2, 4, 7, 14, 30];

export function dateKey(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function previousDateKey(ts: number): string {
  return dateKey(ts - DAY_MS);
}

export function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function nextDueAfterCorrect(now: number, streakAfter: number): number {
  const idx = Math.max(0, Math.min(CORRECT_INTERVALS_DAYS.length - 1, streakAfter - 1));
  return now + CORRECT_INTERVALS_DAYS[idx] * DAY_MS;
}

export function nextDueForRating(now: number, rating: StudyRating, streakAfter: number): number {
  if (rating === 'again') return now + 10 * 60 * 1000;
  if (rating === 'hard') return now + 12 * 60 * 60 * 1000;
  return nextDueAfterCorrect(now, streakAfter);
}

export function masteryAfterCorrect(previous: number, streakAfter: number): number {
  return Math.min(3, Math.max(previous, streakAfter));
}

/** 更新连续打卡（按本地日期） */
export function updateStreak(streak: StreakState, now: number): StreakState {
  const today = dateKey(now);
  if (streak.lastActiveDate === today) return streak;
  const yesterday = previousDateKey(now);
  const current = streak.lastActiveDate === yesterday ? streak.current + 1 : 1;
  return {
    current,
    longest: Math.max(streak.longest, current),
    lastActiveDate: today,
  };
}

export function dueLabel(dueAt: number | null | undefined, now: number): string {
  if (!dueAt) return '尚未学习';
  if (dueAt <= now) return '待复习';
  const diff = dueAt - now;
  if (diff < 60 * 60 * 1000) return `${Math.max(1, Math.round(diff / 60000))} 分钟后复习`;
  if (diff < DAY_MS) return `${Math.round(diff / (60 * 60 * 1000))} 小时后复习`;
  return `${Math.round(diff / DAY_MS)} 天后复习`;
}
