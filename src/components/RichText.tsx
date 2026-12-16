import React from 'react';

function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const re = /(\*\*[^*\n]+\*\*|`[^`\n]+`)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = re.exec(text))) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith('**')) {
      nodes.push(<strong key={`b${key++}`}>{token.slice(2, -2)}</strong>);
    } else {
      nodes.push(
        <code key={`c${key++}`} className="inline-code">
          {token.slice(1, -1)}
        </code>,
      );
    }
    last = re.lastIndex;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

/** 行内轻量格式：**加粗**、`行内代码`、换行 */
export function InlineText({ text, className = '' }: { text: string; className?: string }) {
  const lines = String(text ?? '').split(/\r?\n/);
  return (
    <span className={className}>
      {lines.map((line, i) => (
        <React.Fragment key={i}>
          {renderInline(line)}
          {i < lines.length - 1 && <br />}
        </React.Fragment>
      ))}
    </span>
  );
}

export function RichText({ text, className = '' }: { text: string; className?: string }) {
  const blocks = String(text ?? '').split(/\r?\n/);
  return (
    <div className={`rich-text ${className}`}>
      {blocks.map((line, i) =>
        line.trim() === '' ? (
          <div key={i} className="rich-gap" aria-hidden="true" />
        ) : (
          <p key={i}>{renderInline(line)}</p>
        ),
      )}
    </div>
  );
}
