import { describe, expect, it } from 'vitest';
import type { ExamConfig, Question, RawQuestion, Subject } from '../types';
import { buildExamPaper, gradeExamAtSubmit, planExamComposition, previewExam, scoreExam } from './exam';
import { mulberry32 } from './utils';

function raw(id: string, type: Question['type'], chapter = 'ch1', extra: Partial<RawQuestion> = {}): RawQuestion {
  const base: RawQuestion = {
    id,
    chapter,
    type,
    difficulty: 1,
    stem: `stem ${id}`,
    explanation: `explanation ${id}`,
    source: 'test',
    ...extra,
  };
  if (type === 'single' || type === 'multiple') {
    base.options = [
      { key: 'A', text: 'A' },
      { key: 'B', text: 'B' },
    ];
    base.answer = type === 'single' ? ['A'] : ['A', 'B'];
  }
  if (type === 'judge') base.answer = ['正确'];
  if (type === 'fill') base.blanks = [{ answer: 'x' }];
  if (type === 'short') {
    base.answer = '参考答案';
    base.keyPoints = ['要点一', '要点二'];
  }
  if (type === 'code') {
    base.program = {
      fullCode: 'public class Main { public static void main(String[] a) { System.out.println(1); } }',
      clozeCode: 'public class Main { public static void main(String[] a) { System.out.{{1}}(1); } }',
      blanks: [{ id: 1, answer: 'println' }],
    };
  }
  return base;
}

function makeSubject(id: 'discrete' | 'network' | 'software' | 'java', questions: RawQuestion[]): Subject {
  return {
    id,
    name: id === 'network' ? '计算机网络' : id === 'software' ? '软件工程' : id === 'java' ? 'Java 程序设计' : '离散数学',
    shortName: id === 'network' ? '计网' : id === 'software' ? '软工' : id === 'java' ? 'Java' : '离散',
    description: '',
    sourceNote: '',
    chapters: [{ id: 'ch1', name: '第一章' }],
    questions: questions.map((q) => ({ ...q, subjectId: id })),
  };
}

function many(counts: Partial<Record<Question['type'], number>>, subjectId: 'discrete' | 'network' | 'software' | 'java' = 'discrete'): Subject {
  const qs: RawQuestion[] = [];
  for (const [type, n] of Object.entries(counts) as [Question['type'], number][]) {
    for (let i = 0; i < n; i++) qs.push(raw(`${subjectId}-${type}-${i}`, type));
  }
  return makeSubject(subjectId, qs);
}

function baseConfig(overrides: Partial<ExamConfig> = {}): ExamConfig {
  return {
    subjectIds: ['discrete'],
    chapters: [],
    questionCount: 20,
    durationMin: 45,
    includeSubjective: true,
    includeCode: true,
    ...overrides,
  };
}

describe('exam composition', () => {
  it('全题型题库按比例组卷，题量准确且代码题最多 1 道（<50 题）', () => {
    const subjects = [many({ single: 30, multiple: 10, judge: 10, fill: 10, short: 10, code: 10 })];
    const paper = buildExamPaper(subjects, baseConfig(), mulberry32(42));
    expect(paper.actualCount).toBe(20);
    expect(paper.counts).toMatchObject({ single: 6, multiple: 4, judge: 3, fill: 4, short: 2, code: 1 });
    expect(paper.questions).toHaveLength(20);
    expect(paper.questions.every((q) => q.subjectId === 'discrete')).toBe(true);
    expect(new Set(paper.questions.map((q) => q.id)).size).toBe(20);
    const types = paper.questions.map((q) => q.type);
    // 按题型顺序排列
    const order = ['single', 'multiple', 'judge', 'fill', 'short', 'code'];
    expect([...types].sort((a, b) => order.indexOf(a) - order.indexOf(b))).toEqual(types);
  });

  it('关闭主观题后不抽简答与程序题', () => {
    const subjects = [many({ single: 20, multiple: 5, judge: 5, fill: 10, short: 10, code: 10 })];
    for (const seed of [1, 2, 3, 4, 5]) {
      const paper = buildExamPaper(subjects, baseConfig({ includeSubjective: false }), mulberry32(seed));
      expect(paper.questions.every((q) => ['single', 'multiple', 'judge', 'fill'].includes(q.type))).toBe(true);
      expect(paper.counts.short).toBe(0);
      expect(paper.counts.code).toBe(0);
    }
  });

  it('只包含 Java 程序题时不会强行超上限组卷', () => {
    const subjects = [many({ code: 10 }, 'java')];
    const config = baseConfig({ subjectIds: ['java'], questionCount: 20 });
    const paper = buildExamPaper(subjects, config, mulberry32(1));
    expect(paper.counts.code).toBe(1);
    expect(paper.actualCount).toBe(1);
  });

  it('题库不足时按实际可用题量组卷', () => {
    const subjects = [many({ single: 3, judge: 2 })];
    const config = baseConfig({ questionCount: 20 });
    const paper = buildExamPaper(subjects, config, mulberry32(1));
    expect(paper.actualCount).toBe(5);
    expect(paper.counts).toEqual({ single: 3, multiple: 0, judge: 2, fill: 0, short: 0, code: 0 });
    expect(previewExam(subjects, config).totalCount).toBe(5);
  });

  it('多科综合卷按科目比例抽题，并保留每科题目', () => {
    const subjects = [
      many({ single: 20, judge: 10, short: 5 }, 'discrete'),
      many({ single: 20, judge: 10, short: 5 }, 'network'),
    ];
    const config = baseConfig({ subjectIds: ['discrete', 'network'], questionCount: 30 });
    const paper = buildExamPaper(subjects, config, mulberry32(7));
    expect(paper.actualCount).toBe(30);
    expect(new Set(paper.questions.map((q) => q.subjectId)).size).toBe(2);
    expect(paper.title).toBe('综合模拟考试');
  });

  it('指定章节后只抽该章节题目', () => {
    const qs: RawQuestion[] = [];
    for (let i = 0; i < 10; i++) qs.push(raw(`ch1-${i}`, 'single', 'ch1'));
    for (let i = 0; i < 10; i++) qs.push(raw(`ch2-${i}`, 'single', 'ch2'));
    const subject: Subject = {
      ...makeSubject('discrete', qs),
      chapters: [{ id: 'ch1', name: '第一章' }, { id: 'ch2', name: '第二章' }],
    };
    const config = baseConfig({ chapters: ['ch2'], questionCount: 5 });
    const paper = buildExamPaper([subject], config, mulberry32(1));
    expect(paper.questions).toHaveLength(5);
    expect(paper.questions.every((q) => q.chapter === 'ch2')).toBe(true);
    expect(paper.title).toBe('离散数学 · 章节专项');
  });

  it('planExamComposition 不返回负值或超过可用数量的计数', () => {
    const subjects = [many({ single: 2, judge: 3 })];
    const pool = buildExamPaper(subjects, baseConfig({ questionCount: 10 }), () => 0).questions;
    const counts = planExamComposition(pool, baseConfig({ questionCount: 10 }));
    expect(counts.single).toBeLessThanOrEqual(2);
    expect(counts.judge).toBeLessThanOrEqual(3);
    expect(Object.values(counts).every((n) => n >= 0)).toBe(true);
  });
});

describe('exam grading / scoring', () => {
  const subjects = [
    many({ single: 2, multiple: 1, judge: 1, fill: 1, short: 1, code: 1 }),
  ];
  const questions = subjects[0].questions;
  const byId = new Map(questions.map((q) => [q.id, q]));
  const ids = questions.map((q) => q.id);

  it('交卷时客观题/填空题本地判分，简答/程序题标记待批改', () => {
    const answers = {
      [ids[0]]: { choice: ['A'] },
      [ids[1]]: { choice: ['B'] }, // wrong
      [ids[2]]: { choice: ['A', 'B'] },
      [ids[3]]: { choice: ['正确'] },
      [ids[4]]: { blanks: ['x'] },
      // short/code 未作答
    };
    const { grades, outcomes } = gradeExamAtSubmit(ids, answers, byId);
    expect(grades[ids[0]].verdict).toBe('correct');
    expect(grades[ids[1]].verdict).toBe('wrong');
    expect(grades[ids[4]].verdict).toBe('correct');
    expect(grades[ids[5]].verdict).toBe('pending');
    expect(grades[ids[6]].verdict).toBe('pending');
    expect(outcomes.filter((o) => o.kind === 'pending')).toHaveLength(2);
    expect(outcomes.filter((o) => o.kind === 'correct')).toHaveLength(4);
    expect(outcomes.filter((o) => o.kind === 'wrong')).toHaveLength(1);
  });

  it('填空题答对部分时按比例计分，但判定为待错题（非 correct）', () => {
    const fillQ: Question = {
      ...byId.get(ids[4])!,
      blanks: [{ answer: 'a' }, { answer: 'b' }],
    };
    const m = new Map([[fillQ.id, fillQ]]);
    const { grades, outcomes } = gradeExamAtSubmit([fillQ.id], { [fillQ.id]: { blanks: ['a', 'x'] } }, m);
    expect(grades[fillQ.id].verdict).toBe('partial');
    expect(grades[fillQ.id].ratio).toBe(0.5);
    expect(outcomes[0].kind).toBe('wrong');
  });

  it('scoreExam 以 100 分为满分；待批改不计入已评得分', () => {
    const attempt = {
      id: 'e1',
      title: '测试卷',
      config: baseConfig(),
      subjectIds: ['discrete'] as const,
      questionIds: ids,
      answers: {},
      grades: {
        [ids[0]]: { verdict: 'correct' as const, ratio: 1, source: 'local' as const },
        [ids[1]]: { verdict: 'wrong' as const, ratio: 0, source: 'local' as const },
        [ids[2]]: { verdict: 'correct' as const, ratio: 1, source: 'local' as const },
        [ids[3]]: { verdict: 'correct' as const, ratio: 1, source: 'local' as const },
        [ids[4]]: { verdict: 'correct' as const, ratio: 1, source: 'local' as const },
        [ids[5]]: { verdict: 'pending' as const, ratio: 0, source: 'pending' as const },
        [ids[6]]: { verdict: 'pending' as const, ratio: 0, source: 'pending' as const },
      },
      flagged: [],
      startedAt: 0,
      submittedAt: 1000,
      durationSec: 1,
    };
    const score = scoreExam(attempt as never, byId, subjects);
    expect(score.earned).toBeGreaterThan(0);
    expect(score.pendingCount).toBe(2);
    expect(score.isComplete).toBe(false);
    // 满分 100；一道单选题答错（权重 2 / 总权重 22），因此待批改全部答对后最高为 100 - 2/22*100
    expect(score.earned + score.pendingMax).toBeCloseTo(100 - (2 / 22) * 100, 1);
    expect(score.correctCount).toBe(4);
    expect(score.wrongCount).toBe(1);
    expect(score.byType.reduce((n, b) => n + b.total, 0)).toBe(7);
  });

  it('全部批改后满分为 100，且 complete 为 true', () => {
    const attempt = {
      id: 'e2',
      title: '测试卷',
      config: baseConfig(),
      subjectIds: ['discrete'] as const,
      questionIds: ids,
      answers: {},
      grades: Object.fromEntries(
        ids.map((id) => [id, { verdict: 'correct' as const, ratio: 1, source: 'local' as const }]),
      ),
      flagged: [],
      startedAt: 0,
      submittedAt: 1000,
      durationSec: 1,
    };
    const score = scoreExam(attempt as never, byId, subjects);
    expect(score.isComplete).toBe(true);
    expect(score.earned).toBeCloseTo(100, 5);
    expect(score.correctCount).toBe(7);
  });
});
