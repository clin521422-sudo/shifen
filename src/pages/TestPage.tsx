import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Clock,
  Code2,
  Eye,
  ListChecks,
  LoaderCircle,
  NotebookPen,
  RotateCcw,
  Sparkles,
  Target,
  XCircle,
} from 'lucide-react';
import { getSubjectTheme, TYPE_FULL_LABEL, TYPE_LABEL, TYPE_ORDER } from '../config';
import { useBank } from '../bank';
import { useApp } from '../store';
import { logger } from '../lib/logger';
import { useUI } from '../ui';
import { useToast } from '../components/Toast';
import type { GradeResult, Question, QuestionType, SubjectId, UserAnswer } from '../types';
import { AIError, isAIConfigured, judgeWithAI } from '../lib/ai';
import { filterTestPool, pickTestQuestions, type TestOrder } from '../lib/exam';
import { gradeLocalQuestion, isAnswerEmpty } from '../lib/grading';
import { cn } from '../lib/cn';
import { formatDuration, uid } from '../lib/utils';
import { PageHeader } from '../components/PageHeader';
import { EmptyState } from '../components/EmptyState';
import { QuestionMeta } from '../components/QuestionMeta';
import {
  AnswerReference,
  ChoiceOptions,
  FillInputs,
  QuestionStem,
  TextAnswerInput,
} from '../components/QuestionParts';
import { AIExplainModal } from '../components/AIExplainModal';
import { ConfirmDialog } from '../components/Modal';
import { ProgressRing } from '../components/ProgressRing';

type CountOption = 10 | 20 | 30 | 50 | 'all';
type TestMode = 'test' | 'wrong';

interface StandardSetup {
  mode: 'test';
  subjectIds: SubjectId[];
  chapters: string[];
  types: QuestionType[];
  count: CountOption;
  order: TestOrder;
}

interface WrongSetup {
  mode: 'wrong';
  subject: SubjectId | 'all';
  count: CountOption;
}

type TestSetup = StandardSetup | WrongSetup;

interface TestResult {
  grade: GradeResult;
  answer: UserAnswer;
  correct: boolean;
}

type Phase = 'answering' | 'grading' | 'awaiting-self' | 'done';

interface TestSessionState {
  id: string;
  mode: TestMode;
  title: string;
  setup: TestSetup;
  subjectIds: SubjectId[];
  questions: Question[];
  index: number;
  draft: UserAnswer;
  results: Record<string, TestResult>;
  stats: { correct: number; wrong: number };
  startedAt: number;
  phase: Phase;
  aiError: string | null;
}

interface TestSummary {
  mode: TestMode;
  title: string;
  setup: TestSetup;
  subjectIds: SubjectId[];
  correct: number;
  wrong: number;
  answered: number;
  totalQuestions: number;
  durationSec: number;
  /** 本轮题目与作答结果，用于“查看全部题目”复盘。 */
  questions: Question[];
  results: Record<string, TestResult>;
}

const COUNT_OPTIONS: CountOption[] = [10, 20, 30, 50, 'all'];
const DEFAULT_TYPES: QuestionType[] = ['single', 'multiple', 'judge', 'fill', 'short'];

function newDraft(): UserAnswer {
  return { choice: [], blanks: [], text: '' };
}

// 即时测试 / 错题重练的断点：保存在单独的 localStorage key，不混入学习数据备份。
const SAVED_TEST_KEY = 'shifen.testSession.v1';

interface StoredTestSession {
  v: number;
  savedAt: number;
  session: TestSessionState;
}

function loadSavedTestSession(): TestSessionState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SAVED_TEST_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredTestSession>;
    if (!parsed || parsed.v !== 1 || !parsed.session) return null;
    const s = parsed.session;
    if (!s || typeof s.id !== 'string' || !Array.isArray(s.questions) || s.questions.length === 0) return null;
    if (!Number.isInteger(s.index) || s.index < 0 || s.index >= s.questions.length) return null;
    if (s.mode !== 'test' && s.mode !== 'wrong') return null;
    if (!s.setup || (s.setup.mode !== 'test' && s.setup.mode !== 'wrong')) return null;
    // 刷新时如果 AI 正在判当前题，回到可重新提交的状态，避免卡在“正在判题”。
    const phase: Phase = s.phase === 'grading' ? 'answering' : s.phase === 'awaiting-self' || s.phase === 'done' ? s.phase : 'answering';
    return {
      ...s,
      draft: s.draft && typeof s.draft === 'object' ? s.draft : newDraft(),
      results: s.results && typeof s.results === 'object' ? s.results : {},
      stats: s.stats && typeof s.stats === 'object' ? s.stats : { correct: 0, wrong: 0 },
      phase,
      aiError: null,
    };
  } catch {
    return null;
  }
}

function saveTestSession(session: TestSessionState) {
  try {
    window.localStorage.setItem(SAVED_TEST_KEY, JSON.stringify({ v: 1, savedAt: Date.now(), session } satisfies StoredTestSession));
  } catch {
    // 存储空间不足或隐私模式时静默失败，不影响本次测试
  }
}

function clearSavedTestSession() {
  try {
    window.localStorage.removeItem(SAVED_TEST_KEY);
  } catch {
    // ignore
  }
}

export function TestPage() {
  const { subjects } = useBank();
  const { state, dispatch } = useApp();
  const { openSettings } = useUI();
  const { toast } = useToast();
  const [searchParams] = useSearchParams();

  const querySubject = searchParams.get('subject') as SubjectId | null;
  const queryMode = searchParams.get('mode');
  const initialMode: TestMode = queryMode === 'wrong' ? 'wrong' : 'test';
  const validQuerySubject = querySubject && subjects.some((s) => s.id === querySubject) ? querySubject : null;

  const [selectedSubjects, setSelectedSubjects] = useState<SubjectId[]>(() =>
    validQuerySubject ? [validQuerySubject] : subjects.map((s) => s.id),
  );
  const [selectedChapters, setSelectedChapters] = useState<string[]>([]);
  const [selectedTypes, setSelectedTypes] = useState<QuestionType[]>(DEFAULT_TYPES);
  const [order, setOrder] = useState<TestOrder>('random');
  const [count, setCount] = useState<CountOption>(20);
  const [wrongSubject, setWrongSubject] = useState<SubjectId | 'all'>(validQuerySubject || 'all');
  const [session, setSession] = useState<TestSessionState | null>(null);
  const [summary, setSummary] = useState<TestSummary | null>(null);
  const [resumeCandidate, setResumeCandidate] = useState<TestSessionState | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [explainQ, setExplainQ] = useState<Question | null>(null);
  const [confirmExit, setConfirmExit] = useState(false);

  const aliveRef = useRef(true);
  const runTokenRef = useRef(0);
  const recordedRef = useRef<Set<string>>(new Set());
  const inFlightRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  // 每次作答/切题后保存本轮进度；刷新或重新打开测试页时可以接着做。
  useEffect(() => {
    if (session) saveTestSession(session);
  }, [session]);

  // 设置页/测试首页：读取未完成的本轮进度，显示“继续上次”的入口。
  useEffect(() => {
    if (session || summary) {
      setResumeCandidate(null);
      return;
    }
    setResumeCandidate(loadSavedTestSession());
  }, [session, summary]);

  // 从外部链接进入时同步科目
  useEffect(() => {
    if (initialMode === 'test') {
      if (validQuerySubject) {
        setSelectedSubjects([validQuerySubject]);
        setSelectedChapters([]);
      }
    } else if (validQuerySubject) {
      setWrongSubject(validQuerySubject);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [querySubject, queryMode]);

  const effectiveChapters = selectedSubjects.length === 1 ? selectedChapters : [];
  const effectiveSingleSubject = selectedSubjects.length === 1 ? selectedSubjects[0] : null;

  const standardPool = useMemo(() => {
    if (initialMode !== 'test') return [];
    return filterTestPool(subjects, {
      subjectIds: selectedSubjects,
      chapters: effectiveChapters,
      types: selectedTypes,
      count: 9999,
      order,
    }).questions;
  }, [subjects, selectedSubjects, effectiveChapters, selectedTypes, order, initialMode]);

  // 题型数量统计不受“已选题型”影响，便于用户看到各题型各有多少题
  const poolCountsSource = useMemo(() => {
    if (initialMode !== 'test') return [];
    return filterTestPool(subjects, {
      subjectIds: selectedSubjects,
      chapters: effectiveChapters,
      types: [],
      count: 9999,
      order,
    }).questions;
  }, [subjects, selectedSubjects, effectiveChapters, order, initialMode]);

  const poolTypeCounts = useMemo(() => {
    const counts: Record<QuestionType, number> = { single: 0, multiple: 0, judge: 0, fill: 0, short: 0, code: 0 };
    for (const q of poolCountsSource) counts[q.type]++;
    return counts;
  }, [poolCountsSource]);

  const activeWrongBySubject = useMemo(() => {
    const counts: Record<SubjectId, number> = {};
    for (const q of subjects.flatMap((s) => s.questions)) {
      if (state.wrong[q.id] && !state.wrong[q.id].resolved) counts[q.subjectId] = (counts[q.subjectId] ?? 0) + 1;
    }
    return counts;
  }, [subjects, state.wrong]);

  const totalActiveWrong = Object.values(activeWrongBySubject).reduce((a, b) => a + b, 0);
  const activeWrongPool = useMemo(() => {
    return subjects
      .flatMap((s) => s.questions)
      .filter((q) => state.wrong[q.id] && !state.wrong[q.id].resolved && (wrongSubject === 'all' || q.subjectId === wrongSubject))
      .sort((a, b) => {
        const wa = state.wrong[a.id];
        const wb = state.wrong[b.id];
        return (wb?.lastWrongAt ?? wb?.addedAt ?? 0) - (wa?.lastWrongAt ?? wa?.addedAt ?? 0);
      });
  }, [subjects, state.wrong, wrongSubject]);

  function buildStandardQuestions(setup: StandardSetup): Question[] {
    return pickTestQuestions(
      subjects,
      {
        subjectIds: setup.subjectIds,
        chapters: setup.chapters,
        types: setup.types,
        count: setup.count === 'all' ? 99999 : setup.count,
        order: setup.order,
      },
      Math.random,
      { progress: state.progress, wrong: state.wrong, now: Date.now() },
    );
  }

  function buildWrongQuestions(setup: WrongSetup): Question[] {
    const list = subjects
      .flatMap((s) => s.questions)
      .filter((q) => state.wrong[q.id] && !state.wrong[q.id].resolved && (setup.subject === 'all' || q.subjectId === setup.subject));
    const ordered = [...list].sort((a, b) => {
      const wa = state.wrong[a.id];
      const wb = state.wrong[b.id];
      return (wb?.lastWrongAt ?? wb?.addedAt ?? 0) - (wa?.lastWrongAt ?? wa?.addedAt ?? 0);
    });
    return setup.count === 'all' ? ordered : ordered.slice(0, setup.count);
  }

  function titleFor(setup: TestSetup): string {
    if (setup.mode === 'wrong') return '错题重练';
    const names = subjects.filter((s) => setup.subjectIds.includes(s.id)).map((s) => s.shortName);
    if (names.length <= 1) return `${names[0] || ''} · 即时测试`;
    return names.length === subjects.length ? '全科综合 · 即时测试' : `${names.join(' + ')} · 即时测试`;
  }

  function resumeSavedTest() {
    if (!resumeCandidate) return;
    const saved = resumeCandidate;
    runTokenRef.current += 1;
    recordedRef.current = new Set(Object.keys(saved.results));
    inFlightRef.current = false;
    setSummary(null);
    setReviewOpen(false);
    setConfirmExit(false);
    setResumeCandidate(null);
    setSession(saved);
    logger.info('test', '继续上次未完成的测试', {
      mode: saved.mode,
      title: saved.title,
      index: saved.index + 1,
      total: saved.questions.length,
      answered: saved.stats.correct + saved.stats.wrong,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function discardSavedTest() {
    clearSavedTestSession();
    setResumeCandidate(null);
    toast('已放弃上次未完成的测试', 'info');
    logger.info('test', '放弃上次未完成的测试');
  }

  function startWithQuestions(setup: TestSetup, questions: Question[]) {
    if (!questions.length) {
      toast('当前范围没有可测试的题目，调整一下条件吧。', 'info');
      return;
    }
    runTokenRef.current += 1;
    recordedRef.current = new Set();
    inFlightRef.current = false;
    clearSavedTestSession();
    setSummary(null);
    setReviewOpen(false);
    setConfirmExit(false);
    const subjectIds = [...new Set(questions.map((q) => q.subjectId))];
    setSession({
      id: uid('test'),
      mode: setup.mode,
      title: titleFor(setup),
      setup,
      subjectIds,
      questions,
      index: 0,
      draft: newDraft(),
      results: {},
      stats: { correct: 0, wrong: 0 },
      startedAt: Date.now(),
      phase: 'answering',
      aiError: null,
    });
    logger.info('test', '开始即时测试', {
      mode: setup.mode,
      title: titleFor(setup),
      questions: questions.length,
      subjectIds,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function startStandard() {
    const setup: StandardSetup = {
      mode: 'test',
      subjectIds: selectedSubjects,
      chapters: effectiveChapters,
      types: selectedTypes,
      count,
      order,
    };
    startWithQuestions(setup, buildStandardQuestions(setup));
  }

  function startWrong() {
    const setup: WrongSetup = { mode: 'wrong', subject: wrongSubject, count };
    startWithQuestions(setup, buildWrongQuestions(setup));
  }

  function restartFrom(setup: TestSetup) {
    const questions = setup.mode === 'wrong' ? buildWrongQuestions(setup) : buildStandardQuestions(setup);
    if (!questions.length) {
      toast(setup.mode === 'wrong' ? '错题本已经清空啦，去测试一下其他题吧。' : '当前范围没有题目了。', 'info');
      return;
    }
    startWithQuestions(setup, questions);
  }

  function toggleSubject(id: SubjectId) {
    setSelectedSubjects((prev) => {
      if (prev.includes(id)) {
        if (prev.length === 1) return prev;
        return prev.filter((x) => x !== id);
      }
      const next = [...prev, id];
      if (next.length > 1) setSelectedChapters([]);
      return next;
    });
  }

  function toggleType(t: QuestionType) {
    setSelectedTypes((prev) => {
      if (prev.includes(t)) {
        if (prev.length === 1) return prev;
        return prev.filter((x) => x !== t);
      }
      return [...prev, t];
    });
  }

  function toggleChapter(id: string) {
    setSelectedChapters((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  // ---------- session logic ----------
  const currentQuestion = session ? session.questions[session.index] : null;

  // 单选/判断：点选即提交（handleOptionSelect），这里负责短暂展示对错后自动进入下一题；
  // 最后一道不自动跳，留给用户查看本轮总结。可在设置里关闭。
  useEffect(() => {
    if (!session || !currentQuestion || !state.settings.autoNextChoice) return;
    if (session.phase !== 'done') return;
    if (currentQuestion.type !== 'single' && currentQuestion.type !== 'judge') return;
    if (session.index + 1 >= session.questions.length) return;
    const t = window.setTimeout(() => nextQuestion(), 1300);
    return () => window.clearTimeout(t);
    // nextQuestion 是当前渲染的闭包；session 变化时会清理旧计时器
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id, session?.phase, session?.index, currentQuestion?.type, state.settings.autoNextChoice, session?.questions.length]);

  function finalizeResult(
    sessionId: string,
    token: number,
    question: Question,
    answer: UserAnswer,
    grade: GradeResult,
    mode: TestMode,
  ) {
    if (!aliveRef.current || token !== runTokenRef.current) return;
    if (recordedRef.current.has(question.id)) return;
    recordedRef.current.add(question.id);
    inFlightRef.current = false;
    const correct = grade.verdict === 'correct';
    dispatch({
      type: 'RECORD_PRACTICE',
      qid: question.id,
      correct,
      mode: mode === 'wrong' ? 'wrong' : 'test',
      now: Date.now(),
    });
    setSession((prev) => {
      if (!prev || prev.id !== sessionId) return prev;
      if (prev.results[question.id]) return prev;
      return {
        ...prev,
        draft: answer,
        phase: 'done',
        aiError: null,
        stats: {
          correct: prev.stats.correct + (correct ? 1 : 0),
          wrong: prev.stats.wrong + (correct ? 0 : 1),
        },
        results: { ...prev.results, [question.id]: { grade, answer, correct } },
      };
    });
  }

  function finishSession(early: boolean) {
    if (!session) return;
    const answered = session.stats.correct + session.stats.wrong;
    clearSavedTestSession();
    setConfirmExit(false);
    if (answered === 0) {
      runTokenRef.current += 1;
      setSession(null);
      return;
    }
    const durationSec = Math.max(1, Math.round((Date.now() - session.startedAt) / 1000));
    const summaryData: TestSummary = {
      mode: session.mode,
      title: session.title,
      setup: session.setup,
      subjectIds: session.subjectIds,
      correct: session.stats.correct,
      wrong: session.stats.wrong,
      answered,
      totalQuestions: session.questions.length,
      durationSec,
      questions: session.questions,
      results: session.results,
    };
    dispatch({
      type: 'ADD_HISTORY',
      entry: {
        id: uid(session.mode === 'wrong' ? 'wrong' : 'test'),
        kind: session.mode === 'wrong' ? 'wrong' : 'test',
        title: session.title,
        subjectIds: session.subjectIds,
        at: Date.now(),
        total: answered,
        correct: session.stats.correct,
        durationSec,
      },
    });
    runTokenRef.current += 1;
    inFlightRef.current = false;
    setSession(null);
    setSummary(summaryData);
    setConfirmExit(false);
    logger.info('test', '即时测试完成', {
      mode: session.mode,
      title: session.title,
      correct: summaryData.correct,
      wrong: summaryData.wrong,
      answered,
      durationSec,
      early,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function requestExit() {
    if (!session) return;
    if (session.stats.correct + session.stats.wrong === 0) {
      finishSession(true);
    } else {
      setConfirmExit(true);
    }
  }

  function nextQuestion() {
    if (!session) return;
    if (session.index + 1 >= session.questions.length) {
      finishSession(false);
      return;
    }
    inFlightRef.current = false;
    setSession({
      ...session,
      index: session.index + 1,
      draft: newDraft(),
      phase: 'answering',
      aiError: null,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function submit(answerArg?: UserAnswer) {
    if (!session || !currentQuestion) return;
    if (session.phase !== 'answering' || inFlightRef.current) return;
    const q = currentQuestion;
    const answer = answerArg ?? session.draft;
    if (isAnswerEmpty(q, answer)) {
      toast('先作答，再提交哦。', 'info');
      return;
    }
    const token = runTokenRef.current;
    const setPhase = (phase: Phase, aiError: string | null = null) => {
      setSession((prev) => (prev && prev.id === session.id ? { ...prev, draft: answer, phase, aiError } : prev));
    };

    if (q.type !== 'short' && q.type !== 'code') {
      const grade = gradeLocalQuestion(q, answer);
      finalizeResult(session.id, token, q, answer, grade, session.mode);
      return;
    }

    if (q.type === 'code') {
      const local = gradeLocalQuestion(q, answer);
      if (local.verdict === 'correct') {
        finalizeResult(session.id, token, q, answer, local, session.mode);
        return;
      }
    }

    const autoAI = settingsAIAvailable(state.settings) && state.settings.aiAutoGrade;
    if (!autoAI) {
      setPhase('awaiting-self');
      return;
    }

    setPhase('grading');
    inFlightRef.current = true;
    try {
      const grade = await judgeWithAI(q, answer.text ?? '', state.settings);
      finalizeResult(session.id, token, q, answer, grade, session.mode);
    } catch (e) {
      if (!aliveRef.current || token !== runTokenRef.current) return;
      inFlightRef.current = false;
      const msg = e instanceof AIError ? e.message : e instanceof Error ? e.message : 'AI 判题失败，请改为自评或稍后重试。';
      setPhase('awaiting-self', msg);
    }
  }

  function handleOptionSelect(key: string) {
    if (!session || !currentQuestion || session.phase !== 'answering') return;
    const q = currentQuestion;
    if (q.type === 'single' || q.type === 'judge') {
      const next = { ...session.draft, choice: [key] };
      submit(next);
    } else {
      const prev = session.draft.choice ?? [];
      const nextChoice = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
      setSession({ ...session, draft: { ...session.draft, choice: nextChoice } });
    }
  }

  async function runManualAI() {
    if (!session || !currentQuestion) return;
    if (session.phase !== 'awaiting-self' || inFlightRef.current) return;
    const q = currentQuestion;
    const answer = session.draft;
    if (isAnswerEmpty(q, answer)) return;
    const token = runTokenRef.current;
    inFlightRef.current = true;
    setSession({ ...session, phase: 'grading', aiError: null });
    try {
      const grade = await judgeWithAI(q, answer.text ?? '', state.settings);
      finalizeResult(session.id, token, q, answer, grade, session.mode);
    } catch (e) {
      if (!aliveRef.current || token !== runTokenRef.current) return;
      inFlightRef.current = false;
      const msg = e instanceof AIError ? e.message : e instanceof Error ? e.message : 'AI 判题失败，请改为自评。';
      setSession((prev) => (prev && prev.id === session.id ? { ...prev, phase: 'awaiting-self', aiError: msg } : prev));
    }
  }

  function selfAssess(verdict: 'correct' | 'partial' | 'wrong') {
    if (!session || !currentQuestion) return;
    if (session.phase !== 'awaiting-self') return;
    const grade: GradeResult = {
      verdict,
      ratio: verdict === 'correct' ? 1 : verdict === 'partial' ? 0.5 : 0,
      source: 'self',
      feedback:
        verdict === 'correct'
          ? '已按自评「答对了」记录。'
          : verdict === 'partial'
            ? '已按自评「部分正确」记录，本题会进入错题本。'
            : '已按自评「没答对」记录，本题会进入错题本。',
    };
    finalizeResult(session.id, runTokenRef.current, currentQuestion, session.draft, grade, session.mode);
  }

  // ============ 测试进行中 ============
  if (session && currentQuestion) {
    const q = currentQuestion;
    const result = session.results[q.id];
    const p = state.progress[q.id];
    const w = state.wrong[q.id];
    const total = session.questions.length;
    const phase = session.phase;
    const progress = (session.index + (phase === 'done' ? 1 : 0)) / total;
    const isChoice = q.type === 'single' || q.type === 'multiple' || q.type === 'judge';
    const isFill = q.type === 'fill';
    const isText = q.type === 'short' || q.type === 'code';
    const draft = session.draft;
    const answered = session.stats.correct + session.stats.wrong;
    const accuracy = answered ? session.stats.correct / answered : null;
    const aiAvailable = isAIConfigured(state.settings);
    const canSubmit = !isAnswerEmpty(q, draft);

    return (
      <div className="page test-page test-session-page">
        <div className="session-top">
          <button type="button" className="btn btn-ghost btn-sm" onClick={requestExit} disabled={phase === 'grading'}>
            <ArrowLeft size={15} />
            退出测试
          </button>
          <div className="session-top-center">
            <span className="session-overline">
              {session.mode === 'wrong' ? <NotebookPen size={14} /> : <ListChecks size={14} />}
              {session.title}
            </span>
            <span className="session-count">
              {session.index + 1} <i>/</i> {total}
            </span>
          </div>
          <div className="session-top-right">
            <span className="test-top-stat ok">
              <Check size={13} />
              {session.stats.correct}
            </span>
            <span className="test-top-stat bad">
              <XCircle size={13} />
              {session.stats.wrong}
            </span>
          </div>
        </div>
        <div className="test-progress">
          <span style={{ width: `${progress * 100}%` }} />
        </div>

        <div className="test-layout">
          <div className="test-main">
            <article className={`question-card ${phase === 'done' ? 'is-done' : ''}`} key={q.id} data-qid={q.id}>
              <div className="question-card-head">
                <QuestionMeta
                  question={q}
                  bookmarked={!!p?.bookmarked}
                  onToggleBookmark={() => dispatch({ type: 'TOGGLE_BOOKMARK', qid: q.id })}
                />
                {session.mode === 'wrong' && w && (
                  <span className="wrong-carry-pill">
                    <NotebookPen size={12} />
                    再答对 {Math.max(0, 2 - w.correctStreak)} 次移出
                  </span>
                )}
                {session.mode === 'test' && w && !w.resolved && (
                  <span className="wrong-carry-pill">
                    <NotebookPen size={12} />
                    来自错题本
                  </span>
                )}
              </div>

              <div className="question-card-body">
                <QuestionStem question={q} />

                {isChoice && (
                  <>
                    {phase === 'done' && result ? (
                      <ChoiceOptions
                        question={q}
                        selected={result.answer.choice ?? []}
                        revealed
                        shuffle={state.settings.randomizeOptions}
                      />
                    ) : (
                      <ChoiceOptions
                        question={q}
                        selected={draft.choice ?? []}
                        onSelect={handleOptionSelect}
                        disabled={phase !== 'answering'}
                        shuffle={state.settings.randomizeOptions}
                      />
                    )}
                    {(q.type === 'single' || q.type === 'judge') && phase === 'answering' && (
                      <div className="choice-hint">
                        {state.settings.autoNextChoice
                          ? '点选选项即提交并校验；短暂显示对错后自动进入下一题（最后一道不自动跳）。'
                          : '点选选项即提交并校验。'}
                      </div>
                    )}
                  </>
                )}

                {isFill && phase === 'done' && result && (
                  <FillInputs
                    question={q}
                    values={result.answer.blanks ?? []}
                    revealed
                    blankResults={result.grade.blankResults}
                  />
                )}
                {isFill && phase !== 'done' && (
                  <FillInputs
                    question={q}
                    values={draft.blanks ?? []}
                    onChange={(i, value) => {
                      const blanks = [...(session.draft.blanks ?? [])];
                      blanks[i] = value;
                      setSession({ ...session, draft: { ...session.draft, blanks } });
                    }}
                    disabled={phase !== 'answering'}
                    onSubmit={() => submit()}
                  />
                )}

                {isText && phase === 'answering' && (
                  <TextAnswerInput
                    question={q}
                    value={draft.text ?? ''}
                    onChange={(value) => setSession({ ...session, draft: { ...session.draft, text: value } })}
                    onSubmit={() => submit()}
                  />
                )}

                {isText && phase === 'grading' && (
                  <div className="grading-panel">
                    <LoaderCircle size={22} className="spin" />
                    <div>
                      <strong>AI 正在判题…</strong>
                      <p>正在对照参考答案检查你的{q.type === 'code' ? '代码' : '回答'}，通常需要 3–10 秒。</p>
                    </div>
                  </div>
                )}

                {isText && phase === 'awaiting-self' && (
                  <>
                    <div className="user-answer-preview">
                      <div className="user-answer-label">
                        <span>你的{q.type === 'code' ? '代码' : '回答'}</span>
                        <span className="user-answer-note">对照下方参考答案，如实自评</span>
                      </div>
                      {q.type === 'code' ? (
                        <pre className="user-code-block">
                          <code>{draft.text ?? ''}</code>
                        </pre>
                      ) : (
                        <div className="user-text-block">{draft.text ?? ''}</div>
                      )}
                    </div>
                    {session.aiError && (
                      <div className="inline-error">
                        <CircleAlert size={16} />
                        <span>{session.aiError}</span>
                      </div>
                    )}
                    <AnswerReference question={q} />
                    <div className="self-assess-panel">
                      <div className="self-assess-head">
                        <div>
                          <strong>对照参考答案，你答得怎么样？</strong>
                          <p>自评会用于记录错题与掌握度，请如实选择。</p>
                        </div>
                        {aiAvailable && (
                          <button type="button" className="btn btn-ai btn-sm" onClick={runManualAI}>
                            <Sparkles size={15} />
                            AI 判题
                          </button>
                        )}
                        {!aiAvailable && (
                          <button type="button" className="btn btn-ghost btn-sm" onClick={openSettings}>
                            配置 AI 判题
                          </button>
                        )}
                      </div>
                      <div className="self-assess-actions">
                        <button type="button" className="self-btn self-correct" onClick={() => selfAssess('correct')}>
                          <Check size={16} />
                          答对了
                        </button>
                        <button type="button" className="self-btn self-partial" onClick={() => selfAssess('partial')}>
                          <CircleAlert size={16} />
                          部分正确
                        </button>
                        <button type="button" className="self-btn self-wrong" onClick={() => selfAssess('wrong')}>
                          <XCircle size={16} />
                          没答对
                        </button>
                      </div>
                    </div>
                  </>
                )}

                {phase === 'done' && result && (
                  <>
                    <div className={`result-banner verdict-${result.grade.verdict}`}>
                      <span className="result-banner-icon">
                        {result.grade.verdict === 'correct' ? (
                          <CheckCircle2 size={21} />
                        ) : result.grade.verdict === 'partial' ? (
                          <CircleAlert size={21} />
                        ) : (
                          <XCircle size={21} />
                        )}
                      </span>
                      <div className="result-banner-text">
                        <strong>
                          {result.grade.verdict === 'correct'
                            ? '答对了！'
                            : result.grade.verdict === 'partial'
                              ? '部分正确'
                              : '这题答错了'}
                        </strong>
                        <p>
                          {result.grade.feedback ||
                            (result.grade.verdict === 'correct' ? '和参考答案一致，保持这个手感。' : '看看解析，把易错点记下来。')}
                        </p>
                      </div>
                      <span className="result-source">
                        {result.grade.source === 'ai' ? (
                          <>
                            <Sparkles size={12} /> AI 判题
                          </>
                        ) : result.grade.source === 'self' ? (
                          '自评'
                        ) : (
                          '本地判分'
                        )}
                      </span>
                    </div>

                    {isText && (
                      <div className="user-answer-preview is-done">
                        <div className="user-answer-label">
                          <span>你的{q.type === 'code' ? '代码' : '回答'}</span>
                        </div>
                        {q.type === 'code' ? (
                          <pre className="user-code-block">
                            <code>{result.answer.text ?? ''}</code>
                          </pre>
                        ) : (
                          <div className="user-text-block">{result.answer.text ?? ''}</div>
                        )}
                      </div>
                    )}

                    <AnswerReference
                      question={q}
                      showAnswer={q.type === 'short' || q.type === 'code'}
                      showExplanation
                    />

                    <div className="result-notes">
                      {!result.correct && w && (
                        <span className="wrong-note">
                          <NotebookPen size={13} />
                          {session.mode === 'wrong' ? '已保留在错题本，连续答对 2 次才会移出。' : '已加入错题本，之后可以在错题本里重练。'}
                        </span>
                      )}
                      {result.correct && w?.resolved && (
                        <span className="resolved-note">
                          <CheckCircle2 size={13} />
                          已连续答对 2 次，移出错题本。
                        </span>
                      )}
                      {result.correct && w && !w.resolved && (
                        <span className="resolved-note">
                          <CheckCircle2 size={13} />
                          已答对 1 次，再答对 1 次即可移出错题本。
                        </span>
                      )}
                    </div>
                  </>
                )}
              </div>

              {phase === 'answering' && (
                <div className="question-card-foot">
                  <div className="foot-hint">
                    {isChoice && (q.type === 'single' || q.type === 'judge')
                      ? '选择即校验，保持一次只专注一道题。'
                      : isText
                        ? aiAvailable && state.settings.aiAutoGrade
                          ? '提交后，程序题 / 简答题会自动交给 AI 判题。'
                          : isText && aiAvailable
                            ? '提交后可对照参考答案自评，也可以交给 AI 判题。'
                            : '提交后对照参考答案自评；配置 AI 后可自动判题。'
                        : '提交后立即校验，答错会自动记入错题本。'}
                  </div>
                  {!(isChoice && (q.type === 'single' || q.type === 'judge')) && (
                    <button type="button" className="btn btn-primary" onClick={() => submit()} disabled={!canSubmit || phase !== 'answering'}>
                      提交答案
                      <ArrowRight size={16} />
                    </button>
                  )}
                </div>
              )}

              {phase === 'awaiting-self' && (
                <div className="question-card-foot foot-between">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setExplainQ(q)}>
                    <Sparkles size={15} />
                    {aiAvailable ? 'AI 讲解' : '配置 AI 后讲解'}
                  </button>
                  <span className="foot-hint">先自评或让 AI 判题，再进入下一题。</span>
                </div>
              )}

              {phase === 'grading' && (
                <div className="question-card-foot foot-between">
                  <span className="foot-hint">
                    <LoaderCircle size={14} className="spin" /> 正在判题，请稍候…
                  </span>
                </div>
              )}

              {phase === 'done' && (
                <div className="question-card-foot foot-between">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setExplainQ(q)}>
                    <Sparkles size={15} />
                    {aiAvailable ? 'AI 讲解' : '配置 AI 后讲解'}
                  </button>
                  <button type="button" className="btn btn-primary" onClick={nextQuestion}>
                    {session.index + 1 >= total ? '查看本轮总结' : '下一题'}
                    <ArrowRight size={16} />
                  </button>
                </div>
              )}
            </article>
          </div>

          <aside className="test-aside">
            <section className="card test-status-card">
              <div className="test-status-head">
                <span className="test-status-icon">
                  <Target size={18} />
                </span>
                <div>
                  <h3>本轮状态</h3>
                  <p>做一个，校验一个</p>
                </div>
              </div>
              <div className="test-status-grid">
                <div>
                  <strong>{answered}</strong>
                  <span>已答</span>
                </div>
                <div className="ok">
                  <strong>{session.stats.correct}</strong>
                  <span>答对</span>
                </div>
                <div className="bad">
                  <strong>{session.stats.wrong}</strong>
                  <span>答错</span>
                </div>
              </div>
              <div className="test-accuracy-row">
                <span>当前正确率</span>
                <strong>{accuracy === null ? '—' : `${Math.round(accuracy * 100)}%`}</strong>
              </div>
              <div className="test-accuracy-track">
                <span style={{ width: `${accuracy === null ? 0 : accuracy * 100}%` }} />
              </div>
              <div className="test-status-foot">
                <Clock size={13} />
                已用时 {formatDuration((Date.now() - session.startedAt) / 1000)}
              </div>
            </section>
            <section className="card test-tip-card">
              <div className="test-tip-head">
                <Sparkles size={16} />
                本轮提示
              </div>
              <ul>
                <li>答错会自动记入错题本；之后到错题本重练，连续答对 2 次即可移出。</li>
                <li>程序题与简答题会由 AI 判题或对照参考答案自评。</li>
                <li>不确定时先选最接近的答案，解析会告诉你为什么。</li>
              </ul>
            </section>
          </aside>
        </div>

        <AIExplainModal question={explainQ} onClose={() => setExplainQ(null)} />
        <ConfirmDialog
          open={confirmExit}
          title="结束本次测试？"
          description={
            <p>
              还有 {total - answered} 题没做。已作答的 <strong>{answered}</strong> 题会保留学习记录，答错的题已经进入错题本。
            </p>
          }
          confirmLabel="结束并查看总结"
          cancelLabel="继续测试"
          onCancel={() => setConfirmExit(false)}
          onConfirm={() => finishSession(true)}
        />
      </div>
    );
  }

  // ============ 本轮总结 ============
  if (summary) {
    const accuracy = summary.answered ? summary.correct / summary.answered : 0;
    const remainingWrong = totalActiveWrong;
    return (
      <div className="page test-page">
        <div className="summary-wrap test-summary-wrap">
          <div className="summary-card">
            <div className="summary-burst" aria-hidden="true" />
            <div className="summary-icon">
              {summary.mode === 'wrong' ? <NotebookPen size={28} /> : <ListChecks size={28} />}
            </div>
            <div className="summary-eyebrow">{summary.mode === 'wrong' ? '错题重练完成' : '即时测试完成'}</div>
            <h1 className="summary-title">{summary.mode === 'wrong' ? '把错题，一道道拿下。' : '这一组，测完了。'}</h1>
            <p className="summary-desc">
              {summary.title} · 共答 {summary.answered} 题 · 用时 {formatDuration(summary.durationSec)}。
              {accuracy >= 0.8
                ? '手感很稳，继续保持！'
                : accuracy >= 0.5
                  ? '已经掌握了不少，再把错题过一遍就更稳了。'
                  : '别灰心，错题正是提分的地方。'}
            </p>
            <div className="summary-stats">
              <div className="summary-stat good">
                <strong>{summary.correct}</strong>
                <span>答对</span>
              </div>
              <div className="summary-stat again">
                <strong>{summary.wrong}</strong>
                <span>答错</span>
              </div>
              <div className="summary-stat ring-stat">
                <ProgressRing value={accuracy} size={56} stroke={6} color="var(--brand)" track="var(--surface-3)">
                  <span className="ring-mini">{Math.round(accuracy * 100)}%</span>
                </ProgressRing>
                <span>正确率</span>
              </div>
              <div className="summary-stat">
                <strong>{summary.mode === 'wrong' ? remainingWrong : totalActiveWrong}</strong>
                <span>错题本待攻克</span>
              </div>
            </div>
            <div className="summary-actions">
              <button type="button" className="btn btn-primary" onClick={() => restartFrom(summary.setup)}>
                <RotateCcw size={16} />
                再测一组
              </button>
              <button
                type="button"
                className="btn btn-soft"
                aria-expanded={reviewOpen}
                onClick={() => setReviewOpen((v) => !v)}
              >
                <Eye size={16} />
                {reviewOpen ? '收起全部题目' : '查看全部题目'}
              </button>
              {summary.mode === 'wrong' ? (
                <Link to="/wrong" className="btn btn-ghost">
                  <NotebookPen size={16} />
                  返回错题本
                </Link>
              ) : (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    setSummary(null);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                >
                  调整范围
                </button>
              )}
              {remainingWrong > 0 && summary.mode !== 'wrong' && (
                <Link to="/test?mode=wrong" className="btn btn-ghost">
                  <NotebookPen size={16} />
                  去重练错题
                </Link>
              )}
              <Link to="/wrong" className="btn btn-ghost">
                打开错题本
                <ChevronRight size={15} />
              </Link>
            </div>
          </div>

          {reviewOpen && (
            <section className="test-review-wrap" aria-label="本轮全部题目">
              <div className="test-review-head">
                <div>
                  <h2 className="test-review-title">本轮全部题目</h2>
                  <p className="test-review-sub">
                    共 {summary.questions.length} 题；按题号列出你的作答、正确答案与解析，答对、答错和未作答的题都在这里。
                  </p>
                </div>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setReviewOpen(false)}>
                  收起
                </button>
              </div>
              <div className="review-list">
                {summary.questions.map((q, index) => {
                  const result = summary.results[q.id];
                  const isChoice = q.type === 'single' || q.type === 'multiple' || q.type === 'judge';
                  const isFill = q.type === 'fill';
                  const isText = q.type === 'short' || q.type === 'code';
                  return (
                    <article className="review-card test-review-card" key={q.id}>
                      <div className="review-card-head">
                        <span className="review-number">
                          <span>第</span>
                          <strong>{index + 1}</strong>
                          <span>题</span>
                        </span>
                        <div className="review-head-mid">
                          <QuestionMeta question={q} />
                        </div>
                        <div className="review-verdict-wrap">
                          {result ? (
                            <span className={`verdict-badge verdict-${result.grade.verdict}`}>
                              {result.grade.verdict === 'correct' ? '答对' : result.grade.verdict === 'partial' ? '部分正确' : '答错'}
                            </span>
                          ) : (
                            <span className="verdict-badge verdict-pending">未作答</span>
                          )}
                        </div>
                      </div>
                      <div className="review-body">
                        <QuestionStem question={q} />
                        {isChoice && (
                          <ChoiceOptions
                            question={q}
                            selected={result?.answer.choice ?? []}
                            revealed
                            shuffle={state.settings.randomizeOptions}
                          />
                        )}
                        {isFill && (
                          <FillInputs
                            question={q}
                            values={result?.answer.blanks ?? []}
                            revealed
                            blankResults={result?.grade.blankResults}
                          />
                        )}
                        {isText && result?.answer.text && (
                          <div className="user-answer-preview is-done">
                            <div className="user-answer-label">
                              <span>你的{q.type === 'code' ? '代码' : '回答'}</span>
                            </div>
                            {q.type === 'code' ? (
                              <pre className="user-code-block">
                                <code>{result.answer.text}</code>
                              </pre>
                            ) : (
                              <div className="user-text-block">{result.answer.text}</div>
                            )}
                          </div>
                        )}
                        <AnswerReference
                          question={q}
                          showAnswer={q.type === 'short' || q.type === 'code'}
                          showExplanation
                        />
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>
    );
  }

  // ============ 设置 ============
  if (!subjects.length) {
    return (
      <div className="page">
        <EmptyState icon={ListChecks} title="还没有可测试的题目" description="题库尚在加载，请稍后再试。" />
      </div>
    );
  }

  const isWrongMode = initialMode === 'wrong';
  const wrongSetupBase = isWrongMode ? activeWrongPool : [];
  const wrongDeckCount = count === 'all' ? wrongSetupBase.length : Math.min(count, wrongSetupBase.length);
  const standardDeckCount = count === 'all' ? standardPool.length : Math.min(count, standardPool.length);
  const aiAvailable = isAIConfigured(state.settings);

  return (
    <div className="page test-page">
      <PageHeader
        eyebrow={isWrongMode ? '把错题做对，才算真的会' : '做一个，校验一个'}
        title={isWrongMode ? '错题重练' : '即时测试'}
        description={
          isWrongMode
            ? '从错题本里抽取待攻克的题，一题一校验。连续答对 2 次，它会自动从错题本毕业。'
            : '每次只做一题，提交后立刻看到对错、答案和解析。答错自动记入错题本，不用攒到最后。'
        }
        actions={
          isWrongMode ? (
            <Link to="/wrong" className="btn btn-ghost btn-sm">
              <NotebookPen size={15} />
              返回错题本
            </Link>
          ) : undefined
        }
      />

      {resumeCandidate && (
        <div className="test-resume-banner" role="status">
          <span className="test-resume-icon">
            <Clock size={18} />
          </span>
          <div className="test-resume-text">
            <strong>上次的「{resumeCandidate.title}」还没做完</strong>
            <span>
              已答 {resumeCandidate.stats.correct + resumeCandidate.stats.wrong} 题 · 当前第 {resumeCandidate.index + 1} /{' '}
              {resumeCandidate.questions.length} 题。关闭或刷新后可以从这里接着做。
            </span>
          </div>
          <div className="test-resume-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={resumeSavedTest}>
              <RotateCcw size={14} />
              继续作答
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={discardSavedTest}>
              放弃
            </button>
          </div>
        </div>
      )}

      {isWrongMode ? (
        totalActiveWrong === 0 ? (
          <div className="card">
            <EmptyState
              icon={CheckCircle2}
              title="错题本已经清空了"
              description="暂时没有待攻克的错题。继续保持，或者去做一组新的即时测试。"
              action={
                <Link to="/test" className="btn btn-primary">
                  去做即时测试
                  <ArrowRight size={16} />
                </Link>
              }
            />
          </div>
        ) : (
          <div className="test-setup-layout">
            <section className="card test-config">
              <div className="test-config-head">
                <span className="test-config-icon">
                  <NotebookPen size={19} />
                </span>
                <div>
                  <h2>从错题本里挑题</h2>
                  <p>错题本里还有 <strong>{totalActiveWrong}</strong> 道待攻克的题。</p>
                </div>
              </div>

              <div className="setup-block">
                <div className="setup-label">科目范围</div>
                <div className="chip-wrap">
                  <button
                    type="button"
                    className={cn('chip', wrongSubject === 'all' && 'active')}
                    onClick={() => setWrongSubject('all')}
                    aria-pressed={wrongSubject === 'all'}
                  >
                    全部科目 <span className="chip-count">{totalActiveWrong}</span>
                  </button>
                  {subjects.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className={cn('chip', wrongSubject === s.id && 'active')}
                      onClick={() => setWrongSubject(s.id)}
                      disabled={activeWrongBySubject[s.id] === 0}
                      aria-pressed={wrongSubject === s.id}
                    >
                      {s.shortName} <span className="chip-count">{activeWrongBySubject[s.id]}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="setup-block">
                <div className="setup-label">重练数量</div>
                <div className="segmented">
                  {COUNT_OPTIONS.map((c) => (
                    <button
                      key={String(c)}
                      type="button"
                      className={cn(count === c && 'active')}
                      onClick={() => setCount(c)}
                      aria-pressed={count === c}
                    >
                      {c === 'all' ? '全部' : c}
                    </button>
                  ))}
                </div>
                <div className="setup-hint">按最近做错的题优先。每道题连续答对 2 次才会移出错题本，所以同一道错题可能需要重练几轮。</div>
              </div>

              <div className="test-start-bar">
                <div className="test-start-info">
                  <div className="test-start-label">
                    <NotebookPen size={15} />
                    本轮重练 <strong>{wrongDeckCount}</strong> 道错题
                  </div>
                  <div className="test-start-sub">
                    这一范围共有 {wrongSetupBase.length} 道待攻克错题，合计 {wrongDeckCount} 道。
                  </div>
                </div>
                <button type="button" className="btn btn-primary btn-lg" onClick={startWrong} disabled={wrongDeckCount === 0}>
                  开始重练
                  <ArrowRight size={17} />
                </button>
              </div>
            </section>

            <aside className="test-setup-aside">
              <section className="card tip-card">
                <div className="tip-card-head">
                  <span className="tip-icon">
                    <Target size={18} />
                  </span>
                  <div>
                    <h3>错题重练，怎么算过关？</h3>
                    <p>不是“见过答案”，而是“能独立做对”。</p>
                  </div>
                </div>
                <ol className="tip-steps">
                  <li>
                    <span className="tip-step-no">1</span>
                    <div>
                      <strong>连续答对 2 次</strong>
                      <p>同一道错题连续答对 2 次，自动移出错题本。中途答错，进度归零。</p>
                    </div>
                  </li>
                  <li>
                    <span className="tip-step-no">2</span>
                    <div>
                      <strong>先想再看解析</strong>
                      <p>提交前别急着翻答案；错题重练的价值在于独立回忆。</p>
                    </div>
                  </li>
                  <li>
                    <span className="tip-step-no">3</span>
                    <div>
                      <strong>AI 帮你深挖</strong>
                      <p>配置 AI 助教后，简答题和程序题可以交给 AI 判题。</p>
                    </div>
                  </li>
                </ol>
              </section>
              <section className="card test-ai-note">
                <div className="ai-note-head">
                  <span className="ai-note-icon">
                    <Sparkles size={17} />
                  </span>
                  <div>
                    <h3>{aiAvailable ? 'AI 助教已就绪' : '配置 AI 助教'}</h3>
                    <p>{aiAvailable ? '程序题与简答题可自动判题，也能生成讲题。' : '让 AI 判程序题、简答题，讲清易错点。'}</p>
                  </div>
                </div>
                {!aiAvailable && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={openSettings}>
                    去配置
                    <ArrowRight size={14} />
                  </button>
                )}
              </section>
            </aside>
          </div>
        )
      ) : (
        <div className="test-setup-layout">
          <section className="card test-config">
            <div className="test-config-head">
              <span className="test-config-icon">
                <ListChecks size={19} />
              </span>
              <div>
                <h2>组一套即时练习题</h2>
                <p>选好科目、章节和题型，系统随机抽题。提交一题，校验一题。</p>
              </div>
            </div>

            <div className="setup-block">
              <div className="setup-label">
                科目 <span className="setup-label-hint">可多选</span>
              </div>
              <div className="test-subject-grid">
                {subjects.map((s) => {
                  const theme = getSubjectTheme(s.id);
                  const Icon = theme.icon;
                  const active = selectedSubjects.includes(s.id);
                  return (
                    <button
                      key={s.id}
                      type="button"
                      className={cn('test-subject', active && 'active')}
                      style={{ ['--subject-color' as string]: theme.color }}
                      onClick={() => toggleSubject(s.id)}
                      aria-pressed={active}
                    >
                      <span className="test-subject-icon">
                        <Icon size={17} />
                      </span>
                      <span className="test-subject-text">
                        <strong>{s.name}</strong>
                        <small>{s.questions.length} 题</small>
                      </span>
                      <span className="test-subject-check">{active && <Check size={13} strokeWidth={3} />}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {effectiveSingleSubject && (
              <div className="setup-block">
                <div className="setup-label">
                  章节 <span className="setup-label-hint">不选就是整科</span>
                </div>
                <div className="chip-wrap">
                  <button
                    type="button"
                    className={cn('chip', selectedChapters.length === 0 && 'active')}
                    onClick={() => setSelectedChapters([])}
                    aria-pressed={selectedChapters.length === 0}
                  >
                    全部章节
                  </button>
                  {subjects
                    .find((s) => s.id === effectiveSingleSubject)
                    ?.chapters.map((ch) => (
                      <button
                        key={ch.id}
                        type="button"
                        className={cn('chip', selectedChapters.includes(ch.id) && 'active')}
                        onClick={() => toggleChapter(ch.id)}
                        aria-pressed={selectedChapters.includes(ch.id)}
                      >
                        {ch.name}
                      </button>
                    ))}
                </div>
              </div>
            )}
            {selectedSubjects.length > 1 && (
              <div className="setup-note">
                <CircleAlert size={14} />
                已选多科，将按全部章节混合抽题。想按章节练习，可以只保留一科。
              </div>
            )}

            <div className="setup-block">
              <div className="setup-label">
                题型 <span className="setup-label-hint">可多选</span>
              </div>
              <div className="type-chip-grid">
                {TYPE_ORDER.map((t) => {
                  const active = selectedTypes.includes(t);
                  const countT = poolTypeCounts[t];
                  return (
                    <button
                      key={t}
                      type="button"
                      className={cn('type-chip', active && 'active')}
                      onClick={() => toggleType(t)}
                      aria-pressed={active}
                    >
                      <span className="type-chip-check">{active && <Check size={12} strokeWidth={3} />}</span>
                      <span>{TYPE_FULL_LABEL[t]}</span>
                      <small>{countT}</small>
                    </button>
                  );
                })}
              </div>
              {selectedTypes.includes('code') && (
                <div className="setup-hint">
                  程序题需要在输入框中默写完整代码，提交后由 AI 判题或自评，适合有一定基础后再练。
                </div>
              )}
            </div>

            <div className="setup-cols">
              <div className="setup-block">
                <div className="setup-label">本轮数量</div>
                <div className="segmented">
                  {([10, 20, 30, 50] as CountOption[]).map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={cn(count === c && 'active')}
                      onClick={() => setCount(c)}
                      aria-pressed={count === c}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>
              <div className="setup-block">
                <div className="setup-label">出题顺序</div>
                <div className="segmented">
                  <button
                    type="button"
                    className={cn(order === 'random' && 'active')}
                    onClick={() => setOrder('random')}
                    aria-pressed={order === 'random'}
                  >
                    随机抽题
                  </button>
                  <button
                    type="button"
                    className={cn(order === 'sequential' && 'active')}
                    onClick={() => setOrder('sequential')}
                    aria-pressed={order === 'sequential'}
                  >
                    按题库顺序
                  </button>
                </div>
              </div>
            </div>

            <div className="test-start-bar">
              <div className="test-start-info">
                <div className="test-start-label">
                  <ListChecks size={15} />
                  本轮将抽取 <strong>{standardDeckCount}</strong> 题
                </div>
                <div className="test-start-sub">
                  当前范围共 {standardPool.length} 题
                  {standardPool.length > 0 && standardDeckCount > 0
                    ? `，题型覆盖：${TYPE_ORDER.filter((t) => selectedTypes.includes(t) && poolTypeCounts[t] > 0)
                        .map((t) => `${TYPE_LABEL[t]} ${Math.min(poolTypeCounts[t], standardDeckCount)}`)
                        .join(' · ')}`
                    : standardPool.length === 0
                      ? '。换个科目、章节或题型试试。'
                      : '。'}
                </div>
              </div>
              <button type="button" className="btn btn-primary btn-lg" onClick={startStandard} disabled={standardDeckCount === 0}>
                开始测试
                <ArrowRight size={17} />
              </button>
            </div>
          </section>

          <aside className="test-setup-aside">
            <section className="card tip-card">
              <div className="tip-card-head">
                <span className="tip-icon">
                  <Target size={18} />
                </span>
                <div>
                  <h3>即时测试，怎么用？</h3>
                  <p>用最短的反馈，换最快的进步。</p>
                </div>
              </div>
              <ol className="tip-steps">
                <li>
                  <span className="tip-step-no">1</span>
                  <div>
                    <strong>一题一校验</strong>
                    <p>单选和判断点选即判；多选、填空、简答和程序题点击提交后立即校验。</p>
                  </div>
                </li>
                <li>
                  <span className="tip-step-no">2</span>
                  <div>
                    <strong>错题自动记录</strong>
                    <p>答错自动进入错题本；之后到错题本重练，连续答对 2 次会自动移出。</p>
                  </div>
                </li>
                <li>
                  <span className="tip-step-no">3</span>
                  <div>
                    <strong>程序题可交给 AI</strong>
                    <p>配置 AI 助教后，程序题与简答题会自动判题，并给出具体反馈。</p>
                  </div>
                </li>
              </ol>
            </section>
            <section className="card test-ai-note">
              <div className="ai-note-head">
                <span className="ai-note-icon">
                  <Sparkles size={17} />
                </span>
                <div>
                  <h3>{aiAvailable ? 'AI 助教已就绪' : '配置 AI 助教'}</h3>
                  <p>{aiAvailable ? '程序题与简答题可自动判题，也能生成讲题。' : '让 AI 判程序题、简答题，讲清易错点。'}</p>
                </div>
              </div>
              {!aiAvailable && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={openSettings}>
                  去配置
                  <ArrowRight size={14} />
                </button>
              )}
            </section>
            <div className="test-shortcut-card">
              <code>做一个</code>
              <ChevronRight size={13} />
              <code>校验一个</code>
              <ChevronRight size={13} />
              <code>记住一个</code>
            </div>
          </aside>
        </div>
      )}

      <ConfirmDialog
        open={confirmExit}
        title="结束本次测试？"
        description={
          <p>
            已作答的题会保留学习记录，未作答的题不会计入。确定要结束本轮测试吗？
          </p>
        }
        confirmLabel="结束并查看总结"
        cancelLabel="继续测试"
        onCancel={() => setConfirmExit(false)}
        onConfirm={() => finishSession(true)}
      />
      <AIExplainModal question={explainQ} onClose={() => setExplainQ(null)} />
    </div>
  );
}

function settingsAIAvailable(settings: Parameters<typeof isAIConfigured>[0]): boolean {
  return isAIConfigured(settings);
}
