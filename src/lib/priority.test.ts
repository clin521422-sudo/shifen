import { describe, expect, it } from 'vitest';
import type { ProgressEntry, WrongEntry } from '../types';
import { isRecentlyCorrect, RECENT_CORRECT_MS, testPickWeight, weightedPick } from './priority';

const NOW = new Date(2026, 11, 16, 12, 0).getTime();

function progress(extra: Partial<ProgressEntry> = {}): ProgressEntry {
  return {
    seen: 1,
    correct: 1,
    wrong: 0,
    streak: 1,
    mastery: 1,
    lastSeen: NOW - 60 * 60 * 1000,
    dueAt: NOW + 23 * 60 * 60 * 1000,
    ...extra,
  };
}

function wrong(extra: Partial<WrongEntry> = {}): WrongEntry {
  return {
    wrongCount: 1,
    addedAt: NOW - 2 * 60 * 60 * 1000,
    lastWrongAt: NOW - 2 * 60 * 60 * 1000,
    correctStreak: 0,
    resolved: false,
    resolvedAt: null,
    ...extra,
  };
}

describe('priority（近期答对降权）', () => {
  it('24 小时内答对算“近期答对”，超过 24 小时或没有连续答对则不算', () => {
    expect(isRecentlyCorrect(progress(), NOW)).toBe(true);
    expect(isRecentlyCorrect(progress({ lastSeen: NOW - 23 * 60 * 60 * 1000 }), NOW)).toBe(true);
    expect(isRecentlyCorrect(progress({ lastSeen: NOW - 25 * 60 * 60 * 1000 }), NOW)).toBe(false);
    expect(isRecentlyCorrect(progress({ streak: 0 }), NOW)).toBe(false);
    expect(isRecentlyCorrect(undefined, NOW)).toBe(false);
    expect(RECENT_CORRECT_MS).toBe(24 * 60 * 60 * 1000);
  });

  it('近期答对降权；错题、到期题、未掌握题加权', () => {
    expect(testPickWeight(progress(), undefined, NOW)).toBeLessThan(1);
    expect(testPickWeight(progress({ lastSeen: NOW - 25 * 60 * 60 * 1000, streak: 0 }), wrong(), NOW)).toBeGreaterThan(1);
    expect(testPickWeight(progress({ lastSeen: NOW - 25 * 60 * 60 * 1000, streak: 0, dueAt: NOW - 1 }), undefined, NOW)).toBeGreaterThan(1);
    expect(testPickWeight(progress({ lastSeen: NOW - 25 * 60 * 60 * 1000, streak: 0, mastery: 0, dueAt: NOW + 1 }), undefined, NOW)).toBeGreaterThan(1);
    expect(testPickWeight(undefined, undefined, NOW)).toBe(1);
  });

  it('weightedPick 按权重不放回抽取，不重复且数量正确', () => {
    const picked = weightedPick(['a', 'b', 'c'], (x) => (x === 'a' ? 3 : 1), 2, () => 0.1);
    expect(picked).toHaveLength(2);
    expect(new Set(picked).size).toBe(2);
    expect(picked[0]).toBe('a');
    expect(weightedPick(['a', 'b'], (x) => (x === 'a' ? 3 : 1), 1, () => 0.99)).toEqual(['b']);
    expect(weightedPick(['a', 'b'], () => 1, 99)).toHaveLength(2);
  });
});
