import { describe, expect, it } from 'vitest';
import { createInitialState, reducer, type AppAction } from './store';
import type { AppState, ExamAttempt } from './types';

const NOW = new Date(2026, 11, 15, 10, 0).getTime();

function run(actions: AppAction[], start: AppState = createInitialState()): AppState {
  return actions.reduce((state, action) => reducer(state, action), start);
}

function makeAttempt(overrides: Partial<ExamAttempt> = {}): ExamAttempt {
  return {
    id: 'exam-1',
    title: '测试卷',
    config: { subjectIds: ['discrete'], chapters: [], questionCount: 3, durationMin: 30, includeSubjective: true, includeCode: true },
    subjectIds: ['discrete'],
    questionIds: ['q1', 'q2', 'q3'],
    answers: { q1: { choice: ['A'] }, q2: { choice: ['B'] }, q3: { text: '我的回答' } },
    grades: {
      q1: { verdict: 'correct', ratio: 1, source: 'local' },
      q2: { verdict: 'wrong', ratio: 0, source: 'local' },
      q3: { verdict: 'pending', ratio: 0, source: 'pending' },
    },
    flagged: ['q1'],
    startedAt: NOW - 60_000,
    submittedAt: NOW,
    durationSec: 60,
    ...overrides,
  };
}

describe('背记自评 RATE_CARD', () => {
  it('会了：提升连对/掌握度并安排未来复习，计入今日背记', () => {
    const s = run([{ type: 'RATE_CARD', qid: 'q1', rating: 'good', now: NOW }]);
    expect(s.progress.q1).toMatchObject({ seen: 1, correct: 1, wrong: 0, streak: 1, mastery: 1 });
    expect(s.progress.q1.dueAt).toBeGreaterThan(NOW);
    expect(s.daily['2026-12-15']).toMatchObject({ study: 1, answered: 0 });
    expect(s.streak).toMatchObject({ current: 1, longest: 1, lastActiveDate: '2026-12-15' });
  });

  it('不会：连对与掌握度归零、10 分钟后再复习，但不自动进错题本', () => {
    let s = run([
      { type: 'RATE_CARD', qid: 'q1', rating: 'good', now: NOW },
      { type: 'RATE_CARD', qid: 'q1', rating: 'good', now: NOW + 1000 },
      { type: 'RATE_CARD', qid: 'q1', rating: 'again', now: NOW + 2000 },
    ]);
    expect(s.progress.q1).toMatchObject({ seen: 3, correct: 2, wrong: 1, streak: 0, mastery: 0 });
    expect(s.progress.q1.dueAt).toBe(NOW + 2000 + 10 * 60 * 1000);
    expect(s.wrong.q1).toBeUndefined();
    expect(s.daily['2026-12-15'].study).toBe(3);
  });

  it('模糊：掌握度降一级、12 小时后再看', () => {
    const s = run([
      { type: 'RATE_CARD', qid: 'q1', rating: 'good', now: NOW },
      { type: 'RATE_CARD', qid: 'q1', rating: 'good', now: NOW + 1000 },
      { type: 'RATE_CARD', qid: 'q1', rating: 'hard', now: NOW + 2000 },
    ]);
    expect(s.progress.q1.mastery).toBe(1);
    expect(s.progress.q1.streak).toBe(0);
    expect(s.progress.q1.dueAt).toBe(NOW + 2000 + 12 * 60 * 60 * 1000);
  });
});

describe('练习记录 RECORD_PRACTICE', () => {
  it('测试答错自动进错题本，并记录到当日统计', () => {
    const s = run([{ type: 'RECORD_PRACTICE', qid: 'q1', correct: false, mode: 'test', now: NOW }]);
    expect(s.wrong.q1).toMatchObject({ wrongCount: 1, correctStreak: 0, resolved: false });
    expect(s.progress.q1).toMatchObject({ seen: 1, wrong: 1, streak: 0, mastery: 0 });
    expect(s.daily['2026-12-15']).toMatchObject({ answered: 1, correct: 0, wrong: 1 });
  });

  it('同一错题连续答对 2 次自动移出；中途答错重新计数', () => {
    const s1 = run([{ type: 'RECORD_PRACTICE', qid: 'q1', correct: false, mode: 'test', now: NOW }]);
    const s2 = run([{ type: 'RECORD_PRACTICE', qid: 'q1', correct: true, mode: 'wrong', now: NOW + 1000 }], s1);
    expect(s2.wrong.q1).toMatchObject({ correctStreak: 1, resolved: false });
    const s3 = run([{ type: 'RECORD_PRACTICE', qid: 'q1', correct: false, mode: 'wrong', now: NOW + 2000 }], s2);
    expect(s3.wrong.q1).toMatchObject({ correctStreak: 0, resolved: false, wrongCount: 2 });
    const s4 = run(
      [
        { type: 'RECORD_PRACTICE', qid: 'q1', correct: true, mode: 'wrong', now: NOW + 3000 },
        { type: 'RECORD_PRACTICE', qid: 'q1', correct: true, mode: 'wrong', now: NOW + 4000 },
      ],
      s3,
    );
    expect(s4.wrong.q1).toMatchObject({ correctStreak: 2, resolved: true });
    expect(s4.wrong.q1.resolvedAt).toBe(NOW + 4000);
    expect(s4.progress.q1.mastery).toBe(2);
  });

  it('程序题练习的答错不改动错题本', () => {
    const s = run([{ type: 'RECORD_PRACTICE', qid: 'code-1', correct: false, mode: 'program', now: NOW }]);
    expect(s.wrong['code-1']).toBeUndefined();
    expect(s.progress['code-1'].wrong).toBe(1);
    expect(s.daily['2026-12-15'].answered).toBe(1);
  });
});

describe('模拟考试提交与批改', () => {
  it('交卷：客观/填空立即记录；简答/程序待批改不计 progress/wrongbook；写入考试记录', () => {
    const state = { ...createInitialState(), examDraft: { config: makeAttempt().config, title: 'x', questionIds: [], answers: {}, flagged: [], startedAt: 0, endsAt: 0 } };
    const s = run(
      [
        {
          type: 'SUBMIT_EXAM',
          attempt: makeAttempt(),
          outcomes: [
            { qid: 'q1', kind: 'correct' },
            { qid: 'q2', kind: 'wrong' },
            { qid: 'q3', kind: 'pending' },
          ],
          now: NOW,
        },
      ],
      state,
    );
    expect(s.examDraft).toBeNull();
    expect(s.exams).toHaveLength(1);
    expect(s.wrong.q2).toMatchObject({ wrongCount: 1, resolved: false });
    expect(s.wrong.q3).toBeUndefined();
    expect(s.progress.q1).toMatchObject({ seen: 1, correct: 1 });
    expect(s.progress.q2).toMatchObject({ seen: 1, wrong: 1 });
    expect(s.progress.q3).toBeUndefined();
    expect(s.daily['2026-12-15']).toMatchObject({ answered: 3, correct: 1, wrong: 1 });
  });

  it('批改待评题：正确则计入 progress/当日正确；重复批改被忽略', () => {
    const submitted = run([
      {
        type: 'SUBMIT_EXAM',
        attempt: makeAttempt(),
        outcomes: [
          { qid: 'q1', kind: 'correct' },
          { qid: 'q2', kind: 'wrong' },
          { qid: 'q3', kind: 'pending' },
        ],
        now: NOW,
      },
    ]);
    const s = run(
      [
        {
          type: 'GRADE_EXAM_QUESTION',
          examId: 'exam-1',
          qid: 'q3',
          grade: { verdict: 'correct', ratio: 1, source: 'self', feedback: '自评' },
          correct: true,
          now: NOW + 1000,
        },
        {
          type: 'GRADE_EXAM_QUESTION',
          examId: 'exam-1',
          qid: 'q3',
          grade: { verdict: 'wrong', ratio: 0, source: 'self' },
          correct: false,
          now: NOW + 2000,
        },
      ],
      submitted,
    );
    expect(s.exams[0].grades.q3).toMatchObject({ verdict: 'correct', source: 'self' });
    expect(s.progress.q3).toMatchObject({ seen: 1, correct: 1 });
    expect(s.wrong.q3).toBeUndefined();
    expect(s.daily['2026-12-15']).toMatchObject({ answered: 3, correct: 2, wrong: 1 });
  });

  it('批改待评题为错误时进入错题本并记录当日错误', () => {
    const submitted = run([
      {
        type: 'SUBMIT_EXAM',
        attempt: makeAttempt(),
        outcomes: [
          { qid: 'q1', kind: 'correct' },
          { qid: 'q2', kind: 'wrong' },
          { qid: 'q3', kind: 'pending' },
        ],
        now: NOW,
      },
    ]);
    const s = run(
      [
        {
          type: 'GRADE_EXAM_QUESTION',
          examId: 'exam-1',
          qid: 'q3',
          grade: { verdict: 'partial', ratio: 0.5, source: 'ai', feedback: '部分正确' },
          correct: false,
          now: NOW + 1000,
        },
      ],
      submitted,
    );
    expect(s.wrong.q3).toMatchObject({ wrongCount: 1, resolved: false });
    expect(s.progress.q3).toMatchObject({ seen: 1, wrong: 1, mastery: 0 });
    expect(s.daily['2026-12-15']).toMatchObject({ answered: 3, correct: 1, wrong: 2 });
    expect(s.exams[0].grades.q3).toMatchObject({ verdict: 'partial', ratio: 0.5, source: 'ai' });
  });
});

describe('错题本与收藏等操作', () => {
  it('手动加入、标记掌握、重新加入、删除', () => {
    let s = run([{ type: 'ADD_WRONG', qid: 'q1', now: NOW }]);
    expect(s.wrong.q1).toMatchObject({ wrongCount: 0, resolved: false, manual: true });
    s = run([{ type: 'RESOLVE_WRONG', qid: 'q1', now: NOW + 1000 }], s);
    expect(s.wrong.q1).toMatchObject({ resolved: true });
    s = run([{ type: 'REOPEN_WRONG', qid: 'q1', now: NOW + 2000 }], s);
    expect(s.wrong.q1).toMatchObject({ resolved: false, correctStreak: 0 });
    s = run([{ type: 'DELETE_WRONG', qid: 'q1' }], s);
    expect(s.wrong.q1).toBeUndefined();
  });

  it('收藏状态保存在 progress，取消收藏不丢其他字段', () => {
    let s = run([{ type: 'TOGGLE_BOOKMARK', qid: 'q1' }]);
    expect(s.progress.q1.bookmarked).toBe(true);
    s = run([{ type: 'RATE_CARD', qid: 'q1', rating: 'good', now: NOW }], s);
    expect(s.progress.q1.bookmarked).toBe(true);
    s = run([{ type: 'TOGGLE_BOOKMARK', qid: 'q1' }], s);
    expect(s.progress.q1.bookmarked).toBe(false);
  });

  it('清空学习数据保留设置；导入备份保留当前 API Key', () => {
    const settings = { ...createInitialState().settings, apiKey: 'secret-key', theme: 'dark' as const };
    const s1 = {
      ...run([{ type: 'RECORD_PRACTICE', qid: 'q1', correct: false, mode: 'test', now: NOW }]),
      settings,
    };
    const reset = reducer(s1, { type: 'RESET_LEARNING' });
    expect(reset.settings).toEqual(settings);
    expect(reset.wrong).toEqual({});
    expect(reset.progress).toEqual({});
    const imported = reducer(reset, {
      type: 'IMPORT_STATE',
      state: { settings: { ...settings, apiKey: '' }, daily: { '2026-12-15': { answered: 2, correct: 2, wrong: 0, study: 1 } } },
    });
    expect(imported.settings.apiKey).toBe('secret-key');
    expect(imported.settings.theme).toBe('dark');
    expect(imported.daily['2026-12-15'].answered).toBe(2);
    // 即使备份文件里自带 settings.apiKey，也不能覆盖当前浏览器里的 Key
    const importedWithKey = reducer(reset, {
      type: 'IMPORT_STATE',
      state: { settings: { ...settings, apiKey: 'attacker-key' } },
    });
    expect(importedWithKey.settings.apiKey).toBe('secret-key');
  });
});
