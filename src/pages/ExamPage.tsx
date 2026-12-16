import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  ChevronRight,
  CircleAlert,
  Clock,
  FileText,
  Flag,
  ListChecks,
  NotebookPen,
  RotateCcw,
  Sparkles,
  Target,
  Timer,
  Trophy,
} from 'lucide-react';
import { EXAM_COUNT_OPTIONS, EXAM_DURATION_OPTIONS, getSubjectTheme, TYPE_FULL_LABEL, TYPE_ORDER } from '../config';
import { logger } from '../lib/logger';
import { useBank } from '../bank';
import { useApp } from '../store';
import { useUI } from '../ui';
import { useToast } from '../components/Toast';
import { isAIConfigured } from '../lib/ai';
import { buildExamPaper, previewExam, scoreExam } from '../lib/exam';
import { isAnswerEmpty } from '../lib/grading';
import { formatClock, formatDateTime, formatDuration } from '../lib/utils';
import type { ExamConfig, ExamDraft, SubjectId } from '../types';
import { PageHeader } from '../components/PageHeader';
import { ConfirmDialog } from '../components/Modal';
import { SubjectBadge } from '../components/SubjectBadge';

export function ExamPage() {
  const { subjects, questionById } = useBank();
  const { state, dispatch } = useApp();
  const { openSettings } = useUI();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [selectedSubjects, setSelectedSubjects] = useState<SubjectId[]>(() => subjects.map((s) => s.id));
  const [selectedChapters, setSelectedChapters] = useState<string[]>([]);
  const [count, setCount] = useState(30);
  const [duration, setDuration] = useState(45);
  const [includeSubjective, setIncludeSubjective] = useState(true);
  const [includeCode, setIncludeCode] = useState(true);
  const [abandonOpen, setAbandonOpen] = useState(false);

  const isSingleSubject = selectedSubjects.length === 1;
  const effectiveChapters = isSingleSubject ? selectedChapters : [];
  const singleSubject = isSingleSubject ? subjects.find((s) => s.id === selectedSubjects[0]) : undefined;
  const hasJava = selectedSubjects.includes('java');
  const aiAvailable = isAIConfigured(state.settings);
  const draft = state.examDraft;
  const [now, setNow] = useState(() => Date.now());

  // 草稿横幅的倒计时需要定时刷新，否则停留在组卷页时显示的是静态快照
  useEffect(() => {
    if (!draft) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [draft?.endsAt]);

  const config: ExamConfig = useMemo(
    () => ({
      subjectIds: selectedSubjects,
      chapters: effectiveChapters,
      questionCount: count,
      durationMin: duration,
      includeSubjective,
      includeCode: includeCode && hasJava,
    }),
    [selectedSubjects, effectiveChapters, count, duration, includeSubjective, includeCode, hasJava],
  );

  const preview = useMemo(() => previewExam(subjects, config), [subjects, config]);
  const draftAnswered = useMemo(() => {
    if (!draft) return 0;
    return draft.questionIds.filter((id) => {
      const q = questionById.get(id);
      return !!q && !isAnswerEmpty(q, draft.answers[id]);
    }).length;
  }, [draft, questionById]);

  const recentExams = useMemo(() => state.exams.slice(0, 5), [state.exams]);
  const draftRemaining = draft ? Math.max(0, Math.ceil((draft.endsAt - now) / 1000)) : 0;
  const draftExpired = !!draft && draft.endsAt <= now;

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

  function toggleChapter(id: string) {
    setSelectedChapters((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function handleStart() {
    if (draft) {
      toast('还有一场未完成的考试，请先继续或放弃它。', 'info');
      return;
    }
    const paper = buildExamPaper(subjects, config);
    if (!paper.questions.length) {
      toast('当前范围没有可组的题目，调整一下科目或题型。', 'error');
      return;
    }
    const startedAt = Date.now();
    const newDraft: ExamDraft = {
      config: { ...config, questionCount: paper.actualCount },
      title: paper.title,
      questionIds: paper.questions.map((q) => q.id),
      answers: {},
      flagged: [],
      startedAt,
      endsAt: startedAt + duration * 60 * 1000,
    };
    dispatch({ type: 'ADD_EXAM_DRAFT', draft: newDraft });
    logger.info('exam', '开始模拟考试', {
      title: newDraft.title,
      questions: newDraft.questionIds.length,
      subjectIds: newDraft.config.subjectIds,
      durationMin: newDraft.config.durationMin,
    });
    navigate('/exam/run');
  }

  function handleAbandon() {
    dispatch({ type: 'CLEAR_EXAM_DRAFT' });
    setAbandonOpen(false);
    toast('已放弃未完成的考试。');
    logger.info('exam', '已放弃未完成的模拟考试');
  }

  const typeCounts = preview.counts;
  const hasAnyQuestions = preview.totalCount > 0;

  return (
    <div className="page exam-page">
      <PageHeader
        eyebrow="按真实节奏，检验复习成果"
        title="模拟考试"
        description="智能组卷、限时作答，交卷之前不显示答案。交卷后统一批改、逐题解析，答错的题自动进入错题本。"
        actions={
          state.examDraft ? (
            <Link to="/exam/run" className="btn btn-primary btn-sm">
              <Timer size={15} />
              继续考试
            </Link>
          ) : undefined
        }
      />

      {draft && (
        <div className={`exam-draft-banner ${draftExpired ? 'expired' : ''}`}>
          <span className="exam-draft-icon">{draftExpired ? <CircleAlert size={21} /> : <Timer size={21} />}</span>
          <div className="exam-draft-copy">
            <strong>
              有一场未完成的考试：{draft.title}
              {draftExpired && <span className="exam-draft-expired">已超时</span>}
            </strong>
            <p>
              共 {draft.questionIds.length} 题，已作答 {draftAnswered} 题。
              {draftExpired
                ? '继续后将立即自动交卷，请直接进入查看结果。'
                : `剩余时间 ${formatClock(draftRemaining)}，作答进度会自动保存。`}
            </p>
          </div>
          <div className="exam-draft-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAbandonOpen(true)}>
              放弃考试
            </button>
            <Link to="/exam/run" className="btn btn-primary">
              {draftExpired ? '继续并交卷' : '继续考试'}
              <ArrowRight size={16} />
            </Link>
          </div>
        </div>
      )}

      <div className="exam-setup-layout">
        <section className="card exam-config">
          <div className="exam-config-head">
            <span className="exam-config-icon">
              <FileText size={20} />
            </span>
            <div>
              <h2>组一套模拟卷</h2>
              <p>选好科目、题量和时长，系统会从题库里按题型比例智能抽题。</p>
            </div>
          </div>

          <div className="setup-block">
            <div className="setup-label">
              考试科目 <span className="setup-label-hint">可多选，多选即综合卷</span>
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
                    className={`test-subject ${active ? 'active' : ''}`}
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

          {singleSubject && (
            <div className="setup-block">
              <div className="setup-label">
                考试章节 <span className="setup-label-hint">不选就是整科</span>
              </div>
              <div className="chip-wrap">
                <button
                  type="button"
                  className={`chip ${selectedChapters.length === 0 ? 'active' : ''}`}
                  onClick={() => setSelectedChapters([])}
                  aria-pressed={selectedChapters.length === 0}
                >
                  全部章节
                </button>
                {singleSubject.chapters.map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    className={`chip ${selectedChapters.includes(ch.id) ? 'active' : ''}`}
                    onClick={() => toggleChapter(ch.id)}
                    aria-pressed={selectedChapters.includes(ch.id)}
                  >
                    {ch.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="setup-block">
            <div className="setup-label">题量</div>
            <div className="segmented">
              {EXAM_COUNT_OPTIONS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={count === c ? 'active' : ''}
                  onClick={() => setCount(c)}
                  aria-pressed={count === c}
                >
                  {c} 题
                </button>
              ))}
            </div>
          </div>

          <div className="setup-block">
            <div className="setup-label">考试时长</div>
            <div className="segmented">
              {EXAM_DURATION_OPTIONS.map((d) => (
                <button
                  key={d}
                  type="button"
                  className={duration === d ? 'active' : ''}
                  onClick={() => setDuration(d)}
                  aria-pressed={duration === d}
                >
                  {d} 分钟
                </button>
              ))}
            </div>
          </div>

          <div className="setup-block">
            <div className="setup-label">题型范围</div>
            <div className="exam-toggle-list">
              <div className="exam-toggle-row">
                <div>
                  <div className="settings-row-title">包含简答 / 分析题</div>
                  <div className="settings-row-desc">交卷后由 AI 批改，或对照参考答案自评。</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={includeSubjective}
                  aria-label="包含简答分析题"
                  className={`switch ${includeSubjective ? 'on' : ''}`}
                  onClick={() => setIncludeSubjective((v) => !v)}
                >
                  <span />
                </button>
              </div>
              {hasJava && (
                <div className={`exam-toggle-row ${!includeSubjective ? 'is-disabled' : ''}`}>
                  <div>
                    <div className="settings-row-title">包含程序题（Java 代码默写）</div>
                    <div className="settings-row-desc">最多 1–2 道，在答题框中写出完整 Java 代码；交卷后由 AI 判题或自评。</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={includeCode && includeSubjective}
                    aria-label="包含程序题"
                    className={`switch ${includeCode && includeSubjective ? 'on' : ''}`}
                    disabled={!includeSubjective}
                    onClick={() => setIncludeCode((v) => !v)}
                  >
                    <span />
                  </button>
                </div>
              )}
              {!hasJava && (
                <div className="setup-hint">当前所选科目没有程序题；如果选上 Java，可在这里选择是否包含代码默写题。</div>
              )}
            </div>
          </div>
        </section>

        <aside className="exam-preview-wrap">
          <section className="card exam-preview">
            <div className="exam-preview-top">
              <div>
                <div className="exam-preview-eyebrow">
                  <Target size={14} />
                  试卷预览
                </div>
                <h2>{preview.title}</h2>
                <p>
                  共 {preview.totalCount} 题 · {duration} 分钟 · 满分 100 分
                </p>
              </div>
              <span className="exam-preview-ring">
                <strong>100</strong>
                <small>分</small>
              </span>
            </div>

            {hasAnyQuestions ? (
              <>
                <div className="exam-composition">
                  {TYPE_ORDER.filter((t) => typeCounts[t] > 0).map((t) => (
                    <div key={t} className="exam-comp-row">
                      <span>{TYPE_FULL_LABEL[t]}</span>
                      <div className="exam-comp-bar">
                        <span style={{ width: `${(typeCounts[t] / Math.max(1, preview.totalCount)) * 100}%` }} />
                      </div>
                      <strong>{typeCounts[t]} 题</strong>
                    </div>
                  ))}
                </div>
                {preview.totalCount < count && (
                  <div className="setup-note">
                    <CircleAlert size={14} />
                    当前范围内可抽题量不足 {count} 题，实际组卷 {preview.totalCount} 题。
                  </div>
                )}
                <div className="exam-rules">
                  <div className="exam-rule">
                    <span className="exam-rule-icon">
                      <Clock size={15} />
                    </span>
                    <div>
                      <strong>限时作答</strong>
                      <p>倒计时结束自动交卷；中途退出会保留进度。</p>
                    </div>
                  </div>
                  <div className="exam-rule">
                    <span className="exam-rule-icon">
                      <Flag size={15} />
                    </span>
                    <div>
                      <strong>交卷前不显示答案</strong>
                      <p>作答过程中不会提示对错；交卷后统一批改与解析。</p>
                    </div>
                  </div>
                  <div className="exam-rule">
                    <span className="exam-rule-icon">
                      <NotebookPen size={15} />
                    </span>
                    <div>
                      <strong>错题自动记录</strong>
                      <p>答错的题（含主观题）会在批改后进入错题本。</p>
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="exam-preview-empty">
                <CircleAlert size={22} />
                <strong>当前范围没有可组的题目</strong>
                <p>换一个科目、章节，或把题型范围放宽一些。</p>
              </div>
            )}

            <div className={`exam-ai-note-line ${aiAvailable ? 'on' : ''}`}>
              <Sparkles size={15} />
              {aiAvailable ? (
                <span>AI 助教已就绪，交卷后可一键批改简答题与程序题。</span>
              ) : (
                <span>
                  未配置 AI：主观题交卷后可自评。
                  <button type="button" className="link-btn" onClick={openSettings}>
                    配置 AI
                  </button>
                </span>
              )}
            </div>

            <button
              type="button"
              className="btn btn-primary btn-lg exam-start-btn"
              onClick={handleStart}
              disabled={!hasAnyQuestions || !!draft}
            >
              <Timer size={18} />
              开始考试
              <ArrowRight size={17} />
            </button>
            {draft && <div className="exam-start-note">先继续或放弃未完成的考试，才能开始新的一场。</div>}
            {!draft && hasAnyQuestions && (
              <div className="exam-start-note">交卷后才会公布答案与解析，请独立完成。</div>
            )}
          </section>

          <section className="card exam-tip-card">
            <div className="tip-card-head">
              <span className="tip-icon">
                <Trophy size={18} />
              </span>
              <div>
                <h3>模拟考小贴士</h3>
                <p>把它当成真正的考试。</p>
              </div>
            </div>
            <ul>
              <li>先易后难，遇到卡壳的题先标记，别在一道题上耗太久。</li>
              <li>程序题先写清思路和关键步骤，比追求一次完美更重要。</li>
              <li>交卷后认真看错题解析，再回到背记或即时测试巩固。</li>
            </ul>
          </section>
        </aside>
      </div>

      {recentExams.length > 0 && (
        <section className="section-block exam-history">
          <div className="section-head">
            <div>
              <h2 className="section-title">考试记录</h2>
              <p className="section-sub">每次模拟，都是一次真实的演练。</p>
            </div>
          </div>
          <div className="exam-history-list">
            {recentExams.map((attempt) => {
              const score = scoreExam(attempt, questionById, subjects);
              return (
                <Link key={attempt.id} to={`/exam/result/${attempt.id}`} className="exam-history-item">
                  <span className="exam-history-icon">
                    <Timer size={18} />
                  </span>
                  <div className="exam-history-main">
                    <strong>{attempt.title}</strong>
                    <small>
                      {formatDateTime(attempt.submittedAt)} · {attempt.questionIds.length} 题 · 用时 {formatDuration(attempt.durationSec)}
                    </small>
                  </div>
                  <div className="exam-history-score">
                    <strong>{Math.round(score.percent)}</strong>
                    <span>分</span>
                    {score.pendingCount > 0 && <small>待批改 {score.pendingCount} 题</small>}
                  </div>
                  <ChevronRight size={17} className="exam-history-arrow" />
                </Link>
              );
            })}
          </div>
        </section>
      )}

      <ConfirmDialog
        open={abandonOpen}
        title="放弃这场考试？"
        description={<p>已作答的内容会被清空，不会生成考试记录。确定要放弃吗？</p>}
        confirmLabel="放弃考试"
        cancelLabel="继续作答"
        danger
        onCancel={() => setAbandonOpen(false)}
        onConfirm={handleAbandon}
      />
    </div>
  );
}
