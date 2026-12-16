import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  Flag,
  LoaderCircle,
  NotebookPen,
  Send,
  Timer,
} from 'lucide-react';
import { useBank } from '../bank';
import { useApp } from '../store';
import { useToast } from '../components/Toast';
import type { ExamAttempt, ExamDraft, Question, UserAnswer } from '../types';
import { gradeExamAtSubmit } from '../lib/exam';
import { isAnswerEmpty } from '../lib/grading';
import { logger } from '../lib/logger';
import { formatClock } from '../lib/utils';
import { EmptyState } from '../components/EmptyState';
import { Modal, ConfirmDialog } from '../components/Modal';
import { QuestionMeta } from '../components/QuestionMeta';
import { ChoiceOptions, FillInputs, QuestionStem, TextAnswerInput } from '../components/QuestionParts';

function ExamSheet({
  questions,
  draft,
  currentIndex,
  answeredMap,
  onJump,
}: {
  questions: Question[];
  draft: ExamDraft;
  currentIndex: number;
  answeredMap: Record<string, boolean>;
  onJump: (index: number) => void;
}) {
  return (
    <div className="exam-sheet">
      <div className="exam-sheet-grid">
        {questions.map((q, i) => {
          const answered = answeredMap[q.id];
          const flagged = draft.flagged.includes(q.id);
          return (
            <button
              key={q.id}
              type="button"
              className={[
                'exam-sheet-cell',
                answered ? 'answered' : '',
                flagged ? 'flagged' : '',
                i === currentIndex ? 'current' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              onClick={() => onJump(i)}
              aria-label={`第 ${i + 1} 题${answered ? '，已作答' : '，未作答'}${flagged ? '，已标记' : ''}`}
              aria-current={i === currentIndex ? 'true' : undefined}
            >
              {i + 1}
              {flagged && <i className="sheet-flag-dot" />}
            </button>
          );
        })}
      </div>
      <div className="exam-sheet-legend">
        <span>
          <i className="legend-dot answered" /> 已答
        </span>
        <span>
          <i className="legend-dot current" /> 当前
        </span>
        <span>
          <i className="legend-dot flagged" /> 标记
        </span>
        <span>
          <i className="legend-dot" /> 未答
        </span>
      </div>
    </div>
  );
}

export function ExamRunPage() {
  const { questionById } = useBank();
  const { state, dispatch } = useApp();
  const { toast } = useToast();
  const navigate = useNavigate();
  const draft = state.examDraft;

  const [index, setIndex] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const submittingRef = useRef(false);
  const autoNextTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    return () => {
      if (autoNextTimerRef.current) window.clearTimeout(autoNextTimerRef.current);
    };
  }, []);

  // 考试进行中隐藏移动端底部导航，避免误触离开考场
  useEffect(() => {
    document.body.classList.add('exam-active');
    return () => document.body.classList.remove('exam-active');
  }, []);

  const questions = useMemo(
    () => (draft ? draft.questionIds.map((id) => questionById.get(id)).filter((q): q is Question => !!q) : []),
    [draft, questionById],
  );

  const answeredMap = useMemo(() => {
    const map: Record<string, boolean> = {};
    if (draft) {
      for (const q of questions) map[q.id] = !isAnswerEmpty(q, draft.answers[q.id]);
    }
    return map;
  }, [draft, questions]);

  const answeredCount = Object.values(answeredMap).filter(Boolean).length;
  const remainingMs = draft ? Math.max(0, draft.endsAt - now) : 0;
  const remainingSec = remainingMs / 1000;
  const isUrgent = remainingSec <= 5 * 60;
  const isCritical = remainingSec <= 60;

  // 时间到自动交卷（或加载时已超时）
  useEffect(() => {
    if (draft && remainingMs <= 0 && !submittingRef.current) {
      submitExam(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remainingMs, draft]);

  function submitExam(auto: boolean) {
    const currentDraft = state.examDraft;
    if (!currentDraft || submittingRef.current) return;
    submittingRef.current = true;
    setConfirmOpen(false);
    setSheetOpen(false);
    const submittedAt = Date.now();
    const { grades, outcomes } = gradeExamAtSubmit(currentDraft.questionIds, currentDraft.answers, questionById);
    const subjectIds = [...new Set(currentDraft.questionIds.map((id) => questionById.get(id)?.subjectId).filter(Boolean))] as ExamAttempt['subjectIds'];
    const attempt: ExamAttempt = {
      id: `exam_${submittedAt.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      title: currentDraft.title,
      config: currentDraft.config,
      subjectIds,
      questionIds: currentDraft.questionIds,
      answers: currentDraft.answers,
      grades,
      flagged: currentDraft.flagged,
      startedAt: currentDraft.startedAt,
      submittedAt,
      durationSec: Math.max(1, Math.min(Math.round((submittedAt - currentDraft.startedAt) / 1000), currentDraft.config.durationMin * 60)),
    };
    dispatch({ type: 'SUBMIT_EXAM', attempt, outcomes, now: submittedAt });
    logger.info('exam', '模拟考试交卷', {
      title: attempt.title,
      questions: attempt.questionIds.length,
      answered: Object.keys(attempt.answers).length,
      durationSec: attempt.durationSec,
      auto,
    });
    navigate(`/exam/result/${attempt.id}`, { replace: true });
    if (auto) toast('时间到，已自动交卷。', 'info');
  }

  function updateAnswer(qid: string, answer: UserAnswer) {
    if (!draft) return;
    dispatch({ type: 'UPDATE_EXAM_DRAFT', answers: { ...draft.answers, [qid]: answer } });
  }

  function updateDraft(next: Partial<ExamDraft>) {
    if (!draft) return;
    dispatch({ type: 'UPDATE_EXAM_DRAFT', ...next });
  }

  function jumpTo(i: number) {
    if (autoNextTimerRef.current) {
      window.clearTimeout(autoNextTimerRef.current);
      autoNextTimerRef.current = null;
    }
    setIndex(Math.max(0, Math.min(questions.length - 1, i)));
    setSheetOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  if (!draft) {
    if (submittingRef.current) {
      return (
        <div className="page">
          <div className="exam-loading-screen">
            <LoaderCircle size={26} className="spin" />
            <strong>正在交卷…</strong>
            <p>正在生成考试报告，请稍候。</p>
          </div>
        </div>
      );
    }
    return (
      <div className="page">
        <div className="card">
          <EmptyState
            icon={Timer}
            title="没有正在进行的考试"
            description="去组一套模拟卷，检验一下复习成果吧。"
            action={
              <Link to="/exam" className="btn btn-primary">
                去组卷
                <ArrowRight size={16} />
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  if (!questions.length) {
    return (
      <div className="page">
        <div className="card">
          <EmptyState
            icon={Timer}
            title="试卷内容已失效"
            description="题目数据发生了变化，请重新组一套模拟卷。"
            action={
              <Link to="/exam" className="btn btn-primary">
                重新组卷
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  const safeIndex = Math.min(index, questions.length - 1);
  const q = questions[safeIndex];
  const answer = draft.answers[q.id] ?? {};
  const flagged = draft.flagged.includes(q.id);
  const isChoice = q.type === 'single' || q.type === 'multiple' || q.type === 'judge';
  const isFill = q.type === 'fill';
  const isText = q.type === 'short' || q.type === 'code';

  function selectOption(key: string) {
    if (!q) return;
    if (q.type === 'single' || q.type === 'judge') {
      updateAnswer(q.id, { ...answer, choice: [key] });
      if (state.settings.autoNextChoice && safeIndex < questions.length - 1) {
        if (autoNextTimerRef.current) window.clearTimeout(autoNextTimerRef.current);
        autoNextTimerRef.current = window.setTimeout(() => {
          autoNextTimerRef.current = null;
          jumpTo(safeIndex + 1);
        }, 280);
      }
    } else {
      const prev = answer.choice ?? [];
      const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
      updateAnswer(q.id, { ...answer, choice: next });
    }
  }

  function toggleFlag() {
    if (!q || !draft) return;
    const next = flagged ? draft.flagged.filter((id) => id !== q.id) : [...draft.flagged, q.id];
    updateDraft({ flagged: next });
  }

  const unanswered = questions.length - answeredCount;

  return (
    <div className="page exam-run-page">
      <div className="exam-run-top">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('/exam')}>
          <ArrowLeft size={15} />
          暂存退出
        </button>
        <div className="exam-run-heading">
          <span className="session-overline">
            <Timer size={14} />
            模拟考试进行中
          </span>
          <strong>{draft.title}</strong>
        </div>
        <div className={`exam-run-timer ${isCritical ? 'critical' : isUrgent ? 'urgent' : ''}`}>
          <Clock size={16} />
          <span>{formatClock(remainingSec)}</span>
        </div>
      </div>

      <div className="exam-run-layout">
        <div className="exam-run-main">
          <article className="question-card exam-question-card" key={q.id} data-qid={q.id}>
            <div className="exam-question-head">
              <div className="exam-question-no">
                <span>第</span>
                <strong>{safeIndex + 1}</strong>
                <span>题</span>
                <i>/ {questions.length}</i>
              </div>
              <div className="exam-question-head-right">
                <button
                  type="button"
                  className={`btn btn-sm ${flagged ? 'btn-soft flag-active' : 'btn-ghost'}`}
                  onClick={toggleFlag}
                  aria-pressed={flagged}
                >
                  <Flag size={15} />
                  {flagged ? '已标记' : '标记本题'}
                </button>
              </div>
            </div>
            <div className="question-card-head exam-q-meta">
              <QuestionMeta question={q} />
            </div>
            <div className="question-card-body">
              <QuestionStem question={q} />
              {isChoice && (
                <>
                  <ChoiceOptions
                    question={q}
                    selected={answer.choice ?? []}
                    onSelect={selectOption}
                    shuffle={state.settings.randomizeOptions}
                  />
                  <div className="choice-hint">
                    {q.type === 'multiple'
                      ? '多选题：选好全部选项后，可点击“下一题”继续；答案只在交卷后公布。'
                      : state.settings.autoNextChoice
                        ? '选择后自动进入下一题；答案只在交卷后公布。'
                        : '选择你的答案；交卷后统一批改。'}
                  </div>
                </>
              )}
              {isFill && (
                <FillInputs
                  question={q}
                  values={answer.blanks ?? []}
                  onChange={(i, value) => {
                    const blanks = [...(answer.blanks ?? [])];
                    blanks[i] = value;
                    updateAnswer(q.id, { ...answer, blanks });
                  }}
                />
              )}
              {isText && (
                <TextAnswerInput
                  question={q}
                  value={answer.text ?? ''}
                  onChange={(value) => updateAnswer(q.id, { ...answer, text: value })}
                />
              )}
            </div>
            <div className="question-card-foot foot-between">
              <button type="button" className="btn btn-ghost" onClick={() => jumpTo(safeIndex - 1)} disabled={safeIndex === 0}>
                <ArrowLeft size={16} />
                上一题
              </button>
              <span className="exam-autosave-note">
                <Check size={13} /> 进度自动保存
              </span>
              {safeIndex < questions.length - 1 ? (
                <button type="button" className="btn btn-primary" onClick={() => jumpTo(safeIndex + 1)}>
                  下一题
                  <ArrowRight size={16} />
                </button>
              ) : (
                <button type="button" className="btn btn-primary" onClick={() => setConfirmOpen(true)}>
                  <Send size={16} />
                  去交卷
                </button>
              )}
            </div>
          </article>
        </div>

        <aside className="exam-run-aside">
          <section className="card exam-timer-card">
            <div className={`exam-timer-label ${isCritical ? 'critical' : isUrgent ? 'urgent' : ''}`}>
              <Clock size={15} />
              剩余时间
            </div>
            <div className={`exam-timer-value ${isCritical ? 'critical' : isUrgent ? 'urgent' : ''}`}>
              {formatClock(remainingSec)}
            </div>
            <div className="exam-timer-note">时间到会自动交卷</div>
            <div className="exam-progress-line">
              <div className="exam-progress-head">
                <span>作答进度</span>
                <strong>
                  {answeredCount} / {questions.length}
                </strong>
              </div>
              <div className="exam-progress-track">
                <span style={{ width: `${(answeredCount / questions.length) * 100}%` }} />
              </div>
            </div>
          </section>

          <section className="card exam-sheet-card">
            <div className="exam-sheet-head">
              <h3>答题卡</h3>
              <span>点击题号跳转</span>
            </div>
            <ExamSheet
              questions={questions}
              draft={draft}
              currentIndex={safeIndex}
              answeredMap={answeredMap}
              onJump={jumpTo}
            />
            <div className="exam-sheet-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('/exam')}>
                暂存退出
              </button>
              <button type="button" className="btn btn-primary" onClick={() => setConfirmOpen(true)}>
                <Send size={15} />
                交卷
              </button>
            </div>
            <div className="exam-sheet-tip">
              <NotebookPen size={13} />
              交卷后才会公布答案与解析。
            </div>
          </section>
        </aside>
      </div>

      {/* 移动端底栏 */}
      <div className="exam-mobile-bar">
        <div className={`exam-mobile-timer ${isCritical ? 'critical' : isUrgent ? 'urgent' : ''}`}>
          <Clock size={15} />
          {formatClock(remainingSec)}
        </div>
        <div className="exam-mobile-answered">
          已答 {answeredCount}/{questions.length}
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSheetOpen(true)}>
          答题卡
        </button>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setConfirmOpen(true)}>
          交卷
        </button>
      </div>

      <Modal open={sheetOpen} onClose={() => setSheetOpen(false)} title="答题卡" size="md">
        <ExamSheet
          questions={questions}
          draft={draft}
          currentIndex={safeIndex}
          answeredMap={answeredMap}
          onJump={jumpTo}
        />
        <div className="sheet-modal-actions">
          <span>已答 {answeredCount} / {questions.length} 题</span>
          <button type="button" className="btn btn-primary" onClick={() => { setSheetOpen(false); setConfirmOpen(true); }}>
            交卷
          </button>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmOpen}
        title={unanswered > 0 ? `还有 ${unanswered} 题未作答，确定交卷？` : '确认交卷？'}
        description={
          <p>
            交卷后不能修改答案。交卷后会统一公布答案与解析；答错的题会自动记入错题本
            {questions.some((x) => x.type === 'short' || x.type === 'code') ? '，简答题 / 程序题可由 AI 批改或自评。' : '。'}
          </p>
        }
        confirmLabel="确认交卷"
        cancelLabel="再检查一下"
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => submitExam(false)}
      />
    </div>
  );
}
