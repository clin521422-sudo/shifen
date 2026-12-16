import React from 'react';
import { Bookmark, BookmarkCheck } from 'lucide-react';
import { DIFFICULTY_LABEL, TYPE_FULL_LABEL } from '../config';
import { useBank } from '../bank';
import type { Question } from '../types';
import { SubjectBadge } from './SubjectBadge';

interface QuestionMetaProps {
  question: Question;
  showSource?: boolean;
  bookmarked?: boolean;
  onToggleBookmark?: () => void;
  className?: string;
}

export function QuestionMeta({ question, showSource = false, bookmarked, onToggleBookmark, className = '' }: QuestionMetaProps) {
  const { subjectById } = useBank();
  const subject = subjectById.get(question.subjectId);
  const chapter = subject?.chapters.find((c) => c.id === question.chapter)?.name || question.chapter;
  return (
    <div className={`q-meta-wrap ${className}`}>
      <div className="q-meta">
        <SubjectBadge subjectId={question.subjectId} />
        <span className="meta-chip meta-chapter">{chapter}</span>
        <span className={`meta-chip meta-type meta-type-${question.type}`}>{TYPE_FULL_LABEL[question.type]}</span>
        <span className={`meta-chip meta-diff diff-${question.difficulty}`}>
          <i className="diff-dot" />
          {DIFFICULTY_LABEL[question.difficulty]}
        </span>
        {onToggleBookmark && (
          <button
            type="button"
            className={`meta-icon-btn ${bookmarked ? 'active' : ''}`}
            onClick={onToggleBookmark}
            aria-label={bookmarked ? '取消收藏' : '收藏本题'}
            title={bookmarked ? '取消收藏' : '收藏本题'}
          >
            {bookmarked ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
            {bookmarked ? '已收藏' : '收藏'}
          </button>
        )}
      </div>
      {showSource && question.source && <div className="q-source">来源：{question.source}</div>}
    </div>
  );
}
