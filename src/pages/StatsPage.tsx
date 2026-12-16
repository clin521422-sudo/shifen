import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Clock,
  Code2,
  Flame,
  Layers,
  ListChecks,
  NotebookPen,
  RefreshCw,
  Settings,
  Sparkles,
  Target,
  Timer,
  Trophy,
} from 'lucide-react';
import { getSubjectTheme } from '../config';
import { useBank } from '../bank';
import { useApp, computeSubjectStats, weeklySeries, wrongActiveCount } from '../store';
import { useUI } from '../ui';
import { scoreExam } from '../lib/exam';
import { formatDateTime, formatDuration, relativeTime } from '../lib/utils';
import { PageHeader } from '../components/PageHeader';
import { ProgressRing } from '../components/ProgressRing';
import { SubjectBadge } from '../components/SubjectBadge';
import { EmptyState } from '../components/EmptyState';

interface ChapterStat {
  subjectId: string;
  subjectName: string;
  subjectColor: string;
  chapterId: string;
  chapterName: string;
  total: number;
  seen: number;
  mastered: number;
  accuracy: number | null;
  masteryRate: number;
}

const KIND_META: Record<string, { label: string; icon: typeof BookOpen; tone: string }> = {
  study: { label: '背记', icon: BookOpen, tone: 'green' },
  test: { label: '即时测试', icon: ListChecks, tone: 'blue' },
  wrong: { label: '错题重练', icon: NotebookPen, tone: 'coral' },
  program: { label: '程序题', icon: Code2, tone: 'violet' },
  exam: { label: '模拟考试', icon: Timer, tone: 'amber' },
};

export function StatsPage() {
  const { subjects, questions, questionById } = useBank();
  const { state } = useApp();
  const { openSettings } = useUI();
  const now = Date.now();

  const subjectStats = useMemo(
    () => subjects.map((s) => ({ subject: s, stats: computeSubjectStats(s.id, s.questions, state.progress, now) })),
    [subjects, state.progress, now],
  );

  const overall = useMemo(() => {
    const total = questions.length;
    const mastered = subjectStats.reduce((n, x) => n + x.stats.mastered, 0);
    const learning = subjectStats.reduce((n, x) => n + x.stats.learning, 0);
    const unseen = subjectStats.reduce((n, x) => n + x.stats.unseen, 0);
    const due = subjectStats.reduce((n, x) => n + x.stats.due, 0);
    const seen = subjectStats.reduce((n, x) => n + x.stats.seen, 0);
    let answered = 0;
    let correct = 0;
    let wrong = 0;
    let study = 0;
    for (const d of Object.values(state.daily)) {
      answered += d.answered;
      correct += d.correct;
      wrong += d.wrong;
      study += d.study;
    }
    return {
      total,
      mastered,
      learning,
      unseen,
      due,
      seen,
      answered,
      correct,
      wrong,
      study,
      accuracy: correct + wrong > 0 ? correct / (correct + wrong) : null,
      masteryRate: total ? mastered / total : 0,
    };
  }, [questions.length, subjectStats, state.daily]);

  const week = useMemo(() => weeklySeries(state.daily, now, 7), [state.daily, now]);
  const weekMax = Math.max(1, ...week.map((d) => d.effort));
  const weekTotal = week.reduce((n, d) => n + d.effort, 0);
  const weekCorrect = week.reduce((n, d) => n + d.correct, 0);
  const weekWrong = week.reduce((n, d) => n + d.wrong, 0);

  const chapterStats = useMemo<ChapterStat[]>(() => {
    const out: ChapterStat[] = [];
    for (const s of subjects) {
      const theme = getSubjectTheme(s.id);
      for (const ch of s.chapters) {
        const qs = s.questions.filter((q) => q.chapter === ch.id);
        if (!qs.length) continue;
        let mastered = 0;
        let seen = 0;
        let correct = 0;
        let wrong = 0;
        for (const q of qs) {
          const p = state.progress[q.id];
          if (p && p.seen > 0) {
            seen++;
            correct += p.correct;
            wrong += p.wrong;
            if (p.mastery >= 3) mastered++;
          }
        }
        out.push({
          subjectId: s.id,
          subjectName: s.name,
          subjectColor: theme.color,
          chapterId: ch.id,
          chapterName: ch.name,
          total: qs.length,
          seen,
          mastered,
          accuracy: correct + wrong > 0 ? correct / (correct + wrong) : null,
          masteryRate: mastered / qs.length,
        });
      }
    }
    return out;
  }, [subjects, state.progress]);

  const weakChapters = useMemo(() => {
    return chapterStats
      .filter((c) => c.seen > 0)
      .sort((a, b) => {
        if (a.masteryRate !== b.masteryRate) return a.masteryRate - b.masteryRate;
        const aa = a.accuracy ?? 0;
        const ba = b.accuracy ?? 0;
        if (aa !== ba) return aa - ba;
        return b.total - a.total;
      })
      .slice(0, 5);
  }, [chapterStats]);

  const records = useMemo(() => {
    const list: { id: string; kind: string; title: string; at: number; metric: string; href?: string; durationSec?: number }[] = [];
    for (const h of state.history) {
      const meta = KIND_META[h.kind] || KIND_META.test;
      list.push({
        id: `h-${h.id}`,
        kind: h.kind,
        title: h.title,
        at: h.at,
        metric: h.kind === 'study' ? `会了 ${h.correct}/${h.total}` : `答对 ${h.correct}/${h.total}`,
        durationSec: h.durationSec,
      });
    }
    for (const e of state.exams) {
      const score = scoreExam(e, questionById, subjects);
      list.push({
        id: `e-${e.id}`,
        kind: 'exam',
        title: e.title,
        at: e.submittedAt,
        metric: score.isComplete
          ? `得分 ${Math.round(score.percent)} / 100`
          : `已评 ${Math.round(score.percent)} 分 · 待批改 ${score.pendingCount} 题`,
        href: `/exam/result/${e.id}`,
        durationSec: e.durationSec,
      });
    }
    return list.sort((a, b) => b.at - a.at).slice(0, 12);
  }, [state.history, state.exams, questionById, subjects]);

  const activeWrong = wrongActiveCount(state.wrong);
  const wrongBySubject = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const q of questions) {
      const w = state.wrong[q.id];
      if (w && !w.resolved) counts[q.subjectId] = (counts[q.subjectId] || 0) + 1;
    }
    return counts;
  }, [questions, state.wrong]);

  return (
    <div className="page stats-page">
      <PageHeader
        eyebrow="让努力看得见"
        title="学习统计"
        description="看看你已经走了多远，也看看下一步该把力气花在哪里。数据只保存在这台设备上。"
        actions={
          <button type="button" className="btn btn-ghost btn-sm" onClick={openSettings}>
            <Settings size={15} />
            设置与数据
          </button>
        }
      />

      <div className="stats-overview">
        <section className="card stats-mastery-card">
          <div className="stats-mastery-copy">
            <div className="stats-kicker">
              <Target size={15} />
              整体掌握度
            </div>
            <h2>
              {overall.mastered}
              <span> / {overall.total} 题已掌握</span>
            </h2>
            <p>
              {overall.mastered === 0
                ? '还没有标记为“掌握”的题。先背记一组，系统会按你的自评记录掌握度。'
                : overall.mastered >= overall.total * 0.7
                  ? '大部分题目已经掌握，接下来重点是保持手感和攻克错题。'
                  : '已经掌握了一部分，继续按节奏推进，掌握度会稳步上升。'}
            </p>
            <div className="stats-mastery-legend">
              <span>
                <i className="legend-dot mastered" /> 已掌握 {overall.mastered}
              </span>
              <span>
                <i className="legend-dot learning" /> 学习中 {overall.learning}
              </span>
              <span>
                <i className="legend-dot unseen" /> 未开始 {overall.unseen}
              </span>
            </div>
            <div className="stats-mastery-actions">
              <Link to="/study" className="btn btn-primary btn-sm">
                <BookOpen size={15} />
                继续背记
              </Link>
              {overall.due > 0 && (
                <Link to="/study?scope=due" className="btn btn-ghost btn-sm">
                  <RefreshCw size={15} />
                  复习到期题 {overall.due}
                </Link>
              )}
            </div>
          </div>
          <div className="stats-mastery-ring">
            <ProgressRing
              value={overall.masteryRate}
              size={150}
              stroke={11}
              color="var(--brand)"
              track="var(--surface-3)"
              ariaLabel={`整体掌握度 ${Math.round(overall.masteryRate * 100)}%`}
            >
              <div className="stats-ring-center">
                <strong>{Math.round(overall.masteryRate * 100)}%</strong>
                <span>掌握度</span>
              </div>
            </ProgressRing>
          </div>
        </section>

        <div className="stats-quick-grid">
          <div className="card stats-quick-card">
            <span className="stats-quick-icon tone-green">
              <CheckCircle2 size={17} />
            </span>
            <div className="stats-quick-label">答题正确率</div>
            <div className="stats-quick-value">
              {overall.accuracy === null ? '—' : `${Math.round(overall.accuracy * 100)}%`}
            </div>
            <div className="stats-quick-sub">共作答 {overall.answered} 题</div>
          </div>
          <div className="card stats-quick-card">
            <span className="stats-quick-icon tone-amber">
              <Flame size={17} />
            </span>
            <div className="stats-quick-label">连续学习</div>
            <div className="stats-quick-value">
              {state.streak.current}
              <small> 天</small>
            </div>
            <div className="stats-quick-sub">最长连续 {state.streak.longest} 天</div>
          </div>
          <div className="card stats-quick-card">
            <span className="stats-quick-icon tone-blue">
              <BookOpen size={17} />
            </span>
            <div className="stats-quick-label">累计背记</div>
            <div className="stats-quick-value">
              {overall.study}
              <small> 张</small>
            </div>
            <div className="stats-quick-sub">
              已覆盖 {overall.seen} / {overall.total} 题
            </div>
          </div>
          <div className="card stats-quick-card">
            <span className="stats-quick-icon tone-coral">
              <NotebookPen size={17} />
            </span>
            <div className="stats-quick-label">错题待攻克</div>
            <div className="stats-quick-value">
              {activeWrong}
              <small> 题</small>
            </div>
            <div className="stats-quick-sub">
              {activeWrong > 0 ? (
                <Link to="/wrong" className="text-link inline">
                  去错题本 <ChevronRight size={13} />
                </Link>
              ) : (
                '当前没有待攻克错题'
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="stats-two-col">
        <section className="card week-card">
          <div className="card-head">
            <div>
              <h2 className="section-title">最近 7 天</h2>
              <p className="section-sub">背记卡片与答题都计入学习量。</p>
            </div>
            <div className="week-summary">
              <span>
                本周学习 <strong>{weekTotal}</strong> 题 / 张
              </span>
              <span className="week-summary-dot" />
              <span>
                答对 <strong>{weekCorrect}</strong>
              </span>
              <span>·</span>
              <span>
                答错 <strong>{weekWrong}</strong>
              </span>
            </div>
          </div>
          <div className="week-chart" role="img" aria-label="最近七天学习量柱状图">
            {week.map((d, i) => {
              const h = Math.max(3, (d.effort / weekMax) * 100);
              const isToday = i === week.length - 1;
              return (
                <div key={d.key} className={`week-col ${isToday ? 'today' : ''}`}>
                  <div className="week-value">{d.effort > 0 ? d.effort : ''}</div>
                  <div className="week-bar-track">
                    <div className={`week-bar ${d.effort === 0 ? 'empty' : ''}`} style={{ height: `${d.effort === 0 ? 4 : h}%` }} />
                  </div>
                  <div className="week-label">{d.label}</div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="card weak-card">
          <div className="card-head">
            <div>
              <h2 className="section-title">优先巩固</h2>
              <p className="section-sub">按掌握度与正确率找出的薄弱章节。</p>
            </div>
            <span className="card-head-icon">
              <Layers size={18} />
            </span>
          </div>
          {weakChapters.length === 0 ? (
            <div className="weak-empty">
              <span className="weak-empty-icon">
                <Sparkles size={20} />
              </span>
              <div>
                <strong>还没有足够的数据</strong>
                <p>背记或测试一些章节后，这里会按掌握度为你排出优先巩固的顺序。</p>
              </div>
            </div>
          ) : (
            <div className="weak-list">
              {weakChapters.map((c, idx) => (
                <div key={`${c.subjectId}-${c.chapterId}`} className="weak-item">
                  <span className="weak-rank">{idx + 1}</span>
                  <div className="weak-main">
                    <div className="weak-title">
                      <span className="subject-dot" style={{ background: c.subjectColor }} />
                      <strong>{c.chapterName}</strong>
                      <small>{c.subjectName}</small>
                    </div>
                    <div className="weak-bar">
                      <span style={{ width: `${c.masteryRate * 100}%`, background: c.subjectColor }} />
                    </div>
                    <div className="weak-meta">
                      <span>已掌握 {c.mastered}/{c.total}</span>
                      <span>正确率 {c.accuracy === null ? '—' : `${Math.round(c.accuracy * 100)}%`}</span>
                    </div>
                  </div>
                  <Link
                    to={`/study?subject=${c.subjectId}`}
                    className="icon-btn weak-go"
                    aria-label={`去背记${c.chapterName}`}
                    title="去背记"
                  >
                    <ChevronRight size={17} />
                  </Link>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <section className="section-block">
        <div className="section-head">
          <div>
            <h2 className="section-title">各科掌握情况</h2>
            <p className="section-sub">各科的进度与错题分布。</p>
          </div>
        </div>
        <div className="stats-subject-grid">
          {subjectStats.map(({ subject, stats: s }) => {
            const theme = getSubjectTheme(subject.id);
            const Icon = theme.icon;
            const masteredPct = s.total ? (s.mastered / s.total) * 100 : 0;
            const learningPct = s.total ? (s.learning / s.total) * 100 : 0;
            return (
              <article key={subject.id} className="card stats-subject-card" style={{ ['--subject-color' as string]: theme.color }}>
                <div className="stats-subject-top">
                  <span className="stats-subject-icon">
                    <Icon size={19} />
                  </span>
                  <div className="stats-subject-heading">
                    <h3>{subject.name}</h3>
                    <p>
                      {s.total} 题 · 已学 {s.seen} 题 · 待复习 {s.due} 题
                    </p>
                  </div>
                  <span className="stats-subject-acc">
                    {s.accuracy === null ? '—' : `${Math.round(s.accuracy * 100)}%`}
                    <small>正确率</small>
                  </span>
                </div>
                <div className="stats-subject-bar" aria-label={`${subject.name}掌握度`}>
                  <span className="bar-mastered" style={{ width: `${masteredPct}%` }} />
                  <span className="bar-learning" style={{ width: `${learningPct}%` }} />
                </div>
                <div className="stats-subject-legend">
                  <span>
                    <i className="legend-dot mastered" /> 已掌握 {s.mastered}
                  </span>
                  <span>
                    <i className="legend-dot learning" /> 学习中 {s.learning}
                  </span>
                  <span>
                    <i className="legend-dot unseen" /> 未开始 {s.unseen}
                  </span>
                </div>
                <div className="stats-subject-actions">
                  <span className="stats-wrong-count">
                    <NotebookPen size={13} />
                    错题 {wrongBySubject[subject.id] || 0}
                  </span>
                  <div>
                    <Link to={`/study?subject=${subject.id}`} className="text-link">
                      背记
                    </Link>
                    <Link to={`/test?subject=${subject.id}`} className="text-link">
                      测试
                    </Link>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <div className="stats-two-col stats-bottom">
        <section className="card stats-record-card">
          <div className="card-head">
            <div>
              <h2 className="section-title">学习记录</h2>
              <p className="section-sub">最近 12 条背记、测试与考试记录。</p>
            </div>
            <span className="card-head-icon">
              <CalendarDays size={18} />
            </span>
          </div>
          {records.length === 0 ? (
            <EmptyState
              icon={BarChart3}
              title="还没有学习记录"
              description="开始第一组背记或测试后，记录会自动出现在这里。"
              action={
                <Link to="/study" className="btn btn-primary">
                  开始背记
                  <ArrowRight size={16} />
                </Link>
              }
            />
          ) : (
            <div className="record-list">
              {records.map((r) => {
                const meta = KIND_META[r.kind] || KIND_META.test;
                const Icon = meta.icon;
                const body = (
                  <>
                    <span className={`record-icon tone-${meta.tone}`}>
                      <Icon size={16} />
                    </span>
                    <div className="record-main">
                      <strong>{r.title}</strong>
                      <small>
                        {meta.label} · {formatDateTime(r.at)}
                        {r.durationSec ? ` · ${formatDuration(r.durationSec)}` : ''}
                      </small>
                    </div>
                    <span className="record-metric">{r.metric}</span>
                    {r.href && <ChevronRight size={15} className="record-arrow" />}
                  </>
                );
                return r.href ? (
                  <Link key={r.id} to={r.href} className="record-item">
                    {body}
                  </Link>
                ) : (
                  <div key={r.id} className="record-item">
                    {body}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="card stats-source-card">
          <div className="card-head">
            <div>
              <h2 className="section-title">题库来源</h2>
              <p className="section-sub">每一道题的来处，都写在这里。</p>
            </div>
            <span className="card-head-icon">
              <Trophy size={18} />
            </span>
          </div>
          <div className="source-list">
            {subjects.map((s) => (
              <details key={s.id} className="source-item" style={{ ['--subject-color' as string]: getSubjectTheme(s.id).color }}>
                <summary>
                  <SubjectBadge subjectId={s.id} />
                  <span className="source-summary-name">{s.name}</span>
                  <span className="source-summary-count">{s.questions.length} 题</span>
                  <ChevronRight size={15} className="source-chevron" />
                </summary>
                <p>{s.sourceNote || '由课程资料整理。'}</p>
              </details>
            ))}
          </div>
          <div className="source-foot">
            <Sparkles size={14} />
            缺页 / 缺失的原始资料已在各科来源说明中标注；程序题参考代码由 AI 生成并经编译验证。
          </div>
        </section>
      </div>
    </div>
  );
}
