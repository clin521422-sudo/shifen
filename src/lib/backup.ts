import { DEFAULT_SETTINGS, STATE_VERSION, createInitialState } from '../store';
import { parseStoredBank } from './bankImport';
import type {
  AppState,
  CustomBank,
  DayStats,
  ExamAttempt,
  ExamConfig,
  ExamGrade,
  HistoryEntry,
  ProgressEntry,
  Settings,
  StreakState,
  SubjectId,
  UserAnswer,
  WrongEntry,
} from '../types';

/**
 * 备份导入校验。
 *
 * 原则：只接受「拾分」自己导出的完整备份，字段级别严格校验；任何一项不合法都整体拒绝，
 * 不做“猜着导入”。这样脏文件既不会清空现有学习数据，也不会让页面在渲染时崩溃。
 */
export type BackupValidationResult = { ok: true; state: AppState } | { ok: false; error: string };

const HISTORY_KINDS = ['study', 'test', 'wrong', 'program'] as const;
const VERDICTS = ['correct', 'partial', 'wrong', 'pending'] as const;
const GRADE_SOURCES = ['local', 'ai', 'self', 'pending'] as const;

class BackupError extends Error {}

function fail(message: string): never {
  throw new BackupError(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) fail(`${label} 格式不正确`);
  return value;
}

function requireNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${label} 必须是数字`);
  return value;
}

function requireNonNegative(value: unknown, label: string): number {
  const n = requireNumber(value, label);
  if (n < 0) fail(`${label} 不能为负数`);
  return n;
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== 'string') fail(`${label} 必须是文本`);
  return value;
}

function requireBoolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') fail(`${label} 必须是布尔值`);
  return value;
}

function nullableNumber(value: unknown, label: string): number | null {
  if (value === null) return null;
  return requireNumber(value, label);
}

function validateSubjectIds(value: unknown, label: string): SubjectId[] {
  if (!Array.isArray(value)) fail(`${label} 必须是数组`);
  return value.map((item, i) => {
    // 内置科目 + 用户导入的自定义科目 + 历史备份里可能存在的旧科目 id（如已移除的 network）
    if (typeof item !== 'string' || !item.trim() || item.length > 100) {
      fail(`${label}[${i}] 不是有效的科目`);
    }
    return item;
  });
}

function validateStringArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) fail(`${label} 必须是数组`);
  return value.map((item, i) => requireString(item, `${label}[${i}]`));
}

function validateSettings(raw: unknown): Settings {
  const obj = requireRecord(raw, 'settings 设置');
  const next: Settings = { ...DEFAULT_SETTINGS, apiKey: '' };

  // apiKey 永不从备份导入（由当前浏览器保留）；其余设置逐项校验，类型不对就拒绝
  if (obj.baseUrl !== undefined) next.baseUrl = requireString(obj.baseUrl, 'settings.baseUrl');
  if (obj.model !== undefined) next.model = requireString(obj.model, 'settings.model');
  if (obj.aiAutoGrade !== undefined) next.aiAutoGrade = requireBoolean(obj.aiAutoGrade, 'settings.aiAutoGrade');
  if (obj.randomizeOptions !== undefined) next.randomizeOptions = requireBoolean(obj.randomizeOptions, 'settings.randomizeOptions');
  if (obj.autoNextChoice !== undefined) next.autoNextChoice = requireBoolean(obj.autoNextChoice, 'settings.autoNextChoice');
  if (obj.dailyGoal !== undefined) {
    const goal = requireNumber(obj.dailyGoal, 'settings.dailyGoal');
    if (goal < 1 || goal > 1000) fail('settings.dailyGoal 超出合理范围');
    next.dailyGoal = Math.round(goal);
  }
  if (obj.theme !== undefined) {
    if (obj.theme !== 'light' && obj.theme !== 'dark') fail('settings.theme 必须是 light 或 dark');
    next.theme = obj.theme;
  }
  return next;
}

function validateProgress(raw: unknown): Record<string, ProgressEntry> {
  const obj = requireRecord(raw, 'progress 学习进度');
  const out: Record<string, ProgressEntry> = {};
  for (const [qid, value] of Object.entries(obj)) {
    if (!qid) continue;
    const item = requireRecord(value, `学习进度 ${qid}`);
    const mastery = requireNonNegative(item.mastery, `学习进度 ${qid}.mastery`);
    if (mastery > 3) fail(`学习进度 ${qid}.mastery 超出 0~3 范围`);
    const entry: ProgressEntry = {
      seen: requireNonNegative(item.seen, `学习进度 ${qid}.seen`),
      correct: requireNonNegative(item.correct, `学习进度 ${qid}.correct`),
      wrong: requireNonNegative(item.wrong, `学习进度 ${qid}.wrong`),
      streak: requireNonNegative(item.streak, `学习进度 ${qid}.streak`),
      mastery,
      lastSeen: nullableNumber(item.lastSeen, `学习进度 ${qid}.lastSeen`),
      dueAt: nullableNumber(item.dueAt, `学习进度 ${qid}.dueAt`),
    };
    if (item.bookmarked !== undefined) entry.bookmarked = requireBoolean(item.bookmarked, `学习进度 ${qid}.bookmarked`);
    out[qid] = entry;
  }
  return out;
}

function validateWrong(raw: unknown): Record<string, WrongEntry> {
  const obj = requireRecord(raw, 'wrong 错题记录');
  const out: Record<string, WrongEntry> = {};
  for (const [qid, value] of Object.entries(obj)) {
    if (!qid) continue;
    const item = requireRecord(value, `错题 ${qid}`);
    const entry: WrongEntry = {
      wrongCount: requireNonNegative(item.wrongCount, `错题 ${qid}.wrongCount`),
      addedAt: requireNumber(item.addedAt, `错题 ${qid}.addedAt`),
      lastWrongAt: nullableNumber(item.lastWrongAt, `错题 ${qid}.lastWrongAt`),
      correctStreak: requireNonNegative(item.correctStreak, `错题 ${qid}.correctStreak`),
      resolved: requireBoolean(item.resolved, `错题 ${qid}.resolved`),
      resolvedAt: nullableNumber(item.resolvedAt, `错题 ${qid}.resolvedAt`),
    };
    if (item.manual !== undefined) entry.manual = requireBoolean(item.manual, `错题 ${qid}.manual`);
    out[qid] = entry;
  }
  return out;
}

function validateDaily(raw: unknown): Record<string, DayStats> {
  const obj = requireRecord(raw, 'daily 每日统计');
  const out: Record<string, DayStats> = {};
  for (const [day, value] of Object.entries(obj)) {
    const item = requireRecord(value, `每日统计 ${day}`);
    out[day] = {
      study: requireNonNegative(item.study, `每日统计 ${day}.study`),
      answered: requireNonNegative(item.answered, `每日统计 ${day}.answered`),
      correct: requireNonNegative(item.correct, `每日统计 ${day}.correct`),
      wrong: requireNonNegative(item.wrong, `每日统计 ${day}.wrong`),
    };
  }
  return out;
}

function validateStreak(raw: unknown): StreakState {
  const obj = requireRecord(raw, 'streak 连续学习');
  return {
    current: requireNonNegative(obj.current, 'streak.current'),
    longest: requireNonNegative(obj.longest, 'streak.longest'),
    lastActiveDate:
      obj.lastActiveDate === null || obj.lastActiveDate === undefined
        ? null
        : requireString(obj.lastActiveDate, 'streak.lastActiveDate'),
  };
}

function validateHistory(raw: unknown): HistoryEntry[] {
  if (!Array.isArray(raw)) fail('history 学习历史必须是数组');
  return raw.map((value, index) => {
    const label = `history[${index}]`;
    const item = requireRecord(value, label);
    if (!HISTORY_KINDS.includes(item.kind as (typeof HISTORY_KINDS)[number])) fail(`${label}.kind 不是有效的学习类型`);
    const entry: HistoryEntry = {
      id: requireString(item.id, `${label}.id`),
      kind: item.kind as HistoryEntry['kind'],
      title: requireString(item.title, `${label}.title`),
      subjectIds: validateSubjectIds(item.subjectIds, `${label}.subjectIds`),
      at: requireNumber(item.at, `${label}.at`),
      total: requireNonNegative(item.total, `${label}.total`),
      correct: requireNonNegative(item.correct, `${label}.correct`),
    };
    if (item.durationSec !== undefined) entry.durationSec = requireNonNegative(item.durationSec, `${label}.durationSec`);
    return entry;
  });
}

function validateExamConfig(raw: unknown, label: string): ExamConfig {
  const obj = requireRecord(raw, label);
  return {
    subjectIds: validateSubjectIds(obj.subjectIds, `${label}.subjectIds`),
    chapters: validateStringArray(obj.chapters, `${label}.chapters`),
    questionCount: requireNonNegative(obj.questionCount, `${label}.questionCount`),
    durationMin: requireNonNegative(obj.durationMin, `${label}.durationMin`),
    includeSubjective: requireBoolean(obj.includeSubjective, `${label}.includeSubjective`),
    includeCode: requireBoolean(obj.includeCode, `${label}.includeCode`),
  };
}

function validateAnswers(raw: unknown, label: string): Record<string, UserAnswer> {
  const obj = requireRecord(raw, label);
  const out: Record<string, UserAnswer> = {};
  for (const [qid, value] of Object.entries(obj)) {
    const item = requireRecord(value, `${label}.${qid}`);
    const answer: UserAnswer = {};
    if (item.choice !== undefined) answer.choice = validateStringArray(item.choice, `${label}.${qid}.choice`);
    if (item.blanks !== undefined) answer.blanks = validateStringArray(item.blanks, `${label}.${qid}.blanks`);
    if (item.text !== undefined) answer.text = requireString(item.text, `${label}.${qid}.text`);
    out[qid] = answer;
  }
  return out;
}

function validateGrades(raw: unknown, label: string): Record<string, ExamGrade> {
  const obj = requireRecord(raw, label);
  const out: Record<string, ExamGrade> = {};
  for (const [qid, value] of Object.entries(obj)) {
    const item = requireRecord(value, `${label}.${qid}`);
    if (!VERDICTS.includes(item.verdict as (typeof VERDICTS)[number])) fail(`${label}.${qid}.verdict 无效`);
    if (!GRADE_SOURCES.includes(item.source as (typeof GRADE_SOURCES)[number])) fail(`${label}.${qid}.source 无效`);
    const ratio = requireNumber(item.ratio, `${label}.${qid}.ratio`);
    if (ratio < 0 || ratio > 1) fail(`${label}.${qid}.ratio 超出 0~1 范围`);
    const grade: ExamGrade = {
      verdict: item.verdict as ExamGrade['verdict'],
      ratio,
      source: item.source as ExamGrade['source'],
    };
    if (item.feedback !== undefined) grade.feedback = requireString(item.feedback, `${label}.${qid}.feedback`);
    out[qid] = grade;
  }
  return out;
}

function validateExams(raw: unknown): ExamAttempt[] {
  if (!Array.isArray(raw)) fail('exams 考试记录必须是数组');
  return raw.map((value, index) => {
    const label = `exams[${index}]`;
    const item = requireRecord(value, label);
    return {
      id: requireString(item.id, `${label}.id`),
      title: requireString(item.title, `${label}.title`),
      config: validateExamConfig(item.config, `${label}.config`),
      subjectIds: validateSubjectIds(item.subjectIds, `${label}.subjectIds`),
      questionIds: validateStringArray(item.questionIds, `${label}.questionIds`),
      answers: validateAnswers(item.answers, `${label}.answers`),
      grades: validateGrades(item.grades, `${label}.grades`),
      flagged: validateStringArray(item.flagged, `${label}.flagged`),
      startedAt: requireNumber(item.startedAt, `${label}.startedAt`),
      submittedAt: requireNumber(item.submittedAt, `${label}.submittedAt`),
      durationSec: requireNonNegative(item.durationSec, `${label}.durationSec`),
    };
  });
}

function validateCustomBanks(value: unknown): CustomBank[] {
  if (!Array.isArray(value)) fail('customBanks 必须是数组');
  if (value.length > 30) fail('customBanks 数量过多（最多 30 个导入题库）');
  const banks: CustomBank[] = [];
  const ids = new Set<string>();
  const qids = new Set<string>();
  value.forEach((item, i) => {
    const parsed = parseStoredBank(item);
    if (!parsed.ok) fail(`customBanks[${i}]：${parsed.error}`);
    const bank = parsed.bank;
    if (ids.has(bank.id)) fail(`customBanks 中存在重复题库 id：${bank.id}`);
    ids.add(bank.id);
    for (const q of bank.questions) {
      if (qids.has(q.id)) fail(`customBanks 中存在重复题目 id：${q.id}`);
      qids.add(q.id);
    }
    banks.push(bank);
  });
  return banks;
}

export function validateBackup(raw: unknown): BackupValidationResult {
  try {
    if (!isRecord(raw)) fail('这不是「拾分」导出的学习数据文件。');
    if (raw.app !== 'shifen') fail('这不是「拾分」导出的学习数据文件。');
    if (raw.version !== STATE_VERSION) fail(`备份版本不受支持（当前仅支持 v${STATE_VERSION}）。`);

    for (const key of ['settings', 'progress', 'wrong', 'daily', 'streak', 'history', 'exams']) {
      if (!(key in raw)) fail(`备份文件不完整：缺少 ${key} 字段。`);
    }

    const base = createInitialState();
    // customBanks 是后加的可选字段：旧版备份没有它时保留当前设备上已导入的题库
    const hasCustomBanks = 'customBanks' in raw;
    const customBanks = hasCustomBanks ? validateCustomBanks(raw.customBanks) : [];
    const state: AppState = {
      ...base,
      version: STATE_VERSION,
      settings: validateSettings(raw.settings),
      progress: validateProgress(raw.progress),
      wrong: validateWrong(raw.wrong),
      daily: validateDaily(raw.daily),
      streak: validateStreak(raw.streak),
      history: validateHistory(raw.history).slice(0, 80),
      exams: validateExams(raw.exams).slice(0, 60),
      // 备份不包含未完成草稿；即使文件里带了也不导入，避免跨设备继续一场旧考试
      examDraft: null,
      customBanks,
    };
    if (!hasCustomBanks) delete (state as Partial<AppState>).customBanks;
    return { ok: true, state };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof BackupError ? err.message : '备份文件内容不完整或格式不正确，无法导入。',
    };
  }
}
