import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Code2,
  Eye,
  EyeOff,
  Layers,
  Lightbulb,
  ListChecks,
  LoaderCircle,
  RotateCcw,
  Sparkles,
  Target,
  Trophy,
  XCircle,
} from 'lucide-react';
import { DIFFICULTY_LABEL } from '../config';
import { chapterName, useBank } from '../bank';
import { useApp, todayStudyCount } from '../store';
import { useUI } from '../ui';
import { useToast } from '../components/Toast';
import type { GradeResult, Question, StudyRating } from '../types';
import { AIError, isAIConfigured, judgeWithAI } from '../lib/ai';
import { gradeLocalQuestion } from '../lib/grading';
import { cn } from '../lib/cn';
import { PageHeader } from '../components/PageHeader';
import { EmptyState } from '../components/EmptyState';
import { QuestionMeta } from '../components/QuestionMeta';
import { QuestionStem } from '../components/QuestionParts';
import { CodeBlock, ClozeCode } from '../components/CodeBlock';
import { AIExplainModal } from '../components/AIExplainModal';
import { AnswerReference } from '../components/QuestionParts';

type PracticeMode = 'recite' | 'cloze' | 'fill';
type FillPhase = 'editing' | 'grading' | 'awaiting-self' | 'done';

const MODES: { id: PracticeMode; label: string; short: string; desc: string; icon: typeof BookOpen }[] = [
  { id: 'recite', label: '纯背书', short: '看参考代码，理解并背诵', desc: '把参考代码读懂、记牢，先建立正确的写法。', icon: BookOpen },
  { id: 'cloze', label: '挖空', short: '遮住关键位置，自己补全', desc: '关键 API、表达式和循环条件被遮住，点一下揭晓一个。', icon: EyeOff },
  { id: 'fill', label: '纯填空', short: '不看参考，默写完整程序', desc: '在空白编辑器里独立写出完整代码，本地校验或交给 AI 判题。', icon: Code2 },
];

const RATING_META: Record<StudyRating, { label: string; hint: string; key: string; tone: string; icon: typeof RotateCcw }> = {
  again: { label: '不会', hint: '10 分钟后再来', key: '1', tone: 'again', icon: RotateCcw },
  hard: { label: '模糊', hint: '12 小时后再看', key: '2', tone: 'hard', icon: Brain },
  good: { label: '会了', hint: '按记忆曲线安排', key: '3', tone: 'good', icon: Check },
};

function excerptOf(q: Question): string {
  const first = q.stem.split('\n').map((l) => l.trim()).find(Boolean) || q.stem;
  return first.length > 70 ? first.slice(0, 68) + '…' : first;
}

function masteryLabel(seen: number, mastery: number): { label: string; cls: string } {
  if (!seen) return { label: '未开始', cls: 'todo' };
  if (mastery >= 3) return { label: '已掌握', cls: 'done' };
  if (mastery >= 2) return { label: '较熟悉', cls: 'warm' };
  return { label: '学习中', cls: 'doing' };
}

export function ProgramPage() {
  const { subjects, questionById } = useBank();
  const { state, dispatch } = useApp();
  const { openSettings } = useUI();
  const { toast } = useToast();
  const { qid } = useParams<{ qid?: string }>();
  const navigate = useNavigate();

  const codeQuestions = useMemo(
    () => subjects.flatMap((s) => s.questions).filter((q) => q.type === 'code'),
    [subjects],
  );
  const question = qid ? questionById.get(qid) : undefined;
  const validQuestion = question?.type === 'code' ? question : undefined;
  const now = Date.now();
  const aiAvailable = isAIConfigured(state.settings);

  // ----- list filters -----
  const [chapterFilter, setChapterFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'todo' | 'doing' | 'done'>('all');

  // ----- detail local states -----
  const [mode, setMode] = useState<PracticeMode>('recite');
  const [showCode, setShowCode] = useState(true);
  const [revealed, setRevealed] = useState<Set<number>>(new Set());
  const [selfRated, setSelfRated] = useState<StudyRating | null>(null);
  const [code, setCode] = useState('');
  const [fillPhase, setFillPhase] = useState<FillPhase>('editing');
  const [fillResult, setFillResult] = useState<GradeResult | null>(null);
  const [fillAiError, setFillAiError] = useState<string | null>(null);
  const [explainQ, setExplainQ] = useState<Question | null>(null);

  const aliveRef = useRef(true);
  const runIdRef = useRef(0);
  const fillDoneRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  // 切换题目时重置练习状态
  useEffect(() => {
    runIdRef.current += 1;
    fillDoneRef.current = false;
    setMode('recite');
    setShowCode(true);
    setRevealed(new Set());
    setSelfRated(null);
    setCode('');
    setFillPhase('editing');
    setFillResult(null);
    setFillAiError(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [qid]);

  // 当前题在程序题列表中的位置
  const currentIndex = validQuestion ? codeQuestions.findIndex((q) => q.id === validQuestion.id) : -1;
  const prevQ = currentIndex > 0 ? codeQuestions[currentIndex - 1] : null;
  const nextQ = currentIndex >= 0 && currentIndex < codeQuestions.length - 1 ? codeQuestions[currentIndex + 1] : null;

  function resetFillAttempt(clearCode = true) {
    runIdRef.current += 1;
    fillDoneRef.current = false;
    setFillPhase('editing');
    setFillResult(null);
    setFillAiError(null);
    if (clearCode) setCode('');
  }

  function handleSelfRate(rating: StudyRating) {
    if (!validQuestion || selfRated) return;
    dispatch({ type: 'RATE_CARD', qid: validQuestion.id, rating, now: Date.now() });
    setSelfRated(rating);
    toast(`已记录：${RATING_META[rating].label}`);
  }

  function toggleBlank(id: number) {
    setRevealed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function revealAllBlanks() {
    setRevealed(new Set(validQuestion?.program?.blanks.map((b) => b.id) ?? []));
  }

  function finishFill(grade: GradeResult, answerText: string) {
    if (!validQuestion || fillDoneRef.current) return;
    fillDoneRef.current = true;
    dispatch({
      type: 'RECORD_PRACTICE',
      qid: validQuestion.id,
      correct: grade.verdict === 'correct',
      mode: 'program',
      now: Date.now(),
    });
    setFillResult(grade);
    setFillPhase('done');
    setFillAiError(null);
  }

  async function runFillAI(question: Question, answerText: string) {
    const token = ++runIdRef.current;
    setFillPhase('grading');
    setFillAiError(null);
    try {
      const grade = await judgeWithAI(question, answerText, state.settings);
      if (!aliveRef.current || token !== runIdRef.current) return;
      finishFill(grade, answerText);
    } catch (e) {
      if (!aliveRef.current || token !== runIdRef.current) return;
      const msg = e instanceof AIError ? e.message : e instanceof Error ? e.message : 'AI 判题失败，请改为自评或稍后重试。';
      setFillAiError(msg);
      setFillPhase('awaiting-self');
    }
  }

  function handleFillCheck() {
    if (!validQuestion || fillPhase !== 'editing') return;
    const text = code;
    if (!text.trim()) {
      toast('先写下你的代码，再校验。', 'info');
      return;
    }
    const local = gradeLocalQuestion(validQuestion, { text });
    if (local.verdict === 'correct') {
      finishFill(local, text);
      return;
    }
    if (aiAvailable && state.settings.aiAutoGrade) {
      void runFillAI(validQuestion, text);
      return;
    }
    setFillPhase('awaiting-self');
    setFillAiError(null);
  }

  function assessFill(verdict: 'correct' | 'partial' | 'wrong') {
    if (!validQuestion || fillPhase !== 'awaiting-self') return;
    const grade: GradeResult = {
      verdict,
      ratio: verdict === 'correct' ? 1 : verdict === 'partial' ? 0.5 : 0,
      source: 'self',
      feedback:
        verdict === 'correct'
          ? '已按自评「答对了」记录。对照参考代码，看看写法上有没有可以借鉴的地方。'
          : verdict === 'partial'
            ? '已按自评「部分正确」记录。对照参考代码，补齐缺漏后再独立写一遍。'
            : '已按自评「没答对」记录。别急，先读懂参考代码，再回到“纯背书”过一遍。',
    };
    finishFill(grade, code);
  }

  function handleModeChange(next: PracticeMode) {
    if (fillPhase === 'grading') return;
    setMode(next);
  }

  function handlePracticeTabsKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) || fillPhase === 'grading') return;
    e.preventDefault();
    const order = MODES.map((m) => m.id);
    const current = order.indexOf(mode);
    let nextIndex = current;
    if (e.key === 'ArrowLeft') nextIndex = (current - 1 + order.length) % order.length;
    else if (e.key === 'ArrowRight') nextIndex = (current + 1) % order.length;
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = order.length - 1;
    const next = order[nextIndex];
    handleModeChange(next);
    window.requestAnimationFrame(() => document.getElementById(`practice-tab-${next}`)?.focus());
  }

  function goTo(q: Question | null) {
    if (!q) return;
    navigate(`/program/${q.id}`);
  }

  // ============ 详情 / 练习 ============
  if (qid) {
    if (!validQuestion) {
      return (
        <div className="page">
          <EmptyState
            icon={Code2}
            title="没有找到这道程序题"
            description="它可能已被移除，或者链接有误。"
            action={
              <Link to="/program" className="btn btn-primary">
                返回程序题列表
              </Link>
            }
          />
        </div>
      );
    }

    const q = validQuestion;
    const program = q.program;
    const p = state.progress[q.id];
    const seen = p?.seen ?? 0;
    const mastery = p?.mastery ?? 0;
    const ml = masteryLabel(seen, mastery);
    const blanks = program?.blanks ?? [];
    const allRevealed = blanks.length > 0 && blanks.every((b) => revealed.has(b.id));
    const modeMeta = MODES.find((m) => m.id === mode) || MODES[0];
    const ModeIcon = modeMeta.icon;
    const hostSubject = subjects.find((s) => s.id === q.subjectId);
    const chName = chapterName(hostSubject, q.chapter);

    return (
      <div className="page program-page program-detail">
        <div className="program-detail-top">
          <Link to="/program" className="btn btn-ghost btn-sm">
            <ArrowLeft size={15} />
            返回程序题
          </Link>
          <div className="program-detail-center">
            <span className="session-overline">
              <Code2 size={14} />
              程序题 · {String(currentIndex + 1).padStart(2, '0')} / {codeQuestions.length}
            </span>
            <span className={`mastery-pill mastery-${ml.cls}`}>{ml.label}</span>
          </div>
          <div className="program-detail-nav">
            <button type="button" className="icon-btn" disabled={!prevQ || fillPhase === 'grading'} onClick={() => goTo(prevQ)} aria-label="上一题" title="上一题">
              <ChevronLeft size={18} />
            </button>
            <button type="button" className="icon-btn" disabled={!nextQ || fillPhase === 'grading'} onClick={() => goTo(nextQ)} aria-label="下一题" title="下一题">
              <ChevronRight size={18} />
            </button>
          </div>
        </div>

        <div className="program-workspace">
          <section className="card program-problem" data-qid={q.id}>
            <QuestionMeta
              question={q}
              showSource
              bookmarked={!!p?.bookmarked}
              onToggleBookmark={() => dispatch({ type: 'TOGGLE_BOOKMARK', qid: q.id })}
            />
            <div className="program-problem-title">
              <span className="program-problem-topic">
                <Target size={14} />
                {program?.topic || '综合练习'}
              </span>
              <span className="program-problem-hint">先理解思路，再进入三种练法</span>
            </div>
            <QuestionStem question={q} />
            <div className="program-problem-tip">
              <Lightbulb size={16} />
              <p>先理解题意和输入输出，再动手。写代码时优先保证逻辑正确，不必追求和参考代码一模一样。</p>
            </div>
            <div className="program-problem-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setExplainQ(q)}>
                <Sparkles size={15} />
                {aiAvailable ? 'AI 讲解这道题' : '配置 AI 后讲解'}
              </button>
              <span className="program-progress-note">
                已练 {seen} 次 · 掌握度 {mastery}/3
              </span>
            </div>
          </section>

          <section className="card program-practice" data-qid={q.id}>
            <div className="practice-tabs" role="tablist" aria-label="程序题练习模式" onKeyDown={handlePracticeTabsKeyDown}>
              {MODES.map((m, i) => {
                const Icon = m.icon;
                return (
                  <button
                    key={m.id}
                    id={`practice-tab-${m.id}`}
                    type="button"
                    role="tab"
                    aria-selected={mode === m.id}
                    aria-controls="practice-panel"
                    tabIndex={mode === m.id ? 0 : -1}
                    className={cn('practice-tab', mode === m.id && 'active')}
                    onClick={() => handleModeChange(m.id)}
                    disabled={fillPhase === 'grading'}
                  >
                    <span className="practice-tab-no">0{i + 1}</span>
                    <span className="practice-tab-icon">
                      <Icon size={16} />
                    </span>
                    <span className="practice-tab-text">
                      <strong>{m.label}</strong>
                      <small>{m.short}</small>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="practice-panel" id="practice-panel" role="tabpanel" aria-labelledby={`practice-tab-${mode}`} tabIndex={0}>
            <div className="practice-mode-head">
              <div>
                <h2>
                  <ModeIcon size={18} />
                  {modeMeta.label}
                </h2>
                <p>{modeMeta.desc}</p>
              </div>
              {mode === 'recite' && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setShowCode((v) => !v)}
                >
                  {showCode ? <EyeOff size={15} /> : <Eye size={15} />}
                  {showCode ? '遮住代码，自己回忆' : '显示参考代码'}
                </button>
              )}
              {mode === 'cloze' && (
                <div className="practice-head-actions">
                  {allRevealed ? (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRevealed(new Set())}>
                      <RotateCcw size={14} />
                      重新遮住
                    </button>
                  ) : (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={revealAllBlanks}>
                      <Eye size={15} />
                      显示全部空
                    </button>
                  )}
                </div>
              )}
            </div>

            {mode === 'recite' && (
              <div className="practice-body">
                {showCode ? (
                  <>
                    <CodeBlock code={program?.fullCode ?? ''} label="参考代码 · 纯背书" />
                    <AnswerReference question={q} showAnswer={false} />
                    <SelfRatePanel
                      questionId={q.id}
                      selfRated={selfRated}
                      onRate={handleSelfRate}
                      title="这道题，你背下来了吗？"
                      desc="看懂 ≠ 记住。合上代码能在脑中写出关键逻辑，再选“会了”。"
                    />
                  </>
                ) : (
                  <div className="code-hidden-panel">
                    <div className="code-hidden-icon">
                      <EyeOff size={26} />
                    </div>
                    <h3>参考代码已遮住</h3>
                    <p>先在心里或纸上写出这道题的关键代码，再显示参考代码对照。</p>
                    <button type="button" className="btn btn-primary" onClick={() => setShowCode(true)}>
                      <Eye size={16} />
                      显示参考代码
                    </button>
                  </div>
                )}
              </div>
            )}

            {mode === 'cloze' && (
              <div className="practice-body">
                <ClozeCode
                  template={program?.clozeCode ?? ''}
                  blanks={blanks}
                  revealed={revealed}
                  onToggle={toggleBlank}
                />
                <div className="cloze-progress-row">
                  <span className="cloze-progress-text">
                    已揭晓 {blanks.filter((b) => revealed.has(b.id)).length} / {blanks.length} 个空
                  </span>
                  <div className="cloze-progress-track">
                    <span
                      style={{
                        width: `${blanks.length ? (blanks.filter((b) => revealed.has(b.id)).length / blanks.length) * 100 : 0}%`,
                      }}
                    />
                  </div>
                </div>
                {blanks.length > 0 && (
                  <div className="cloze-hints">
                    <div className="cloze-hints-title">
                      <Lightbulb size={14} />
                      填空提示
                    </div>
                    <div className="cloze-hint-list">
                      {blanks.map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          className={cn('cloze-hint', revealed.has(b.id) && 'revealed')}
                          onClick={() => toggleBlank(b.id)}
                          title="点击切换这个空的显示状态"
                        >
                          <span className="cloze-hint-no">{b.id}</span>
                          <span>{b.hint || '关键代码'}</span>
                          {revealed.has(b.id) && <Check size={12} />}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {allRevealed ? (
                  <>
                    <AnswerReference question={q} showAnswer={false} />
                    <SelfRatePanel
                      questionId={q.id}
                      selfRated={selfRated}
                      onRate={handleSelfRate}
                      title="全部空都揭晓了，感觉如何？"
                      desc="如果还有几个空需要想很久，选“模糊”更合适。"
                    />
                  </>
                ) : (
                  <div className="cloze-prompt">
                    <Brain size={17} />
                    <span>先自己填一遍（在心里或纸上），再逐个点击空白核对；全部揭晓后可以自评。</span>
                  </div>
                )}
              </div>
            )}

            {mode === 'fill' && (
              <div className="practice-body">
                {fillPhase === 'editing' && (
                  <>
                    <div className="fill-mode-head">
                      <div className="fill-mode-hint">
                        <Target size={15} />
                        <span>
                          {aiAvailable && state.settings.aiAutoGrade
                            ? '本地会先做精确比对；不一致时自动交给 AI 判题。'
                            : aiAvailable
                              ? '本地会先做精确比对；如果不一致，可以自评或点“AI 判题”。'
                              : '本地只能检查是否与参考代码逐 token 一致；不一致时请对照参考代码自评。'}
                        </span>
                      </div>
                      <span className="fill-mode-count">{code.trim().length} 字符</span>
                    </div>
                    <div className="fill-code-editor">
                      <textarea
                        className="code-editor"
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                        placeholder="不看参考代码，在这里独立写出完整程序…"
                        rows={16}
                        spellCheck={false}
                        autoCapitalize="off"
                        autoCorrect="off"
                        autoComplete="off"
                        aria-label="程序题代码输入框"
                        onKeyDown={(e) => {
                          if (e.key === 'Tab') {
                            e.preventDefault();
                            const el = e.currentTarget;
                            const start = el.selectionStart;
                            const end = el.selectionEnd;
                            const next = code.slice(0, start) + '    ' + code.slice(end);
                            const pos = start + 4;
                            setCode(next);
                            window.requestAnimationFrame(() => {
                              el.setSelectionRange(pos, pos);
                            });
                          }
                          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                            e.preventDefault();
                            handleFillCheck();
                          }
                        }}
                      />
                      <div className="code-editor-foot">
                        <span>
                          <kbd>Tab</kbd> 缩进 4 格 · <kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>Enter</kbd> 校验
                        </span>
                        <span>独立默写，效果最好</span>
                      </div>
                    </div>
                    <div className="fill-actions">
                      <button type="button" className="btn btn-ghost" onClick={() => setCode('')} disabled={!code}>
                        <RotateCcw size={15} />
                        清空
                      </button>
                      <button type="button" className="btn btn-primary" onClick={handleFillCheck} disabled={!code.trim()}>
                        <Check size={16} />
                        校验代码
                      </button>
                    </div>
                  </>
                )}

                {fillPhase === 'grading' && (
                  <div className="grading-panel">
                    <LoaderCircle size={22} className="spin" />
                    <div>
                      <strong>AI 正在判代码…</strong>
                      <p>正在检查语法、逻辑、边界和输入输出，通常需要 3–10 秒。也可以随时切回“纯背书”看看参考思路。</p>
                    </div>
                  </div>
                )}

                {fillPhase === 'awaiting-self' && (
                  <>
                    {fillAiError && (
                      <div className="inline-error">
                        <CircleAlert size={16} />
                        <span>{fillAiError}</span>
                      </div>
                    )}
                    <div className="user-answer-preview">
                      <div className="user-answer-label">
                        <span>你的代码</span>
                        <span className="user-answer-note">本地未判定为完全一致</span>
                      </div>
                      <pre className="user-code-block">
                        <code>{code}</code>
                      </pre>
                    </div>
                    <div className="result-banner verdict-partial">
                      <span className="result-banner-icon">
                        <CircleAlert size={21} />
                      </span>
                      <div className="result-banner-text">
                        <strong>本地未完全匹配</strong>
                        <p>
                          这不代表你一定写错了：变量名、循环写法不同都可能被判为不一致。请对照参考代码自评
                          {aiAvailable ? '，或者让 AI 帮你检查语义是否正确。' : '；配置 AI 后还可以让 AI 判题。'}
                        </p>
                      </div>
                    </div>
                    <AnswerReference question={q} showAnswer />
                    <div className="self-assess-panel">
                      <div className="self-assess-head">
                        <div>
                          <strong>对照参考代码，你写得怎么样？</strong>
                          <p>自评会记录到掌握度；如实选择才能让复习更有效。</p>
                        </div>
                        {aiAvailable ? (
                          <button
                            type="button"
                            className="btn btn-ai btn-sm"
                            onClick={() => runFillAI(q, code)}
                          >
                            <Sparkles size={15} />
                            AI 判题
                          </button>
                        ) : (
                          <button type="button" className="btn btn-ghost btn-sm" onClick={openSettings}>
                            配置 AI 判题
                          </button>
                        )}
                      </div>
                      <div className="self-assess-actions">
                        <button type="button" className="self-btn self-correct" onClick={() => assessFill('correct')}>
                          <Check size={16} />
                          写对了
                        </button>
                        <button type="button" className="self-btn self-partial" onClick={() => assessFill('partial')}>
                          <CircleAlert size={16} />
                          部分正确
                        </button>
                        <button type="button" className="self-btn self-wrong" onClick={() => assessFill('wrong')}>
                          <XCircle size={16} />
                          没写对
                        </button>
                      </div>
                    </div>
                  </>
                )}

                {fillPhase === 'done' && fillResult && (
                  <>
                    <div className={`result-banner verdict-${fillResult.verdict}`}>
                      <span className="result-banner-icon">
                        {fillResult.verdict === 'correct' ? (
                          <CheckCircle2 size={21} />
                        ) : fillResult.verdict === 'partial' ? (
                          <CircleAlert size={21} />
                        ) : (
                          <XCircle size={21} />
                        )}
                      </span>
                      <div className="result-banner-text">
                        <strong>
                          {fillResult.verdict === 'correct'
                            ? '这道程序题，过关！'
                            : fillResult.verdict === 'partial'
                              ? '部分正确，还差一点'
                              : '还需要再练一遍'}
                        </strong>
                        <p>
                          {fillResult.feedback ||
                            (fillResult.verdict === 'correct'
                              ? '与参考代码一致，继续保持。'
                              : '对照参考代码，找到关键差异后再写一遍。')}
                        </p>
                      </div>
                      <span className="result-source">
                        {fillResult.source === 'ai' ? (
                          <>
                            <Sparkles size={12} /> AI 判题
                          </>
                        ) : fillResult.source === 'self' ? (
                          '自评'
                        ) : (
                          '本地校验'
                        )}
                      </span>
                    </div>
                    <div className="user-answer-preview is-done">
                      <div className="user-answer-label">
                        <span>你的代码</span>
                      </div>
                      <pre className="user-code-block">
                        <code>{code}</code>
                      </pre>
                    </div>
                    <AnswerReference question={q} showAnswer />
                    <div className="fill-actions fill-actions-done">
                      <button type="button" className="btn btn-ghost" onClick={() => resetFillAttempt(true)}>
                        <RotateCcw size={15} />
                        再默写一次
                      </button>
                      <button type="button" className="btn btn-primary" onClick={() => setMode('recite')}>
                        <BookOpen size={15} />
                        回到纯背书
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            <div className="practice-foot">
              <span>
                <Target size={13} />
                三种练法共用同一道题：先背，再挖空，最后默写。由易到难，效果最好。
              </span>
              <div className="practice-foot-nav">
                {prevQ && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => goTo(prevQ)} disabled={fillPhase === 'grading'}>
                    <ChevronLeft size={15} />
                    上一题
                  </button>
                )}
                {nextQ && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => goTo(nextQ)} disabled={fillPhase === 'grading'}>
                    下一题
                    <ChevronRight size={15} />
                  </button>
                )}
              </div>
            </div>
            </div>
          </section>
        </div>

        <AIExplainModal question={explainQ} onClose={() => setExplainQ(null)} />
      </div>
    );
  }

  // ============ 列表页 ============
  if (!codeQuestions.length) {
    return (
      <div className="page">
        <EmptyState icon={Code2} title="还没有程序题" description="等题库更新后，这里会出现程序题的三模式练习。" />
      </div>
    );
  }

  const chaptersWithCode = subjects
    .flatMap((s) => s.chapters.filter((c) => codeQuestions.some((q) => q.subjectId === s.id && q.chapter === c.id)).map((c) => ({ id: c.id, name: c.name })))
    .filter((c, i, arr) => arr.findIndex((x) => x.id === c.id) === i);

  const stats = { mastered: 0, learning: 0, todo: 0 };
  for (const q of codeQuestions) {
    const p = state.progress[q.id];
    if (!p || p.seen === 0) stats.todo++;
    else if (p.mastery >= 3) stats.mastered++;
    else stats.learning++;
  }

  const filtered = codeQuestions.filter((q) => {
    if (chapterFilter !== 'all' && q.chapter !== chapterFilter) return false;
    const p = state.progress[q.id];
    const seen = p?.seen ?? 0;
    if (statusFilter === 'todo' && seen > 0) return false;
    if (statusFilter === 'doing' && !(seen > 0 && (p?.mastery ?? 0) < 3)) return false;
    if (statusFilter === 'done' && !(seen > 0 && (p?.mastery ?? 0) >= 3)) return false;
    return true;
  });

  return (
    <div className="page program-page">
      <PageHeader
        eyebrow="三种练法，一层层吃透"
        title="程序题"
        description="先看懂，再补全，最后独立写出来。每道题都有「纯背书 / 挖空 / 纯填空」三种练法，纯填空还能让 AI 帮你判断正误。"
        actions={
          <button type="button" className={`ai-pill ${aiAvailable ? 'on' : ''}`} onClick={openSettings}>
            <span className="ai-pill-dot" />
            <Sparkles size={14} />
            <span className="ai-pill-text">{aiAvailable ? 'AI 判题已开启' : '配置 AI 判题'}</span>
          </button>
        }
      />

      <section className="program-overview">
        <div className="program-overview-copy">
          <div className="program-overview-eyebrow">
            <Code2 size={15} />
            Java 程序题专项
          </div>
          <h2>
            看懂 <i>→</i> 补全 <i>→</i> 默写
          </h2>
          <p>程序题不是靠“看会”的，而是靠一遍遍把代码从脑子里调出来。三种模式对应三个掌握层次，按自己的状态切换。</p>
          <div className="program-overview-actions">
            <Link to={codeQuestions[0] ? `/program/${codeQuestions[0].id}` : '/program'} className="btn btn-primary">
              <PlayIcon />
              从第一题开始
            </Link>
            <Link to="/test?subject=java" className="btn btn-ghost btn-sm">
              <ListChecks size={15} />
              去做 Java 测试
            </Link>
          </div>
        </div>
        <div className="program-overview-stats">
          <div className="program-stat">
            <span className="program-stat-label">题目总数</span>
            <strong>
              {codeQuestions.length}
              <small> 道</small>
            </strong>
          </div>
          <div className="program-stat">
            <span className="program-stat-label">
              <Trophy size={13} /> 已掌握
            </span>
            <strong>{stats.mastered}</strong>
          </div>
          <div className="program-stat">
            <span className="program-stat-label">学习中</span>
            <strong>{stats.learning}</strong>
          </div>
          <div className="program-stat">
            <span className="program-stat-label">未开始</span>
            <strong>{stats.todo}</strong>
          </div>
          <div className="program-overview-progress">
            <div className="program-progress-track">
              <span style={{ width: `${(stats.mastered / codeQuestions.length) * 100}%` }} />
            </div>
            <span>掌握进度 {Math.round((stats.mastered / codeQuestions.length) * 100)}%</span>
          </div>
        </div>
      </section>

      <div className="program-method-row">
        {MODES.map((m, i) => {
          const Icon = m.icon;
          return (
            <div key={m.id} className="program-method-card">
              <span className="program-method-no">0{i + 1}</span>
              <span className="program-method-icon">
                <Icon size={18} />
              </span>
              <div>
                <strong>{m.label}</strong>
                <p>{m.desc}</p>
              </div>
            </div>
          );
        })}
      </div>

      <div className="program-filter-bar">
        <div className="chip-wrap">
          <button
            type="button"
            className={cn('chip', chapterFilter === 'all' && 'active')}
            onClick={() => setChapterFilter('all')}
            aria-pressed={chapterFilter === 'all'}
          >
            全部章节 <span className="chip-count">{codeQuestions.length}</span>
          </button>
          {chaptersWithCode.map((c) => {
            const n = codeQuestions.filter((q) => q.chapter === c.id).length;
            return (
              <button
                key={c.id}
                type="button"
                className={cn('chip', chapterFilter === c.id && 'active')}
                onClick={() => setChapterFilter(c.id)}
                aria-pressed={chapterFilter === c.id}
              >
                {c.name} <span className="chip-count">{n}</span>
              </button>
            );
          })}
        </div>
        <div className="segmented program-status-filter">
          {(
            [
              { id: 'all', label: '全部' },
              { id: 'todo', label: '未开始' },
              { id: 'doing', label: '学习中' },
              { id: 'done', label: '已掌握' },
            ] as const
          ).map((s) => (
            <button
              key={s.id}
              type="button"
              className={cn(statusFilter === s.id && 'active')}
              onClick={() => setStatusFilter(s.id)}
              aria-pressed={statusFilter === s.id}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Layers}
            title="这个筛选下没有程序题"
            description="换个章节或状态试试，或者把筛选恢复为全部。"
            action={
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setChapterFilter('all');
                  setStatusFilter('all');
                }}
              >
                重置筛选
              </button>
            }
          />
        </div>
      ) : (
        <div className="program-grid">
          {filtered.map((q) => {
            const p = state.progress[q.id];
            const seen = p?.seen ?? 0;
            const mastery = p?.mastery ?? 0;
            const ml = masteryLabel(seen, mastery);
            const num = codeQuestions.findIndex((x) => x.id === q.id) + 1;
            return (
              <Link key={q.id} to={`/program/${q.id}`} className="program-card">
                <div className="program-card-top">
                  <span className="program-card-no">{String(num).padStart(2, '0')}</span>
                  <span className="program-card-topic">
                    <Target size={13} />
                    {q.program?.topic || '综合练习'}
                  </span>
                  <span className={`mastery-pill mastery-${ml.cls}`}>{ml.label}</span>
                </div>
                <h3 className="program-card-title">{excerptOf(q)}</h3>
                <div className="program-card-meta">
                  <span>
                    <i className={`diff-dot diff-${q.difficulty}`} />
                    {DIFFICULTY_LABEL[q.difficulty]}
                  </span>
                  <span>{q.program?.blanks.length ?? 0} 个挖空</span>
                  <span>{seen > 0 ? `已练 ${seen} 次` : '还没练过'}</span>
                </div>
                <div className="program-card-foot">
                  <div className="program-card-progress">
                    <span style={{ width: `${(mastery / 3) * 100}%` }} />
                  </div>
                  <span className="program-card-cta">
                    三种练法
                    <ArrowRight size={15} />
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      <div className="program-list-tip">
        <Lightbulb size={15} />
        <span>
          建议先从「纯背书」理解思路，再用「挖空」检查关键 API，最后用「纯填空」独立默写。每道题弄懂后，记得回到 Java 测试里检验一下。
        </span>
      </div>
    </div>
  );
}

function PlayIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l11-6.86a1 1 0 0 0 0-1.7l-11-6.86A1 1 0 0 0 8 5.14Z" />
    </svg>
  );
}

function SelfRatePanel({
  questionId,
  selfRated,
  onRate,
  title,
  desc,
}: {
  questionId: string;
  selfRated: StudyRating | null;
  onRate: (rating: StudyRating) => void;
  title: string;
  desc: string;
}) {
  return (
    <div className="program-rate-panel">
      <div className="program-rate-head">
        <div>
          <strong>{title}</strong>
          <p>{desc}</p>
        </div>
        {selfRated && (
          <span className="rated-pill">
            <Check size={13} />
            已记录：{RATING_META[selfRated].label}
          </span>
        )}
      </div>
      <div className="rate-row" role="group" aria-label="程序题自评">
        {(['again', 'hard', 'good'] as StudyRating[]).map((r) => {
          const meta = RATING_META[r];
          const Icon = meta.icon;
          return (
            <button
              key={r}
              type="button"
              className={`rate-btn rate-${meta.tone}`}
              onClick={() => onRate(r)}
              disabled={!!selfRated}
            >
              <span className="rate-btn-icon">
                <Icon size={18} />
              </span>
              <span className="rate-btn-text">
                <strong>{meta.label}</strong>
                <small>{meta.hint}</small>
              </span>
              <span className="rate-key">{meta.key}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
