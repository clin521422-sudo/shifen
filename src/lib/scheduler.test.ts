import { describe, expect, it } from 'vitest';
import {
  DAY_MS,
  dateKey,
  masteryAfterCorrect,
  nextDueAfterCorrect,
  nextDueForRating,
  updateStreak,
} from './scheduler';

describe('scheduler', () => {
  it('按本地日期生成 dateKey', () => {
    expect(dateKey(new Date(2026, 11, 15, 9, 30).getTime())).toBe('2026-12-15');
    expect(dateKey(new Date(2026, 0, 2, 23, 59).getTime())).toBe('2026-01-02');
  });

  it('正确回答后的间隔按 1/2/4/7/14/30 天递增并封顶', () => {
    const now = new Date(2026, 11, 15, 10, 0).getTime();
    expect(nextDueAfterCorrect(now, 1)).toBe(now + 1 * DAY_MS);
    expect(nextDueAfterCorrect(now, 2)).toBe(now + 2 * DAY_MS);
    expect(nextDueAfterCorrect(now, 3)).toBe(now + 4 * DAY_MS);
    expect(nextDueAfterCorrect(now, 4)).toBe(now + 7 * DAY_MS);
    expect(nextDueAfterCorrect(now, 5)).toBe(now + 14 * DAY_MS);
    expect(nextDueAfterCorrect(now, 6)).toBe(now + 30 * DAY_MS);
    expect(nextDueAfterCorrect(now, 99)).toBe(now + 30 * DAY_MS);
  });

  it('不会/模糊分别安排 10 分钟与 12 小时，会了走正确间隔', () => {
    const now = 1_000_000;
    expect(nextDueForRating(now, 'again', 0)).toBe(now + 10 * 60 * 1000);
    expect(nextDueForRating(now, 'hard', 0)).toBe(now + 12 * 60 * 60 * 1000);
    expect(nextDueForRating(now, 'good', 2)).toBe(now + 2 * DAY_MS);
  });

  it('掌握度随连续正确提升，但不超过 3', () => {
    expect(masteryAfterCorrect(0, 1)).toBe(1);
    expect(masteryAfterCorrect(1, 2)).toBe(2);
    expect(masteryAfterCorrect(2, 3)).toBe(3);
    expect(masteryAfterCorrect(3, 4)).toBe(3);
    expect(masteryAfterCorrect(2, 1)).toBe(2);
  });

  it('连续打卡按本地日期计算，中断则重新从 1 开始', () => {
    const d1 = new Date(2026, 11, 13, 9, 0).getTime();
    const d2 = new Date(2026, 11, 14, 23, 0).getTime();
    const d3 = new Date(2026, 11, 15, 0, 30).getTime();
    let s = { current: 0, longest: 0, lastActiveDate: null as string | null };
    s = updateStreak(s, d1);
    expect(s).toMatchObject({ current: 1, longest: 1, lastActiveDate: '2026-12-13' });
    s = updateStreak(s, d1 + 1000);
    expect(s.current).toBe(1);
    s = updateStreak(s, d2);
    expect(s).toMatchObject({ current: 2, longest: 2 });
    s = updateStreak(s, d3);
    expect(s).toMatchObject({ current: 3, longest: 3 });
    // 中断一天以上
    const later = new Date(2026, 11, 18, 9, 0).getTime();
    s = updateStreak(s, later);
    expect(s).toMatchObject({ current: 1, longest: 3 });
  });
});
