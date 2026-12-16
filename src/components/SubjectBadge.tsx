import React from 'react';
import { getSubjectTheme } from '../config';
import { useBank } from '../bank';
import type { SubjectId } from '../types';

interface SubjectBadgeProps {
  subjectId: SubjectId;
  size?: 'sm' | 'md';
  showName?: boolean;
  className?: string;
}

export function SubjectBadge({ subjectId, size = 'sm', showName = true, className = '' }: SubjectBadgeProps) {
  const theme = getSubjectTheme(subjectId);
  const { subjectById } = useBank();
  const subject = subjectById.get(subjectId);
  const Icon = theme.icon;
  const name = subject?.shortName || theme.fallbackShort;
  return (
    <span
      className={`subject-badge subject-badge-${size} ${className}`}
      style={{ ['--subject-color' as string]: theme.color, ['--subject-soft' as string]: theme.soft }}
    >
      <span className="subject-badge-icon">
        <Icon size={size === 'sm' ? 12 : 15} strokeWidth={2.2} />
      </span>
      {showName && <span>{name}</span>}
    </span>
  );
}

export function SubjectDot({ subjectId }: { subjectId: SubjectId }) {
  const theme = getSubjectTheme(subjectId);
  return <span className="subject-dot" style={{ background: theme.color }} aria-hidden="true" />;
}
