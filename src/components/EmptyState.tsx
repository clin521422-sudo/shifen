import React from 'react';
import type { LucideIcon } from 'lucide-react';
import { IS_SP_EDITION } from '../config';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  tone?: 'default' | 'soft';
}

export function EmptyState({ icon: Icon, title, description, action, tone = 'default' }: EmptyStateProps) {
  return (
    <div className={`empty-state empty-${tone} ${IS_SP_EDITION ? 'sp-empty-state' : ''}`}>
      {IS_SP_EDITION && (
        <div className="sp-empty-art" aria-hidden="true">
          <img className="sp-empty-mascot" src="/sp/art/empty.png" alt="" />
          <img className="sp-empty-star" src="/sp/objects/star.png" alt="" />
          <img className="sp-empty-fish" src="/sp/objects/fish2.png" alt="" />
          <img className="sp-empty-buddy" src="/sp/art/wave.png" alt="" />
        </div>
      )}
      <div className="empty-icon">
        <Icon size={26} strokeWidth={1.7} />
      </div>
      <h3 className="empty-title">{title}</h3>
      {description && <div className="empty-desc">{description}</div>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}
