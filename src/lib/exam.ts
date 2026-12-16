import { TYPE_ORDER } from '../config';
import type {
  ExamAttempt,
  ExamConfig,
  ExamGrade,
  ExamQuestionOutcome,
  GradeResult,
  ProgressEntry,
  Question,
  QuestionType,
  Subject,
  SubjectId,
  UserAnswer,
  WrongEntry,
} from '../types';
import { gradeLocalQuestion } from './grading';
import { testPickWeight, weightedPick } from './priority';
import { shuffle } from './utils';

export const TYPE_WEIGHT: Record<QuestionType, number> = {
  single: 2,
  multiple: 3,
  judge: 1,
  fill: 2,
  short: 4,
  code: 8,
};

export type TypeCounts = Record<QuestionType, number>;

export function emptyTypeCounts(): TypeCounts {
  return { single: 0, multiple: 0, judge: 0, fill: 0, short: 0, code: 0 };
}

export function examWeight(q: Question): number {
  return TYPE_WEIGHT[q.type] ?? 1;
}

export function filterExamPool(subjects: Subject[], config: ExamConfig): Question[] {
  const subjectSet = new Set(config.subjectIds);
  const chapterSet = new Set(config.chapters);
  const pool: Question[] = [];
  for (const subject of subjects) {
    if (!subjectSet.has(subject.id)) continue;
    for (const q of subject.questions) {
      if (chapterSet.size > 0 && !chapterSet.has(q.chapter)) continue;
      if (q.type === 'short' && !config.includeSubjective) continue;
      if (q.type === 'code' && (!config.includeSubjective || !config.includeCode)) continue;
      pool.push(q);
    }
  }
  return pool;
}

/** 根据可用题池与设置计算各题型数量；返回的数量之和可能略少于请求数（例如只剩代码题而代码题有上限） */
export function planExamComposition(pool: Question[], config: ExamConfig): TypeCounts {
  const planned = emptyTypeCounts();
  const target = Math.min(Math.max(1, config.questionCount), pool.length);
  if (target <= 0) return planned;
  const avail = emptyTypeCounts();
  for (const q of pool) avail[q.type]++;

  planned.code = config.includeSubjective && config.includeCode ? Math.min(avail.code, target >= 50 ? 2 : 1) : 0;
  planned.short = config.includeSubjective ? Math.min(avail.short, Math.max(1, Math.round(target * 0.12))) : 0;
  planned.fill = Math.min(avail.fill, Math.round(target * 0.2));
  planned.multiple = Math.min(avail.multiple, Math.round(target * 0.2));
  planned.judge = Math.min(avail.judge, Math.max(1, Math.round(target * 0.15)));
  let used = TYPE_ORDER.reduce((sum, t) => sum + planned[t], 0);
  planned.single = Math.min(avail.single, Math.max(0, target - used));
  used = TYPE_ORDER.reduce((sum, t) => sum + planned[t], 0);

  // 补足：单科题库可能缺少某些题型；代码题保持上限，不强行加题
  const topUpOrder: QuestionType[] = ['single', 'fill', 'short', 'judge', 'multiple'];
  for (const type of topUpOrder) {
    while (used < target && planned[type] < avail[type]) {
      planned[type]++;
      used++;
    }
  }
  return planned;
}

export interface ExamPreview {
  counts: TypeCounts;
  totalCount: number;
  availableCount: number;
  title: string;
  subjectIds: SubjectId[];
  weights: TypeCounts;
}

function examTitle(subjects: Subject[], config: ExamConfig, selected: Question[]): string {
  const usedIds = new Set(selected.map((q) => q.subjectId));
  const names = subjects.filter((s) => usedIds.has(s.id)).map((s) => s.name);
  if (names.length === 0) return '模拟考试';
  if (names.length === 1) {
    if (config.chapters.length > 0) return `${names[0]} · 章节专项`;
    return `${names[0]} · 模拟考试`;
  }
  return '综合模拟考试';
}

export function previewExam(subjects: Subject[], config: ExamConfig): ExamPreview {
  const pool = filterExamPool(subjects, config);
  const counts = planExamComposition(pool, config);
  const totalCount = TYPE_ORDER.reduce((sum, t) => sum + counts[t], 0);
  // 推断标题中的科目：只有对应题型会被抽到时才算入
  const usedIds = new Set<SubjectId>();
  for (const q of pool) {
    if (counts[q.type] > 0) usedIds.add(q.subjectId);
  }
  const pseudoSelected = [...usedIds].map((id) => ({ subjectId: id }) as Question);
  return {
    counts,
    totalCount,
    availableCount: pool.length,
    title: examTitle(subjects, config, pseudoSelected),
    subjectIds: config.subjectIds,
    weights: { ...TYPE_WEIGHT },
  };
}

export interface BuiltExamPaper {
  questions: Question[];
  counts: TypeCounts;
  title: string;
  requestedCount: number;
  actualCount: number;
}

export function buildExamPaper(subjects: Subject[], config: ExamConfig, rng: () => number = Math.random): BuiltExamPaper {
  const pool = filterExamPool(subjects, config);
  const counts = planExamComposition(pool, config);
  const byType = new Map<QuestionType, Question[]>();
  for (const q of pool) {
    const list = byType.get(q.type) ?? [];
    list.push(q);
    byType.set(q.type, list);
  }
  const selected: Question[] = [];
  for (const type of TYPE_ORDER) {
    const n = counts[type];
    if (!n) continue;
    const candidates = byType.get(type) ?? [];
    const picked = shuffle(candidates, rng).slice(0, n);
    selected.push(...picked);
  }
  // 按题型顺序排列，同题型内部保持随机顺序
  const typeIndex = new Map(TYPE_ORDER.map((t, i) => [t, i]));
  selected.sort((a, b) => (typeIndex.get(a.type) ?? 99) - (typeIndex.get(b.type) ?? 99));
  const actualCounts = emptyTypeCounts();
  for (const q of selected) actualCounts[q.type]++;
  return {
    questions: selected,
    counts: actualCounts,
    title: examTitle(subjects, config, selected),
    requestedCount: config.questionCount,
    actualCount: selected.length,
  };
}

// ---------------- 即时测试抽题 ----------------
export type TestOrder = 'random' | 'sequential';

export interface TestPickConfig {
  subjectIds: SubjectId[];
  chapters: string[];
  types: QuestionType[];
  count: number;
  order: TestOrder;
}

export interface TestPool {
  questions: Question[];
  availableCount: number;
}

export function filterTestPool(subjects: Subject[], config: TestPickConfig): TestPool {
  const subjectSet = new Set(config.subjectIds);
  const chapterSet = new Set(config.chapters);
  const typeSet = new Set(config.types);
  const questions: Question[] = [];
  for (const subject of subjects) {
    if (!subjectSet.has(subject.id)) continue;
    for (const q of subject.questions) {
      if (typeSet.size > 0 && !typeSet.has(q.type)) continue;
      if (chapterSet.size > 0 && !chapterSet.has(q.chapter)) continue;
      questions.push(q);
    }
  }
  return { questions, availableCount: questions.length };
}

export interface TestPriorityContext {
  progress: Record<string, ProgressEntry>;
  wrong: Record<string, WrongEntry>;
  now: number;
}

export function pickTestQuestions(
  subjects: Subject[],
  config: TestPickConfig,
  rng: () => number = Math.random,
  priority?: TestPriorityContext,
): Question[] {
  const { questions } = filterTestPool(subjects, config);
  const count = Math.max(0, config.count);
  if (config.order === 'sequential') return [...questions].slice(0, count);
  if (priority) {
    // 即时测试：错题/到期题权重更高；24 小时内刚答对过的题明显降权。
    return weightedPick(
      questions,
      (q) => testPickWeight(priority.progress[q.id], priority.wrong[q.id], priority.now),
      count,
      rng,
    );
  }
  return shuffle(questions, rng).slice(0, count);
}

// ---------------- 考试计分 ----------------

export interface ExamScoreBreakdown {
  key: string;
  label: string;
  total: number;
  correct: number;
  partial: number;
  wrong: number;
  pending: number;
  earned: number;
  max: number;
}

export interface ExamScore {
  /** 原始加权得分（0–100） */
  earned: number;
  percent: number;
  pendingCount: number;
  pendingMax: number;
  correctCount: number;
  partialCount: number;
  wrongCount: number;
  gradedCount: number;
  isComplete: boolean;
  bySubject: ExamScoreBreakdown[];
  byType: ExamScoreBreakdown[];
  totalWeight: number;
}

export function scoreExam(attempt: ExamAttempt, questionById: Map<string, Question>, subjects: Subject[]): ExamScore {
  const questions = attempt.questionIds.map((id) => questionById.get(id)).filter((q): q is Question => !!q);
  const totalWeight = questions.reduce((sum, q) => sum + examWeight(q), 0) || 1;
  let earned = 0;
  let pendingMax = 0;
  let correctCount = 0;
  let partialCount = 0;
  let wrongCount = 0;
  let pendingCount = 0;
  const subjectMap = new Map<SubjectId, ExamScoreBreakdown>();
  const typeMap = new Map<QuestionType, ExamScoreBreakdown>();
  const subjectName = new Map(subjects.map((s) => [s.id, s.name]));

  for (const q of questions) {
    const grade = attempt.grades[q.id];
    const weight = examWeight(q);
    const max = (weight / totalWeight) * 100;
    const verdict = grade?.verdict ?? 'pending';
    let earnedQ = 0;
    let isPending = verdict === 'pending';
    if (isPending) {
      pendingCount++;
      pendingMax += max;
    } else {
      const ratio = grade?.ratio ?? 0;
      earnedQ = max * Math.max(0, Math.min(1, ratio));
      earned += earnedQ;
      if (verdict === 'correct') correctCount++;
      else if (verdict === 'partial') partialCount++;
      else wrongCount++;
    }
    // subject breakdown
    let sb = subjectMap.get(q.subjectId);
    if (!sb) {
      sb = { key: q.subjectId, label: subjectName.get(q.subjectId) || q.subjectId, total: 0, correct: 0, partial: 0, wrong: 0, pending: 0, earned: 0, max: 0 };
      subjectMap.set(q.subjectId, sb);
    }
    sb.total++;
    sb.max += max;
    if (isPending) sb.pending++;
    else {
      sb.earned += earnedQ;
      if (verdict === 'correct') sb.correct++;
      else if (verdict === 'partial') sb.partial++;
      else sb.wrong++;
    }
    // type breakdown
    let tb = typeMap.get(q.type);
    if (!tb) {
      tb = { key: q.type, label: q.type, total: 0, correct: 0, partial: 0, wrong: 0, pending: 0, earned: 0, max: 0 };
      typeMap.set(q.type, tb);
    }
    tb.total++;
    tb.max += max;
    if (isPending) tb.pending++;
    else {
      tb.earned += earnedQ;
      if (verdict === 'correct') tb.correct++;
      else if (verdict === 'partial') tb.partial++;
      else tb.wrong++;
    }
  }
  return {
    earned,
    percent: earned,
    pendingCount,
    pendingMax,
    correctCount,
    partialCount,
    wrongCount,
    gradedCount: questions.length - pendingCount,
    isComplete: pendingCount === 0,
    bySubject: [...subjectMap.values()],
    byType: [...typeMap.values()],
    totalWeight,
  };
}

export interface SubmittedExamGrades {
  grades: Record<string, ExamGrade>;
  outcomes: ExamQuestionOutcome[];
}

/** 交卷时：客观题与填空题本地判分；简答/程序题标记待批改（AI 或自评） */
export function gradeExamAtSubmit(questionIds: string[], answers: Record<string, UserAnswer>, questionById: Map<string, Question>): SubmittedExamGrades {
  const grades: Record<string, ExamGrade> = {};
  const outcomes: ExamQuestionOutcome[] = [];
  for (const qid of questionIds) {
    const q = questionById.get(qid);
    if (!q) continue;
    if (q.type === 'short' || q.type === 'code') {
      grades[qid] = { verdict: 'pending', ratio: 0, source: 'pending' };
      outcomes.push({ qid, kind: 'pending' });
      continue;
    }
    const local: GradeResult = gradeLocalQuestion(q, answers[qid] ?? {});
    grades[qid] = { verdict: local.verdict, ratio: local.ratio, source: 'local', feedback: local.feedback };
    outcomes.push({ qid, kind: local.verdict === 'correct' ? 'correct' : 'wrong' });
  }
  return { grades, outcomes };
}
