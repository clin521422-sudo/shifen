import type { ProgressEntry, WrongEntry } from '../types';

/** “短期内答对过”的判定窗口：24 小时内答对（背记自评“会了”/测试答对）的题降低优先级。 */
export const RECENT_CORRECT_MS = 24 * 60 * 60 * 1000;

export function isRecentlyCorrect(
  progress: ProgressEntry | undefined,
  now: number,
  windowMs: number = RECENT_CORRECT_MS,
): boolean {
  if (!progress || progress.streak <= 0 || progress.lastSeen == null) return false;
  const age = now - progress.lastSeen;
  return age >= 0 && age < windowMs;
}

/**
 * 即时测试随机抽题时的权重：
 *  - 近期答对的题明显降权（避免刚会就反复抽到）；
 *  - 未解决错题、到期题、还没掌握的题提高权重；
 *  - 其余保持 1。
 */
export function testPickWeight(
  progress: ProgressEntry | undefined,
  wrong: WrongEntry | undefined,
  now: number,
): number {
  let weight = 1;
  if (wrong && !wrong.resolved) weight *= 2.4;
  if (isRecentlyCorrect(progress, now)) {
    weight *= 0.25;
  } else if (progress && progress.dueAt !== null && progress.dueAt <= now) {
    weight *= 1.4;
  } else if (progress && progress.seen > 0 && progress.mastery === 0) {
    weight *= 1.2;
  }
  return weight;
}

/** 按权重不放回抽样；count 大于题池时返回整个题池。 */
export function weightedPick<T>(
  items: T[],
  weightOf: (item: T) => number,
  count: number,
  rng: () => number = Math.random,
): T[] {
  const pool = items.map((item) => ({ item, weight: Math.max(0.0001, weightOf(item)) }));
  const result: T[] = [];
  const target = Math.min(Math.max(0, Math.trunc(count)), pool.length);
  while (result.length < target && pool.length > 0) {
    let total = 0;
    for (let i = 0; i < pool.length; i++) total += pool[i].weight;
    let ticket = Math.max(0, Math.min(0.999999999, rng())) * total;
    let index = 0;
    while (index < pool.length - 1 && ticket >= pool[index].weight) {
      ticket -= pool[index].weight;
      index++;
    }
    result.push(pool[index].item);
    pool.splice(index, 1);
  }
  return result;
}
