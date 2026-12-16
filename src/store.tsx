import React, { createContext, useContext, useEffect, useReducer } from 'react';
import { sanitizeStoredBanks } from './lib/bankImport';
import { logger } from './lib/logger';
import type {
  AppState,
  CustomBank,
  DayStats,
  ExamAttempt,
  ExamDraft,
  ExamGrade,
  ExamQuestionOutcome,
  GradeResult,
  HistoryEntry,
  ProgressEntry,
  Settings,
  StreakState,
  StudyRating,
  SubjectId,
  UserAnswer,
  WrongEntry,
} from './types';
import { DAY_MS, dateKey, masteryAfterCorrect, nextDueAfterCorrect, nextDueForRating, updateStreak } from './lib/scheduler';

export const STORAGE_KEY = 'shifen.state.v1';
export const STATE_VERSION = 1;

export const DEFAULT_SETTINGS: Settings = {
  apiKey: '',
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  aiAutoGrade: true,
  dailyGoal: 20,
  theme: 'light',
  randomizeOptions: false,
  autoNextChoice: true,
};

export function createInitialState(): AppState {
  return {
    version: STATE_VERSION,
    settings: { ...DEFAULT_SETTINGS },
    progress: {},
    wrong: {},
    daily: {},
    streak: { current: 0, longest: 0, lastActiveDate: null },
    history: [],
    exams: [],
    examDraft: null,
    customBanks: [],
  };
}

export function emptyProgress(): ProgressEntry {
  return { seen: 0, correct: 0, wrong: 0, streak: 0, mastery: 0, lastSeen: null, dueAt: null };
}

function emptyDay(): DayStats {
  return { study: 0, answered: 0, correct: 0, wrong: 0 };
}

function ensureDay(daily: Record<string, DayStats>, key: string): DayStats {
  return daily[key] ?? emptyDay();
}

interface ProgressOutcome {
  correct: boolean;
  now: number;
  /** how the wrongbook should react */
  wrongbook: 'none' | 'record' | 'resolve';
}

/** 更新 progress + wrongbook（纯函数） */
function applyOutcome(
  progress: Record<string, ProgressEntry>,
  wrong: Record<string, WrongEntry>,
  qid: string,
  outcome: ProgressOutcome,
): { progress: Record<string, ProgressEntry>; wrong: Record<string, WrongEntry> } {
  const prev = progress[qid] ?? emptyProgress();
  const { correct, now } = outcome;
  let nextProgress: ProgressEntry;
  if (correct) {
    const streak = prev.streak + 1;
    nextProgress = {
      ...prev,
      seen: prev.seen + 1,
      correct: prev.correct + 1,
      streak,
      mastery: masteryAfterCorrect(prev.mastery, streak),
      lastSeen: now,
      dueAt: nextDueAfterCorrect(now, streak),
    };
  } else {
    nextProgress = {
      ...prev,
      seen: prev.seen + 1,
      wrong: prev.wrong + 1,
      streak: 0,
      mastery: 0,
      lastSeen: now,
      dueAt: now + 10 * 60 * 1000,
    };
  }
  let nextWrong = wrong;
  if (correct && outcome.wrongbook === 'resolve') {
    const w = wrong[qid];
    if (w && !w.resolved) {
      const cs = w.correctStreak + 1;
      const resolved = cs >= 2;
      nextWrong = {
        ...wrong,
        [qid]: { ...w, correctStreak: cs, resolved, resolvedAt: resolved ? now : null },
      };
    }
  } else if (!correct && outcome.wrongbook === 'record') {
    const w = wrong[qid];
    nextWrong = {
      ...wrong,
      [qid]: {
        wrongCount: (w?.wrongCount ?? 0) + 1,
        addedAt: w?.addedAt ?? now,
        lastWrongAt: now,
        correctStreak: 0,
        resolved: false,
        resolvedAt: null,
        manual: w?.manual ?? false,
      },
    };
  }
  return {
    progress: { ...progress, [qid]: nextProgress },
    wrong: nextWrong,
  };
}

function touchDaily(
  daily: Record<string, DayStats>,
  now: number,
  patch: Partial<DayStats>,
): Record<string, DayStats> {
  const key = dateKey(now);
  const prev = ensureDay(daily, key);
  const next: DayStats = {
    study: prev.study + (patch.study ?? 0),
    answered: prev.answered + (patch.answered ?? 0),
    correct: prev.correct + (patch.correct ?? 0),
    wrong: prev.wrong + (patch.wrong ?? 0),
  };
  return { ...daily, [key]: next };
}

export type AppAction =
  | { type: 'UPDATE_SETTINGS'; patch: Partial<Settings> }
  | { type: 'RATE_CARD'; qid: string; rating: StudyRating; now: number }
  | { type: 'RECORD_PRACTICE'; qid: string; correct: boolean; mode: 'test' | 'program' | 'wrong'; now: number }
  | {
      type: 'SUBMIT_EXAM';
      attempt: ExamAttempt;
      outcomes: ExamQuestionOutcome[];
      now: number;
    }
  | { type: 'GRADE_EXAM_QUESTION'; examId: string; qid: string; grade: ExamGrade; correct: boolean; now: number }
  | { type: 'ADD_EXAM_DRAFT'; draft: ExamDraft }
  | { type: 'UPDATE_EXAM_DRAFT'; answers?: Record<string, UserAnswer>; flagged?: string[] }
  | { type: 'CLEAR_EXAM_DRAFT' }
  | { type: 'ADD_HISTORY'; entry: HistoryEntry }
  | { type: 'ADD_WRONG'; qid: string; now: number }
  | { type: 'RESOLVE_WRONG'; qid: string; now: number }
  | { type: 'REOPEN_WRONG'; qid: string; now: number }
  | { type: 'DELETE_WRONG'; qid: string }
  | { type: 'TOGGLE_BOOKMARK'; qid: string }
  | { type: 'IMPORT_STATE'; state: Partial<AppState> }
  | { type: 'ADD_CUSTOM_BANK'; bank: CustomBank }
  | { type: 'DELETE_CUSTOM_BANK'; bankId: string }
  | { type: 'RESET_LEARNING' };

export function reducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case 'UPDATE_SETTINGS': {
      return { ...state, settings: { ...state.settings, ...action.patch } };
    }

    case 'RATE_CARD': {
      const { qid, rating, now } = action;
      const prev = state.progress[qid] ?? emptyProgress();
      let next: ProgressEntry;
      if (rating === 'good') {
        const streak = prev.streak + 1;
        next = {
          ...prev,
          seen: prev.seen + 1,
          correct: prev.correct + 1,
          streak,
          mastery: masteryAfterCorrect(prev.mastery, streak),
          lastSeen: now,
          dueAt: nextDueAfterCorrect(now, streak),
        };
      } else if (rating === 'hard') {
        next = {
          ...prev,
          seen: prev.seen + 1,
          streak: 0,
          mastery: Math.max(0, prev.mastery - 1),
          lastSeen: now,
          dueAt: nextDueForRating(now, rating, 0),
        };
      } else {
        next = {
          ...prev,
          seen: prev.seen + 1,
          wrong: prev.wrong + 1,
          streak: 0,
          mastery: 0,
          lastSeen: now,
          dueAt: nextDueForRating(now, rating, 0),
        };
      }
      return {
        ...state,
        progress: { ...state.progress, [qid]: next },
        daily: touchDaily(state.daily, now, { study: 1 }),
        streak: updateStreak(state.streak, now),
      };
    }

    case 'RECORD_PRACTICE': {
      const { qid, correct, mode, now } = action;
      const wrongbook = mode === 'program' ? 'none' : correct ? 'resolve' : 'record';
      const applied = applyOutcome(state.progress, state.wrong, qid, { correct, now, wrongbook });
      return {
        ...state,
        progress: applied.progress,
        wrong: applied.wrong,
        daily: touchDaily(state.daily, now, { answered: 1, correct: correct ? 1 : 0, wrong: correct ? 0 : 1 }),
        streak: updateStreak(state.streak, now),
      };
    }

    case 'SUBMIT_EXAM': {
      const { attempt, outcomes, now } = action;
      let progress = state.progress;
      let wrong = state.wrong;
      let correctCount = 0;
      let wrongCount = 0;
      for (const outcome of outcomes) {
        if (outcome.kind === 'pending') continue;
        const correct = outcome.kind === 'correct';
        const applied = applyOutcome(progress, wrong, outcome.qid, {
          correct,
          now,
          wrongbook: correct ? 'resolve' : 'record',
        });
        progress = applied.progress;
        wrong = applied.wrong;
        if (correct) correctCount++;
        else wrongCount++;
      }
      const dailyPatch: Partial<DayStats> = { answered: outcomes.length, correct: correctCount, wrong: wrongCount };
      return {
        ...state,
        progress,
        wrong,
        exams: [attempt, ...state.exams].slice(0, 60),
        examDraft: null,
        daily: touchDaily(state.daily, now, dailyPatch),
        streak: updateStreak(state.streak, now),
      };
    }

    case 'GRADE_EXAM_QUESTION': {
      const { examId, qid, grade, correct, now } = action;
      if (grade.verdict === 'pending') return state;
      const exam = state.exams.find((e) => e.id === examId);
      if (!exam) return state;
      const existing = exam.grades[qid];
      if (existing && existing.verdict !== 'pending') return state;
      const updatedExam: ExamAttempt = {
        ...exam,
        grades: { ...exam.grades, [qid]: grade },
      };
      const applied = applyOutcome(state.progress, state.wrong, qid, {
        correct,
        now,
        wrongbook: correct ? 'resolve' : 'record',
      });
      return {
        ...state,
        exams: state.exams.map((e) => (e.id === examId ? updatedExam : e)),
        progress: applied.progress,
        wrong: applied.wrong,
        daily: touchDaily(state.daily, now, { correct: correct ? 1 : 0, wrong: correct ? 0 : 1 }),
        streak: updateStreak(state.streak, now),
      };
    }

    case 'ADD_EXAM_DRAFT':
      return { ...state, examDraft: action.draft };
    case 'UPDATE_EXAM_DRAFT': {
      if (!state.examDraft) return state;
      return {
        ...state,
        examDraft: {
          ...state.examDraft,
          ...(action.answers !== undefined ? { answers: action.answers } : {}),
          ...(action.flagged !== undefined ? { flagged: action.flagged } : {}),
        },
      };
    }
    case 'CLEAR_EXAM_DRAFT':
      return { ...state, examDraft: null };

    case 'ADD_HISTORY': {
      if (state.history.some((h) => h.id === action.entry.id)) return state;
      return { ...state, history: [action.entry, ...state.history].slice(0, 80) };
    }

    case 'ADD_WRONG': {
      const existing = state.wrong[action.qid];
      return {
        ...state,
        wrong: {
          ...state.wrong,
          [action.qid]: existing
            ? { ...existing, resolved: false, resolvedAt: null, correctStreak: 0, manual: true }
            : {
                wrongCount: 0,
                addedAt: action.now,
                lastWrongAt: null,
                correctStreak: 0,
                resolved: false,
                resolvedAt: null,
                manual: true,
              },
        },
      };
    }
    case 'RESOLVE_WRONG': {
      const existing = state.wrong[action.qid];
      if (!existing) return state;
      return {
        ...state,
        wrong: { ...state.wrong, [action.qid]: { ...existing, resolved: true, resolvedAt: action.now } },
      };
    }
    case 'REOPEN_WRONG': {
      const existing = state.wrong[action.qid];
      if (!existing) return state;
      return {
        ...state,
        wrong: {
          ...state.wrong,
          [action.qid]: { ...existing, resolved: false, resolvedAt: null, correctStreak: 0, addedAt: action.now },
        },
      };
    }
    case 'DELETE_WRONG': {
      const next = { ...state.wrong };
      delete next[action.qid];
      return { ...state, wrong: next };
    }

    case 'TOGGLE_BOOKMARK': {
      const prev = state.progress[action.qid] ?? emptyProgress();
      return {
        ...state,
        progress: {
          ...state.progress,
          [action.qid]: { ...prev, bookmarked: !prev.bookmarked },
        },
      };
    }

    case 'ADD_CUSTOM_BANK': {
      const exists = state.customBanks.some((b) => b.id === action.bank.id);
      return {
        ...state,
        customBanks: exists
          ? state.customBanks.map((b) => (b.id === action.bank.id ? action.bank : b))
          : [...state.customBanks, action.bank],
      };
    }

    case 'DELETE_CUSTOM_BANK': {
      const bank = state.customBanks.find((b) => b.id === action.bankId);
      if (!bank) return state;
      // 删除自定义科目时，一并删除追加到它的题库包；删除追加包只移除它自己
      const removeIds = new Set<string>([bank.id]);
      if (bank.mode === 'subject') {
        for (const b of state.customBanks) {
          if (b.mode === 'append' && b.targetSubjectId === bank.id) removeIds.add(b.id);
        }
      }
      const removedQids = new Set<string>();
      for (const b of state.customBanks) {
        if (!removeIds.has(b.id)) continue;
        for (const q of b.questions) removedQids.add(q.id);
      }
      const progress = { ...state.progress };
      const wrong = { ...state.wrong };
      for (const qid of removedQids) {
        delete progress[qid];
        delete wrong[qid];
      }
      return {
        ...state,
        customBanks: state.customBanks.filter((b) => !removeIds.has(b.id)),
        progress,
        wrong,
      };
    }

    case 'IMPORT_STATE': {
      // 即使有人绕过界面直接 dispatch，也只按已知字段重建，不把任意顶层键带入状态
      const safe = sanitizeLoaded(action.state);
      const hasBankList = Array.isArray((action.state as Partial<AppState>).customBanks);
      return {
        ...safe,
        version: STATE_VERSION,
        // 备份不恢复未完成草稿
        examDraft: null,
        // 旧版备份没有 customBanks 字段时保留当前设备上已导入的题库；新版备份则以备份为准
        customBanks: hasBankList ? safe.customBanks : state.customBanks,
        settings: {
          ...safe.settings,
          // 导入备份永远不覆盖当前浏览器里的 API Key（确认框承诺“API Key 会保留”）
          apiKey: state.settings.apiKey,
        },
      };
    }

    case 'RESET_LEARNING':
      return {
        ...state,
        progress: {},
        wrong: {},
        daily: {},
        streak: { current: 0, longest: 0, lastActiveDate: null },
        history: [],
        exams: [],
        examDraft: null,
      };

    default:
      return state;
  }
}

function sanitizeLoaded(raw: unknown): AppState {
  const base = createInitialState();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<AppState>;
  return {
    ...base,
    ...obj,
    version: STATE_VERSION,
    settings: { ...base.settings, ...(obj.settings ?? {}) },
    progress: obj.progress && typeof obj.progress === 'object' ? obj.progress : {},
    wrong: obj.wrong && typeof obj.wrong === 'object' ? obj.wrong : {},
    daily: obj.daily && typeof obj.daily === 'object' ? obj.daily : {},
    streak: { ...base.streak, ...(obj.streak ?? {}) },
    history: Array.isArray(obj.history) ? obj.history.slice(0, 80) : [],
    exams: Array.isArray(obj.exams) ? obj.exams.slice(0, 60) : [],
    examDraft: obj.examDraft ?? null,
    customBanks: sanitizeStoredBanks(obj.customBanks),
  };
}

let lastPersistErrorLogAt = 0;

export function loadState(): AppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      logger.debug('storage', '未找到本地学习数据，使用初始状态');
      return createInitialState();
    }
    const state = sanitizeLoaded(JSON.parse(raw));
    logger.debug('storage', '本地学习数据已加载', {
      progress: Object.keys(state.progress).length,
      wrong: Object.keys(state.wrong).length,
      exams: state.exams.length,
      customBanks: state.customBanks.length,
    });
    return state;
  } catch (e) {
    logger.error('storage', '读取本地学习数据失败，已回退为空状态', {
      error: e instanceof Error ? e.message : String(e),
    });
    return createInitialState();
  }
}

/** 清理历史/导出用：移除 API Key 与未完成草稿 */
export function stateForExport(state: AppState): Record<string, unknown> {
  return {
    app: 'shifen',
    exportedAt: new Date().toISOString(),
    version: STATE_VERSION,
    settings: { ...state.settings, apiKey: '' },
    progress: state.progress,
    wrong: state.wrong,
    daily: state.daily,
    streak: state.streak,
    history: state.history,
    exams: state.exams,
    customBanks: state.customBanks,
  };
}

interface AppContextValue {
  state: AppState;
  dispatch: React.Dispatch<AppAction>;
}

const AppContext = createContext<AppContextValue | null>(null);
AppContext.displayName = 'ShifenAppContext';

export function AppStoreProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(reducer, undefined, loadState);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      } catch (e) {
        // localStorage 写入失败（空间不足/隐私模式）不影响当前会话；最多每 60 秒记一条日志，避免刷屏
        const now = Date.now();
        if (now - lastPersistErrorLogAt > 60_000) {
          lastPersistErrorLogAt = now;
          logger.error('storage', '保存学习数据失败（可能存储空间不足或被禁用）', {
            error: e instanceof Error ? e.message : String(e),
          });
        }
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [state]);

  return <AppContext.Provider value={{ state, dispatch }}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppStoreProvider');
  return ctx;
}

// ---------- 派生统计工具 ----------
export function isDue(entry: ProgressEntry | undefined, now: number): boolean {
  return !!entry && entry.dueAt !== null && entry.dueAt <= now;
}

export function todayStudyCount(daily: Record<string, DayStats>, now: number): number {
  const d = daily[dateKey(now)];
  return d ? d.study + d.answered : 0;
}

export function weeklySeries(daily: Record<string, DayStats>, now: number, days = 7): { key: string; label: string; effort: number; correct: number; wrong: number }[] {
  const out: { key: string; label: string; effort: number; correct: number; wrong: number }[] = [];
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  for (let i = days - 1; i >= 0; i--) {
    const ts = now - i * DAY_MS;
    const key = dateKey(ts);
    const d = daily[key];
    out.push({
      key,
      label: i === 0 ? '今天' : `周${weekdays[new Date(ts).getDay()]}`,
      effort: d ? d.study + d.answered : 0,
      correct: d?.correct ?? 0,
      wrong: d?.wrong ?? 0,
    });
  }
  return out;
}

export interface SubjectStats {
  total: number;
  mastered: number;
  learning: number;
  unseen: number;
  due: number;
  seen: number;
  correct: number;
  wrong: number;
  accuracy: number | null;
}

export function computeSubjectStats(
  subjectId: SubjectId,
  questions: { id: string }[],
  progress: Record<string, ProgressEntry>,
  now: number,
): SubjectStats {
  let mastered = 0;
  let learning = 0;
  let unseen = 0;
  let due = 0;
  let seen = 0;
  let correct = 0;
  let wrong = 0;
  for (const q of questions) {
    const p = progress[q.id];
    if (!p || p.seen === 0) {
      unseen++;
      continue;
    }
    seen++;
    correct += p.correct;
    wrong += p.wrong;
    if (p.mastery >= 3) mastered++;
    else learning++;
    if (p.dueAt !== null && p.dueAt <= now) due++;
  }
  const attempts = correct + wrong;
  return {
    total: questions.length,
    mastered,
    learning,
    unseen,
    due,
    seen,
    correct,
    wrong,
    accuracy: attempts ? correct / attempts : null,
  };
}

export function wrongActiveCount(wrong: Record<string, WrongEntry>): number {
  return Object.values(wrong).filter((w) => !w.resolved).length;
}

/** 按科目汇总错题 */
export function countWrongBySubject(
  wrong: Record<string, WrongEntry>,
  questions: { id: string; subjectId: SubjectId }[],
): Record<SubjectId, number> {
  const map: Record<SubjectId, number> = {};
  const lookup = new Map(questions.map((q) => [q.id, q.subjectId]));
  for (const [qid, w] of Object.entries(wrong)) {
    if (w.resolved) continue;
    const sid = lookup.get(qid);
    if (sid) map[sid] = (map[sid] ?? 0) + 1;
  }
  return map;
}

export { emptyDay };
