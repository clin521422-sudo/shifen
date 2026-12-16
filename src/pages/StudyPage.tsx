import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  BookOpenCheck,
  Bookmark,
  BookmarkCheck,
  Brain,
  Check,
  ChevronRight,
  Clock,
  Code2,
  Eye,
  Layers,
  Lightbulb,
  ListChecks,
  RotateCcw,
  Shuffle,
  Sparkles,
  Target,
} from 'lucide-react';
import { getSubjectTheme } from '../config';
import { useBank, chapterName } from '../bank';
import { useApp, computeSubjectStats } from '../store';
import { logger } from '../lib/logger';
import { useToast } from '../components/Toast';
import type { Question, StudyRating, SubjectId } from '../types';
import { useUI } from '../ui';
import { isAIConfigured } from '../lib/ai';
import { cn } from '../lib/cn';
import { shuffle, uid } from '../lib/utils';
import { dateKey } from '../lib/scheduler';
import { isRecentlyCorrect } from '../lib/priority';
import { PageHeader } from '../components/PageHeader';
import { SubjectBadge } from '../components/SubjectBadge';
import { QuestionMeta } from '../components/QuestionMeta';
import { AnswerReference, ChoiceOptions, FillInputs, QuestionStem } from '../components/QuestionParts';
import { AIExplainModal } from '../components/AIExplainModal';
import { EmptyState } from '../components/EmptyState';
import { ProgressRing } from '../components/ProgressRing';

type Scope = 'all' | 'due' | 'unseen' | 'wrong' | 'bookmarked';
type StudyOrder = 'smart' | 'random';
type CountOption = 10 | 20 | 30 | 50 | 'all';

interface StudyConfig {
  subjectId: SubjectId;
  chapters: string[];
  scope: Scope;
  order: StudyOrder;
  count: CountOption;
}

interface SessionStats {
  good: number;
  hard: number;
  again: number;
}

interface SessionState {
  questions: Question[];
  index: number;
  revealed: boolean;
  stats: SessionStats;
  startedAt: number;
  config: StudyConfig;
}

interface SummaryState {
  config: StudyConfig;
  stats: SessionStats;
  totalCards: number;
  durationSec: number;
}

const COUNT_OPTIONS: CountOption[] = [10, 20, 30, 50, 'all'];

const SCOPE_META: { id: Scope; label: string; desc: string }[] = [
  { id: 'all', label: '全部题目', desc: '按记忆曲线智能排序' },
  { id: 'due', label: '待复习', desc: '到期需要巩固的题' },
  { id: 'unseen', label: '未学习', desc: '还没背过的题' },
  { id: 'wrong', label: '错题', desc: '来自错题本' },
  { id: 'bookmarked', label: '收藏', desc: '你收藏的题' },
];

const RATING_META: Record<StudyRating, { label: string; hint: string; key: string; icon: typeof RotateCcw; tone: string }> = {
  again: { label: '不会', hint: '10 分钟后再来', key: '1', icon: RotateCcw, tone: 'again' },
  hard: { label: '模糊', hint: '12 小时后再看', key: '2', icon: Brain, tone: 'hard' },
  good: { label: '会了', hint: '按记忆曲线安排', key: '3', icon: Check, tone: 'good' },
};

function scopeMatch(q: Question, scope: Scope, state: ReturnType<typeof useApp>['state'], now: number): boolean {
  const p = state.progress[q.id];
  switch (scope) {
    case 'all':
      return true;
    case 'due':
      return !!p && p.dueAt !== null && p.dueAt <= now;
    case 'unseen':
      return !p || p.seen === 0;
    case 'wrong':
      return !!state.wrong[q.id] && !state.wrong[q.id].resolved;
    case 'bookmarked':
      return !!p?.bookmarked;
    default:
      return true;
  }
}

function sortSmart(questions: Question[], state: ReturnType<typeof useApp>['state'], now: number): Question[] {
  const indexed = questions.map((q, i) => ({ q, i }));
  indexed.sort((a, b) => {
    const pa = state.progress[a.q.id];
    const pb = state.progress[b.q.id];
    const bucket = (p: typeof pa) => {
      if (p && p.dueAt !== null && p.dueAt <= now) return 0;
      if (!p || p.seen === 0) return 1;
      // 24 小时内刚答对过的题先往后放，避免“越会越先看到”挤占新题和旧题。
      if (isRecentlyCorrect(p, now)) return 3;
      return 2;
    };
    const ba = bucket(pa);
    const bb = bucket(pb);
    if (ba !== bb) return ba - bb;
    if (ba === 0) {
      const da = pa?.dueAt ?? 0;
      const db = pb?.dueAt ?? 0;
      if (da !== db) return da - db;
    }
    const ma = pa?.mastery ?? 0;
    const mb = pb?.mastery ?? 0;
    if (ma !== mb) return ma - mb;
    const la = pa?.lastSeen ?? 0;
    const lb = pb?.lastSeen ?? 0;
    if (la !== lb) return la - lb;
    return a.i - b.i;
  });
  return indexed.map((x) => x.q);
}

export function StudyPage() {
  const { subjects } = useBank();
  const { state, dispatch } = useApp();
  const { openSettings } = useUI();
  const { toast } = useToast();
  const [searchParams] = useSearchParams();

  const querySubject = searchParams.get('subject') as SubjectId | null;
  const queryScope = searchParams.get('scope') as Scope | null;
  const validSubject = querySubject && subjects.some((s) => s.id === querySubject) ? querySubject : null;

  const [subjectId, setSubjectId] = useState<SubjectId>(() => validSubject || subjects[0]?.id || 'discrete');
  const [selectedChapters, setSelectedChapters] = useState<string[]>([]);
  const [scope, setScope] = useState<Scope>(() => (queryScope && SCOPE_META.some((s) => s.id === queryScope) ? queryScope : 'all'));
  const [order, setOrder] = useState<StudyOrder>('smart');
  const [count, setCount] = useState<CountOption>(20);
  const [session, setSession] = useState<SessionState | null>(null);
  const [summary, setSummary] = useState<SummaryState | null>(null);
  const [explainQ, setExplainQ] = useState<Question | null>(null);
  const now = Date.now();

  const subject = subjects.find((s) => s.id === subjectId) || subjects[0];
  const theme = getSubjectTheme(subject?.id);
  const SubjectIcon = theme.icon;

  useEffect(() => {
    if (!subjects.length) return;
    if (!subjects.some((s) => s.id === subjectId)) setSubjectId(subjects[0].id);
  }, [subjects, subjectId]);

  const syncConfig = useCallback(
    (config: StudyConfig) => {
      setSubjectId(config.subjectId);
      setSelectedChapters(config.chapters);
      setScope(config.scope);
      setOrder(config.order);
      setCount(config.count);
    },
    [],
  );

  const basePool = useMemo(() => {
    if (!subject) return [];
    return subject.questions.filter(
      (q) => q.type !== 'code' && (selectedChapters.length === 0 || selectedChapters.includes(q.chapter)),
    );
  }, [subject, selectedChapters]);

  const scopeCounts = useMemo(() => {
    const counts: Record<Scope, number> = { all: 0, due: 0, unseen: 0, wrong: 0, bookmarked: 0 };
    for (const q of basePool) {
      for (const s of SCOPE_META) {
        if (scopeMatch(q, s.id, state, now)) counts[s.id]++;
      }
    }
    return counts;
  }, [basePool, state, now]);

  const scopedPool = useMemo(
    () => basePool.filter((q) => scopeMatch(q, scope, state, now)),
    [basePool, scope, state, now],
  );

  const deck = useMemo(() => {
    let list = order === 'smart' ? sortSmart(scopedPool, state, now) : shuffle(scopedPool);
    if (count !== 'all') list = list.slice(0, count);
    return list;
  }, [scopedPool, order, count, state, now]);

  const subjectStats = useMemo(
    () => (subject ? computeSubjectStats(subject.id, subject.questions, state.progress, now) : null),
    [subject, state.progress, now],
  );

  function selectSubject(id: SubjectId) {
    if (id === subjectId) return;
    setSubjectId(id);
    setSelectedChapters([]);
  }

  function toggleChapter(id: string) {
    setSelectedChapters((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function buildDeckFor(config: StudyConfig): Question[] {
    const subj = subjects.find((s) => s.id === config.subjectId);
    if (!subj) return [];
    const base = subj.questions.filter(
      (q) => q.type !== 'code' && (config.chapters.length === 0 || config.chapters.includes(q.chapter)),
    );
    const filtered = base.filter((q) => scopeMatch(q, config.scope, state, now));
    let list = config.order === 'smart' ? sortSmart(filtered, state, now) : shuffle(filtered);
    if (config.count !== 'all') list = list.slice(0, config.count);
    return list;
  }

  const startSession = useCallback(
    (config: StudyConfig, presetDeck?: Question[]) => {
      const questions = presetDeck ?? buildDeckFor(config);
      if (!questions.length) {
        toast('这个范围暂时没有可背的题，换个范围试试。', 'info');
        return;
      }
      setSummary(null);
      setSession({
        questions,
        index: 0,
        revealed: false,
        stats: { good: 0, hard: 0, again: 0 },
        startedAt: Date.now(),
        config,
      });
      logger.info('study', '开始背记', {
        subject: config.subjectId,
        chapters: config.chapters.length,
        questions: questions.length,
        scope: config.scope,
        order: config.order,
      });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [subjects, state, now, toast],
  );

  function handleStart() {
    startSession({ subjectId, chapters: selectedChapters, scope, order, count }, deck);
  }

  function reveal() {
    setSession((prev) => (prev && !prev.revealed ? { ...prev, revealed: true } : prev));
  }

  function finishSession(current: SessionState, stats: SessionStats) {
    const rated = stats.good + stats.hard + stats.again;
    setSession(null);
    if (rated === 0) return;
    const subj = subjects.find((s) => s.id === current.config.subjectId);
    const config = current.config;
    const durationSec = Math.max(1, Math.round((Date.now() - current.startedAt) / 1000));
    dispatch({
      type: 'ADD_HISTORY',
      entry: {
        id: uid('study'),
        kind: 'study',
        title: `${subj?.shortName || ''} · 背记`,
        subjectIds: [config.subjectId],
        at: Date.now(),
        total: rated,
        correct: stats.good,
        durationSec,
      },
    });
    setSummary({ config, stats, totalCards: current.questions.length, durationSec });
    logger.info('study', '背记完成', {
      subject: config.subjectId,
      rated,
      good: stats.good,
      hard: stats.hard,
      again: stats.again,
      durationSec,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function rate(rating: StudyRating) {
    if (!session || !session.revealed) return;
    const q = session.questions[session.index];
    const stats: SessionStats = { ...session.stats, [rating]: session.stats[rating] + 1 };
    const nowTs = Date.now();
    dispatch({ type: 'RATE_CARD', qid: q.id, rating, now: nowTs });
    const isLast = session.index + 1 >= session.questions.length;
    if (isLast) {
      finishSession(session, stats);
    } else {
      setSession({ ...session, stats, index: session.index + 1, revealed: false });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  function endEarly() {
    if (!session) return;
    const stats = session.stats;
    if (stats.good + stats.hard + stats.again === 0) {
      setSession(null);
      return;
    }
    finishSession(session, stats);
  }

  // 键盘快捷键
  useEffect(() => {
    if (!session || explainQ) return;
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      // 任何弹窗/抽屉打开时，快捷键一律失效，避免误评背景卡片
      if (document.querySelector('.modal-overlay') || document.querySelector('.drawer-overlay.open')) return;
      if (target?.closest('.modal-overlay, .sidebar, .mobile-bottom-nav, .drawer-overlay')) return;
      if (target) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return;
        if ((e.key === ' ' || e.key === 'Spacebar') && (tag === 'BUTTON' || tag === 'A')) return;
      }
      if ((e.key === ' ' || e.key === 'Spacebar') && !e.repeat) {
        e.preventDefault();
        reveal();
        return;
      }
      if (!session || !session.revealed) return;
      if (e.key === '1') {
        e.preventDefault();
        rate('again');
      } else if (e.key === '2') {
        e.preventDefault();
        rate('hard');
      } else if (e.key === '3') {
        e.preventDefault();
        rate('good');
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, explainQ]);

  // ============ 背记进行中 ============
  if (session) {
    const q = session.questions[session.index];
    const p = state.progress[q.id];
    const isDue = !!p && p.dueAt !== null && p.dueAt <= Date.now();
    const chapter = subject ? chapterName(subject, q.chapter) : '';
    const total = session.questions.length;
    const progress = (session.index + (session.revealed ? 1 : 0)) / total;
    const bookmarked = !!p?.bookmarked;
    return (
      <div className="page study-page study-session-page">
        <div className="session-top">
          <button type="button" className="btn btn-ghost btn-sm" onClick={endEarly}>
            <ArrowLeft size={15} />
            结束背记
          </button>
          <div className="session-top-center">
            <span className="session-overline">
              <BookOpen size={14} />
              背记 · {subject?.shortName || ''}
            </span>
            <span className="session-count">
              {session.index + 1} <i>/</i> {total}
            </span>
          </div>
          <div className="session-top-right">
            <span className="kbd-hint">
              <kbd>Space</kbd> 看答案
            </span>
          </div>
        </div>
        <div className="study-progress">
          <span style={{ width: `${progress * 100}%` }} />
        </div>

        <div className="flashcard-wrap">
          <article className={`flashcard ${session.revealed ? 'revealed' : ''}`} key={q.id} data-qid={q.id}>
            <div className="flashcard-head">
              <QuestionMeta
                question={q}
                bookmarked={bookmarked}
                onToggleBookmark={() => dispatch({ type: 'TOGGLE_BOOKMARK', qid: q.id })}
              />
              {isDue && (
                <span className="due-pill">
                  <Clock size={12} /> 到期复习
                </span>
              )}
            </div>
            <div className="flashcard-body">
              <QuestionStem question={q} />
              {(q.type === 'single' || q.type === 'multiple' || q.type === 'judge') && (
                <ChoiceOptions question={q} selected={[]} revealed={session.revealed} shuffle={state.settings.randomizeOptions} />
              )}
              {q.type === 'fill' && !session.revealed && (
                <div className="think-banner">
                  <span className="think-icon">
                    <Brain size={17} />
                  </span>
                  <span>先在脑中或纸上写下答案，再点“显示答案”对照。</span>
                </div>
              )}
              {q.type === 'fill' && session.revealed && (
                <FillInputs question={q} values={[]} revealed />
              )}
            </div>

            {!session.revealed ? (
              <div className="flashcard-foot flashcard-foot-center">
                <button type="button" className="btn btn-primary btn-reveal" onClick={reveal}>
                  <Eye size={18} />
                  显示答案
                  <span className="btn-key">
                    <kbd>Space</kbd>
                  </span>
                </button>
                <p className="flashcard-tip">先自己回忆一遍，再揭晓答案，记得更牢。</p>
              </div>
            ) : (
              <>
                <div className="flashcard-answer">
                  {q.type === 'single' || q.type === 'multiple' || q.type === 'judge' ? (
                    <AnswerReference question={q} showAnswer={false} />
                  ) : (
                    <AnswerReference question={q} />
                  )}
                </div>
                <div className="flashcard-foot">
                  <div className="rate-head">
                    <span>这次记得怎么样？</span>
                    <button type="button" className="ai-inline-btn" onClick={() => setExplainQ(q)}>
                      <Sparkles size={14} />
                      {isAIConfigured(state.settings) ? 'AI 讲解' : '配置 AI 后讲解'}
                    </button>
                  </div>
                  <div className="rate-row" role="group" aria-label="记忆程度自评">
                    {(['again', 'hard', 'good'] as StudyRating[]).map((r) => {
                      const meta = RATING_META[r];
                      const Icon = meta.icon;
                      return (
                        <button key={r} type="button" className={`rate-btn rate-${meta.tone}`} onClick={() => rate(r)}>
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
              </>
            )}
          </article>
        </div>

        <AIExplainModal question={explainQ} onClose={() => setExplainQ(null)} />
      </div>
    );
  }

  // ============ 完成总结 ============
  if (summary) {
    const rated = summary.stats.good + summary.stats.hard + summary.stats.again;
    const subj = subjects.find((s) => s.id === summary.config.subjectId);
    const accuracy = rated ? summary.stats.good / rated : 0;
    return (
      <div className="page study-page">
        <div className="summary-wrap">
          <div className="summary-card">
            <div className="summary-burst" aria-hidden="true" />
            <div className="summary-icon">
              <BookOpenCheck size={28} />
            </div>
            <div className="summary-eyebrow">背记完成</div>
            <h1 className="summary-title">这一组，背完了。</h1>
            <p className="summary-desc">
              {subj?.name || ''} · 共背 {rated} 张卡片 · 用时 {Math.max(1, Math.round(summary.durationSec / 60))} 分钟。
              {summary.stats.good >= rated * 0.8 ? '状态很不错，趁热打铁再来一组？' : '模糊和不会的卡片，系统会安排稍后再见。'}
            </p>
            <div className="summary-stats">
              <div className="summary-stat good">
                <strong>{summary.stats.good}</strong>
                <span>会了</span>
              </div>
              <div className="summary-stat hard">
                <strong>{summary.stats.hard}</strong>
                <span>模糊</span>
              </div>
              <div className="summary-stat again">
                <strong>{summary.stats.again}</strong>
                <span>不会</span>
              </div>
              <div className="summary-stat ring-stat">
                <ProgressRing value={accuracy} size={56} stroke={6} color="var(--brand)" track="var(--surface-3)">
                  <span className="ring-mini">{Math.round(accuracy * 100)}%</span>
                </ProgressRing>
                <span>自评会了</span>
              </div>
            </div>
            <div className="summary-actions">
              <button type="button" className="btn btn-primary" onClick={() => startSession(summary.config)}>
                <RotateCcw size={16} />
                再背一组
              </button>
              <Link to={summary.config.subjectId ? `/test?subject=${summary.config.subjectId}` : '/test'} className="btn btn-ghost">
                <ListChecks size={16} />
                去测试一下
              </Link>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  syncConfig(summary.config);
                  setSummary(null);
                }}
              >
                调整范围
              </button>
            </div>
            <div className="summary-foot">
              <FlameIcon /> 今日已背 {state.daily[dateKey(Date.now())]?.study ?? 0} 张 · 连续学习 {state.streak.current} 天
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ============ 设置页 ============
  if (!subject) {
    return (
      <div className="page">
        <EmptyState icon={BookOpen} title="还没有可背记的题目" description="题库还在加载，或当前数据为空。" />
      </div>
    );
  }

  const dueCount = scopeCounts.due;
  const codeCount = subject.questions.filter((q) => q.type === 'code').length;
  const aiOn = isAIConfigured(state.settings);
  const poolsForStart = scopedPool.length;

  return (
    <div className="page study-page">
      <PageHeader
        eyebrow="记得住，才算会"
        title="背记"
        description="先回忆，再看答案，然后如实告诉系统“会了 / 模糊 / 不会”。它会按记忆曲线安排下一次复习。"
        actions={
          dueCount > 0 ? (
            <button type="button" className="btn btn-soft" onClick={() => { setScope('due'); }}>
              <Clock size={16} />
              今日待复习 {dueCount} 题
            </button>
          ) : undefined
        }
      />

      {dueCount > 0 && scope !== 'due' && (
        <div className="study-due-banner">
          <span className="study-due-icon">
            <Clock size={18} />
          </span>
          <div>
            <strong>有 {dueCount} 道题到了该复习的时间</strong>
            <p>趁记忆还没淡，先过一遍；系统会依据你的自评重新安排间隔。</p>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setScope('due')}>
            去复习
            <ArrowRight size={14} />
          </button>
        </div>
      )}

      <div className="study-layout">
        <section className="card study-config">
          <div className="study-step">
            <div className="study-step-head">
              <span className="step-no">01</span>
              <div>
                <h3>选择科目</h3>
                <p>一次专心背一科，记忆更集中。</p>
              </div>
            </div>
            <div className="study-subjects">
              {subjects.map((s) => {
                const st = getSubjectTheme(s.id);
                const Icon = st.icon;
                const active = s.id === subjectId;
                return (
                  <button
                    key={s.id}
                    type="button"
                    className={cn('study-subject', active && 'active')}
                    style={{ ['--subject-color' as string]: st.color }}
                    onClick={() => selectSubject(s.id)}
                    aria-pressed={active}
                  >
                    <span className="study-subject-icon">
                      <Icon size={18} />
                    </span>
                    <span>{s.shortName}</span>
                    <small>{s.questions.filter((q) => q.type !== 'code').length} 题</small>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="study-step">
            <div className="study-step-head">
              <span className="step-no">02</span>
              <div>
                <h3>选择章节</h3>
                <p>不选就是整科；可以只挑薄弱章节。</p>
              </div>
              <span className="step-count">{selectedChapters.length === 0 ? '全部章节' : `已选 ${selectedChapters.length} 章`}</span>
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
              {subject.chapters.map((ch) => (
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

          <div className="study-step">
            <div className="study-step-head">
              <span className="step-no">03</span>
              <div>
                <h3>选择范围</h3>
                <p>优先复习到期题，也可以只背没学过的。</p>
              </div>
            </div>
            <div className="scope-grid">
              {SCOPE_META.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={cn('scope-option', scope === item.id && 'active')}
                  onClick={() => setScope(item.id)}
                  aria-pressed={scope === item.id}
                >
                  <span className="scope-option-head">
                    <strong>{item.label}</strong>
                    <span className="scope-count">{scopeCounts[item.id]}</span>
                  </span>
                  <small>{item.desc}</small>
                </button>
              ))}
            </div>
          </div>

          <div className="study-step">
            <div className="study-step-head">
              <span className="step-no">04</span>
              <div>
                <h3>顺序与数量</h3>
                <p>智能顺序会先安排到期题和生疏题。</p>
              </div>
            </div>
            <div className="study-step-cols">
              <div>
                <div className="mini-label">背记顺序</div>
                <div className="segmented">
                  <button
                    type="button"
                    className={cn(order === 'smart' && 'active')}
                    onClick={() => setOrder('smart')}
                    aria-pressed={order === 'smart'}
                  >
                    <Sparkles size={14} />
                    智能推荐
                  </button>
                  <button
                    type="button"
                    className={cn(order === 'random' && 'active')}
                    onClick={() => setOrder('random')}
                    aria-pressed={order === 'random'}
                  >
                    <Shuffle size={14} />
                    随机打乱
                  </button>
                </div>
              </div>
              <div>
                <div className="mini-label">本轮数量</div>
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
              </div>
            </div>
          </div>

          <div className="study-start-bar">
            <div className="study-start-info">
              <div className="study-start-label">
                <Layers size={15} />
                本轮将背 <strong>{deck.length}</strong> 张卡片
              </div>
              <div className="study-start-sub">
                {poolsForStart === 0
                  ? '这个范围暂时没有题目，换个范围或章节试试。'
                  : count !== 'all' && poolsForStart > deck.length
                    ? `当前范围共 ${poolsForStart} 题，先背其中 ${deck.length} 题。`
                    : `当前范围共 ${poolsForStart} 题，全部纳入本轮。`}
              </div>
            </div>
            <button type="button" className="btn btn-primary btn-lg" onClick={handleStart} disabled={!deck.length}>
              <BookOpen size={18} />
              开始背记
              <ArrowRight size={17} />
            </button>
          </div>
        </section>

        <aside className="study-side">
          <section className="card tip-card">
            <div className="tip-card-head">
              <span className="tip-icon">
                <Lightbulb size={18} />
              </span>
              <div>
                <h3>这样背，记得更久</h3>
                <p>三个小动作，让记忆更牢。</p>
              </div>
            </div>
            <ol className="tip-steps">
              <li>
                <span className="tip-step-no">1</span>
                <div>
                  <strong>先想再看</strong>
                  <p>先合上书在脑中过一遍，卡住了再点“显示答案”。</p>
                </div>
              </li>
              <li>
                <span className="tip-step-no">2</span>
                <div>
                  <strong>如实自评</strong>
                  <p>“不会”不丢人；系统会把它安排到 10 分钟后再见。</p>
                </div>
              </li>
              <li>
                <span className="tip-step-no">3</span>
                <div>
                  <strong>间隔复习</strong>
                  <p>按 1 / 2 / 4 / 7 / 14 / 30 天的节奏，把短期记忆变长期。</p>
                </div>
              </li>
            </ol>
            <div className="tip-shortcuts">
              <span>
                <kbd>Space</kbd> 显示答案
              </span>
              <span>
                <kbd>1</kbd> 不会
              </span>
              <span>
                <kbd>2</kbd> 模糊
              </span>
              <span>
                <kbd>3</kbd> 会了
              </span>
            </div>
          </section>

          <section className="card study-mini-stats">
            <div className="mini-stats-head">
              <div>
                <h3>本科进度</h3>
                <p>{subject.name}</p>
              </div>
              <span className="mini-stats-subject" style={{ ['--subject-color' as string]: theme.color }}>
                <SubjectIcon size={18} />
              </span>
            </div>
            {subjectStats && (
              <>
                <div className="mini-stats-row">
                  <div>
                    <strong>{subjectStats.mastered}</strong>
                    <span>已掌握</span>
                  </div>
                  <div>
                    <strong>{subjectStats.learning}</strong>
                    <span>学习中</span>
                  </div>
                  <div>
                    <strong>{subjectStats.due}</strong>
                    <span>待复习</span>
                  </div>
                  <div>
                    <strong>{subjectStats.total}</strong>
                    <span>总题数</span>
                  </div>
                </div>
                <div className="mini-stats-track">
                  <span style={{ width: `${(subjectStats.mastered / Math.max(1, subjectStats.total)) * 100}%` }} />
                </div>
              </>
            )}
          </section>

          {codeCount > 0 && (
            <section className="card program-promo">
              <span className="program-promo-icon">
                <Code2 size={20} />
              </span>
              <div>
                <h3>程序题，换个练法</h3>
                <p>背书模式看参考代码，挖空模式填关键 API，纯填空默写完整程序，还能让 AI 判对错。</p>
                <Link to="/program" className="text-link">
                  去程序题专项
                  <ChevronRight size={15} />
                </Link>
              </div>
            </section>
          )}

          {!aiOn && (
            <section className="card ai-promo-card">
              <div className="ai-promo-head">
                <span className="ai-promo-icon">
                  <Sparkles size={18} />
                </span>
                <div>
                  <h3>让 AI 当你的助教</h3>
                  <p>配置一个 API Key，就能让 AI 判程序题、讲难题。</p>
                </div>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={openSettings}>
                配置 AI 助教
                <ArrowRight size={14} />
              </button>
            </section>
          )}
        </aside>
      </div>

      <AIExplainModal question={explainQ} onClose={() => setExplainQ(null)} />
    </div>
  );
}

function FlameIcon() {
  return (
    <span className="summary-flame" aria-hidden="true">
      <Sparkles size={13} />
    </span>
  );
}
