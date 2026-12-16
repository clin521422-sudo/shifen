import React, { useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Brain,
  ChevronRight,
  Clock,
  Code2,
  Eye,
  Flame,
  ListChecks,
  NotebookPen,
  RefreshCw,
  Sparkles,
  Target,
  Timer,
} from 'lucide-react';
import { getSubjectTheme, IS_SP_EDITION } from '../config';
import { useBank } from '../bank';
import { useApp, computeSubjectStats, todayStudyCount, wrongActiveCount } from '../store';
import { useUI } from '../ui';
import { isAIConfigured } from '../lib/ai';
import { scoreExam } from '../lib/exam';
import { formatShortDate, greeting, relativeTime } from '../lib/utils';
import { dateKey } from '../lib/scheduler';
import { ProgressRing } from '../components/ProgressRing';
import { SubjectBadge } from '../components/SubjectBadge';

const KIND_META: Record<string, { label: string; icon: typeof BookOpen; tone: string }> = {
  study: { label: '背记', icon: BookOpen, tone: 'green' },
  test: { label: '即时测试', icon: ListChecks, tone: 'blue' },
  wrong: { label: '错题重练', icon: NotebookPen, tone: 'coral' },
  program: { label: '程序题', icon: Code2, tone: 'violet' },
  exam: { label: '模拟考试', icon: Timer, tone: 'amber' },
};

export function HomePage() {
  const { subjects, questions, questionById } = useBank();
  const { state } = useApp();
  const { openSettings } = useUI();
  const navigate = useNavigate();
  const now = Date.now();

  const stats = useMemo(() => {
    const perSubject = subjects.map((s) => ({
      subject: s,
      stats: computeSubjectStats(s.id, s.questions, state.progress, now),
    }));
    const totalMastered = perSubject.reduce((sum, x) => sum + x.stats.mastered, 0);
    const totalDue = perSubject.reduce((sum, x) => sum + x.stats.due, 0);
    return { perSubject, totalMastered, totalDue };
  }, [subjects, state.progress, now]);

  const today = todayStudyCount(state.daily, now);
  const goal = Math.max(1, state.settings.dailyGoal);
  const wrongCount = wrongActiveCount(state.wrong);
  const codeCount = questions.filter((q) => q.type === 'code').length;
  const aiOn = isAIConfigured(state.settings);
  const nextExam = state.exams[0];
  const due = stats.totalDue;
  const hasAnyProgress = Object.keys(state.progress).length > 0;

  const recent = useMemo(() => {
    const list: { id: string; kind: string; title: string; at: number; metric: string }[] = [];
    for (const h of state.history) {
      const meta = KIND_META[h.kind] || KIND_META.test;
      list.push({
        id: h.id,
        kind: h.kind,
        title: h.title,
        at: h.at,
        metric: `${meta.label} · 答对 ${h.correct}/${h.total}`,
      });
    }
    for (const e of state.exams) {
      const score = scoreExam(e, questionById, subjects);
      list.push({
        id: e.id,
        kind: 'exam',
        title: e.title,
        at: e.submittedAt,
        metric: score.isComplete
          ? `得分 ${Math.round(score.percent)} / 100`
          : `已评 ${Math.round(score.percent)} 分 · 待批改 ${score.pendingCount} 题`,
      });
    }
    return list.sort((a, b) => b.at - a.at).slice(0, 4);
  }, [state.history, state.exams, questionById, subjects]);

  const nextItems: { key: string; icon: React.ReactNode; title: string; desc: string; to?: string; onClick?: () => void; accent: string }[] = [];
  if (due > 0) {
    nextItems.push({
      key: 'due',
      icon: <RefreshCw size={18} />,
      title: `复习到期的 ${due} 道题`,
      desc: '趁记忆还热乎，把它们再过一遍',
      to: '/study?scope=due',
      accent: 'blue',
    });
  }
  if (wrongCount > 0) {
    nextItems.push({
      key: 'wrong',
      icon: <NotebookPen size={18} />,
      title: `重练 ${wrongCount} 道错题`,
      desc: '连续答对 2 次，就能从错题本毕业',
      to: '/test?mode=wrong',
      accent: 'coral',
    });
  }
  if (codeCount > 0) {
    nextItems.push({
      key: 'program',
      icon: <Code2 size={18} />,
      title: '程序题三模式',
      desc: '纯背书 → 挖空 → 纯填空，AI 可帮你判代码',
      to: '/program',
      accent: 'violet',
    });
  }
  if (!aiOn) {
    nextItems.push({
      key: 'ai',
      icon: <Sparkles size={18} />,
      title: '配置 AI 助教',
      desc: '解锁代码 / 简答题判分与逐题讲解',
      onClick: openSettings,
      accent: 'amber',
    });
  }
  nextItems.push({
    key: 'exam',
    icon: <Timer size={18} />,
    title: nextExam ? '再来一场模拟考试' : '来一场模拟考试',
    desc: '按真实节奏组卷，交卷后再看答案',
    to: '/exam',
    accent: 'green',
  });

  const todayRatio = Math.min(1, today / goal);

  return (
    <div className="page home-page">
      <section className="home-hero">
        <div className="hero-pattern" aria-hidden="true" />
        {IS_SP_EDITION && (
          <div className="sp-hero-art" aria-hidden="true">
            <div className="sp-hero-disc">
              <img className="sp-hero-mascot" src="/sp/art/hero.png" alt="" />
            </div>
            <img className="sp-hero-obj sp-obj-fish" src="/sp/objects/fish.png" alt="" />
            <img className="sp-hero-obj sp-obj-star" src="/sp/objects/star.png" alt="" />
            <img className="sp-hero-obj sp-obj-moon" src="/sp/objects/moon.png" alt="" />
            <img className="sp-hero-obj sp-obj-butterfly" src="/sp/objects/butterfly.png" alt="" />
            <img className="sp-hero-obj sp-obj-hydrangea" src="/sp/objects/hydrangea.png" alt="" />
            <img className="sp-hero-obj sp-hero-buddy" src="/sp/art/hearts.png" alt="" />
          </div>
        )}
        <div className="hero-copy">
          <div className="hero-eyebrow">
            <span className="hero-eyebrow-line" />
            {greeting()}，同学 · {formatShortDate(now)}
            {IS_SP_EDITION && <span className="sp-edition-badge">SP · 特别版</span>}
          </div>
          <h1 className="hero-title">
            把不会的，
            <br />
            <span>变成会的。</span>
          </h1>
          <p className="hero-desc">
            {hasAnyProgress
              ? `你已经和 ${Object.keys(state.progress).length} 道题交过手了。今天再往前走一点，考场上就多一分从容。`
              : '题库已经按科目和章节整理好。从背记开始，或者直接来一组即时测试，先摸摸底。'}
          </p>
          <div className="hero-actions">
            <Link to="/study" className="btn hero-btn-primary">
              <BookOpen size={17} />
              {hasAnyProgress ? '继续背记' : '开始背记'}
              <ArrowRight size={16} />
            </Link>
            <Link to="/exam" className="btn hero-btn-ghost">
              <Timer size={17} />
              模拟考试
            </Link>
          </div>
          <div className="hero-micro">
            <span>
              <i className="micro-dot lime" /> 已掌握 <strong>{stats.totalMastered}</strong> / {questions.length} 题
            </span>
            <span>
              <i className="micro-dot coral" /> 待攻克错题 <strong>{wrongCount}</strong>
            </span>
          </div>
        </div>

        <div className="hero-visual">
          <div className="hero-watermark" aria-hidden="true">
            拾
          </div>
          <div className="hero-today-card">
            <div className="hero-today-head">
              <div>
                <div className="hero-today-label">今日学习</div>
                <div className="hero-today-sub">{today >= goal ? '目标达成，漂亮！' : '稳扎稳打，完成今天的小目标'}</div>
              </div>
              <span className="hero-today-flame">
                <Flame size={15} />
                {state.streak.current} 天
              </span>
            </div>
            <div className="hero-today-main">
              <ProgressRing
                value={todayRatio}
                size={126}
                stroke={9}
                color={IS_SP_EDITION ? '#f0d5a3' : '#c9ef6a'}
                track="rgba(255,255,255,0.14)"
                ariaLabel={`今日学习 ${today} / ${goal}`}
              >
                <div className="hero-ring-value">
                  <strong>{today}</strong>
                  <span>/ {goal}</span>
                </div>
                <div className="hero-ring-caption">题 · 张</div>
              </ProgressRing>
              <div className="hero-today-side">
                <div className="hero-side-item">
                  <span className="hero-side-label">待复习</span>
                  <strong>{due}</strong>
                </div>
                <div className="hero-side-item">
                  <span className="hero-side-label">今日正确</span>
                  <strong>{state.daily[dateKey(now)]?.correct ?? 0}</strong>
                </div>
                <div className="hero-side-item">
                  <span className="hero-side-label">连续学习</span>
                  <strong>{state.streak.current}</strong>
                </div>
              </div>
            </div>
            <Link to="/stats" className="hero-today-link">
              查看学习统计
              <ArrowUpRight size={14} />
            </Link>
          </div>
        </div>
      </section>

      <section className="overview-grid" aria-label="学习概览">
        <div className="overview-card">
          <span className="overview-icon tone-green">
            <Target size={18} />
          </span>
          <div>
            <div className="overview-label">已掌握</div>
            <div className="overview-value">
              {stats.totalMastered}
              <small> / {questions.length}</small>
            </div>
          </div>
        </div>
        <div className="overview-card">
          <span className="overview-icon tone-coral">
            <NotebookPen size={18} />
          </span>
          <div>
            <div className="overview-label">错题待攻克</div>
            <div className="overview-value">
              {wrongCount}
              <small> 题</small>
            </div>
          </div>
        </div>
        <div className="overview-card">
          <span className="overview-icon tone-blue">
            <RefreshCw size={18} />
          </span>
          <div>
            <div className="overview-label">今日到期复习</div>
            <div className="overview-value">
              {due}
              <small> 题</small>
            </div>
          </div>
        </div>
        <div className="overview-card">
          <span className="overview-icon tone-amber">
            <Flame size={18} />
          </span>
          <div>
            <div className="overview-label">连续学习</div>
            <div className="overview-value">
              {state.streak.current}
              <small> 天</small>
            </div>
          </div>
        </div>
      </section>

      <section className="section-block">
        <div className="section-head">
          <div>
            <h2 className="section-title">复习进度</h2>
            <p className="section-sub">按章节背记，哪里薄弱补哪里。</p>
          </div>
          {IS_SP_EDITION && <img className="sp-section-peek" src="/sp/art/look.png" alt="" aria-hidden="true" />}
          <Link to="/stats" className="text-link">
            查看详细统计
            <ChevronRight size={15} />
          </Link>
        </div>
        <div className="subject-grid">
          {stats.perSubject.map(({ subject, stats: s }) => {
            const theme = getSubjectTheme(subject.id);
            const Icon = theme.icon;
            const percent = s.total ? s.mastered / s.total : 0;
            return (
              <article
                key={subject.id}
                className="subject-card"
                style={{ ['--subject-color' as string]: theme.color }}
              >
                <div className="subject-card-top">
                  <span className="subject-card-icon">
                    <Icon size={21} />
                  </span>
                  <div className="subject-card-heading">
                    <h3>{subject.name}</h3>
                    <p>
                      {subject.chapters.length} 章 · {s.total} 题
                      {s.due > 0 && <span className="subject-due"> · {s.due} 题待复习</span>}
                    </p>
                  </div>
                  <Link to={`/study?subject=${subject.id}`} className="subject-go" aria-label={`开始背记${subject.name}`}>
                    <ArrowUpRight size={18} />
                  </Link>
                </div>
                <p className="subject-desc">{subject.description || theme.fallbackName}</p>
                <div className="subject-progress">
                  <div className="subject-progress-head">
                    <span>掌握度</span>
                    <strong>{Math.round(percent * 100)}%</strong>
                  </div>
                  <div className="subject-progress-track">
                    <span style={{ width: `${percent * 100}%` }} />
                  </div>
                  <div className="subject-progress-foot">
                    <span>已掌握 {s.mastered}</span>
                    <span>学习中 {s.learning}</span>
                    <span>未开始 {s.unseen}</span>
                  </div>
                </div>
                <div className="subject-card-actions">
                  <Link to={`/study?subject=${subject.id}`} className="mini-action">
                    <BookOpen size={15} />
                    背记
                  </Link>
                  <Link to={`/test?subject=${subject.id}`} className="mini-action">
                    <ListChecks size={15} />
                    测试
                  </Link>
                  <Link to={`/browse/${subject.id}`} className="mini-action">
                    <Eye size={15} />
                    全部
                  </Link>
                  {subject.id === 'java' && (
                    <Link to="/program" className="mini-action">
                      <Code2 size={15} />
                      程序题
                    </Link>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <div className="home-columns">
        <section className="card next-card">
          <div className="card-head">
            <div>
              <h2 className="section-title">下一步，做这些</h2>
              <p className="section-sub">根据你的进度和错题智能推荐。</p>
            </div>
            <span className={`card-head-icon ${IS_SP_EDITION ? 'sp-card-head-icon' : ''}`}>
              {IS_SP_EDITION ? <img src="/sp/art/think.png" alt="" aria-hidden="true" /> : <Brain size={19} />}
            </span>
          </div>
          <div className="next-list">
            {nextItems.slice(0, 4).map((item) => {
              const body = (
                <>
                  <span className={`next-icon tone-${item.accent}`}>{item.icon}</span>
                  <span className="next-text">
                    <strong>{item.title}</strong>
                    <small>{item.desc}</small>
                  </span>
                  <ChevronRight size={16} className="next-arrow" />
                </>
              );
              return item.to ? (
                <Link key={item.key} to={item.to} className="next-item">
                  {body}
                </Link>
              ) : (
                <button key={item.key} type="button" className="next-item next-button" onClick={item.onClick}>
                  {body}
                </button>
              );
            })}
          </div>
        </section>

        <section className="card recent-card">
          <div className="card-head">
            <div>
              <h2 className="section-title">最近学习</h2>
              <p className="section-sub">每一步都算数。</p>
            </div>
            <span className={`card-head-icon ${IS_SP_EDITION ? 'sp-card-head-icon' : ''}`}>
              {IS_SP_EDITION ? <img src="/sp/art/sleepside.png" alt="" aria-hidden="true" /> : <Clock size={19} />}
            </span>
          </div>
          {recent.length === 0 ? (
            <div className="recent-empty">
              <span className="recent-empty-icon">
                <Sparkles size={20} />
              </span>
              <div>
                <strong>还没有学习记录</strong>
                <p>从今天的第一张背记卡开始，记录会自动出现在这里。</p>
              </div>
            </div>
          ) : (
            <div className="recent-list">
              {recent.map((item) => {
                const meta = KIND_META[item.kind] || KIND_META.test;
                const Icon = meta.icon;
                return (
                  <div key={`${item.kind}-${item.id}`} className="recent-item">
                    <span className={`recent-icon tone-${meta.tone}`}>
                      <Icon size={17} />
                    </span>
                    <div className="recent-main">
                      <strong>{item.title}</strong>
                      <small>{item.metric}</small>
                    </div>
                    <span className="recent-time">{relativeTime(item.at, now)}</span>
                  </div>
                );
              })}
            </div>
          )}
          <button type="button" className="recent-more" onClick={() => navigate('/stats')}>
            查看全部学习记录
            <ArrowRight size={14} />
          </button>
        </section>
      </div>

      <footer className="home-footnote">
        <span>
          {stats.perSubject.map(({ subject }) => (
            <SubjectBadge key={subject.id} subjectId={subject.id} size="sm" showName={false} />
          ))}
        </span>
        <p>
          {stats.perSubject.length} 个科目已就位 · 所有学习数据保存在本机，可在设置中导出备份，也可在「题库导入」中添加自己的题库。
        </p>
      </footer>
    </div>
  );
}
