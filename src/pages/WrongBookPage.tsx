import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ListChecks,
  NotebookPen,
  RotateCcw,
  Search,
  Sparkles,
  Target,
  Trash2,
} from 'lucide-react';
import { useBank, chapterName } from '../bank';
import { useApp } from '../store';
import { useToast } from '../components/Toast';
import type { Question, SubjectId } from '../types';
import { cn } from '../lib/cn';
import { relativeTime } from '../lib/utils';
import { PageHeader } from '../components/PageHeader';
import { EmptyState } from '../components/EmptyState';
import { SubjectBadge } from '../components/SubjectBadge';
import { QuestionMeta } from '../components/QuestionMeta';
import { AnswerReference, ChoiceOptions, QuestionStem } from '../components/QuestionParts';
import { ConfirmDialog } from '../components/Modal';

type Tab = 'active' | 'resolved';

interface Entry {
  q: Question;
  wrongCount: number;
  addedAt: number;
  lastWrongAt: number | null;
  correctStreak: number;
  resolved: boolean;
  resolvedAt: number | null;
  manual?: boolean;
}

export function WrongBookPage() {
  const { subjects, questions, questionById } = useBank();
  const { state, dispatch } = useApp();
  const { toast } = useToast();
  const [tab, setTab] = useState<Tab>('active');
  const [subjectFilter, setSubjectFilter] = useState<SubjectId | 'all'>('all');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [deleteTarget, setDeleteTarget] = useState<Question | null>(null);

  const allEntries = useMemo<Entry[]>(() => {
    const list: Entry[] = [];
    for (const [qid, w] of Object.entries(state.wrong)) {
      const q = questionById.get(qid);
      if (!q) continue;
      list.push({
        q,
        wrongCount: w.wrongCount,
        addedAt: w.addedAt,
        lastWrongAt: w.lastWrongAt,
        correctStreak: w.correctStreak,
        resolved: w.resolved,
        resolvedAt: w.resolvedAt,
        manual: w.manual,
      });
    }
    return list;
  }, [state.wrong, questionById]);

  const activeEntries = allEntries.filter((e) => !e.resolved);
  const resolvedEntries = allEntries.filter((e) => e.resolved);
  const currentTab = tab === 'active' ? activeEntries : resolvedEntries;

  const subjectCounts = useMemo(() => {
    const base = currentTab;
    const counts: Record<string, number> = { all: base.length };
    for (const s of subjects) counts[s.id] = base.filter((e) => e.q.subjectId === s.id).length;
    return counts;
  }, [currentTab, subjects]);

  const filtered = useMemo(() => {
    const qLower = query.trim().toLowerCase();
    return currentTab
      .filter((e) => subjectFilter === 'all' || e.q.subjectId === subjectFilter)
      .filter((e) => {
        if (!qLower) return true;
        const hay = `${e.q.stem} ${e.q.source} ${e.q.explanation} ${e.q.options?.map((o) => o.text).join(' ') ?? ''}`.toLowerCase();
        return hay.includes(qLower);
      })
      .sort((a, b) => {
        if (tab === 'active') return (b.lastWrongAt ?? b.addedAt) - (a.lastWrongAt ?? a.addedAt);
        return (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0);
      });
  }, [currentTab, subjectFilter, query, tab]);

  function handleWrongTabsKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const order: Tab[] = ['active', 'resolved'];
    const current = order.indexOf(tab);
    let nextIndex = current;
    if (e.key === 'ArrowLeft') nextIndex = (current - 1 + order.length) % order.length;
    else if (e.key === 'ArrowRight') nextIndex = (current + 1) % order.length;
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = order.length - 1;
    const next = order[nextIndex];
    setTab(next);
    window.requestAnimationFrame(() => document.getElementById(`wrong-tab-${next}`)?.focus());
  }

  function toggleExpanded(qid: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(qid)) next.delete(qid);
      else next.add(qid);
      return next;
    });
  }

  function markResolved(q: Question) {
    dispatch({ type: 'RESOLVE_WRONG', qid: q.id, now: Date.now() });
    toast('已标记为掌握，移到「已攻克」。');
  }

  function reopen(q: Question) {
    dispatch({ type: 'REOPEN_WRONG', qid: q.id, now: Date.now() });
    toast('已重新加入待攻克错题，继续加油。');
    setTab('active');
  }

  function confirmDelete() {
    if (!deleteTarget) return;
    dispatch({ type: 'DELETE_WRONG', qid: deleteTarget.id });
    setDeleteTarget(null);
    toast('已从错题本删除该记录。');
  }

  const activeCount = activeEntries.length;
  const resolvedCount = resolvedEntries.length;
  const subject = subjectFilter !== 'all' ? subjects.find((s) => s.id === subjectFilter) : null;
  const retryHref = subject ? `/test?mode=wrong&subject=${subject.id}` : '/test?mode=wrong';

  return (
    <div className="page wrong-page">
      <PageHeader
        eyebrow="把错题，变成分数"
        title="错题本"
        description="做错的题会自动收进来；重练连续答对 2 次自动移出，也可以手动标记掌握。每一道错题，都是一次提分机会。"
        actions={
          activeCount > 0 ? (
            <Link to={retryHref} className="btn btn-primary">
              <RotateCcw size={16} />
              重练错题
              <ArrowRight size={15} />
            </Link>
          ) : undefined
        }
      />

      <div className="wrong-summary">
        <div className="wrong-summary-card active">
          <div className="wrong-summary-icon">
            <NotebookPen size={20} />
          </div>
          <div>
            <span>待攻克</span>
            <strong>{activeCount}</strong>
            <small>道错题还等着你</small>
          </div>
        </div>
        <div className="wrong-summary-card resolved">
          <div className="wrong-summary-icon">
            <CheckCircle2 size={20} />
          </div>
          <div>
            <span>已攻克</span>
            <strong>{resolvedCount}</strong>
            <small>道题已经被你拿下</small>
          </div>
        </div>
        <div className="wrong-summary-card tip">
          <div className="wrong-summary-icon">
            <Sparkles size={20} />
          </div>
          <div>
            <span>毕业规则</span>
            <strong>2 连对</strong>
            <small>连续答对 2 次自动移出；中途答错重新计数</small>
          </div>
        </div>
      </div>

      <div className="wrong-toolbar card">
        <div className="wrong-tabs" role="tablist" aria-label="错题状态" onKeyDown={handleWrongTabsKeyDown}>
          <button
            id="wrong-tab-active"
            type="button"
            role="tab"
            aria-selected={tab === 'active'}
            aria-controls="wrong-panel"
            tabIndex={tab === 'active' ? 0 : -1}
            className={cn('wrong-tab', tab === 'active' && 'active')}
            onClick={() => setTab('active')}
          >
            待攻克
            <span>{activeCount}</span>
          </button>
          <button
            id="wrong-tab-resolved"
            type="button"
            role="tab"
            aria-selected={tab === 'resolved'}
            aria-controls="wrong-panel"
            tabIndex={tab === 'resolved' ? 0 : -1}
            className={cn('wrong-tab', tab === 'resolved' && 'active')}
            onClick={() => setTab('resolved')}
          >
            已攻克
            <span>{resolvedCount}</span>
          </button>
        </div>
        <div className="wrong-filters">
          <div className="wrong-subject-chips">
            <button
              type="button"
              className={cn('chip', subjectFilter === 'all' && 'active')}
              onClick={() => setSubjectFilter('all')}
              aria-pressed={subjectFilter === 'all'}
            >
              全部 <span className="chip-count">{subjectCounts.all ?? 0}</span>
            </button>
            {subjects.map((s) => (
              <button
                key={s.id}
                type="button"
                className={cn('chip', subjectFilter === s.id && 'active')}
                onClick={() => setSubjectFilter(s.id)}
                disabled={!subjectCounts[s.id]}
                aria-pressed={subjectFilter === s.id}
              >
                {s.shortName} <span className="chip-count">{subjectCounts[s.id] ?? 0}</span>
              </button>
            ))}
          </div>
          <label className="search-box">
            <Search size={15} />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索题干或解析"
              aria-label="搜索错题"
            />
          </label>
        </div>
      </div>

      <div id="wrong-panel" role="tabpanel" aria-labelledby={`wrong-tab-${tab}`} tabIndex={0}>
      {allEntries.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Target}
            title="还没有错题，这是好事"
            description="做错的题会自动记录在这里。做一组即时测试或模拟考试，把不会的题揪出来。"
            action={
              <div className="empty-actions">
                <Link to="/test" className="btn btn-primary">
                  <ListChecks size={16} />
                  去做即时测试
                </Link>
                <Link to="/study" className="btn btn-ghost">
                  <BookOpen size={16} />
                  去背记
                </Link>
              </div>
            }
          />
        </div>
      ) : filtered.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Search}
            title={currentTab.length === 0 ? (tab === 'active' ? '待攻克的错题清空了' : '还没有已攻克的错题') : '没有符合条件的错题'}
            description={
              currentTab.length === 0
                ? tab === 'active'
                  ? '错题本里的题都被你拿下了，或者你可以去做一组新的测试。'
                  : '把待攻克的错题重练到连续答对 2 次，它们就会出现在这里。'
                : '换个科目或搜索词试试。'
            }
            action={
              currentTab.length === 0 ? (
                tab === 'active' ? (
                  <Link to="/test" className="btn btn-primary">
                    去做即时测试
                    <ArrowRight size={16} />
                  </Link>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      setTab('active');
                      setSubjectFilter('all');
                      setQuery('');
                    }}
                  >
                    去攻克待攻克的错题
                    <ArrowRight size={16} />
                  </button>
                )
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    setSubjectFilter('all');
                    setQuery('');
                  }}
                >
                  清除筛选
                </button>
              )
            }
          />
        </div>
      ) : (
        <div className="wrong-list">
          {filtered.map((e) => {
            const q = e.q;
            const isOpen = expanded.has(q.id);
            const host = subjects.find((s) => s.id === q.subjectId);
            const ch = chapterName(host, q.chapter);
            const stepsLeft = tab === 'active' ? Math.max(0, 2 - e.correctStreak) : 0;
            const isChoice = q.type === 'single' || q.type === 'multiple' || q.type === 'judge';
            return (
              <article key={q.id} className={cn('wrong-item', isOpen && 'expanded')} data-qid={q.id}>
                <div className="wrong-item-head">
                  <div className="wrong-item-meta">
                    <QuestionMeta question={q} />
                    <div className="wrong-item-extra">
                      <span className="wrong-count-pill">
                        {e.manual && e.wrongCount === 0 ? '手动加入' : `错 ${e.wrongCount} 次`}
                      </span>
                      <span className="wrong-time">
                        {tab === 'active'
                          ? e.lastWrongAt
                            ? `最近答错 ${relativeTime(e.lastWrongAt)}`
                            : `加入于 ${relativeTime(e.addedAt)}`
                          : e.resolvedAt
                            ? `攻克于 ${relativeTime(e.resolvedAt)}`
                            : '已攻克'}
                      </span>
                      {tab === 'active' && (
                        <span className="wrong-step-indicator" title="再答对 2 次移出错题本">
                          {[0, 1].map((i) => (
                            <i key={i} className={i < e.correctStreak ? 'filled' : ''} />
                          ))}
                          <span>再答对 {stepsLeft} 次移出</span>
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="wrong-item-actions">
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => toggleExpanded(q.id)}>
                      {isOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                      {isOpen ? '收起' : '查看解析'}
                    </button>
                    {tab === 'active' ? (
                      <>
                        <button
                          type="button"
                          className="btn btn-soft btn-sm"
                          onClick={() => markResolved(q)}
                          title="手动标记为已掌握"
                        >
                          <CheckCircle2 size={15} />
                          已掌握
                        </button>
                        <button
                          type="button"
                          className="icon-btn wrong-delete"
                          onClick={() => setDeleteTarget(q)}
                          aria-label="删除错题记录"
                          title="删除记录"
                        >
                          <Trash2 size={15} />
                        </button>
                      </>
                    ) : (
                      <>
                        <button type="button" className="btn btn-soft btn-sm" onClick={() => reopen(q)}>
                          <RotateCcw size={15} />
                          重新加入
                        </button>
                        <button
                          type="button"
                          className="icon-btn wrong-delete"
                          onClick={() => setDeleteTarget(q)}
                          aria-label="删除错题记录"
                          title="删除记录"
                        >
                          <Trash2 size={15} />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="wrong-item-body">
                  <div className="wrong-item-stem">
                    <QuestionStem question={q} />
                  </div>
                  {!isOpen && (
                    <button type="button" className="wrong-expand-hint" onClick={() => toggleExpanded(q.id)}>
                      展开答案与解析
                      <ChevronDown size={14} />
                    </button>
                  )}
                </div>

                {isOpen && (
                  <div className="wrong-item-detail">
                    {isChoice ? (
                      <ChoiceOptions question={q} selected={[]} revealed shuffle={state.settings.randomizeOptions} />
                    ) : null}
                    <AnswerReference
                      question={q}
                      showAnswer
                      showExplanation
                    />
                    <div className="wrong-detail-foot">
                      <span className="wrong-source">来源：{q.source}</span>
                      <div className="wrong-detail-actions">
                        {tab === 'active' && (
                          <Link to={retryHref} className="btn btn-primary btn-sm">
                            <RotateCcw size={14} />
                            重练错题
                          </Link>
                        )}
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setDeleteTarget(q)}
                        >
                          <Trash2 size={14} />
                          删除记录
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {activeCount > 0 && (
        <div className="wrong-bottom-cta">
          <div>
            <strong>光看解析不够，得独立做对才算会。</strong>
            <p>
              {subject ? `${subject.name}还有 ${activeCount} 道错题待攻克。` : `错题本里还有 ${activeCount} 道题待攻克。`}
              重练模式会一题一校验，答错自动保留，连续答对 2 次移出。
            </p>
          </div>
          <Link to={retryHref} className="btn btn-primary">
            <RotateCcw size={16} />
            开始重练
            <ArrowRight size={15} />
          </Link>
        </div>
      )}
      </div>

      <ConfirmDialog
        open={!!deleteTarget}
        title="从错题本删除这道题？"
        description={<p>删除后不再出现在待攻克或已攻克列表中，此操作无法撤销。题目本身仍保留在题库中。</p>}
        confirmLabel="删除记录"
        danger
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
