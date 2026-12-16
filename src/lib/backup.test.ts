import { describe, expect, it } from 'vitest';
import { validateBackup } from './backup';
import { parseBankImport } from './bankImport';
import { createInitialState, stateForExport } from '../store';

function exportedState() {
  return JSON.parse(JSON.stringify(stateForExport(createInitialState()))) as Record<string, any>;
}

describe('validateBackup 备份导入校验', () => {
  it('接受本应用导出的完整备份，且不带入 API Key / 未完成草稿', () => {
    const raw = exportedState();
    raw.settings.apiKey = 'leaked-key';
    raw.examDraft = { anything: true };
    const result = validateBackup(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.settings.apiKey).toBe('');
    expect(result.state.examDraft).toBeNull();
    expect(result.state.version).toBe(1);
  });

  it('拒绝非「拾分」JSON，而不是静默清空现有数据', () => {
    expect(validateBackup({ history: [] }).ok).toBe(false);
    expect(validateBackup({ app: 'other', version: 1 }).ok).toBe(false);
    expect(validateBackup(null).ok).toBe(false);
    expect(validateBackup([]).ok).toBe(false);
  });

  it('拒绝缺少核心字段的备份', () => {
    const raw = exportedState();
    delete raw.exams;
    const result = validateBackup(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('exams');
  });

  it('拒绝会导致首页崩溃的坏考试记录', () => {
    const raw = exportedState();
    raw.exams = [{ id: 'bad' }];
    const result = validateBackup(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('exams[0]');
  });

  it('拒绝 history 为 null 元素、progress 字段类型错误等问题', () => {
    const rawNullHistory = exportedState();
    rawNullHistory.history = [null];
    expect(validateBackup(rawNullHistory).ok).toBe(false);

    const rawBadProgress = exportedState();
    rawBadProgress.progress = { 'discrete-001': { seen: 'many' } };
    expect(validateBackup(rawBadProgress).ok).toBe(false);

    const rawBadDaily = exportedState();
    rawBadDaily.daily = { '2026-12-15': [] };
    expect(validateBackup(rawBadDaily).ok).toBe(false);
  });

  it('版本号不受支持时拒绝', () => {
    const raw = exportedState();
    raw.version = 999;
    const result = validateBackup(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('版本');
  });

  it('接受字段完整的单场考试记录（含待批改成绩）', () => {
    const raw = exportedState();
    raw.exams = [
      {
        id: 'exam-1',
        title: '离散数学 · 模拟考试',
        config: { subjectIds: ['discrete'], chapters: [], questionCount: 1, durationMin: 15, includeSubjective: true, includeCode: false },
        subjectIds: ['discrete'],
        questionIds: ['discrete-001'],
        answers: { 'discrete-001': { choice: ['D'] } },
        grades: {
          'discrete-001': { verdict: 'correct', ratio: 1, source: 'local' },
          'discrete-002': { verdict: 'pending', ratio: 0, source: 'pending' },
        },
        flagged: ['discrete-001'],
        startedAt: 1000,
        submittedAt: 2000,
        durationSec: 20,
      },
    ];
    const result = validateBackup(raw);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.state.exams).toHaveLength(1);
      expect(result.state.exams[0].grades['discrete-002'].verdict).toBe('pending');
    }
  });

  it('备份包含自定义题库时保留其 id、题目与追加目标；旧版备份没有 customBanks 时仍接受', () => {
    const parsed = parseBankImport(
      {
        name: '数据库原理',
        shortName: '数据库',
        chapters: [{ id: 'ch1', name: '绪论' }],
        questions: [
          {
            chapter: 'ch1',
            type: 'judge',
            stem: '关系是一张二维表。（ ）',
            answer: ['正确'],
            explanation: '关系对应二维表。',
            source: '测试',
          },
        ],
      },
      { mode: 'subject', bankId: 'custom-backup-1', now: 1700000000000 },
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const raw = exportedState();
    raw.customBanks = [parsed.bank];
    const result = validateBackup(raw);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.state.customBanks).toHaveLength(1);
      expect(result.state.customBanks[0].id).toBe('custom-backup-1');
      expect(result.state.customBanks[0].questions[0].id).toBe('custom-backup-1-q001');
    }

    const oldBackup = exportedState();
    delete oldBackup.customBanks;
    const oldResult = validateBackup(oldBackup);
    expect(oldResult.ok).toBe(true);
    if (oldResult.ok) expect('customBanks' in oldResult.state).toBe(false);

    const badBanks = exportedState();
    badBanks.customBanks = [{ id: 'bad', mode: 'subject' }];
    expect(validateBackup(badBanks).ok).toBe(false);
  });

  it('拒绝分数比例越界或 verdict 非法的成绩记录', () => {
    const make = (grade: unknown) => {
      const raw = exportedState();
      raw.exams = [
        {
          id: 'exam-1',
          title: 't',
          config: { subjectIds: ['discrete'], chapters: [], questionCount: 1, durationMin: 15, includeSubjective: true, includeCode: false },
          subjectIds: ['discrete'],
          questionIds: ['discrete-001'],
          answers: {},
          grades: { 'discrete-001': grade },
          flagged: [],
          startedAt: 1,
          submittedAt: 2,
          durationSec: 1,
        },
      ];
      return raw;
    };
    expect(validateBackup(make({ verdict: 'correct', ratio: 2, source: 'local' })).ok).toBe(false);
    expect(validateBackup(make({ verdict: 'great', ratio: 1, source: 'local' })).ok).toBe(false);
  });
});
