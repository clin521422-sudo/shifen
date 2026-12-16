import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BookOpen,
  Check,
  CircleAlert,
  ClipboardPaste,
  Copy,
  FileJson,
  FileText,
  LibraryBig,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { useApp } from '../store';
import { useBank } from '../bank';
import { useToast } from '../components/Toast';
import { SUBJECT_IDS, TYPE_LABEL } from '../config';
import { buildBankPrompt, parseBankImport } from '../lib/bankImport';
import type { BankImportResult } from '../lib/bankImport';
import { copyText } from '../lib/clipboard';
import { logger } from '../lib/logger';
import type { BankImportMode, QuestionType } from '../types';

function parseJsonText(input: string): { ok: true; value: unknown } | { ok: false; error: string } {
  let text = input.trim();
  if (!text) return { ok: false, error: '还没有粘贴内容。' };
  const fence = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence) text = fence[1].trim();
  // 容忍 AI 在 JSON 前后加了一两句话：截取最外层 {...} 或 [...]
  if (!text.startsWith('{') && !text.startsWith('[')) {
    const start = Math.min(...[text.indexOf('{'), text.indexOf('[')].filter((i) => i >= 0));
    const lastBrace = text.lastIndexOf('}');
    const lastBracket = text.lastIndexOf(']');
    const end = Math.max(lastBrace, lastBracket);
    if (Number.isFinite(start) && start >= 0 && end > start) text = text.slice(start, end + 1);
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return {
      ok: false,
      error: '不是有效的 JSON。请确认只粘贴了 AI 输出的 JSON（不要带解释文字）；也可以让 AI 重新只输出 JSON。',
    };
  }
}

function typeCounts(result: BankImportResult | null): { type: QuestionType; count: number }[] {
  if (!result || !result.ok) return [];
  const map = new Map<QuestionType, number>();
  for (const q of result.bank.questions) map.set(q.type, (map.get(q.type) ?? 0) + 1);
  return [...map.entries()].map(([type, count]) => ({ type, count }));
}

export function BanksPage() {
  const { state, dispatch } = useApp();
  const { subjects } = useBank();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<BankImportMode>('subject');
  const [targetId, setTargetId] = useState('');
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState<BankImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<{ text: string; subjectId?: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);

  const target = subjects.find((s) => s.id === targetId) ?? subjects[0];

  useEffect(() => {
    if (mode === 'append' && subjects.length && !subjects.some((s) => s.id === targetId)) {
      setTargetId(subjects[0].id);
    }
  }, [mode, subjects, targetId]);

  useEffect(() => {
    setPreview(null);
    setError(null);
  }, [mode, targetId]);

  const prompt = useMemo(
    () =>
      buildBankPrompt({
        mode,
        targetName: target?.name,
        targetChapters: target?.chapters,
      }),
    // 目标章节变化时更新提示词（例如先导入自定义科目，再追加到它）
    [mode, target?.id, target?.name, target?.chapters],
  );

  const builtinSubjects = subjects.filter((s) => SUBJECT_IDS.includes(s.id));
  const customBanks = state.customBanks;
  const counts = useMemo(() => typeCounts(preview), [preview]);

  async function handleCopyPrompt() {
    const ok = await copyText(prompt);
    if (ok) {
      setCopied(true);
      toast('提示词已复制，发给任意 AI 并附上你的资料吧。', 'success');
      logger.info('bank', '已复制题库生成提示词', { mode, target: target?.name, chars: prompt.length });
      window.setTimeout(() => setCopied(false), 2200);
    } else {
      toast('复制失败，请在下方提示词框中长按/手动全选复制。', 'error');
      logger.warn('bank', '复制题库生成提示词失败', { mode });
    }
  }

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setError('文件超过 5 MB。题库 JSON 通常只有几百 KB；请让 AI 精简解析或分批导入。');
      logger.warn('bank', '题库文件过大，已拒绝读取', { file: file.name, bytes: file.size });
      e.target.value = '';
      return;
    }
    try {
      const content = await file.text();
      setText(content);
      setFileName(file.name);
      setPreview(null);
      setError(null);
      setSuccess(null);
      logger.debug('bank', '已读取题库 JSON 文件', { file: file.name, bytes: file.size, mode });
    } catch (err) {
      setError('读取文件失败，请重试或直接把 JSON 粘贴到文本框。');
      logger.error('bank', '读取题库文件失败', { file: file.name, error: err instanceof Error ? err.message : String(err) });
    }
  }

  function handleValidate() {
    setSuccess(null);
    const parsed = parseJsonText(text);
    if (!parsed.ok) {
      setPreview(null);
      setError(parsed.error);
      logger.warn('bank', '题库 JSON 解析失败', { mode, error: parsed.error });
      return;
    }
    const result = parseBankImport(parsed.value, {
      mode,
      target:
        mode === 'append' && target
          ? { id: target.id, name: target.name, shortName: target.shortName, chapters: target.chapters }
          : undefined,
    });
    if (!result.ok) {
      setPreview(null);
      setError(result.error);
      logger.warn('bank', '题库校验未通过', { mode, target: target?.name, error: result.error });
      return;
    }
    setError(null);
    setPreview(result);
    logger.info('bank', '题库校验通过，已生成预览', {
      mode,
      name: result.bank.name,
      target: result.bank.targetSubjectId,
      chapters: result.bank.chapters.length,
      questions: result.bank.questions.length,
      warnings: result.warnings.length,
    });
  }

  function handleImport() {
    if (!preview || !preview.ok) return;
    const bank = preview.bank;
    dispatch({ type: 'ADD_CUSTOM_BANK', bank });
    const targetName = bank.mode === 'append' ? subjects.find((s) => s.id === bank.targetSubjectId)?.name : undefined;
    const message =
      bank.mode === 'append'
        ? `已把 ${bank.questions.length} 道题追加到「${targetName || '目标科目'}」`
        : `已新建科目「${bank.name}」（${bank.questions.length} 题）`;
    const subjectId = bank.mode === 'append' ? bank.targetSubjectId : bank.id;
    setSuccess({ text: message, subjectId });
    setText('');
    setFileName('');
    setPreview(null);
    setError(null);
    if (fileRef.current) fileRef.current.value = '';
    toast(message, 'success');
    logger.info('bank', '题库已导入', {
      bankId: bank.id,
      mode: bank.mode,
      name: bank.name,
      target: bank.targetSubjectId,
      questions: bank.questions.length,
      chapters: bank.chapters.length,
      warnings: preview.warnings.length,
    });
  }

  function handleDelete(bankId: string) {
    const bank = state.customBanks.find((b) => b.id === bankId);
    dispatch({ type: 'DELETE_CUSTOM_BANK', bankId });
    setConfirming(null);
    setSuccess(null);
    setPreview(null);
    if (bank) {
      const n = bank.questions.length;
      toast(
        bank.mode === 'append'
          ? `已移除「${bank.name}」的 ${n} 道题及其学习进度`
          : `已删除科目「${bank.name}」的 ${n} 道题及其学习进度`,
        'success',
      );
      logger.info('bank', '已删除导入题库', {
        bankId: bank.id,
        mode: bank.mode,
        name: bank.name,
        target: bank.targetSubjectId,
        questions: n,
      });
    } else {
      logger.warn('bank', '尝试删除不存在的导入题库', { bankId });
    }
  }

  return (
    <div className="page banks-page">
      <header className="banks-hero">
        <div className="banks-hero-copy">
          <span className="banks-kicker">
            <Sparkles size={14} /> 自定义题库 · 不调用 App 内 AI
          </span>
          <h1>导入你自己的题库</h1>
          <p>
            应用本身不替你调用 AI 生成题目。复制下面的提示词，连同你的复习资料一起发给任意 AI（DeepSeek、ChatGPT、Kimi、通义等），
            让它输出 JSON；再把 JSON 粘贴或导入到这里。你可以新建一个独立科目，也可以把题目追加到现有科目。
          </p>
        </div>
        <div className="banks-hero-tip">
          <ShieldCheck size={18} />
          <span>
            导入只保存在本机，不会上传。答案与解析由你和所用 AI 负责，导入前请先核对。
          </span>
        </div>
      </header>

      <section className="card banks-card">
        <div className="card-head">
          <div>
            <h2 className="section-title">第一步 · 复制提示词</h2>
            <p className="section-sub">提示词已写明字段、题型格式和质量要求；换一个 AI 也能照做。</p>
          </div>
          <button type="button" className="btn btn-primary" onClick={handleCopyPrompt}>
            {copied ? <Check size={16} /> : <Copy size={16} />}
            {copied ? '已复制' : '复制提示词'}
          </button>
        </div>

        <div className="banks-mode-row" role="group" aria-label="导入目标">
          <span className="banks-mode-label">导入到</span>
          <div className="banks-segmented">
            <button
              type="button"
              className={mode === 'subject' ? 'active' : ''}
              aria-pressed={mode === 'subject'}
              onClick={() => setMode('subject')}
            >
              <LibraryBig size={15} /> 新建独立科目
            </button>
            <button
              type="button"
              className={mode === 'append' ? 'active' : ''}
              aria-pressed={mode === 'append'}
              onClick={() => setMode('append')}
            >
              <BookOpen size={15} /> 追加到已有科目
            </button>
          </div>
          {mode === 'append' && (
            <label className="banks-target-select">
              <span>目标科目</span>
              <select value={targetId || target?.id || ''} onChange={(e) => setTargetId(e.target.value)}>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}（{s.questions.length} 题）
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        <div className="bank-prompt-wrap">
          <div className="bank-prompt-bar">
            <span>
              <FileText size={14} /> 发给 AI 的提示词
            </span>
            <span className="bank-prompt-hint">复制后，把资料放在提示词后面一起发送</span>
          </div>
          <pre className="bank-prompt" tabIndex={0} aria-label="发给 AI 的题库生成提示词">
            {prompt}
          </pre>
        </div>
      </section>

      <section className="card banks-card">
        <div className="card-head">
          <div>
            <h2 className="section-title">第二步 · 粘贴 AI 返回的 JSON</h2>
            <p className="section-sub">可以只粘贴 JSON，也可以直接选择 AI 导出的 .json 文件。导入前会严格校验，不会清空现有数据。</p>
          </div>
        </div>

        <div className="banks-input-grid">
          <div className="banks-file-box">
            <span className="banks-file-icon">
              <FileJson size={22} />
            </span>
            <div>
              <strong>{fileName || '选择 JSON 文件'}</strong>
              <p>支持 .json；文件只在本机读取，最大 5 MB。</p>
            </div>
            <label className="btn btn-soft banks-file-btn">
              <Upload size={15} />
              选择文件
              <input ref={fileRef} type="file" accept=".json,application/json" onChange={handleFile} />
            </label>
          </div>
          <div className="banks-paste-box">
            <label htmlFor="bank-json-text" className="banks-paste-label">
              <ClipboardPaste size={15} /> 或直接粘贴 JSON
            </label>
            <textarea
              id="bank-json-text"
              className="banks-textarea"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setPreview(null);
                setError(null);
                setSuccess(null);
                setFileName('');
              }}
              rows={9}
              spellCheck={false}
              placeholder={'{\n  "name": "数据库原理",\n  "chapters": [...],\n  "questions": [...]\n}'}
            />
          </div>
        </div>

        <div className="banks-actions">
          <button type="button" className="btn btn-soft" onClick={handleValidate} disabled={!text.trim()}>
            <ShieldCheck size={16} />
            校验并预览
          </button>
          {text.trim() && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setText('');
                setFileName('');
                setPreview(null);
                setError(null);
                if (fileRef.current) fileRef.current.value = '';
              }}
            >
              清空
            </button>
          )}
        </div>

        {error && (
          <div className="banks-alert banks-alert-error" role="alert">
            <CircleAlert size={17} />
            <span>{error}</span>
          </div>
        )}

        {preview?.ok && (
          <div className="banks-preview" aria-live="polite">
            <div className="banks-preview-head">
              <div>
                <span className="banks-preview-kicker">校验通过 · 预览</span>
                <h3>{preview.bank.name}</h3>
                <p>
                  {preview.bank.mode === 'append' ? (
                    <>将追加到「{target?.name || preview.bank.targetSubjectId}」</>
                  ) : (
                    <>将新建为独立科目</>
                  )}
                  {' · '}
                  {preview.bank.chapters.length} 个章节 · {preview.bank.questions.length} 道题
                </p>
              </div>
              <div className="banks-type-chips">
                {counts.map((c) => (
                  <span key={c.type} className="banks-type-chip">
                    {TYPE_LABEL[c.type]} {c.count}
                  </span>
                ))}
              </div>
            </div>
            {preview.warnings.length > 0 && (
              <div className="banks-alert banks-alert-warn">
                <CircleAlert size={17} />
                <div>
                  <strong>{preview.warnings.length} 条提醒（不影响导入，建议检查）</strong>
                  <ul>
                    {preview.warnings.slice(0, 8).map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                    {preview.warnings.length > 8 && <li>……另有 {preview.warnings.length - 8} 条</li>}
                  </ul>
                </div>
              </div>
            )}
            <div className="banks-preview-questions">
              <span>题目预览</span>
              <ol>
                {preview.bank.questions.slice(0, 3).map((q) => (
                  <li key={q.id}>
                    <span className="banks-preview-type">{TYPE_LABEL[q.type]}</span>
                    {q.stem.length > 110 ? `${q.stem.slice(0, 110)}…` : q.stem}
                  </li>
                ))}
              </ol>
            </div>
            <div className="banks-preview-foot">
              <span>导入后仍可删除；建议保留原始 AI 输出，方便以后校对。</span>
              <button type="button" className="btn btn-primary btn-lg" onClick={handleImport}>
                <Check size={17} />
                {preview.bank.mode === 'append' ? '确认追加' : '确认导入'}
              </button>
            </div>
          </div>
        )}

        {success && (
          <div className="banks-alert banks-alert-ok" role="status">
            <Check size={17} />
            <span>{success.text}。</span>
            {success.subjectId && (
              <Link to={`/study?subject=${encodeURIComponent(success.subjectId)}`} className="text-link">
                去背记这个科目
              </Link>
            )}
          </div>
        )}
      </section>

      <section className="banks-manage">
        <div className="banks-manage-col">
          <div className="card-head">
            <div>
              <h2 className="section-title">现有科目</h2>
              <p className="section-sub">内置题库随应用提供，不可删除；自定义科目可随时移除。</p>
            </div>
          </div>
          <div className="cards-stack">
            {builtinSubjects.map((s) => (
              <article key={s.id} className="bank-item">
                <span className="bank-item-icon">
                  <BookOpen size={18} />
                </span>
                <div className="bank-item-main">
                  <div className="bank-item-title">
                    <h3>{s.name}</h3>
                    <span className="bank-item-tag">内置</span>
                  </div>
                  <p>
                    {s.chapters.length} 章 · {s.questions.length} 题
                    {s.sourceNote ? ` · ${s.sourceNote.slice(0, 42)}${s.sourceNote.length > 42 ? '…' : ''}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setMode('append');
                    setTargetId(s.id);
                    document.querySelector('.banks-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                >
                  追加题目
                </button>
              </article>
            ))}
          </div>
        </div>

        <div className="banks-manage-col">
          <div className="card-head">
            <div>
              <h2 className="section-title">我的导入题库</h2>
              <p className="section-sub">
                {customBanks.length ? `共 ${customBanks.length} 个导入包` : '还没有导入记录；导入后会在这里管理。'}
              </p>
            </div>
          </div>
          <div className="cards-stack">
            {customBanks.length === 0 && (
              <div className="bank-empty">
                <LibraryBig size={22} />
                <p>导入后的题库会出现在这里，也会同步写入设置里的备份导出。</p>
              </div>
            )}
            {customBanks.map((bank) => {
              const targetName = bank.targetSubjectId
                ? subjects.find((s) => s.id === bank.targetSubjectId)?.name || bank.targetSubjectId
                : '';
              const missingTarget = bank.mode === 'append' && !subjects.some((s) => s.id === bank.targetSubjectId);
              return (
                <article key={bank.id} className="bank-item bank-item-custom">
                  <span className="bank-item-icon">
                    {bank.mode === 'append' ? <ClipboardPaste size={18} /> : <LibraryBig size={18} />}
                  </span>
                  <div className="bank-item-main">
                    <div className="bank-item-title">
                      <h3>{bank.name}</h3>
                      <span className={`bank-item-tag ${bank.mode === 'append' ? 'append' : 'custom'}`}>
                        {bank.mode === 'append' ? '追加' : '自定义科目'}
                      </span>
                    </div>
                    <p>
                      {bank.mode === 'append' ? `→ ${targetName} · ` : ''}
                      {bank.questions.length} 题 · {bank.chapters.length} 章
                      {missingTarget ? ' · 目标科目已不存在，题目不会显示' : ''}
                    </p>
                  </div>
                  {confirming === bank.id ? (
                    <div className="bank-confirm">
                      <span>删除该题库和它的进度/错题？</span>
                      <button type="button" className="btn btn-danger btn-sm" onClick={() => handleDelete(bank.id)}>
                        确认删除
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirming(null)}>
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="icon-btn bank-delete"
                      aria-label={`删除题库${bank.name}`}
                      title="删除题库"
                      onClick={() => setConfirming(bank.id)}
                    >
                      <Trash2 size={17} />
                    </button>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      </section>

      <p className="banks-footnote">
        <CircleAlert size={14} />
        导入的题库只保存在本机浏览器 / App 的 localStorage 中；卸载 App、清除站点数据或换设备前，请到「设置 → 学习数据」导出备份（备份会包含自定义题库）。
      </p>
    </div>
  );
}
