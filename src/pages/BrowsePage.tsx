import React, { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { BookOpen, ChevronDown, ChevronUp, ListChecks, Search, X } from 'lucide-react';
import { useBank } from '../bank';
import type { QuestionType } from '../types';
import { TYPE_FULL_LABEL, TYPE_ORDER } from '../config';
import { PageHeader } from '../components/PageHeader';
import { QuestionMeta } from '../components/QuestionMeta';
import { AnswerReference, QuestionStem, getChoiceOptions } from '../components/QuestionParts';
import { InlineText } from '../components/RichText';
import { EmptyState } from '../components/EmptyState';

/**
 * 单科全部题目只读浏览：按章节/题型/关键词筛选，逐题或全部展开答案与解析。
 * 不写入学习进度、错题本或历史。
 */
export function BrowsePage() {
  const { subjects } = useBank();
  const { subjectId } = useParams<{ subjectId?: string }>();
  const subject = subjects.find((s) => s.id === subjectId) ?? subjects[0];

  const [chapter, setChapter] = useState('all');
  const [type, setType] = useState<'all' | QuestionType>('all');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const typeOptions = useMemo(() => {
    if (!subject) return [] as QuestionType[];
    const present = new Set(subject.questions.map((q) => q.type));
    return TYPE_ORDER.filter((t) => present.has(t));
  }, [subject]);

  const filtered = useMemo(() => {
    if (!subject) return [];
    const keyword = query.trim().toLowerCase();
    return subject.questions.filter((q) => {
      if (chapter !== 'all' && q.chapter !== chapter) return false;
      if (type !== 'all' && q.type !== type) return false;
      if (!keyword) return true;
      const hay = [
        q.stem,
        q.explanation,
        q.source,
        ...(q.options ?? []).map((o) => o.text),
        ...(q.tags ?? []),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(keyword);
    });
  }, [subject, chapter, type, query]);

  if (!subject) {
    return (
      <div className="page">
        <EmptyState icon={BookOpen} title="还没有可浏览的题目" description="题库尚在加载，请稍后再试。" />
      </div>
    );
  }

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function expandAll() {
    setExpanded(new Set(filtered.map((q) => q.id)));
  }

  function collapseAll() {
    setExpanded(new Set());
  }

  function clearFilters() {
    setChapter('all');
    setType('all');
    setQuery('');
  }

  return (
    <div className="page browse-page">
      <PageHeader
        eyebrow="单科全部题目"
        title={subject.name}
        description={`${subject.chapters.length} 章 · ${subject.questions.length} 题。按章节/题型/关键词筛选，只读浏览，不写入学习进度和错题本。`}
        actions={
          <>
            <Link to={`/study?subject=${subject.id}`} className="btn btn-ghost btn-sm">
              <BookOpen size={15} />
              去背记
            </Link>
            <Link to={`/test?subject=${subject.id}`} className="btn btn-ghost btn-sm">
              <ListChecks size={15} />
              去测试
            </Link>
          </>
        }
      />

      <div className="browse-subjects" role="tablist" aria-label="选择科目">
        {subjects.map((s) => (
          <Link
            key={s.id}
            to={`/browse/${s.id}`}
            role="tab"
            aria-selected={s.id === subject.id}
            className={`browse-subject ${s.id === subject.id ? 'active' : ''}`}
          >
            {s.name}
            <span>{s.questions.length}</span>
          </Link>
        ))}
      </div>

      <div className="card browse-toolbar">
        <div className="browse-search-row">
          <label className="browse-search">
            <Search size={16} />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索题干、选项、解析或来源…"
              aria-label="搜索题目"
            />
            {query && (
              <button type="button" className="browse-search-clear" onClick={() => setQuery('')} aria-label="清空搜索">
                <X size={14} />
              </button>
            )}
          </label>
          <select
            className="browse-select"
            value={chapter}
            onChange={(e) => setChapter(e.target.value)}
            aria-label="按章节筛选"
          >
            <option value="all">全部章节（{subject.questions.length} 题）</option>
            {subject.chapters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            className="browse-select"
            value={type}
            onChange={(e) => setType(e.target.value as 'all' | QuestionType)}
            aria-label="按题型筛选"
          >
            <option value="all">全部题型</option>
            {typeOptions.map((t) => (
              <option key={t} value={t}>
                {TYPE_FULL_LABEL[t]}
              </option>
            ))}
          </select>
        </div>
        <div className="browse-toolbar-foot">
          <span className="browse-count">
            显示 <strong>{filtered.length}</strong> / {subject.questions.length} 题
            {(chapter !== 'all' || type !== 'all' || query.trim()) && (
              <button type="button" className="browse-reset" onClick={clearFilters}>
                清除筛选
              </button>
            )}
          </span>
          <div className="browse-toolbar-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={expandAll} disabled={!filtered.length}>
              展开全部答案
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={collapseAll} disabled={!expanded.size}>
              全部收起
            </button>
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Search}
            title="没有匹配的题目"
            description="换个关键词，或清除章节/题型筛选再看看。"
            action={
              <button type="button" className="btn btn-primary" onClick={clearFilters}>
                清除筛选
              </button>
            }
          />
        </div>
      ) : (
        <div className="browse-list">
          {filtered.map((q, index) => {
            const open = expanded.has(q.id);
            const isChoice = q.type === 'single' || q.type === 'multiple' || q.type === 'judge';
            const options = isChoice ? getChoiceOptions(q) : [];
            return (
              <article className="browse-item" key={q.id}>
                <div className="browse-item-head">
                  <span className="browse-index">#{index + 1}</span>
                  <div className="browse-item-meta">
                    <QuestionMeta question={q} showSource />
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm browse-toggle"
                    onClick={() => toggle(q.id)}
                    aria-expanded={open}
                  >
                    {open ? '收起答案与解析' : '查看答案与解析'}
                    {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  </button>
                </div>
                <div className="browse-item-body">
                  <QuestionStem question={q} />
                  {isChoice && (
                    <div className="browse-options">
                      {options.map((opt) => (
                        <div className="browse-option" key={opt.key}>
                          <span className="browse-option-key">
                            {q.type === 'judge' ? (opt.key === '正确' ? '对' : '错') : opt.key}
                          </span>
                          <span className="browse-option-text">
                            <InlineText text={opt.text} />
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {open && (
                    <div className="browse-answer">
                      <AnswerReference question={q} showAnswer showExplanation />
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
