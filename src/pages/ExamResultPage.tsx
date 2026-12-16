import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Clock,
  FileText,
  ListChecks,
  LoaderCircle,
  NotebookPen,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Target,
  Timer,
  Trophy,
  XCircle,
} from 'lucide-react';
import { getSubjectTheme, TYPE_FULL_LABEL, TYPE_LABEL, TYPE_ORDER } from '../config';
import { useBank } from '../bank';
import { useApp } from '../store';
import { useUI } from '../ui';
import { useToast } from '../components/Toast';
import type { ExamAttempt, ExamGrade, Question, QuestionType, SubjectId, Verdict } from '../types';
import { AIError, isAIConfigured, judgeWithAI } from '../lib/ai';
import { buildExamPaper, examWeight, scoreExam } from '../lib/exam';
import { blankMatches, isAnswerEmpty } from '../lib/grading';
import { formatDateTime, formatDuration, uid } from '../lib/utils';
import type { ExamDraft } from '../types';
import { EmptyState } from '../components/EmptyState';
import { PageHeader } from '../components/PageHeader';
import { ProgressRing } from '../components/ProgressRing';
import { QuestionMeta } from '../components/QuestionMeta';
import { AnswerReference, ChoiceOptions, FillInputs, QuestionStem } from '../components/QuestionParts';
import { SubjectBadge } from '../components/SubjectBadge';

type ReviewFilter = 'all' | 'wrong' | 'pending';

function verdictLabel(verdict: Verdict | 'pending' | undefined): string {
  switch (verdict) {
    case 'correct':
      return '正确';
    case 'partial':
      return '部分正确';
    case 'wrong':
      return '错误';
    case 'pending':
      return '待批改';
    default:
      return '待批改';
  }
}

function verdictIcon(verdict: Verdict | 'pending' | undefined) {
  if (verdict === 'correct') return <CheckCircle2 size={15} />;
  if (verdict === 'partial') return <CircleAlert size={15} />;
  if (verdict === 'wrong') return <XCircle size={15} />;
  return <Clock size={15} />;
}

export function ExamResultPage() {
  const { examId } = useParams<{ examId: string }>();
  const { subjects, questionById } = useBank();
  const { state, dispatch } = useApp();
  const { openSettings } = useUI();
  const { toast } = useToast();
  const navigate = useNavigate();

  const exam = state.exams.find((e) => e.id === examId);
  const [filter, setFilter] = useState<ReviewFilter>('all');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiProgress, setAiProgress] = useState({ done: 0, total: 0 });
  const [aiError, setAiError] = useState<string | null>(null);
  const [gradingIds, setGradingIds] = useState<Set<string>>(new Set());
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const questions = useMemo(
    () => (exam ? exam.questionIds.map((id) => questionById.get(id)).filter((q): q is Question => !!q) : []),
    [exam, questionById],
  );

  const score = useMemo(
    () => (exam ? scoreExam(exam, questionById, subjects) : null),
    [exam, questionById, subjects],
  );

  const pendingQuestions = useMemo(
    () => questions.filter((q) => (exam?.grades[q.id]?.verdict ?? 'pending') === 'pending'),
    [questions, exam],
  );

  // 主观题全部批改完后，“待批改”筛选按钮会消失；此时自动回到“全部”，避免停留在不可见的空筛选里
  useEffect(() => {
    if (pendingQuestions.length === 0 && filter === 'pending') setFilter('all');
  }, [pendingQuestions.length, filter]);

  if (!exam || !score) {
    return (
      <div className="page">
        <div className="card">
          <EmptyState
            icon={FileText}
            title="没有找到这份考试报告"
            description="它可能已被清除，或者链接有误。去模拟考试页看看最近的记录吧。"
            action={
              <Link to="/exam" className="btn btn-primary">
                返回模拟考试
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  const totalWeight = score.totalWeight;
  const aiAvailable = isAIConfigured(state.settings);
  const pendingCount = score.pendingCount;
  const wrongCount = score.wrongCount + score.partialCount;
  const roundedScore = Math.round(score.percent);
  const scoreColor = roundedScore >= 80 ? '#2f8a5f' : roundedScore >= 60 ? '#c6843c' : '#d2503b';
  const complete = pendingCount === 0;

  const filteredQuestions = questions.filter((q) => {
    const v = exam.grades[q.id]?.verdict ?? 'pending';
    if (filter === 'wrong') return v === 'wrong' || v === 'partial';
    if (filter === 'pending') return v === 'pending';
    return true;
  });

  const wrongFilterCount = questions.filter((q) => {
    const v = exam.grades[q.id]?.verdict ?? 'pending';
    return v === 'wrong' || v === 'partial';
  }).length;

  function handleFilterKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const order: ReviewFilter[] = pendingCount > 0 ? ['all', 'wrong', 'pending'] : ['all', 'wrong'];
    const current = Math.max(0, order.indexOf(filter));
    let nextIndex = current;
    if (e.key === 'ArrowLeft') nextIndex = (current - 1 + order.length) % order.length;
    else if (e.key === 'ArrowRight') nextIndex = (current + 1) % order.length;
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = order.length - 1;
    const next = order[nextIndex];
    setFilter(next);
    window.requestAnimationFrame(() => document.getElementById(`review-filter-${next}`)?.focus());
  }

  const heroTitle = complete
    ? roundedScore >= 85
      ? `这一场，稳稳拿下 ${roundedScore} 分。`
      : roundedScore >= 60
        ? `这一场，${roundedScore} 分，再稳一点会更好。`
        : `这一场，${roundedScore} 分，把错题吃透就是提分。`
    : `目前 ${roundedScore} 分，还有 ${pendingCount} 题待批改。`;

  function dispatchGrade(qid: string, grade: ExamGrade, verdictForCorrectness: Verdict) {
    dispatch({
      type: 'GRADE_EXAM_QUESTION',
      examId: exam!.id,
      qid,
      grade,
      correct: verdictForCorrectness === 'correct',
      now: Date.now(),
    });
  }

  async function gradeOneWithAI(q: Question) {
    if (!exam || gradingIds.has(q.id) || aiBusy) return;
    setGradingIds((prev) => new Set(prev).add(q.id));
    setAiError(null);
    try {
      const result = await judgeWithAI(q, exam.answers[q.id]?.text ?? '', state.settings);
      if (!aliveRef.current) return;
      const grade: ExamGrade = {
        verdict: result.verdict,
        ratio: result.ratio,
        source: 'ai',
        feedback: result.feedback,
      };
      dispatchGrade(q.id, grade, result.verdict);
      toast('AI 批改完成');
    } catch (e) {
      if (!aliveRef.current) return;
      const msg = e instanceof AIError ? e.message : e instanceof Error ? e.message : 'AI 批改失败，请稍后重试。';
      setAiError(msg);
      toast(msg, 'error');
    } finally {
      if (aliveRef.current) {
        setGradingIds((prev) => {
          const next = new Set(prev);
          next.delete(q.id);
          return next;
        });
      }
    }
  }

  async function gradeAllPending() {
    if (!exam || aiBusy || pendingQuestions.length === 0) return;
    const queue = [...pendingQuestions];
    setAiBusy(true);
    setAiError(null);
    setAiProgress({ done: 0, total: queue.length });
    let failed = 0;
    let lastError = '';
    for (const q of queue) {
      if (!aliveRef.current) break;
      try {
        const result = await judgeWithAI(q, exam.answers[q.id]?.text ?? '', state.settings);
        if (!aliveRef.current) break;
        const grade: ExamGrade = {
          verdict: result.verdict,
          ratio: result.ratio,
          source: 'ai',
          feedback: result.feedback,
        };
        dispatchGrade(q.id, grade, result.verdict);
      } catch (e) {
        failed++;
        lastError = e instanceof AIError ? e.message : e instanceof Error ? e.message : 'AI 批改失败';
      }
      if (aliveRef.current) {
        setAiProgress((prev) => ({ ...prev, done: prev.done + 1 }));
      }
    }
    if (!aliveRef.current) return;
    setAiBusy(false);
    if (failed === 0) {
      toast(`AI 已批改 ${queue.length} 道主观题`);
    } else if (failed === queue.length) {
      setAiError(lastError || 'AI 批改失败，请稍后重试或改为自评。');
      toast('AI 批改失败，可以稍后重试或改为自评。', 'error');
    } else {
      setAiError(`有 ${failed} 道题未能批改：${lastError || '请稍后重试'}`);
      toast(`已批改 ${queue.length - failed} 题，${failed} 题失败，可自行自评。`, 'info');
    }
  }

  function selfAssess(q: Question, verdict: Verdict) {
    if (!exam) return;
    const existing = exam.grades[q.id];
    if (existing && existing.verdict !== 'pending') return;
    if (aiBusy) return;
    const ratio = verdict === 'correct' ? 1 : verdict === 'partial' ? 0.5 : 0;
    const feedback =
      verdict === 'correct'
        ? '已按自评「答对」计分。'
        : verdict === 'partial'
          ? '已按自评「部分正确」计分，本题会进入错题本。'
          : '已按自评「没答对」计分，本题会进入错题本。';
    dispatchGrade(q.id, { verdict, ratio, source: 'self', feedback }, verdict);
    toast('已按自评计分');
  }

  function retake() {
    if (!exam) return;
    if (state.examDraft) {
      toast('还有一场未完成的考试，请先继续或放弃它。', 'info');
      navigate('/exam');
      return;
    }
    const paper = buildExamPaper(subjects, exam.config);
    if (!paper.questions.length) {
      toast('当前题库范围没有可组的题目，请调整设置。', 'error');
      navigate('/exam');
      return;
    }
    const startedAt = Date.now();
    const draft: ExamDraft = {
      config: { ...exam.config, questionCount: paper.actualCount },
      title: paper.title,
      questionIds: paper.questions.map((q) => q.id),
      answers: {},
      flagged: [],
      startedAt,
      endsAt: startedAt + exam.config.durationMin * 60 * 1000,
    };
    dispatch({ type: 'ADD_EXAM_DRAFT', draft });
    navigate('/exam/run');
  }

  return (
    <div className="page result-page">
      <div className="result-topline">
        <Link to="/exam" className="btn btn-ghost btn-sm">
          <ArrowLeft size={15} />
          返回模拟考试
        </Link>
        <span className="result-topline-date">
          <Clock size={14} />
          {formatDateTime(exam.submittedAt)} 交卷
        </span>
      </div>

      <section className="result-hero">
        <div className="hero-pattern" aria-hidden="true" />
        <div className="result-hero-copy">
          <div className="hero-eyebrow">
            <span className="hero-eyebrow-line" />
            模拟考试报告 · {exam.title}
          </div>
          <h1 className="result-hero-title">{heroTitle}</h1>
          <p className="result-hero-desc">
            {complete
              ? score.correctCount >= questions.length * 0.8
                ? '基础很扎实。把错题再过一遍，下一次会更稳。'
                : '分数只是当下的快照。把错题弄懂，才是这场考试真正留下的东西。'
              : '客观题与填空题已经自动批改；简答题和程序题可以一键交给 AI，或对照参考答案自评。'}
          </p>
          <div className="result-hero-meta">
            <span>
              <ListChecks size={14} /> {questions.length} 题
            </span>
            <span>
              <Clock size={14} /> 用时 {formatDuration(exam.durationSec)}
            </span>
            <span>
              <Trophy size={14} /> 满分 100 分
            </span>
          </div>
          <div className="result-hero-actions">
            <button type="button" className="btn hero-btn-primary" onClick={retake}>
              <RotateCcw size={16} />
              再考一套
            </button>
            <Link to="/exam" className="btn hero-btn-ghost">
              调整设置
            </Link>
            {wrongCount > 0 && (
              <Link to="/wrong" className="btn hero-btn-ghost">
                <NotebookPen size={16} />
                查看错题本
              </Link>
            )}
          </div>
        </div>
        <div className="result-hero-score">
          <div className="result-ring-wrap">
            <ProgressRing
              value={score.percent / 100}
              size={196}
              stroke={13}
              color="#c9ef6a"
              track="rgba(255,255,255,0.14)"
              ariaLabel={`得分 ${roundedScore} / 100`}
            >
              <div className="result-ring-value">
                <strong>{roundedScore}</strong>
                <span>/ 100</span>
              </div>
              <div className="result-ring-caption">{complete ? '最终得分' : '已评得分'}</div>
            </ProgressRing>
          </div>
          <div className="result-ring-note">
            {pendingCount > 0 ? `还有 ${pendingCount} 题待批改，最高可再加 ${Math.round(score.pendingMax)} 分` : '所有题目已批改完成'}
          </div>
        </div>
      </section>

      <section className="result-stats">
        <div className="result-stat ok">
          <span className="result-stat-icon">
            <CheckCircle2 size={18} />
          </span>
          <div>
            <strong>{score.correctCount}</strong>
            <span>答对</span>
          </div>
        </div>
        <div className="result-stat bad">
          <span className="result-stat-icon">
            <XCircle size={18} />
          </span>
          <div>
            <strong>{score.wrongCount}</strong>
            <span>答错</span>
          </div>
        </div>
        <div className="result-stat warn">
          <span className="result-stat-icon">
            <CircleAlert size={18} />
          </span>
          <div>
            <strong>{score.partialCount}</strong>
            <span>部分正确</span>
          </div>
        </div>
        <div className="result-stat neutral">
          <span className="result-stat-icon">
            <Clock size={18} />
          </span>
          <div>
            <strong>{pendingCount}</strong>
            <span>待批改</span>
          </div>
        </div>
        <div className="result-stat neutral">
          <span className="result-stat-icon">
            <Timer size={18} />
          </span>
          <div>
            <strong>{formatDuration(exam.durationSec)}</strong>
            <span>用时</span>
          </div>
        </div>
      </section>

      {pendingCount > 0 && (
        <div className="result-pending-banner">
          <span className="result-pending-icon">
            <CircleAlert size={20} />
          </span>
          <div className="result-pending-copy">
            <strong>还有 {pendingCount} 道主观题待批改</strong>
            <p>
              {aiAvailable
                ? '可以一键交给 AI 批改，也可以逐题对照参考答案自评。AI 批改与自评都会计入最终得分。'
                : '当前未配置 AI 助教。你可以在下方逐题对照参考答案自评；配置 AI 后也可以一键批改。'}
            </p>
            {aiBusy && (
              <div className="ai-batch-progress">
                <LoaderCircle size={14} className="spin" />
                正在批改 {aiProgress.done} / {aiProgress.total} 题…
              </div>
            )}
            {aiError && (
              <div className="inline-error">
                <CircleAlert size={15} />
                <span>{aiError}</span>
              </div>
            )}
          </div>
          <div className="result-pending-actions">
            {aiAvailable ? (
              <button type="button" className="btn btn-ai" onClick={gradeAllPending} disabled={aiBusy}>
                {aiBusy ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}
                {aiBusy ? 'AI 批改中…' : 'AI 一键批改'}
              </button>
            ) : (
              <button type="button" className="btn btn-ghost" onClick={openSettings}>
                <Sparkles size={16} />
                配置 AI 批改
              </button>
            )}
          </div>
        </div>
      )}

      <div className="result-breakdown-grid">
        <section className="card breakdown-card">
          <div className="card-head">
            <div>
              <h2 className="section-title">按科目</h2>
              <p className="section-sub">哪一科还需要再稳一点？</p>
            </div>
            <span className="card-head-icon">
              <Target size={18} />
            </span>
          </div>
          <div className="breakdown-list">
            {score.bySubject.map((b) => {
              const theme = getSubjectTheme(b.key as SubjectId);
              const pct = b.max > 0 ? b.earned / b.max : 0;
              return (
                <div key={b.key} className="breakdown-row" style={{ ['--subject-color' as string]: theme?.color || 'var(--brand)' }}>
                  <div className="breakdown-label">
                    <SubjectBadge subjectId={b.key as SubjectId} showName={false} />
                    <span>{b.label}</span>
                    {b.pending > 0 && <i className="breakdown-pending">待批改 {b.pending}</i>}
                  </div>
                  <div className="breakdown-bar">
                    <span style={{ width: `${pct * 100}%` }} />
                  </div>
                  <div className="breakdown-score">
                    <strong>{b.earned.toFixed(1)}</strong>
                    <span>/ {b.max.toFixed(1)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="card breakdown-card">
          <div className="card-head">
            <div>
              <h2 className="section-title">按题型</h2>
              <p className="section-sub">看看哪种题型最稳、哪种最需要练。</p>
            </div>
            <span className="card-head-icon">
              <ListChecks size={18} />
            </span>
          </div>
          <div className="breakdown-list">
            {[...score.byType]
              .sort((a, b) => TYPE_ORDER.indexOf(a.key as QuestionType) - TYPE_ORDER.indexOf(b.key as QuestionType))
              .map((b) => {
                const pct = b.max > 0 ? b.earned / b.max : 0;
                return (
                  <div key={b.key} className="breakdown-row">
                    <div className="breakdown-label">
                      <span className="type-dot" />
                      <span>{TYPE_FULL_LABEL[b.key as QuestionType] || b.label}</span>
                      {b.pending > 0 && <i className="breakdown-pending">待批改 {b.pending}</i>}
                    </div>
                    <div className="breakdown-bar">
                      <span style={{ width: `${pct * 100}%` }} />
                    </div>
                    <div className="breakdown-score">
                      <strong>{b.earned.toFixed(1)}</strong>
                      <span>/ {b.max.toFixed(1)}</span>
                    </div>
                  </div>
                );
              })}
          </div>
        </section>
      </div>

      <section className="result-review">
        <div className="result-review-head">
          <div>
            <h2 className="section-title">逐题解析</h2>
            <p className="section-sub">
              交卷后答案与解析已全部开放。答错的题已自动记入错题本
              {pendingCount > 0 ? '（主观题批改后记录）' : ''}。
            </p>
          </div>
          <div className="review-filter-tabs" role="tablist" aria-label="筛选题目" onKeyDown={handleFilterKeyDown}>
            <button
              id="review-filter-all"
              type="button"
              role="tab"
              aria-selected={filter === 'all'}
              aria-controls="review-panel"
              tabIndex={filter === 'all' ? 0 : -1}
              className={filter === 'all' ? 'active' : ''}
              onClick={() => setFilter('all')}
            >
              全部 <span>{questions.length}</span>
            </button>
            <button
              id="review-filter-wrong"
              type="button"
              role="tab"
              aria-selected={filter === 'wrong'}
              aria-controls="review-panel"
              tabIndex={filter === 'wrong' ? 0 : -1}
              className={filter === 'wrong' ? 'active' : ''}
              onClick={() => setFilter('wrong')}
            >
              错题 <span>{wrongFilterCount}</span>
            </button>
            {pendingCount > 0 && (
              <button
                id="review-filter-pending"
                type="button"
                role="tab"
                aria-selected={filter === 'pending'}
                aria-controls="review-panel"
                tabIndex={filter === 'pending' ? 0 : -1}
                className={filter === 'pending' ? 'active' : ''}
                onClick={() => setFilter('pending')}
              >
                待批改 <span>{pendingCount}</span>
              </button>
            )}
          </div>
        </div>

        <div id="review-panel" role="tabpanel" aria-labelledby={`review-filter-${filter}`} tabIndex={0}>
        {filteredQuestions.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={filter === 'wrong' ? Trophy : CheckCircle2}
              title={filter === 'wrong' ? '没有错题，漂亮！' : '没有待批改的题了'}
              description={filter === 'wrong' ? '这一场全部答对。可以去错题本看看以前攒下的题，或者再来一套。' : '所有主观题都已批改完成，可以查看完整得分。'}
              action={
                <button type="button" className="btn btn-primary" onClick={() => setFilter('all')}>
                  查看全部题目
                </button>
              }
            />
          </div>
        ) : (
          <div className="review-list">
            {filteredQuestions.map((q) => {
              const grade = exam.grades[q.id];
              const verdict = grade?.verdict ?? 'pending';
              const answer = exam.answers[q.id];
              const weight = examWeight(q);
              const maxPoints = totalWeight > 0 ? (weight / totalWeight) * 100 : 0;
              const earnedPoints = verdict === 'pending' ? null : (grade?.ratio ?? 0) * maxPoints;
              const isChoice = q.type === 'single' || q.type === 'multiple' || q.type === 'judge';
              const isFill = q.type === 'fill';
              const isText = q.type === 'short' || q.type === 'code';
              const number = exam.questionIds.indexOf(q.id) + 1;
              const unanswered = isAnswerEmpty(q, answer);
              const isGrading = gradingIds.has(q.id);
              const blankResults = isFill
                ? (q.blanks ?? []).map((b, i) => blankMatches(answer?.blanks?.[i] ?? '', b.answer, b.alternatives))
                : undefined;
              return (
                <article key={q.id} className={`review-card review-${verdict}`} data-qid={q.id}>
                  <div className="review-card-head">
                    <div className="review-number">
                      <span>第</span>
                      <strong>{number}</strong>
                      <span>题</span>
                    </div>
                    <div className="review-head-mid">
                      <QuestionMeta question={q} />
                    </div>
                    <div className="review-verdict-wrap">
                      <span className={`verdict-badge verdict-${verdict}`}>
                        {verdictIcon(verdict)}
                        {verdictLabel(verdict)}
                        {verdict === 'wrong' && unanswered && <i>未作答</i>}
                      </span>
                      <span className="review-points">
                        {earnedPoints === null ? (
                          <>
                            <strong>—</strong>
                            <span>/ {maxPoints.toFixed(1)} 分</span>
                          </>
                        ) : (
                          <>
                            <strong>{earnedPoints.toFixed(1)}</strong>
                            <span>/ {maxPoints.toFixed(1)} 分</span>
                          </>
                        )}
                      </span>
                    </div>
                  </div>

                  <div className="review-body">
                    <QuestionStem question={q} />
                    {isChoice && (
                      <ChoiceOptions question={q} selected={answer?.choice ?? []} revealed shuffle={state.settings.randomizeOptions} />
                    )}
                    {isFill && (
                      <FillInputs
                        question={q}
                        values={answer?.blanks ?? []}
                        revealed
                        blankResults={blankResults}
                      />
                    )}
                    {isText && (
                      <div className="user-answer-preview is-done">
                        <div className="user-answer-label">
                          <span>你的{q.type === 'code' ? '代码' : '回答'}</span>
                          {unanswered && <span className="user-answer-note">未作答</span>}
                        </div>
                        {q.type === 'code' ? (
                          <pre className="user-code-block">
                            <code>{answer?.text?.trim() ? answer.text : '（未作答）'}</code>
                          </pre>
                        ) : (
                          <div className="user-text-block">{answer?.text?.trim() ? answer.text : '（未作答）'}</div>
                        )}
                      </div>
                    )}

                    {grade?.feedback && verdict !== 'pending' && (
                      <div className={`review-feedback feedback-${grade.source === 'ai' ? 'ai' : grade.source === 'self' ? 'self' : 'local'}`}>
                        <span className="review-feedback-tag">
                          {grade.source === 'ai' ? (
                            <>
                              <Sparkles size={13} /> AI 判题
                            </>
                          ) : grade.source === 'self' ? (
                            '自评'
                          ) : (
                            '本地判分'
                          )}
                        </span>
                        <p>{grade.feedback}</p>
                      </div>
                    )}

                    <AnswerReference
                      question={q}
                      showAnswer={q.type === 'short' || q.type === 'code'}
                      showExplanation
                    />

                    {verdict === 'pending' && (
                      <div className="pending-grade-panel">
                        <div className="pending-grade-head">
                          <div>
                            <strong>这道题还没有批改</strong>
                            <p>对照参考答案自评，或者让 AI 检查语义与逻辑。</p>
                          </div>
                          {aiAvailable ? (
                            <button
                              type="button"
                              className="btn btn-ai btn-sm"
                              onClick={() => gradeOneWithAI(q)}
                              disabled={isGrading || aiBusy}
                            >
                              {isGrading ? <LoaderCircle size={15} className="spin" /> : <Sparkles size={15} />}
                              {isGrading ? 'AI 批改中…' : 'AI 判题'}
                            </button>
                          ) : (
                            <button type="button" className="btn btn-ghost btn-sm" onClick={openSettings}>
                              配置 AI 判题
                            </button>
                          )}
                        </div>
                        <div className="pending-grade-actions">
                          <button type="button" className="self-btn self-correct" onClick={() => selfAssess(q, 'correct')} disabled={aiBusy || isGrading}>
                            <Check size={16} />
                            答对了
                          </button>
                          <button type="button" className="self-btn self-partial" onClick={() => selfAssess(q, 'partial')} disabled={aiBusy || isGrading}>
                            <CircleAlert size={16} />
                            部分正确
                          </button>
                          <button type="button" className="self-btn self-wrong" onClick={() => selfAssess(q, 'wrong')} disabled={aiBusy || isGrading}>
                            <XCircle size={16} />
                            没答对
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
        </div>
      </section>

      <div className="result-bottom-actions">
        <Link to="/exam" className="btn btn-ghost">
          <ArrowLeft size={16} />
          返回模拟考试
        </Link>
        <button type="button" className="btn btn-primary" onClick={retake}>
          <RotateCcw size={16} />
          再考一套
        </button>
      </div>
    </div>
  );
}
