import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Image as ImageIcon, Lightbulb, X } from 'lucide-react';
import type { Blank, Option, Question } from '../types';
import { expectedBlanks, expectedChoiceKeys, formatReferenceAnswer } from '../lib/grading';
import { RichText, InlineText } from './RichText';
import { CodeBlock } from './CodeBlock';
import { Modal } from './Modal';

// ---------- images ----------
export function QuestionImages({ images, alt }: { images?: string[]; alt?: string }) {
  const [zoom, setZoom] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  if (!images || images.length === 0) return null;
  return (
    <>
      <div className="q-images-block">
        <button
          type="button"
          className={`q-images-toggle ${open ? 'open' : ''}`}
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          title="题干已转写为文字，点击展开原题图片对照"
        >
          <ImageIcon size={14} />
          <span>原题图片 · {images.length} 张</span>
          <span className="q-images-toggle-hint">已转写为文字，可展开对照</span>
          <ChevronDown size={14} className="q-images-chevron" />
        </button>
        {open && (
          <div className={`q-images q-images-collapsible ${images.length > 1 ? 'q-images-multi' : ''}`}>
            {images.map((src, i) => (
              <button
                key={src + i}
                type="button"
                className="q-image-btn"
                onClick={() => setZoom(src)}
                aria-label="查看大图"
                title="点击查看大图"
              >
                <img src={src} alt={alt ? `${alt} 配图 ${i + 1}` : `题目配图 ${i + 1}`} loading="lazy" />
              </button>
            ))}
          </div>
        )}
      </div>
      <Modal open={!!zoom} onClose={() => setZoom(null)} title="题目配图" size="lg">
        {zoom && <img className="zoom-image" src={zoom} alt={alt || '题目配图'} />}
      </Modal>
    </>
  );
}

// ---------- stem ----------
export function QuestionStem({ question }: { question: Question }) {
  return (
    <div className="q-stem">
      <RichText text={question.stem} />
      <QuestionImages images={question.images} alt={question.id} />
      {question.snippet && (
        <CodeBlock
          code={question.snippet}
          language={question.snippetLanguage || 'java'}
          label="题目中的代码"
          className="q-snippet"
        />
      )}
    </div>
  );
}

// ---------- choices ----------
export function getChoiceOptions(question: Question): Option[] {
  if (question.type === 'judge') {
    return [
      { key: '正确', text: '正确' },
      { key: '错误', text: '错误' },
    ];
  }
  return question.options ?? [];
}

// 每次打开应用为每道题生成一次随机展示顺序：同一会话内答题/揭晓/复盘稳定，
// 跨会话再重新随机；只打乱位置、不改 A/B/C/D 字母，避免解析里的字母引用失效。
const displayOrderCache = new Map<string, string[]>();

function displayOptionsFor(question: Question, options: Option[], shuffle: boolean): Option[] {
  if (!shuffle || question.type === 'judge' || options.length < 2) return options;
  const keys = options.map((o) => o.key);
  let order = displayOrderCache.get(question.id);
  if (!order || order.length !== keys.length || order.some((k) => !keys.includes(k))) {
    order = [...keys];
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    displayOrderCache.set(question.id, order);
  }
  const byKey = new Map(options.map((o) => [o.key, o]));
  return order.map((k) => byKey.get(k)).filter((o): o is Option => !!o);
}

interface ChoiceOptionsProps {
  question: Question;
  selected: string[];
  onSelect?: (key: string) => void;
  revealed?: boolean;
  disabled?: boolean;
  /** 是否随机展示选项顺序（PK 暂不使用）。 */
  shuffle?: boolean;
}

export function ChoiceOptions({ question, selected, onSelect, revealed = false, disabled = false, shuffle = false }: ChoiceOptionsProps) {
  const options = displayOptionsFor(question, getChoiceOptions(question), shuffle);
  const correctKeys = expectedChoiceKeys(question);
  const isMulti = question.type === 'multiple';
  const interactive = !!onSelect && !disabled && !revealed;

  return (
    <div className={`options ${isMulti ? 'options-multi' : ''}`} role={isMulti ? 'group' : 'radiogroup'}>
      {options.map((opt) => {
        const isSelected = selected.includes(opt.key);
        const isCorrect = correctKeys.includes(opt.key);
        const classes = ['option'];
        if (revealed) {
          if (isCorrect) classes.push('is-correct');
          if (isSelected && !isCorrect) classes.push('is-wrong');
          if (isSelected) classes.push('is-picked');
        } else if (isSelected) {
          classes.push('is-selected');
        }
        const displayKey =
          question.type === 'judge' ? (opt.key === '正确' ? '对' : '错') : opt.key;
        return (
          <button
            key={opt.key}
            type="button"
            className={classes.join(' ')}
            onClick={() => interactive && onSelect?.(opt.key)}
            disabled={!interactive}
            role={isMulti ? 'checkbox' : 'radio'}
            aria-checked={isSelected}
          >
            <span className={`option-control ${isMulti ? 'is-square' : ''}`}>
              {isMulti && isSelected && !revealed ? <Check size={12} strokeWidth={3} /> : null}
              {!isMulti && isSelected && !revealed ? <span className="radio-dot" /> : null}
            </span>
            <span className="option-key">{displayKey}</span>
            <span className="option-text">
              <InlineText text={opt.text} />
            </span>
            {revealed && isCorrect && (
              <span className="option-mark mark-correct" aria-label="正确选项">
                <Check size={16} strokeWidth={3} />
              </span>
            )}
            {revealed && isSelected && !isCorrect && (
              <span className="option-mark mark-wrong" aria-label="你的错误选择">
                <X size={16} strokeWidth={3} />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

// ---------- fill ----------
interface FillInputsProps {
  question: Question;
  values: string[];
  onChange?: (index: number, value: string) => void;
  revealed?: boolean;
  blankResults?: boolean[];
  disabled?: boolean;
  onSubmit?: () => void;
}

export function FillInputs({ question, values, onChange, revealed = false, blankResults, disabled = false, onSubmit }: FillInputsProps) {
  const blanks = expectedBlanks(question);
  const inputs = useMemo(() => {
    if (blanks.length > 0) return blanks;
    return [{ answer: '' } as Blank];
  }, [blanks]);
  return (
    <div className={`fill-inputs ${revealed ? 'is-revealed' : ''}`}>
      {inputs.map((blank, i) => {
        const state = revealed ? (blankResults ? (blankResults[i] ? 'correct' : 'wrong') : 'neutral') : '';
        return (
          <div className={`fill-item fill-${state || 'idle'}`} key={i}>
            <label className="fill-label" htmlFor={`${question.id}-blank-${i}`}>
              第 {i + 1} 空
            </label>
            <div className="fill-control-wrap">
              {revealed ? (
                <div className="fill-locked">
                  <span className="fill-user-answer">{values[i]?.trim() ? values[i] : '（未填写）'}</span>
                  {blankResults && (
                    <span className={`fill-inline-mark ${blankResults[i] ? 'ok' : 'bad'}`}>
                      {blankResults[i] ? <Check size={14} /> : <X size={14} />}
                    </span>
                  )}
                </div>
              ) : (
                <input
                  id={`${question.id}-blank-${i}`}
                  className="text-input fill-input"
                  value={values[i] ?? ''}
                  onChange={(e) => onChange?.(i, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && onSubmit) {
                      e.preventDefault();
                      onSubmit();
                    }
                  }}
                  placeholder="填写你的答案"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={disabled}
                />
              )}
            </div>
            {revealed && blank.answer && (
              <div className="fill-expected">
                参考答案：<strong>{blank.answer}</strong>
                {blank.alternatives && blank.alternatives.length > 0 && (
                  <span className="fill-alt">（也可：{blank.alternatives.join(' / ')}）</span>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ---------- text / code input ----------
interface TextAnswerInputProps {
  question: Question;
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
}

export function TextAnswerInput({ question, value, onChange, onSubmit, disabled = false, placeholder, className = '' }: TextAnswerInputProps) {
  const isCode = question.type === 'code';
  const taRef = useRef<HTMLTextAreaElement>(null);
  const pendingSelection = useRef<number | null>(null);

  useEffect(() => {
    if (pendingSelection.current !== null && taRef.current) {
      const pos = pendingSelection.current;
      pendingSelection.current = null;
      taRef.current.setSelectionRange(pos, pos);
    }
  }, [value]);

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Tab' && isCode && !e.shiftKey) {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = value.slice(0, start) + '    ' + value.slice(end);
      pendingSelection.current = start + 4;
      onChange(next);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && onSubmit) {
      e.preventDefault();
      onSubmit();
    }
  }

  return (
    <div className={`text-answer ${isCode ? 'is-code' : ''} ${className}`}>
      <textarea
        ref={taRef}
        className={isCode ? 'code-editor' : 'text-input short-input'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder || (isCode ? '在这里写出完整代码，可以使用任意等价的实现方式…' : '写下你的答案（关键词 + 完整表述）…')}
        rows={isCode ? 14 : 6}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        disabled={disabled}
        aria-label={isCode ? '代码输入框' : '简答输入框'}
      />
      {onSubmit && !disabled && (
        <div className="text-answer-hint">
          <span>
            {isCode ? 'Tab 缩进 · ' : ''}
            <kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>Enter</kbd> 提交
          </span>
          <span className="char-count">{isCode ? `${value.trim().length} 字符` : `${value.trim().length} 字`}</span>
        </div>
      )}
    </div>
  );
}

// ---------- reference + explanation ----------
export function AnswerReference({
  question,
  showAnswer = true,
  showExplanation = true,
  codeLabel = '参考代码',
}: {
  question: Question;
  showAnswer?: boolean;
  showExplanation?: boolean;
  codeLabel?: string;
}) {
  const answerText = formatReferenceAnswer(question);
  const isCode = question.type === 'code';
  const isShort = question.type === 'short';
  return (
    <div className="answer-reference">
      {showAnswer && (
        <div className="answer-box">
          <div className="answer-box-head">
            <span className="answer-tag">参考答案</span>
            {question.type === 'short' && question.keyPoints && question.keyPoints.length > 0 && (
              <span className="answer-sub">要点：{question.keyPoints.length} 个</span>
            )}
          </div>
          {isCode ? (
            <CodeBlock code={question.program?.fullCode ?? ''} label={codeLabel} language={question.program?.language || 'java'} />
          ) : isShort ? (
            <>
              <RichText text={answerText} className="answer-text" />
              {question.keyPoints && question.keyPoints.length > 0 && (
                <div className="key-points">
                  {question.keyPoints.map((k, i) => (
                    <span key={k + i} className="key-point">
                      {k}
                    </span>
                  ))}
                </div>
              )}
            </>
          ) : question.type === 'fill' ? (
            <div className="fill-answer-list">
              {expectedBlanks(question).map((b, i) => (
                <div key={i} className="fill-answer-row">
                  <span className="fill-answer-index">第 {i + 1} 空</span>
                  <strong>{b.answer}</strong>
                  {b.alternatives && b.alternatives.length > 0 && (
                    <span className="fill-alt">（也可：{b.alternatives.join(' / ')}）</span>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="answer-text answer-plain">
              <strong>{answerText}</strong>
            </div>
          )}
        </div>
      )}
      {showExplanation && question.explanation && (
        <div className="explanation-box">
          <div className="explanation-head">
            <Lightbulb size={16} />
            <span>解析</span>
          </div>
          <RichText text={question.explanation} className="explanation-text" />
        </div>
      )}
    </div>
  );
}
