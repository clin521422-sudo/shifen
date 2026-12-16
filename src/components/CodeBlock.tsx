import React, { useMemo, useState } from 'react';
import hljs from 'highlight.js/lib/core';
import java from 'highlight.js/lib/languages/java';
import { Check, Copy } from 'lucide-react';
import type { CodeBlank } from '../types';

hljs.registerLanguage('java', java);

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function highlight(code: string, language: string): string {
  try {
    if (language === 'java' && hljs.getLanguage('java')) {
      return hljs.highlight(code, { language: 'java' }).value;
    }
  } catch {
    // fallthrough
  }
  return escapeHtml(code);
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

interface CodeBlockProps {
  code: string;
  language?: string;
  /** 顶部小标签，例如“参考代码” */
  label?: string;
  copyable?: boolean;
  className?: string;
}

export function CodeBlock({ code, language = 'java', label, copyable = true, className = '' }: CodeBlockProps) {
  const html = useMemo(() => highlight(code, language), [code, language]);
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    const ok = await copyText(code);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  }

  return (
    <div className={`code-shell ${className}`}>
      {(label || copyable) && (
        <div className="code-head">
          <span className="code-label">
            <span className="code-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            {label || language}
          </span>
          {copyable && (
            <button type="button" className="code-copy" onClick={handleCopy} aria-label="复制代码">
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? '已复制' : '复制'}
            </button>
          )}
        </div>
      )}
      <pre className="code-pre" tabIndex={0}>
        <code className={`hljs language-${language}`} dangerouslySetInnerHTML={{ __html: html }} />
      </pre>
    </div>
  );
}

const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩'];

interface ClozeCodeProps {
  template: string;
  blanks: CodeBlank[];
  revealed: Set<number>;
  onToggle?: (id: number) => void;
  label?: string;
}

type Piece = { kind: 'text'; text: string } | { kind: 'blank'; id: number };

function parseCloze(template: string): Piece[][] {
  const lines: Piece[][] = [[]];
  const re = /\{\{(\d+)\}\}/g;
  let last = 0;
  let match: RegExpExecArray | null;
  const pushText = (text: string) => {
    if (!text) return;
    const parts = text.split('\n');
    parts.forEach((part, idx) => {
      if (part) lines[lines.length - 1].push({ kind: 'text', text: part });
      if (idx < parts.length - 1) lines.push([]);
    });
  };
  while ((match = re.exec(template))) {
    pushText(template.slice(last, match.index));
    lines[lines.length - 1].push({ kind: 'blank', id: Number(match[1]) });
    last = re.lastIndex;
  }
  pushText(template.slice(last));
  return lines;
}

export function ClozeCode({ template, blanks, revealed, onToggle, label = '挖空代码' }: ClozeCodeProps) {
  const lines = useMemo(() => parseCloze(template), [template]);
  const blankMap = useMemo(() => new Map(blanks.map((b) => [b.id, b])), [blanks]);
  return (
    <div className="code-shell cloze-shell">
      <div className="code-head">
        <span className="code-label">
          <span className="code-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          {label}
        </span>
        <span className="cloze-tip">点击编号查看答案</span>
      </div>
      <div className="cloze-pre" role="group" aria-label="挖空代码">
        {lines.map((line, li) => (
          <div className="cloze-line" key={li}>
            <span className="cloze-lineno" aria-hidden="true">
              {li + 1}
            </span>
            <span className="cloze-content">
              {line.length === 0 ? (
                <span className="cloze-blank-text"> </span>
              ) : (
                line.map((piece, pi) => {
                  if (piece.kind === 'text') {
                    return (
                      <span key={pi} className="cloze-text">
                        {piece.text}
                      </span>
                    );
                  }
                  const blank = blankMap.get(piece.id);
                  const isOpen = revealed.has(piece.id);
                  const labelNo = CIRCLED[piece.id - 1] || `(${piece.id})`;
                  return (
                    <button
                      key={pi}
                      type="button"
                      className={`cloze-blank ${isOpen ? 'open' : ''}`}
                      onClick={() => onToggle?.(piece.id)}
                      title={blank?.hint ? `提示：${blank.hint}` : isOpen ? '点击重新遮住' : '点击查看答案'}
                      aria-expanded={isOpen}
                      aria-label={`第 ${piece.id} 空${isOpen ? '，已显示答案' : '，点击查看答案'}`}
                    >
                      {isOpen ? blank?.answer || '???' : labelNo}
                    </button>
                  );
                })
              )}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
