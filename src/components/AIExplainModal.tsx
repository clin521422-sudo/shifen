import React, { useEffect, useRef, useState } from 'react';
import { LoaderCircle, MessageCircle, RefreshCw, Send, Sparkles, WandSparkles } from 'lucide-react';
import type { Question } from '../types';
import { useApp } from '../store';
import { useUI } from '../ui';
import { AIError, followUpWithAI, explainWithAI, isAIConfigured, type AIFollowUpTurn } from '../lib/ai';
import { Modal } from './Modal';
import { QuestionStem } from './QuestionParts';
import { QuestionMeta } from './QuestionMeta';
import { useToast } from './Toast';

const cache = new Map<string, string>();
// 追问记录按题目+模型缓存：关掉弹窗再打开，仍能接着刚才的问题继续问。
const followUpCache = new Map<string, AIFollowUpTurn[]>();

interface Props {
  question: Question | null;
  onClose: () => void;
}

export function AIExplainModal({ question, onClose }: Props) {
  const { state } = useApp();
  const settings = state.settings;
  const configured = isAIConfigured(settings);
  const { openSettings } = useUI();
  const { toast } = useToast();
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const requestRef = useRef(0);

  const [followUps, setFollowUps] = useState<AIFollowUpTurn[]>([]);
  const [followUpInput, setFollowUpInput] = useState('');
  const [followUpOpen, setFollowUpOpen] = useState(false);
  const [followUpLoading, setFollowUpLoading] = useState(false);
  const [followUpError, setFollowUpError] = useState<string | null>(null);
  const followUpReqRef = useRef(0);
  const followUpInputRef = useRef<HTMLTextAreaElement>(null);
  const followUpEndRef = useRef<HTMLDivElement>(null);

  const cacheKey = question ? `${question.id}|${settings.model}|${settings.baseUrl}` : '';

  useEffect(() => {
    if (!question) return;
    setError(null);
    setContent('');
    if (!configured) {
      setLoading(false);
      return;
    }
    const cached = cache.get(cacheKey);
    if (cached) {
      setContent(cached);
      setLoading(false);
      return;
    }
    const reqId = ++requestRef.current;
    setLoading(true);
    explainWithAI(question, settings)
      .then((text) => {
        if (reqId !== requestRef.current) return;
        cache.set(cacheKey, text);
        setContent(text);
      })
      .catch((e) => {
        if (reqId !== requestRef.current) return;
        const msg = e instanceof AIError ? e.message : e instanceof Error ? e.message : 'AI 讲解失败，请稍后重试。';
        setError(msg);
      })
      .finally(() => {
        if (reqId === requestRef.current) setLoading(false);
      });
    // 只在题目或设置变化时触发；nonce 用于重试
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [question?.id, configured, cacheKey, nonce]);

  // 换题/换模型/关闭弹窗时重置追问状态；重新打开同一题时恢复缓存中的追问。
  useEffect(() => {
    followUpReqRef.current += 1;
    setFollowUps(cacheKey ? followUpCache.get(cacheKey) ?? [] : []);
    setFollowUpInput('');
    setFollowUpOpen(false);
    setFollowUpLoading(false);
    setFollowUpError(null);
  }, [question?.id, cacheKey]);

  useEffect(() => {
    if (!followUpOpen) return;
    const timer = window.setTimeout(() => followUpInputRef.current?.focus(), 40);
    return () => window.clearTimeout(timer);
  }, [followUpOpen]);

  useEffect(() => {
    if (followUpOpen && (followUps.length > 0 || followUpLoading)) {
      followUpEndRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [followUps.length, followUpLoading, followUpOpen]);

  function handleRetry() {
    cache.delete(cacheKey);
    followUpCache.delete(cacheKey);
    followUpReqRef.current += 1;
    setFollowUps([]);
    setFollowUpInput('');
    setFollowUpError(null);
    setFollowUpLoading(false);
    setFollowUpOpen(false);
    setNonce((n) => n + 1);
  }

  function openFollowUp() {
    setFollowUpOpen(true);
    window.setTimeout(() => followUpInputRef.current?.focus(), 40);
  }

  async function sendFollowUp() {
    const asked = followUpInput.trim();
    if (!asked || followUpLoading || !question || !content) return;
    const reqId = ++followUpReqRef.current;
    setFollowUpLoading(true);
    setFollowUpError(null);
    setFollowUpInput('');
    try {
      const answer = await followUpWithAI(question, settings, content, followUps, asked);
      if (reqId !== followUpReqRef.current) return;
      const next = [...followUps, { question: asked, answer }];
      followUpCache.set(cacheKey, next);
      setFollowUps(next);
    } catch (e) {
      if (reqId !== followUpReqRef.current) return;
      const msg = e instanceof AIError ? e.message : e instanceof Error ? e.message : 'AI 回答失败，请稍后重试。';
      setFollowUpError(msg);
      // 失败时把用户的问题放回输入框，方便直接重试或修改。
      setFollowUpInput(asked);
    } finally {
      if (reqId === followUpReqRef.current) {
        setFollowUpLoading(false);
        window.setTimeout(() => followUpInputRef.current?.focus(), 40);
      }
    }
  }

  function onFollowUpKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void sendFollowUp();
    }
  }

  function openConfig() {
    onClose();
    window.setTimeout(() => openSettings(), 80);
  }

  return (
    <Modal
      open={!!question}
      onClose={onClose}
      size="lg"
      eyebrow="AI 助教"
      title={
        <span className="ai-modal-title">
          <span className="ai-title-icon">
            <Sparkles size={18} />
          </span>
          这道题，换个方式讲给你听
        </span>
      }
      footer={
        <div className="ai-explain-footer">
          <span className="ai-disclaimer">AI 生成内容仅供参考，请以教材与参考答案为准。</span>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            关闭
          </button>
        </div>
      }
    >
      {question && (
        <div className="ai-explain">
          <div className="ai-explain-question">
            <QuestionMeta question={question} showSource />
            <QuestionStem question={question} />
          </div>
          <div className="ai-explain-divider">
            <span>
              <WandSparkles size={15} />
              AI 讲解
            </span>
          </div>
          {!configured ? (
            <div className="ai-empty">
              <div className="ai-empty-icon">
                <Sparkles size={26} />
              </div>
              <h3>还没有配置 AI 助教</h3>
              <p>填入任意 OpenAI 兼容接口的 API Key，就可以让 AI 讲题、判程序题和简答题。Key 只保存在本机浏览器里。</p>
              <button type="button" className="btn btn-primary" onClick={openConfig}>
                去配置 AI 助教
              </button>
            </div>
          ) : loading ? (
            <div className="ai-loading">
              <LoaderCircle size={22} className="spin" />
              <div>
                <strong>正在认真读题…</strong>
                <p>通常需要 3–10 秒，请稍候。</p>
              </div>
            </div>
          ) : error ? (
            <div className="ai-error">
              <strong>讲解没有成功生成</strong>
              <p>{error}</p>
              <div className="ai-error-actions">
                <button type="button" className="btn btn-ghost" onClick={handleRetry}>
                  <RefreshCw size={15} />
                  重试
                </button>
                <button type="button" className="btn btn-ghost" onClick={openConfig}>
                  检查 AI 配置
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="ai-answer-text">{content}</div>
              <div className="ai-answer-actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={handleRetry} title="重新生成会清空这道题已有的追问">
                  <RefreshCw size={14} />
                  重新生成
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(content);
                      toast('讲解已复制');
                    } catch {
                      toast('复制失败，请手动选择文本', 'error');
                    }
                  }}
                >
                  复制讲解
                </button>
                <button
                  type="button"
                  className="btn btn-soft btn-sm"
                  aria-expanded={followUpOpen}
                  aria-controls="ai-followup-panel"
                  onClick={openFollowUp}
                >
                  <MessageCircle size={14} />
                  继续问
                </button>
              </div>

              {followUpOpen && (
                <section className="ai-followup" id="ai-followup-panel" aria-label="继续问">
                  <div className="ai-followup-head">
                    <span className="ai-followup-title">
                      <MessageCircle size={15} />
                      就这道题继续问
                    </span>
                    <button type="button" className="ai-followup-collapse" onClick={() => setFollowUpOpen(false)}>
                      收起
                    </button>
                  </div>

                  {followUps.length > 0 && (
                    <div className="ai-followup-list">
                      {followUps.map((turn, index) => (
                        <div className="ai-followup-turn" key={`${index}-${turn.question}`}>
                          <div className="ai-followup-q">
                            <span className="ai-followup-tag">你问</span>
                            <p>{turn.question}</p>
                          </div>
                          <div className="ai-followup-a">
                            <span className="ai-followup-tag ai-followup-tag-ai">AI 答</span>
                            <div className="ai-followup-answer">{turn.answer}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {followUpLoading && (
                    <div className="ai-followup-loading">
                      <LoaderCircle size={16} className="spin" />
                      <span>AI 正在想怎么回答…</span>
                    </div>
                  )}

                  {followUpError && (
                    <div className="ai-followup-error" role="alert">
                      {followUpError}
                    </div>
                  )}

                  <div className="ai-followup-compose">
                    <textarea
                      ref={followUpInputRef}
                      className="ai-followup-input"
                      value={followUpInput}
                      onChange={(e) => setFollowUpInput(e.target.value)}
                      onKeyDown={onFollowUpKeyDown}
                      placeholder="继续问：这道题里还有哪一步没弄懂？"
                      rows={2}
                      maxLength={1200}
                      disabled={followUpLoading}
                      aria-label="继续问的内容"
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => void sendFollowUp()}
                      disabled={followUpLoading || !followUpInput.trim()}
                      aria-label="发送追问"
                    >
                      {followUpLoading ? <LoaderCircle size={14} className="spin" /> : <Send size={14} />}
                      发送
                    </button>
                  </div>
                  <div className="ai-followup-hint">按 Enter 发送，Shift + Enter 换行；追问会带着原题和上一轮讲解一起发给 AI。</div>
                  <div ref={followUpEndRef} />
                </section>
              )}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
