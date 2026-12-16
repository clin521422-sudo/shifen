import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  BookOpen,
  Check,
  CircleAlert,
  Copy,
  Crown,
  DoorOpen,
  Hash,
  ListChecks,
  LoaderCircle,
  LogIn,
  Medal,
  Play,
  RotateCcw,
  Swords,
  Timer,
  Trophy,
  Users,
  Wifi,
} from 'lucide-react';
import { useBank } from '../bank';
import { useToast } from '../components/Toast';
import { TYPE_LABEL } from '../config';
import { copyText } from '../lib/clipboard';
import { LanHttpServer } from '../lib/lanHttpServer';
import type { LanRequestEvent } from '../lib/lanHttpServer';
import {
  PK_COUNT_OPTIONS,
  PK_PLAYER_LIMIT,
  PK_SECONDS_OPTIONS,
  PK_SUBJECT_ALL,
  PkRoom,
  selectPkQuestions,
} from '../lib/pkEngine';
import type {
  PkAnswerFeedback,
  PkAnswerResult,
  PkPlayerPublic,
  PkQuestionFull,
  PkQuestionPublic,
  PkResultRow,
  PkSnapshot,
} from '../lib/pkEngine';
import type { Subject } from '../types';
import { PkClient, normalizeHostAddress } from '../lib/pkNet';
import { createPkRequestHandler } from '../lib/pkServer';
import { logger } from '../lib/logger';

function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

function answerText(q: PkQuestionPublic, keys: string[]): string {
  if (q.type === 'judge') return keys.join(' / ');
  return keys
    .map((key) => {
      const opt = q.options?.find((o) => o.key === key);
      return opt ? `${opt.key}. ${opt.text}` : key;
    })
    .join('；');
}

/** 同屏双人：不经过网络，两个玩家在同一台设备上先后各答一遍同一套题。 */
export type PkLocalLayout = 'turn' | 'face';

export interface PkLocalConfig {
  p1: string;
  p2: string;
  subjectId: string;
  count: number;
  seconds: number;
  layout: PkLocalLayout;
}

interface PkLocalAnswer {
  choice: string[];
  correct: boolean;
}

interface PkLocalAnswers {
  p1: Record<string, PkLocalAnswer>;
  p2: Record<string, PkLocalAnswer>;
}

type PkLocalPhase = 'answer' | 'handoff' | 'result';

function localChoice(q: PkQuestionFull, raw: string[]): string[] {
  let choice = [...new Set(raw.map((x) => String(x).trim()).filter(Boolean))];
  if (q.type === 'judge') {
    choice = choice.map((c) => (['正确', '对', 'true', '√'].includes(c) ? '正确' : ['错误', '错', 'false', '×'].includes(c) ? '错误' : c));
  }
  return choice;
}

function isLocalCorrect(q: PkQuestionFull, raw: string[]): boolean {
  const choice = localChoice(q, raw);
  const correct = new Set(q.answer);
  return choice.length === correct.size && choice.every((c) => correct.has(c));
}

function makeLocalRound(subjects: Subject[], config: PkLocalConfig): { questions: PkQuestionFull[]; subjectName: string } {
  const picked = selectPkQuestions(subjects, config.subjectId, config.count);
  return { questions: picked.questions, subjectName: picked.subjectName };
}

function useRemainingMs(snapshot: PkSnapshot): number {
  const [now, setNow] = useState(Date.now());
  const clock = useRef({ serverNow: snapshot.room.serverNow, at: Date.now() });
  useEffect(() => {
    clock.current = { serverNow: snapshot.room.serverNow, at: Date.now() };
  }, [snapshot.room.serverNow]);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, []);
  if (!snapshot.room.deadline) return 0;
  const estimated = clock.current.serverNow + (now - clock.current.at);
  return Math.max(0, snapshot.room.deadline - estimated);
}

function PkLeaderboard({ players, meId }: { players: PkPlayerPublic[]; meId: string | null }) {
  const sorted = [...players].sort((a, b) => {
    if (b.correct !== a.correct) return b.correct - a.correct;
    if (b.answered !== a.answered) return b.answered - a.answered;
    return Number(b.isHost) - Number(a.isHost);
  });
  return (
    <div className="pk-board">
      <div className="pk-board-head">
        <span>
          <Trophy size={15} /> 实时排名
        </span>
        <span>{players.length}/{PK_PLAYER_LIMIT} 人</span>
      </div>
      <ol className="pk-board-list">
        {sorted.map((p, i) => (
          <li key={p.id} className={p.id === meId ? 'me' : ''}>
            <span className={`pk-rank rank-${i + 1}`}>{i + 1}</span>
            <span className="pk-board-name">
              {p.isHost && <Crown size={13} aria-label="房主" />}
              {p.name}
              {p.id === meId && <em>我</em>}
              {p.finished && <span className="pk-finished-tag">已完成</span>}
            </span>
            <span className="pk-board-score">
              <strong>{p.correct}</strong>
              <small>答对 · 已答 {p.answered}</small>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** 同屏双人：一台设备上两位玩家先后答题，不经过网络。 */
function PkLocalSide({
  config,
  answers,
  current,
  phase,
  total,
}: {
  config: PkLocalConfig;
  answers: PkLocalAnswers;
  current: 0 | 1;
  phase: PkLocalPhase;
  total: number;
}) {
  return (
    <div className="pk-board">
      <div className="pk-board-head">
        <span>
          <Users size={15} /> 同屏双人
        </span>
        <span>{total} 题</span>
      </div>
      <ol className="pk-board-list">
        {([0, 1] as const).map((i) => {
          const key = i === 0 ? 'p1' : 'p2';
          const answered = Object.keys(answers[key]).length;
          const active = phase === 'answer' && current === i;
          return (
            <li key={key} className={active ? 'me' : ''}>
              <span className={`pk-rank rank-${i + 1}`}>{i + 1}</span>
              <span className="pk-board-name">
                {config[key]}
                {i === 0 && <span className="pk-host-tag">先手</span>}
                {active && <span className="pk-finished-tag">答题中</span>}
                {phase === 'handoff' && i === 0 && <span className="pk-finished-tag">已完成</span>}
                {phase === 'handoff' && i === 1 && <span className="pk-finished-tag">等待中</span>}
              </span>
              <span className="pk-board-score">
                <strong>{answered}</strong>
                <small>已答 {answered}/{total}</small>
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** 入口页的“同屏双人”卡片：不用网络，网页版/安卓 App 都能用。 */
function PkLocalEntryCard({
  subjects,
  onStart,
}: {
  subjects: { id: string; name: string; questions: unknown[] }[];
  onStart: (config: PkLocalConfig) => void;
}) {
  const [p1, setP1] = useState('玩家1');
  const [p2, setP2] = useState('玩家2');
  const [subjectId, setSubjectId] = useState(PK_SUBJECT_ALL);
  const [count, setCount] = useState<number>(10);
  const [seconds, setSeconds] = useState<number>(20);
  const [layout, setLayout] = useState<PkLocalLayout>('face');
  const [error, setError] = useState<string | null>(null);

  const chosenSubjects = useMemo(
    () => (subjectId === PK_SUBJECT_ALL ? subjects : subjects.filter((s) => s.id === subjectId)),
    [subjects, subjectId],
  );
  const available = useMemo(
    () =>
      chosenSubjects.reduce(
        (n, s) => n + (s.questions as { type?: string }[]).filter((q) => ['single', 'multiple', 'judge'].includes(q.type || '')).length,
        0,
      ),
    [chosenSubjects],
  );
  const actualCount = Math.min(count, available);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!p1.trim() || !p2.trim()) {
      setError('请先填写两位玩家的昵称。');
      return;
    }
    if (p1.trim() === p2.trim()) {
      setError('两位玩家请用不同昵称，方便区分谁是谁。');
      return;
    }
    if (available === 0) {
      setError('当前范围没有可用的单选/多选/判断题，换个科目或先导入题库。');
      return;
    }
    onStart({ p1: p1.trim(), p2: p2.trim(), subjectId, count, seconds, layout });
  }

  return (
    <section className="card pk-entry-card pk-local-card" id="pk-local">
      <div className="pk-entry-head">
        <span className="pk-entry-icon local">
          <Users size={20} />
        </span>
        <div>
          <h2>同屏双人 · 不用联网</h2>
          <p>
            两个人用一台设备：可以上下对坐、同时各答一套题（面对面），也可以轮流答。先不公布单题对错，两人都答完一起揭晓排名。
            适合热点连不上、没有 Wi‑Fi，或者只想面对面玩一局。
          </p>
        </div>
      </div>
      <form className="pk-entry-form" onSubmit={submit}>
        <div className="pk-local-modes" role="group" aria-label="同屏玩法">
          <button
            type="button"
            className={`pk-local-mode-btn ${layout === 'face' ? 'active' : ''}`}
            aria-pressed={layout === 'face'}
            onClick={() => setLayout('face')}
          >
            面对面 · 上下对坐
          </button>
          <button
            type="button"
            className={`pk-local-mode-btn ${layout === 'turn' ? 'active' : ''}`}
            aria-pressed={layout === 'turn'}
            onClick={() => setLayout('turn')}
          >
            轮流答题
          </button>
        </div>
        <p className="pk-local-mode-hint">
          {layout === 'face'
            ? '把设备平放在两人中间：下半屏朝玩家 1，上半屏倒过来朝玩家 2；两边同时各答各的，先答完的一边等对方。'
            : '先手答完整套题后把设备交给后手，两人各限时一次。'}
        </p>
        <div className="pk-entry-row">
          <label>
            <span>玩家 1 昵称</span>
            <input type="text" value={p1} maxLength={12} onChange={(e) => setP1(e.target.value)} placeholder="1–12 个字" />
          </label>
          <label>
            <span>玩家 2 昵称</span>
            <input type="text" value={p2} maxLength={12} onChange={(e) => setP2(e.target.value)} placeholder="1–12 个字" />
          </label>
        </div>
        <label>
          <span>题库范围</span>
          <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
            <option value={PK_SUBJECT_ALL}>全部科目（混合出题）</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}（{s.questions.length} 题）
              </option>
            ))}
          </select>
        </label>
        <div className="pk-entry-row">
          <label>
            <span>题量</span>
            <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
              {PK_COUNT_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {n} 题
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>每题时间</span>
            <select value={seconds} onChange={(e) => setSeconds(Number(e.target.value))}>
              {PK_SECONDS_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {n} 秒
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="pk-available-note">
          <Hash size={14} />
          <span>
            当前范围有 <strong>{available}</strong> 道客观题；两人各答 <strong>{actualCount}</strong> 题，每人限时{' '}
            <strong>{actualCount * seconds}</strong> 秒。答对多者胜，同分比用时。
            {available === 0 ? ' 请换个科目或先导入题库。' : count > available ? ' 题量超过可用题数，按可用题数开局。' : ''}
          </span>
        </div>
        {error && (
          <div className="pk-alert pk-alert-error" role="alert">
            <CircleAlert size={16} />
            <span>{error}</span>
          </div>
        )}
        <button type="submit" className="btn btn-primary btn-lg pk-entry-btn" disabled={available === 0}>
          <Play size={17} />
          {layout === 'face' ? '开始面对面' : '开始轮流答题'}
        </button>
      </form>
    </section>
  );
}

/** 同屏双人/面对面的共用结算视图。 */
function PkLocalResultView({
  config,
  questions,
  answers,
  durations,
  total,
  totalMs,
  subjectName,
  kicker,
  title,
  exitLabel,
  firstTag,
  onRematch,
  onExit,
  error,
}: {
  config: PkLocalConfig;
  questions: PkQuestionFull[];
  answers: PkLocalAnswers;
  durations: { p1: number | null; p2: number | null };
  total: number;
  totalMs: number;
  subjectName: string;
  kicker: string;
  title: string;
  exitLabel: string;
  firstTag: string;
  onRematch: () => void;
  onExit: () => void;
  error: string | null;
}) {
  const rows = ([0, 1] as const)
    .map((i) => {
      const key = i === 0 ? 'p1' : 'p2';
      const list = Object.values(answers[key]);
      return {
        key,
        name: config[key],
        correct: list.filter((a) => a.correct).length,
        answered: list.length,
        finished: list.length === total,
        durationMs: durations[key] ?? totalMs,
      };
    })
    .sort((a, b) => {
      if (b.correct !== a.correct) return b.correct - a.correct;
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      if (a.durationMs !== b.durationMs) return a.durationMs - b.durationMs;
      return a.key === 'p1' ? -1 : 1;
    });
  const tie = rows[0].correct === rows[1].correct && rows[0].finished === rows[1].finished && rows[0].durationMs === rows[1].durationMs;
  const winner = rows[0];
  return (
    <div className="page pk-page">
      <header className="pk-room-head">
        <div>
          <span className="pk-kicker">
            <Trophy size={14} /> {kicker}
          </span>
          <h1>
            {subjectName} · {title}
          </h1>
          <p>{tie ? '平局' : `冠军：${winner.name}（答对 ${winner.correct}/${total}）`} · 两人各答一遍同一套题</p>
        </div>
        <div className="pk-lobby-actions">
          <button type="button" className="btn btn-ghost" onClick={onExit}>
            <DoorOpen size={16} /> {exitLabel}
          </button>
        </div>
      </header>
      {error && (
        <div className="pk-alert pk-alert-error" role="alert">
          <CircleAlert size={17} /> {error}
        </div>
      )}
      <div className="pk-result-grid">
        <section className="card pk-ranking-card">
          <div className="card-head">
            <div>
              <h2 className="section-title">
                <Trophy size={18} /> 本局排名
              </h2>
              <p className="section-sub">答对优先、用时短者优先；同分同用时按先手顺序。</p>
            </div>
          </div>
          <ol className="pk-ranking-list">
            {rows.map((row, i) => (
              <li key={row.key} className={`rank-${i + 1}`}>
                <span className="pk-rank">{i + 1}</span>
                <span className="pk-ranking-name">
                  {i === 0 && <Crown size={15} />}
                  {i === 1 && <Medal size={14} />}
                  {row.name}
                  {row.key === 'p1' && <span className="pk-host-tag">{firstTag}</span>}
                </span>
                <span className="pk-ranking-score">
                  <strong>{row.correct}</strong>
                  <small>/ {total} 答对</small>
                </span>
                <span className="pk-ranking-time">{row.finished ? formatDuration(row.durationMs) : '未答完'}</span>
              </li>
            ))}
          </ol>
          <div className="pk-result-actions">
            <button type="button" className="btn btn-primary btn-lg" onClick={onRematch}>
              <RotateCcw size={17} /> 再来一局
            </button>
            <button type="button" className="btn btn-ghost btn-lg" onClick={onExit}>
              返回 PK 大厅
            </button>
            <span className="pk-actions-hint">换一套题，玩家不变。</span>
          </div>
        </section>
        <section className="card pk-answer-key">
          <details>
            <summary>
              <BookOpen size={16} /> 查看本局答案与解析（{total} 题）
            </summary>
            <div className="pk-answer-list">
              {questions.map((item, i) => {
                const a1 = answers.p1[item.id];
                const a2 = answers.p2[item.id];
                return (
                  <div key={item.id} className="pk-answer-item">
                    <div className="pk-answer-title">
                      <span>{i + 1}</span>
                      <strong>{item.stem}</strong>
                    </div>
                    <p className="pk-answer-correct">正确答案：{answerText(item, item.answer)}</p>
                    <p className="pk-answer-explain">
                      {config.p1}：{a1 ? `${answerText(item, a1.choice)}（${a1.correct ? '对' : '错'}）` : '未作答'} · {config.p2}：
                      {a2 ? `${answerText(item, a2.choice)}（${a2.correct ? '对' : '错'}）` : '未作答'}
                    </p>
                    {item.explanation && <p className="pk-answer-explain">{item.explanation}</p>}
                  </div>
                );
              })}
            </div>
          </details>
          <div className="pk-answer-key-foot">
            <ShieldHint />
            <span>同屏对战只用于当场娱乐/复盘，不写入错题本、学习统计或考试记录。</span>
          </div>
        </section>
      </div>
    </div>
  );
}

/** 同屏双人进行页：先手答完 → 交接 → 后手答完 → 一起看排名。 */
function PkLocalGame({ config, subjects, onExit }: { config: PkLocalConfig; subjects: Subject[]; onExit: () => void }) {
  const [round, setRound] = useState(() => makeLocalRound(subjects, config));
  const questions = round.questions;
  const total = questions.length;
  const totalMs = total * config.seconds * 1000;
  const [phase, setPhase] = useState<PkLocalPhase>('answer');
  const [current, setCurrent] = useState<0 | 1>(0);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<PkLocalAnswers>({ p1: {}, p2: {} });
  const [durations, setDurations] = useState<{ p1: number | null; p2: number | null }>({ p1: null, p2: null });
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [turn, setTurn] = useState(() => {
    const t = Date.now();
    return { startedAt: t, deadline: t + totalMs };
  });

  const currentKey = current === 0 ? 'p1' : 'p2';
  const currentName = config[currentKey];
  const remainingMs = Math.max(0, turn.deadline - now);
  const answeredCurrent = Object.keys(answers[currentKey]).length;
  const q = phase === 'answer' ? questions[index] : null;

  useEffect(() => {
    if (phase !== 'answer') return;
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(t);
  }, [phase]);

  useEffect(() => {
    if (phase === 'answer' && now >= turn.deadline) {
      finishTurn(true);
    }
    // finishTurn 只需在当前回合/时间变化时检查；由 phase 守卫避免重复结算。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now, phase, turn.deadline]);

  // 同屏模式不换路由；进入答题/交接/结算时把滚动位置拉回顶部（手机上尤其需要）。
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [phase, current]);

  function finishTurn(timedOut = false, answeredCount?: number) {
    if (phase !== 'answer') return;
    const key = current === 0 ? 'p1' : 'p2';
    const elapsed = Math.max(0, Math.min(totalMs, Date.now() - turn.startedAt));
    setDurations((prev) => ({ ...prev, [key]: elapsed }));
    logger.info('pk', '同屏双人：回合结束', {
      player: currentName,
      timedOut,
      answered: answeredCount ?? Object.keys(answers[key]).length,
      total,
      elapsedMs: elapsed,
    });
    setSelected([]);
    setError(null);
    setPhase(current === 0 ? 'handoff' : 'result');
  }

  function submitAnswer() {
    if (!q || phase !== 'answer' || !selected.length) return;
    const key = currentKey;
    const answer: PkLocalAnswer = { choice: [...selected], correct: isLocalCorrect(q, selected) };
    const isLast = index + 1 >= total;
    setAnswers((prev) => ({ ...prev, [key]: { ...prev[key], [q.id]: answer } }));
    setError(null);
    if (isLast) {
      finishTurn(false, total);
    } else {
      setSelected([]);
      setIndex(index + 1);
    }
  }

  function startSecond() {
    const t = Date.now();
    setCurrent(1);
    setIndex(0);
    setSelected([]);
    setError(null);
    setTurn({ startedAt: t, deadline: t + totalMs });
    setNow(t);
    setPhase('answer');
    logger.info('pk', '同屏双人：轮到后手', { player: config.p2, total });
  }

  function rematch() {
    const next = makeLocalRound(subjects, config);
    if (!next.questions.length) {
      setError('当前没有可用题目，无法再来一局。');
      return;
    }
    const t = Date.now();
    const nextTotalMs = next.questions.length * config.seconds * 1000;
    setRound(next);
    setAnswers({ p1: {}, p2: {} });
    setDurations({ p1: null, p2: null });
    setCurrent(0);
    setIndex(0);
    setSelected([]);
    setError(null);
    setTurn({ startedAt: t, deadline: t + nextTotalMs });
    setNow(t);
    setPhase('answer');
    logger.info('pk', '同屏双人：再来一局', { subject: next.subjectName, questions: next.questions.length });
  }

  function exit() {
    logger.info('pk', '退出同屏双人', { phase });
    onExit();
  }

  if (!total) {
    return (
      <div className="page pk-page">
        <div className="card pk-loading">当前范围没有可用的 PK 题目，请返回换一个科目。</div>
        <div className="pk-result-actions">
          <button type="button" className="btn btn-primary" onClick={exit}>
            返回 PK 大厅
          </button>
        </div>
      </div>
    );
  }

  if (phase === 'handoff') {
    return (
      <div className="page pk-page">
        <header className="pk-room-head">
          <div>
            <span className="pk-kicker">
              <Users size={14} /> 同屏双人 PK
            </span>
            <h1>{round.subjectName} · 同屏双人 PK</h1>
            <p>先手已交卷，把设备交给后手。</p>
          </div>
          <div className="pk-lobby-actions">
            <button type="button" className="btn btn-ghost" onClick={exit}>
              <DoorOpen size={16} /> 退出同屏
            </button>
          </div>
        </header>
        <div className="pk-waiting">
          <div className="pk-waiting-card">
            <span className="pk-waiting-icon">
              <Users size={26} />
            </span>
            <h2>轮到 {config.p2} 了</h2>
            <p>
              {config.p1} 已答完 {Object.keys(answers.p1).length}/{total} 题，用时 {formatDuration(durations.p1 ?? totalMs)}。把设备交给{' '}
              {config.p2}，准备好后点开始；{config.p2} 同样有 {total * config.seconds} 秒。
            </p>
            <div className="pk-local-handoff-actions">
              <button type="button" className="btn btn-primary btn-lg" onClick={startSecond}>
                <Play size={17} /> 开始 {config.p2} 答题
              </button>
            </div>
          </div>
          <PkLocalSide config={config} answers={answers} current={current} phase={phase} total={total} />
        </div>
      </div>
    );
  }

  if (phase === 'result') {
    return (
      <PkLocalResultView
        config={config}
        questions={questions}
        answers={answers}
        durations={durations}
        total={total}
        totalMs={totalMs}
        subjectName={round.subjectName}
        kicker="同屏双人 · 本局结束"
        title="同屏双人 PK"
        exitLabel="退出同屏"
        firstTag="先手"
        onRematch={rematch}
        onExit={exit}
        error={error}
      />
    );
  }

  if (!q) return null;
  const options = q.type === 'judge' ? [{ key: '正确', text: '正确' }, { key: '错误', text: '错误' }] : q.options || [];
  const isMulti = q.type === 'multiple';
  return (
    <div className="page pk-page">
      <header className="pk-room-head">
        <div>
          <span className="pk-kicker">
            <Swords size={14} /> 同屏双人 PK
          </span>
          <h1>{round.subjectName} · 同屏双人 PK</h1>
          <p>
            第 {index + 1} / {total} 题 · 当前答题：{currentName} · 已答 {answeredCurrent} 题
          </p>
        </div>
        <div className="pk-lobby-actions">
          <div className="pk-timer" aria-label="本回合剩余时间">
            <Timer size={17} />
            <strong>{formatDuration(remainingMs)}</strong>
            <span>本回合剩余</span>
          </div>
          <button type="button" className="btn btn-ghost" onClick={exit}>
            <DoorOpen size={16} /> 退出同屏
          </button>
        </div>
      </header>
      <div className="pk-play-grid pk-local-play-grid">
        <section className="card pk-question-card">
          <div className="pk-question-meta">
            <span className="pk-q-index">
              <Hash size={13} /> {index + 1}/{total}
            </span>
            <span className="pk-q-type">{TYPE_LABEL[q.type]}</span>
            <span className="pk-q-subject">{q.subjectName}</span>
            <span className="pk-q-type">当前：{currentName}</span>
          </div>
          <h2 className="pk-question-stem">{q.stem}</h2>
          {q.snippet && <pre className="pk-snippet">{q.snippet}</pre>}
          <div className="pk-options" role={isMulti ? 'group' : 'radiogroup'} aria-label="选项">
            {options.map((opt) => {
              const isSelected = selected.includes(opt.key);
              return (
                <button
                  key={opt.key}
                  type="button"
                  role={isMulti ? 'checkbox' : 'radio'}
                  aria-checked={isSelected}
                  className={`pk-option ${isSelected ? 'selected' : ''}`}
                  onClick={() => {
                    if (isMulti) {
                      setSelected((prev) => (prev.includes(opt.key) ? prev.filter((k) => k !== opt.key) : [...prev, opt.key]));
                    } else {
                      setSelected([opt.key]);
                    }
                  }}
                >
                  <span className="pk-option-key">{opt.key}</span>
                  <span className="pk-option-text">{opt.text}</span>
                </button>
              );
            })}
          </div>
          {isMulti && <p className="pk-multi-hint">多选题：选出所有正确选项后提交。</p>}
          {error && (
            <div className="pk-alert pk-alert-error" role="alert">
              <CircleAlert size={16} />
              <span>{error}</span>
            </div>
          )}
          <div className="pk-question-actions">
            <button type="button" className="btn btn-primary btn-lg" onClick={submitAnswer} disabled={!selected.length}>
              {index + 1 >= total ? (current === 0 ? '提交并交给下一位' : '提交并查看结果') : '提交并下一题'}
              <Play size={16} />
            </button>
            <span className="pk-actions-hint">先不公布对错；两人都答完后再一起揭晓排名。</span>
          </div>
        </section>
        <aside className="pk-play-side">
          <PkLocalSide config={config} answers={answers} current={current} phase={phase} total={total} />
          <div className="pk-side-note">
            <Users size={15} />
            <span>同屏双人：不用网络，一台设备轮流答题；答对多、用时短者胜。</span>
          </div>
        </aside>
      </div>
    </div>
  );
}

/** 面对面双人：一台设备上下对坐，两边同时各答一套题；上半屏整体旋转 180°。 */
function PkFaceToFaceGame({ config, subjects, onExit }: { config: PkLocalConfig; subjects: Subject[]; onExit: () => void }) {
  const [round, setRound] = useState(() => makeLocalRound(subjects, config));
  const questions = round.questions;
  const total = questions.length;
  const totalMs = total * config.seconds * 1000;
  const [phase, setPhase] = useState<'playing' | 'result'>('playing');
  const [indexes, setIndexes] = useState<{ p1: number; p2: number }>({ p1: 0, p2: 0 });
  const [answers, setAnswers] = useState<PkLocalAnswers>({ p1: {}, p2: {} });
  const [selected, setSelected] = useState<{ p1: string[]; p2: string[] }>({ p1: [], p2: [] });
  const [done, setDone] = useState<{ p1: boolean; p2: boolean }>({ p1: false, p2: false });
  const [durations, setDurations] = useState<{ p1: number | null; p2: number | null }>({ p1: null, p2: null });
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [clock, setClock] = useState(() => {
    const t = Date.now();
    return { startedAt: t, deadline: t + totalMs };
  });

  // 面对面时覆盖整个应用窗口；锁住背景滚动，退出/结算时恢复。
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  useEffect(() => {
    if (phase !== 'playing') return;
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(t);
  }, [phase]);

  // 两人都完成即结算。
  useEffect(() => {
    if (phase === 'playing' && done.p1 && done.p2) {
      setPhase('result');
      logger.info('pk', '面对面 PK 结算', { questionCount: total });
    }
  }, [phase, done, total]);

  // 任一方到时间仍未答完：整局结束，未答部分按未作答处理。
  useEffect(() => {
    if (phase !== 'playing' || now < clock.deadline) return;
    setDone({ p1: true, p2: true });
    setDurations((prev) => ({ p1: prev.p1 ?? totalMs, p2: prev.p2 ?? totalMs }));
    setPhase('result');
    logger.info('pk', '面对面 PK 时间到', { questionCount: total });
  }, [now, phase, clock.deadline, totalMs, total]);

  const remainingMs = Math.max(0, clock.deadline - now);

  function toggle(key: 'p1' | 'p2', optKey: string, type: PkQuestionFull['type']) {
    if (phase !== 'playing' || done[key]) return;
    setSelected((prev) => {
      const cur = prev[key];
      const next = type === 'multiple' ? (cur.includes(optKey) ? cur.filter((k) => k !== optKey) : [...cur, optKey]) : [optKey];
      return { ...prev, [key]: next };
    });
  }

  function submit(key: 'p1' | 'p2') {
    if (phase !== 'playing' || done[key]) return;
    const idx = indexes[key];
    const q = questions[idx];
    const sel = selected[key];
    if (!q || !sel.length) return;
    const answer: PkLocalAnswer = { choice: [...sel], correct: isLocalCorrect(q, sel) };
    setAnswers((prev) => ({ ...prev, [key]: { ...prev[key], [q.id]: answer } }));
    setSelected((prev) => ({ ...prev, [key]: [] }));
    const nextIndex = idx + 1;
    if (nextIndex >= total) {
      const elapsed = Math.max(0, Math.min(totalMs, Date.now() - clock.startedAt));
      setDurations((prev) => ({ ...prev, [key]: elapsed }));
      setDone((prev) => ({ ...prev, [key]: true }));
      logger.info('pk', '面对面 PK：玩家完成', { player: config[key], elapsedMs: elapsed });
    } else {
      setIndexes((prev) => ({ ...prev, [key]: nextIndex }));
    }
  }

  function rematch() {
    const next = makeLocalRound(subjects, config);
    if (!next.questions.length) {
      setError('当前没有可用题目，无法再来一局。');
      return;
    }
    const t = Date.now();
    setRound(next);
    setPhase('playing');
    setIndexes({ p1: 0, p2: 0 });
    setAnswers({ p1: {}, p2: {} });
    setSelected({ p1: [], p2: [] });
    setDone({ p1: false, p2: false });
    setDurations({ p1: null, p2: null });
    setClock({ startedAt: t, deadline: t + next.questions.length * config.seconds * 1000 });
    setNow(t);
    setError(null);
    logger.info('pk', '面对面 PK 再来一局', { subject: next.subjectName, questions: next.questions.length });
  }

  function exit() {
    logger.info('pk', '退出面对面 PK', { phase });
    onExit();
  }

  if (!total) {
    return (
      <div className="page pk-page">
        <div className="card pk-loading">当前范围没有可用的 PK 题目，请返回换一个科目。</div>
        <div className="pk-result-actions">
          <button type="button" className="btn btn-primary" onClick={exit}>
            返回 PK 大厅
          </button>
        </div>
      </div>
    );
  }

  if (phase === 'result') {
    return (
      <div className="pk-face-result-overlay">
        <PkLocalResultView
          config={config}
          questions={questions}
          answers={answers}
          durations={durations}
          total={total}
          totalMs={totalMs}
          subjectName={round.subjectName}
          kicker="面对面 · 本局结束"
          title="面对面双人 PK"
          exitLabel="退出面对面"
          firstTag="下方"
          onRematch={rematch}
          onExit={exit}
          error={error}
        />
      </div>
    );
  }

  function renderSide(key: 'p1' | 'p2') {
    const isTop = key === 'p2';
    const name = config[key];
    const idx = indexes[key];
    const q = questions[idx];
    const isDone = done[key];
    const answered = Object.keys(answers[key]).length;
    const other = config[key === 'p1' ? 'p2' : 'p1'];
    const options = q ? (q.type === 'judge' ? [{ key: '正确', text: '正确' }, { key: '错误', text: '错误' }] : q.options || []) : [];
    const isMulti = q?.type === 'multiple';
    return (
      <section key={key} className={`pk-face-side ${isTop ? 'pk-face-top' : 'pk-face-bottom'}`} aria-label={`${name} 的一侧`}>
        <div className="pk-face-inner">
          <header className="pk-face-head">
            <div className="pk-face-head-left">
              <span className="pk-face-kicker">
                <Swords size={13} /> 面对面 PK
              </span>
              <strong className="pk-face-name">{name}</strong>
              <span className="pk-face-meta">
                {isDone ? `已答 ${answered}/${total}` : `第 ${Math.min(idx + 1, total)}/${total} 题 · 已答 ${answered}`}
              </span>
            </div>
            <div className="pk-face-head-right">
              <span className="pk-face-timer">
                <Timer size={15} /> {formatDuration(remainingMs)}
              </span>
              <button type="button" className="pk-face-exit" onClick={exit}>
                退出
              </button>
            </div>
          </header>
          {isDone ? (
            <div className="pk-face-done">
              <span className="pk-face-done-icon">
                <Check size={22} />
              </span>
              <h2>已答完</h2>
              <p>{answered >= total ? `你的部分完成，等 ${other} 答完…` : '时间到，等结算…'}</p>
            </div>
          ) : q ? (
            <div className="pk-face-question">
              <div className="pk-face-qmeta">
                <span className="pk-q-type">{TYPE_LABEL[q.type]}</span>
                <span className="pk-q-subject">{q.subjectName}</span>
                {isMulti && <span className="pk-face-multi">多选</span>}
              </div>
              <h2 className="pk-face-stem">{q.stem}</h2>
              {q.snippet && <pre className="pk-snippet">{q.snippet}</pre>}
              <div className="pk-face-options" role={isMulti ? 'group' : 'radiogroup'} aria-label="选项">
                {options.map((opt) => {
                  const sel = selected[key].includes(opt.key);
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      role={isMulti ? 'checkbox' : 'radio'}
                      aria-checked={sel}
                      className={`pk-face-option ${sel ? 'selected' : ''}`}
                      onClick={() => toggle(key, opt.key, q.type)}
                    >
                      <span className="pk-face-option-key">{opt.key}</span>
                      <span className="pk-face-option-text">{opt.text}</span>
                    </button>
                  );
                })}
              </div>
              {isMulti && <p className="pk-face-hint">多选题：选出所有正确选项后提交。</p>}
              <button
                type="button"
                className="btn btn-primary btn-lg pk-face-submit"
                onClick={() => submit(key)}
                disabled={!selected[key].length}
              >
                {idx + 1 >= total ? '提交，完成我的部分' : '提交并下一题'} <Play size={16} />
              </button>
              <p className="pk-face-hint">先不公布对错，两边都答完一起揭晓；先答完的一边等对方。</p>
            </div>
          ) : null}
        </div>
      </section>
    );
  }

  return (
    <div className="pk-face-overlay" role="dialog" aria-modal="true" aria-label="面对面双人 PK">
      {renderSide('p2')}
      {renderSide('p1')}
    </div>
  );
}

/** 答题阶段：房主和加入者共用；各自设备上独立作答同一套题，答完等待其他人。 */
function PkPlayView({
  snapshot,
  meId,
  onAnswer,
}: {
  snapshot: PkSnapshot;
  meId: string;
  onAnswer: (qid: string, choice: string[]) => Promise<PkAnswerResult>;
}) {
  const questions = snapshot.questions;
  const total = questions.length;
  const myAnswers = snapshot.me?.answers ?? {};
  const initialIndex = useMemo(() => {
    const idx = questions.findIndex((q) => !myAnswers[q.id]);
    return idx === -1 ? questions.length : idx;
  }, []); // 只在进入答题页时确定起点；之后用本地 index 推进
  const [index, setIndex] = useState(initialIndex);
  const [selected, setSelected] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<PkAnswerFeedback | null>(null);
  const [answerError, setAnswerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const remainingMs = useRemainingMs(snapshot);
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSelected([]);
    setFeedback(null);
    setAnswerError(null);
    cardRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [index]);

  const waiting = index >= total;
  const q = waiting ? null : questions[index];
  const answeredCount = Object.keys(myAnswers).length;

  async function submit() {
    if (!q || !selected.length || submitting || feedback) return;
    setSubmitting(true);
    setAnswerError(null);
    const res = await onAnswer(q.id, selected);
    setSubmitting(false);
    if (res.ok) {
      setFeedback(res);
    } else {
      setAnswerError(res.error || '提交失败，请重试。');
    }
  }

  function toggleOption(key: string) {
    if (!q || feedback || submitting) return;
    if (q.type === 'single' || q.type === 'judge') {
      setSelected([key]);
    } else {
      setSelected((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
    }
  }

  function nextQuestion() {
    setIndex((i) => Math.min(total, i + 1));
  }

  if (waiting) {
    return (
      <div className="page pk-page">
        <header className="pk-room-head">
          <div>
            <span className="pk-kicker">
              <Swords size={14} /> 局域网 PK
            </span>
            <h1>{snapshot.room.title}</h1>
            <p>你已全部作答，等待其他玩家完成；到时间会自动结算。</p>
          </div>
          <div className="pk-timer" aria-label="剩余时间">
            <Timer size={17} />
            <strong>{formatDuration(remainingMs)}</strong>
            <span>后结算</span>
          </div>
        </header>
        <div className="pk-waiting">
          <div className="pk-waiting-card">
            <span className="pk-waiting-icon">
              <Check size={28} />
            </span>
            <h2>答完了，等大家一下</h2>
            <p>
              你已答 {answeredCount}/{total} 题。答对越多、用时越短，排名越靠前；如果还有玩家没完成，最多等到本局总时限。
            </p>
          </div>
          <PkLeaderboard players={snapshot.players} meId={meId} />
        </div>
      </div>
    );
  }

  if (!q) return null;
  const options = q.type === 'judge'
    ? [{ key: '正确', text: '正确' }, { key: '错误', text: '错误' }]
    : q.options || [];
  const isMulti = q.type === 'multiple';

  return (
    <div className="page pk-page">
      <header className="pk-room-head">
        <div>
          <span className="pk-kicker">
            <Swords size={14} /> 局域网 PK
          </span>
          <h1>{snapshot.room.title}</h1>
          <p>
            第 {index + 1} / {total} 题 · 已答 {answeredCount} 题
          </p>
        </div>
        <div className="pk-timer" aria-label="剩余时间">
          <Timer size={17} />
          <strong>{formatDuration(remainingMs)}</strong>
          <span>本局剩余</span>
        </div>
      </header>

      <div className="pk-play-grid">
        <section className="card pk-question-card" ref={cardRef}>
          <div className="pk-question-meta">
            <span className="pk-q-index">
              <Hash size={13} /> {index + 1}/{total}
            </span>
            <span className="pk-q-type">{TYPE_LABEL[q.type]}</span>
            <span className="pk-q-subject">{q.subjectName}</span>
          </div>
          <h2 className="pk-question-stem">{q.stem}</h2>
          {q.snippet && <pre className="pk-snippet">{q.snippet}</pre>}
          <div className="pk-options" role={isMulti ? 'group' : 'radiogroup'} aria-label="选项">
            {options.map((opt) => {
              const isSelected = selected.includes(opt.key);
              const isCorrect = feedback ? feedback.correctAnswer.includes(opt.key) : false;
              const isWrongSelected = feedback ? isSelected && !isCorrect : false;
              return (
                <button
                  key={opt.key}
                  type="button"
                  role={isMulti ? 'checkbox' : 'radio'}
                  aria-checked={isSelected}
                  className={`pk-option ${isSelected ? 'selected' : ''} ${feedback ? (isCorrect ? 'correct' : isWrongSelected ? 'wrong' : '') : ''}`}
                  onClick={() => toggleOption(opt.key)}
                  disabled={!!feedback || submitting}
                >
                  <span className="pk-option-key">{opt.key}</span>
                  <span className="pk-option-text">{opt.text}</span>
                  {feedback && isCorrect && <Check size={17} className="pk-option-mark" />}
                </button>
              );
            })}
          </div>
          {isMulti && !feedback && <p className="pk-multi-hint">多选题：选出所有正确选项后提交。</p>}

          {answerError && (
            <div className="pk-alert pk-alert-error" role="alert">
              <CircleAlert size={16} />
              <span>{answerError}</span>
            </div>
          )}

          {feedback && (
            <div className={`pk-feedback ${feedback.correct ? 'correct' : 'wrong'}`} role="status">
              <div className="pk-feedback-head">
                {feedback.correct ? <Check size={18} /> : <CircleAlert size={18} />}
                <strong>{feedback.correct ? '答对了！' : '答错了'}</strong>
                <span>正确答案：{answerText(q, feedback.correctAnswer)}</span>
              </div>
              {feedback.explanation && <p>{feedback.explanation}</p>}
            </div>
          )}

          <div className="pk-question-actions">
            {feedback ? (
              <button type="button" className="btn btn-primary btn-lg" onClick={nextQuestion}>
                {index + 1 >= total ? '完成，查看排名' : '下一题'}
                <Play size={16} />
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-lg"
                onClick={submit}
                disabled={!selected.length || submitting}
              >
                {submitting ? <LoaderCircle size={17} className="spin" /> : <Check size={17} />}
                {submitting ? '提交中…' : '提交答案'}
              </button>
            )}
            <span className="pk-actions-hint">答完一题不能修改；答对数量优先，其次比用时。</span>
          </div>
        </section>

        <aside className="pk-play-side">
          <PkLeaderboard players={snapshot.players} meId={meId} />
          <div className="pk-side-note">
            <Wifi size={15} />
            <span>大家答的是同一套题，但各自在自己的设备上按自己的节奏作答。</span>
          </div>
        </aside>
      </div>
    </div>
  );
}

function PkLobbyView({
  snapshot,
  meId,
  isHost,
  address,
  onStart,
  onClose,
  onLeave,
}: {
  snapshot: PkSnapshot;
  meId: string | null;
  isHost: boolean;
  address: { urls: string[]; port: number } | null;
  onStart: () => Promise<string | null>;
  onClose: () => void | Promise<void>;
  onLeave: () => void | Promise<void>;
}) {
  const { toast } = useToast();
  const [copied, setCopied] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);

  async function copy(url: string) {
    const ok = await copyText(url);
    if (ok) {
      setCopied(url);
      toast('地址已复制，发给同一 Wi-Fi 下的同学吧。', 'success');
      window.setTimeout(() => setCopied(null), 1800);
    } else {
      toast('复制失败，请手动抄下地址。', 'error');
    }
  }

  async function handleStart() {
    setStartError(null);
    setStarting(true);
    const err = await onStart();
    setStarting(false);
    if (err) setStartError(err);
  }

  async function handleClose() {
    if (closing) return;
    setClosing(true);
    await onClose();
  }

  const urls = address?.urls?.length ? address.urls : [];
  return (
    <div className="page pk-page">
      <header className="pk-room-head">
        <div>
          <span className="pk-kicker">
            <Swords size={14} /> 局域网 PK · 房间大厅
          </span>
          <h1>{snapshot.room.title}</h1>
          <p>
            {isHost ? '把下面的地址发给同学，等他们加入后开始。' : `等待房主 ${snapshot.room.hostName} 开始…`}
          </p>
        </div>
        <div className="pk-lobby-actions">
          {isHost ? (
            <button type="button" className="btn btn-ghost" onClick={handleClose} disabled={closing}>
              <DoorOpen size={16} /> 关闭房间
            </button>
          ) : (
            <button type="button" className="btn btn-ghost" onClick={onLeave}>
              <LogIn size={16} /> 退出房间
            </button>
          )}
        </div>
      </header>

      {isHost && (
        <section className="card pk-address-card">
          <div className="pk-address-head">
            <div>
              <h2 className="section-title">把地址发给同学</h2>
              <p className="section-sub">
                同一 Wi‑Fi 下，其他人在 App 或电脑网页进入「局域网 PK」→「加入房间」，输入下面地址和昵称。
              </p>
            </div>
            <span className="pk-address-badge">
              <Wifi size={14} /> 需同一局域网
            </span>
          </div>
          {urls.length ? (
            <div className="pk-address-list">
              {urls.map((url, i) => (
                <div key={url} className="pk-address-row">
                  <span className="pk-address-url">
                    {i === 0 && <span className="pk-address-primary">推荐</span>}
                    <code>{url}</code>
                  </span>
                  <button type="button" className="btn btn-soft btn-sm" onClick={() => copy(url)}>
                    {copied === url ? <Check size={14} /> : <Copy size={14} />}
                    {copied === url ? '已复制' : '复制'}
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="pk-alert pk-alert-error">
              <CircleAlert size={16} /> 没有检测到局域网地址，请先连接 Wi‑Fi 或开启热点。
            </div>
          )}
          <p className="pk-address-note">
            <CircleAlert size={14} /> 房主请保持这个页面打开；手机锁屏、切后台或关闭页面后，房间会停止，其他人将连不上。
          </p>
          <p className="pk-address-note">
            <Wifi size={14} /> 用手机热点时，请让同学使用 <code>192.168.x.x</code> 那条地址（通常是热点网关）；<code>10.x</code>/<code>172.x</code>{' '}
            可能是校园网或移动数据地址，热点里的设备访问不到。如果列表里没有 192.168.x.x，可关闭手机 Wi‑Fi、只保留热点后重开房间。
          </p>
        </section>
      )}

      <div className="pk-lobby-grid">
        <section className="card pk-lobby-card">
          <div className="card-head">
            <div>
              <h2 className="section-title">
                <Users size={18} /> 房间成员
              </h2>
              <p className="section-sub">
                {snapshot.players.length}/{PK_PLAYER_LIMIT} 人 · 至少 2 人（含房主）才能开始
              </p>
            </div>
          </div>
          <ol className="pk-player-list">
            {snapshot.players.map((p) => (
              <li key={p.id} className={p.id === meId ? 'me' : ''}>
                <span className="pk-player-avatar">{p.name.slice(0, 1)}</span>
                <span className="pk-player-name">
                  {p.name}
                  {p.isHost && (
                    <span className="pk-host-tag">
                      <Crown size={12} /> 房主
                    </span>
                  )}
                  {p.id === meId && <em>我</em>}
                </span>
                <span className="pk-player-state">{p.isHost ? '已就绪' : '已加入'}</span>
              </li>
            ))}
          </ol>
          {snapshot.players.length < 2 && (
            <div className="pk-waiting-inline">
              <LoaderCircle size={15} className="spin" /> 还在等同学加入…把上面的地址发给他们吧。
            </div>
          )}
        </section>

        <section className="card pk-lobby-card pk-rules-card">
          <div className="card-head">
            <div>
              <h2 className="section-title">
                <ListChecks size={18} /> 本局规则
              </h2>
              <p className="section-sub">只抽单选 / 多选 / 判断题；同一套题，各自作答。</p>
            </div>
          </div>
          <dl className="pk-rules">
            <div>
              <dt>题库范围</dt>
              <dd>{snapshot.room.subjectName}</dd>
            </div>
            <div>
              <dt>题目数量</dt>
              <dd>{snapshot.room.questionCount} 题</dd>
            </div>
            <div>
              <dt>总时限</dt>
              <dd>{snapshot.room.totalSeconds} 秒（每题 {snapshot.room.secondsPerQuestion} 秒）</dd>
            </div>
            <div>
              <dt>排名规则</dt>
              <dd>答对数量多者在前；相同答对数，用时短者在前</dd>
            </div>
          </dl>
          {startError && (
            <div className="pk-alert pk-alert-error" role="alert">
              <CircleAlert size={16} /> {startError}
            </div>
          )}
          {isHost ? (
            <button
              type="button"
              className="btn btn-primary btn-lg pk-start-btn"
              onClick={handleStart}
              disabled={starting || snapshot.players.length < 2}
            >
              {starting ? <LoaderCircle size={17} className="spin" /> : <Swords size={17} />}
              {snapshot.players.length < 2 ? '等同学加入后开始' : '开始 PK'}
            </button>
          ) : (
            <div className="pk-waiting-inline">
              <LoaderCircle size={15} className="spin" /> 等待房主开始，本页会自动进入答题。
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function PkResultView({
  snapshot,
  meId,
  isHost,
  onRematch,
  onClose,
  onLeave,
}: {
  snapshot: PkSnapshot;
  meId: string | null;
  isHost: boolean;
  onRematch: () => Promise<string | null>;
  onClose: () => void | Promise<void>;
  onLeave: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const results = snapshot.results;
  if (!results) return null;
  const ranking: PkResultRow[] = results.ranking;
  const myRank = ranking.find((r) => r.playerId === meId);
  const winner = ranking[0];

  async function handleRematch() {
    setError(null);
    setBusy(true);
    const err = await onRematch();
    setBusy(false);
    if (err) setError(err);
  }

  return (
    <div className="page pk-page">
      <header className="pk-room-head">
        <div>
          <span className="pk-kicker">
            <Trophy size={14} /> 本局结束
          </span>
          <h1>{snapshot.room.title}</h1>
          <p>
            {winner ? `冠军：${winner.name}（答对 ${winner.correct}/${winner.total}）` : '本局结束'} · 共 {ranking.length} 人参与
          </p>
        </div>
        <div className="pk-lobby-actions">
          {isHost ? (
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              <DoorOpen size={16} /> 关闭房间
            </button>
          ) : (
            <button type="button" className="btn btn-ghost" onClick={onLeave}>
              <LogIn size={16} /> 退出房间
            </button>
          )}
        </div>
      </header>

      <div className="pk-result-grid">
        <section className="card pk-ranking-card">
          <div className="card-head">
            <div>
              <h2 className="section-title">
                <Trophy size={18} /> 本局排名
              </h2>
              <p className="section-sub">
                {myRank
                  ? `你排名第 ${myRank.rank}，答对 ${myRank.correct}/${myRank.total}，用时 ${formatDuration(myRank.durationMs)}。`
                  : '排名按答对数优先、用时短者优先。'}
              </p>
            </div>
          </div>
          <ol className="pk-ranking-list">
            {ranking.map((row) => (
              <li key={row.playerId} className={`${row.playerId === meId ? 'me' : ''} rank-${row.rank}`}>
                <span className="pk-rank">{row.rank}</span>
                <span className="pk-ranking-name">
                  {row.rank === 1 && <Crown size={15} />}
                  {row.rank === 2 && <Medal size={14} />}
                  {row.rank === 3 && <Medal size={14} />}
                  {row.name}
                  {row.isHost && <span className="pk-host-tag">房主</span>}
                  {row.playerId === meId && <em>我</em>}
                </span>
                <span className="pk-ranking-score">
                  <strong>{row.correct}</strong>
                  <small>/ {row.total} 答对</small>
                </span>
                <span className="pk-ranking-time">{row.finished ? formatDuration(row.durationMs) : '未答完'}</span>
              </li>
            ))}
          </ol>
          {error && (
            <div className="pk-alert pk-alert-error" role="alert">
              <CircleAlert size={16} /> {error}
            </div>
          )}
          {isHost ? (
            <div className="pk-result-actions">
              <button type="button" className="btn btn-primary btn-lg" onClick={handleRematch} disabled={busy}>
                {busy ? <LoaderCircle size={17} className="spin" /> : <RotateCcw size={17} />}
                再来一局
              </button>
              <span className="pk-actions-hint">同一批玩家直接回到大厅，换一套题再开一局；大家的连接不会断。</span>
            </div>
          ) : (
            <div className="pk-waiting-inline">
              <LoaderCircle size={15} className="spin" /> 等房主开始下一局；如果房主关闭房间，请点击右上角退出。
            </div>
          )}
        </section>

        <section className="card pk-answer-key">
          <details>
            <summary>
              <BookOpen size={16} /> 查看本局答案与解析（{results.questions.length} 题）
            </summary>
            <div className="pk-answer-list">
              {results.questions.map((q, i) => (
                <div key={q.id} className="pk-answer-item">
                  <div className="pk-answer-title">
                    <span>{i + 1}</span>
                    <strong>{q.stem}</strong>
                  </div>
                  <p className="pk-answer-correct">正确答案：{answerText(q, q.correctAnswer)}</p>
                  {q.explanation && <p className="pk-answer-explain">{q.explanation}</p>}
                </div>
              ))}
            </div>
          </details>
          <div className="pk-answer-key-foot">
            <ShieldHint />
            <span>PK 只保留本局结果用于当场复盘，不会写入你的错题本或学习统计。</span>
          </div>
        </section>
      </div>
    </div>
  );
}

function ShieldHint() {
  return <CircleAlert size={14} />;
}

function EntryPage({
  native,
  subjects,
  error,
  busy,
  onHost,
  onJoin,
  onLocal,
}: {
  native: boolean;
  subjects: { id: string; name: string; shortName: string; questions: unknown[] }[];
  error: string | null;
  busy: 'host' | 'join' | null;
  onHost: (opts: { name: string; subjectId: string; count: number; seconds: number }) => void;
  onJoin: (address: string, name: string) => void;
  onLocal: (config: PkLocalConfig) => void;
}) {
  const [hostName, setHostName] = useState('房主');
  const [subjectId, setSubjectId] = useState(PK_SUBJECT_ALL);
  const [count, setCount] = useState<number>(10);
  const [seconds, setSeconds] = useState<number>(20);
  const [joinAddress, setJoinAddress] = useState('');
  const [joinName, setJoinName] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const chosenSubjects = useMemo(
    () => (subjectId === PK_SUBJECT_ALL ? subjects : subjects.filter((s) => s.id === subjectId)),
    [subjects, subjectId],
  );
  const available = useMemo(
    () =>
      chosenSubjects.reduce(
        (n, s) => n + (s.questions as { type?: string }[]).filter((q) => ['single', 'multiple', 'judge'].includes(q.type || '')).length,
        0,
      ),
    [chosenSubjects],
  );
  const actualCount = Math.min(count, available);

  function submitHost(e: React.FormEvent) {
    e.preventDefault();
    setLocalError(null);
    if (!native) {
      setLocalError('开房间需要在安卓 App 里进行。电脑/其它手机可以用右侧「加入房间」加入别人开的房间。');
      return;
    }
    if (!hostName.trim()) {
      setLocalError('请先填一个昵称（1–12 个字）。');
      return;
    }
    if (available === 0) {
      setLocalError('当前题库范围没有可用的单选/多选/判断题，换个科目或先导入题库。');
      return;
    }
    onHost({ name: hostName.trim(), subjectId, count, seconds });
  }

  function submitJoin(e: React.FormEvent) {
    e.preventDefault();
    setLocalError(null);
    if (!joinName.trim()) {
      setLocalError('请先填一个昵称（1–12 个字）。');
      return;
    }
    if (!joinAddress.trim()) {
      setLocalError('请填写房主手机上显示的地址，例如 192.168.1.5:8787。');
      return;
    }
    onJoin(joinAddress, joinName.trim());
  }

  return (
    <>
      <header className="pk-hero">
        <div className="pk-hero-copy">
          <span className="pk-kicker">
            <Swords size={14} /> 局域网内实时对战
          </span>
          <h1>和同学来一局 PK</h1>
          <p>
            同一 Wi‑Fi 下，安卓手机开房间，其他安卓手机或电脑加入；同一套单选/多选/判断题，各自作答，答对多、用时短者胜。
            不经过互联网，不需要账号；手机开房也不需要电脑。网络连不上时，直接往下用「同屏双人」：可上下对坐、同时各答一套题，也可轮流答，不用联网。
          </p>
        </div>
        <div className="pk-hero-tip">
          <Wifi size={18} />
          <span>安卓 App 可开房或加入；Web/电脑版只能加入手机开的房间。没有网络/热点连不上？用「同屏双人」。</span>
        </div>
      </header>

      <PkLocalEntryCard subjects={subjects} onStart={onLocal} />

      {(localError || error) && (
        <div className="pk-alert pk-alert-error" role="alert">
          <CircleAlert size={17} />
          <span>{localError || error}</span>
          {error && (
            <a href="#pk-local" className="btn btn-ghost btn-sm">
              改用同屏双人
            </a>
          )}
        </div>
      )}

      <div className="pk-entry-grid">
        <section className="card pk-entry-card">
          <div className="pk-entry-head">
            <span className="pk-entry-icon host">
              <Crown size={20} />
            </span>
            <div>
              <h2>开房间</h2>
              <p>{native ? '你的手机当房主：选择范围、开房、把地址发给同学。' : '当前是网页版，不能开房；请用安卓 App 开房，或加入别人的房间。'}</p>
            </div>
          </div>
          <form className="pk-entry-form" onSubmit={submitHost}>
            <label>
              <span>你的昵称</span>
              <input
                type="text"
                value={hostName}
                maxLength={12}
                onChange={(e) => setHostName(e.target.value)}
                placeholder="1–12 个字"
                disabled={!native || busy !== null}
              />
            </label>
            <label>
              <span>题库范围</span>
              <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)} disabled={!native || busy !== null}>
                <option value={PK_SUBJECT_ALL}>全部科目（混合出题）</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}（{s.questions.length} 题）
                  </option>
                ))}
              </select>
            </label>
            <div className="pk-entry-row">
              <label>
                <span>题量</span>
                <select value={count} onChange={(e) => setCount(Number(e.target.value))} disabled={!native || busy !== null}>
                  {PK_COUNT_OPTIONS.map((n) => (
                    <option key={n} value={n}>
                      {n} 题
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>每题时间</span>
                <select value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} disabled={!native || busy !== null}>
                  {PK_SECONDS_OPTIONS.map((n) => (
                    <option key={n} value={n}>
                      {n} 秒
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="pk-available-note">
              <Hash size={14} />
              <span>
                当前范围有 <strong>{available}</strong> 道客观题；本局将出 <strong>{actualCount}</strong> 题，总时限{' '}
                <strong>{actualCount * seconds}</strong> 秒。
                {available === 0 ? ' 请换个科目或先导入题库。' : count > available ? ' 题量超过可用题数，按可用题数开局。' : ''}
              </span>
            </div>
            <button type="submit" className="btn btn-primary btn-lg pk-entry-btn" disabled={!native || busy !== null || available === 0}>
              {busy === 'host' ? <LoaderCircle size={17} className="spin" /> : <Play size={17} />}
              {busy === 'host' ? '正在开房间…' : native ? '开房间' : '需在安卓 App 中开房'}
            </button>
            {!native && (
              <p className="pk-web-note">
                想在电脑上开房？可以打开安卓手机上的「局域网 PK」开房，然后在电脑的「加入房间」里输入手机显示的地址。
              </p>
            )}
          </form>
        </section>

        <section className="card pk-entry-card">
          <div className="pk-entry-head">
            <span className="pk-entry-icon join">
              <LogIn size={20} />
            </span>
            <div>
              <h2>加入房间</h2>
              <p>输入房主手机「局域网 PK」页面上显示的地址；安卓 App 和电脑网页都可以加入。</p>
            </div>
          </div>
          <form className="pk-entry-form" onSubmit={submitJoin}>
            <label>
              <span>主机地址</span>
              <input
                type="text"
                inputMode="url"
                value={joinAddress}
                onChange={(e) => setJoinAddress(e.target.value)}
                placeholder="例如 192.168.1.5:8787"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                disabled={busy !== null}
              />
            </label>
            <label>
              <span>你的昵称</span>
              <input
                type="text"
                value={joinName}
                maxLength={12}
                onChange={(e) => setJoinName(e.target.value)}
                placeholder="1–12 个字"
                disabled={busy !== null}
              />
            </label>
            <button type="submit" className="btn btn-primary btn-lg pk-entry-btn" disabled={busy !== null}>
              {busy === 'join' ? <LoaderCircle size={17} className="spin" /> : <LogIn size={17} />}
              {busy === 'join' ? '正在加入…' : '加入房间'}
            </button>
            <p className="pk-web-note">
              房主会显示形如 <code>http://192.168.x.x:12345</code> 的地址；只填 <code>IP:端口</code> 也可以。连不上时先确认两台设备在同一个 Wi‑Fi/热点，且房主页面还开着。用手机热点时，请用 <code>192.168.x.x</code> 的热点地址（<code>10.x</code>/<code>172.x</code> 可能是校园网或移动数据地址，热点里的设备访问不到），并且地址必须带冒号后的端口。
            </p>
          </form>
        </section>
      </div>

      <ul className="pk-rules-strip">
        <li>
          <Users size={15} /> 最多 {PK_PLAYER_LIMIT} 人，至少 2 人（含房主）
        </li>
        <li>
          <ListChecks size={15} /> 只抽单选 / 多选 / 判断，不包含程序题与简答题
        </li>
        <li>
          <Timer size={15} /> 答对优先、用时其次；时间到自动结算
        </li>
        <li>
          <Wifi size={15} /> 不经互联网、不需要账号；请不要在不可信网络使用
        </li>
        <li>
          <Users size={15} /> 同屏双人不用网络：一台设备两人可上下对坐同时答，也可轮流答；热点/校园网连不上时也能玩
        </li>
      </ul>
    </>
  );
}

export function PkPage() {
  const { subjects } = useBank();
  const { toast } = useToast();
  const native = Capacitor.isNativePlatform();
  const [role, setRole] = useState<'host' | 'client' | 'local' | null>(null);
  const [localConfig, setLocalConfig] = useState<PkLocalConfig | null>(null);
  const [snapshot, setSnapshot] = useState<PkSnapshot | null>(null);
  const [hostAddress, setHostAddress] = useState<{ urls: string[]; port: number } | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'host' | 'join' | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [clientToken, setClientToken] = useState('');
  const [myId, setMyId] = useState('');
  const [revision, setRevision] = useState(0);
  const roomRef = useRef<PkRoom | null>(null);
  const handlerRef = useRef<ReturnType<typeof createPkRequestHandler> | null>(null);
  const listenerRef = useRef<Awaited<ReturnType<typeof LanHttpServer.addListener>> | null>(null);
  const clientRef = useRef<PkClient | null>(null);
  const lastConnectionErrorRef = useRef<string | null>(null);
  const lastPhaseRef = useRef<string>('');

  async function cleanupHostResources() {
    const handle = listenerRef.current;
    listenerRef.current = null;
    handlerRef.current = null;
    if (handle) {
      try {
        await handle.remove();
      } catch {
        // ignore
      }
    }
    try {
      await LanHttpServer.stop();
    } catch {
      // 没有运行中的 server 时会 reject；忽略
    }
    roomRef.current = null;
  }

  useEffect(() => {
    return () => {
      void cleanupHostResources();
    };
  }, []);

  useEffect(() => {
    if (role !== 'client' || !clientToken || !clientRef.current) return;
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => {
      const client = clientRef.current;
      if (!client) return;
      const res = await client.state(clientToken);
      if (cancelled) return;
      if (res.ok) {
        if (lastConnectionErrorRef.current) {
          logger.info('pk', '与房主的连接已恢复');
          lastConnectionErrorRef.current = null;
        }
        setSnapshot(res.snapshot);
        setConnectionError(null);
      } else {
        if (lastConnectionErrorRef.current !== res.error) {
          lastConnectionErrorRef.current = res.error;
          logger.warn('pk', 'PK 连接异常', { error: res.error });
        }
        setConnectionError(res.error);
      }
      if (!cancelled) timer = window.setTimeout(poll, 700);
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [role, clientToken]);

  useEffect(() => {
    if (role !== 'host') return;
    const t = window.setInterval(() => {
      const room = roomRef.current;
      if (!room) return;
      room.tick();
      setRevision((v) => v + 1);
    }, 400);
    return () => window.clearInterval(t);
  }, [role]);

  async function startHost(opts: { name: string; subjectId: string; count: number; seconds: number }) {
    setJoinError(null);
    setBusy('host');
    try {
      const picked = selectPkQuestions(subjects, opts.subjectId, opts.count);
      if (!picked.questions.length) {
        setJoinError('当前范围没有可用的客观题，请换个科目或先导入题库。');
        logger.warn('pk', '开房失败：当前范围没有可用的客观题', { subject: opts.subjectId, count: opts.count });
        return;
      }
      await cleanupHostResources();
      const room = new PkRoom({
        hostName: opts.name,
        subjectName: picked.subjectName,
        questions: picked.questions,
        secondsPerQuestion: opts.seconds,
        onUpdate: () => setRevision((v) => v + 1),
      });
      handlerRef.current = createPkRequestHandler(room);
      try {
        const handle = await LanHttpServer.addListener('request', async (event: LanRequestEvent) => {
          const handler = handlerRef.current;
          try {
            if (!handler) {
              await LanHttpServer.respond({
                requestId: event.requestId,
                status: 503,
                headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' },
                bodyText: '{"ok":false,"error":"room closed"}',
              });
              return;
            }
            const result = await handler(event);
            await LanHttpServer.respond({ requestId: event.requestId, ...result });
          } catch (err) {
            logger.error('pk', '处理局域网 PK 请求时出错', {
              path: event.path,
              method: event.method,
              error: err instanceof Error ? err.message : String(err),
            });
            try {
              await LanHttpServer.respond({
                requestId: event.requestId,
                status: 500,
                headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' },
                bodyText: '{"ok":false,"error":"host error"}',
              });
            } catch {
              // 请求可能已经超时
            }
          }
        });
        listenerRef.current = handle;
        const started = await LanHttpServer.start();
        const urls = started.urls?.length ? started.urls : started.url ? [started.url] : [];
        if (!urls.length) {
          await cleanupHostResources();
          setJoinError('没有检测到局域网地址。请先连接 Wi-Fi（或开启热点）后再开房间。');
          logger.warn('pk', '开房失败：未检测到局域网地址');
          return;
        }
        roomRef.current = room;
        setSnapshot(null);
        setHostAddress({ urls, port: started.port });
        setRole('host');
        setRevision((v) => v + 1);
        logger.info('pk', '已开启局域网 PK 房间', {
          port: started.port,
          addressCount: urls.length,
          subject: picked.subjectName,
          questions: picked.questions.length,
          secondsPerQuestion: opts.seconds,
          hostName: opts.name,
        });
        if (picked.questions.length < opts.count) {
          toast(`可用客观题只有 ${picked.questions.length} 道，已按 ${picked.questions.length} 道开局。`, 'info');
        }
      } catch (e) {
        await cleanupHostResources();
        const message = e instanceof Error ? e.message : '未知错误';
        setJoinError(`开房间失败：${message}。请确认没有其他局域网服务占用端口后重试。`);
        logger.error('pk', '开房失败', { error: message, subject: opts.subjectId, count: opts.count });
      }
    } finally {
      setBusy(null);
    }
  }

  async function joinRoom(address: string, name: string) {
    setJoinError(null);
    const norm = normalizeHostAddress(address);
    if (!norm.ok) {
      setJoinError(norm.error);
      logger.warn('pk', '加入房间失败：地址格式不正确', { error: norm.error });
      return;
    }
    setBusy('join');
    const client = new PkClient(norm.baseUrl);
    const hostLabel = norm.baseUrl.replace(/^https?:\/\//i, '');
    try {
      const res = await client.join(name);
      if (!res.ok) {
        setJoinError(res.error);
        logger.warn('pk', '加入房间失败', { host: hostLabel, error: res.error });
        return;
      }
      clientRef.current = client;
      lastConnectionErrorRef.current = null;
      setClientToken(res.token);
      setMyId(res.playerId);
      setSnapshot(res.snapshot);
      setConnectionError(null);
      setRole('client');
      logger.info('pk', '已加入局域网 PK 房间', { host: hostLabel, name: res.name, phase: res.snapshot.room.phase });
    } finally {
      setBusy(null);
    }
  }

  async function handleHostAnswer(qid: string, choice: string[]): Promise<PkAnswerResult> {
    const room = roomRef.current;
    if (!room) return { ok: false, error: '房间已关闭。' };
    const res = room.answer(room.hostPlayerId, qid, choice);
    setRevision((v) => v + 1);
    if (res.ok) {
      logger.debug('pk', '房主作答', { qid, correct: res.correct, answered: res.answered, total: res.total });
    } else {
      logger.warn('pk', '房主作答失败', { qid, error: res.error });
    }
    return res;
  }

  async function handleClientAnswer(qid: string, choice: string[]): Promise<PkAnswerResult> {
    const client = clientRef.current;
    if (!client || !clientToken) return { ok: false, error: '连接已断开，请退出后重新加入。' };
    const res = await client.answer(clientToken, qid, choice);
    if (res.ok && res.snapshot) setSnapshot(res.snapshot);
    if (res.ok) {
      logger.debug('pk', '加入者作答', { qid, correct: res.correct, answered: res.answered, total: res.total });
    } else {
      logger.warn('pk', '加入者作答失败', { qid, error: res.error });
    }
    return res;
  }

  async function startGame(): Promise<string | null> {
    const room = roomRef.current;
    if (!room) return '房间不存在。';
    const res = room.start();
    setRevision((v) => v + 1);
    if (res.ok) {
      const info = room.snapshotFor(room.hostToken);
      logger.info('pk', 'PK 对局开始', {
        players: info.players.length,
        questions: info.room.questionCount,
        secondsPerQuestion: info.room.secondsPerQuestion,
      });
    } else {
      logger.warn('pk', 'PK 无法开始', { error: res.error });
    }
    return res.ok ? null : res.error;
  }

  async function rematch(): Promise<string | null> {
    const room = roomRef.current;
    if (!room) return '房间不存在。';
    // 沿用开房时的科目/题量设置（记录在组件状态中；这里通过当前大厅设置重新抽取）
    const subjectId = lastHostOptions.current.subjectId;
    const count = lastHostOptions.current.count;
    const picked = selectPkQuestions(subjects, subjectId, count);
    if (!picked.questions.length) {
      logger.warn('pk', '再来一局失败：没有可用的新题目');
      return '没有可用的新题目，无法再来一局。';
    }
    const res = room.rematch(picked.questions, picked.subjectName);
    setRevision((v) => v + 1);
    if (res.ok) logger.info('pk', '已再来一局（回到大厅）', { subject: picked.subjectName, questions: picked.questions.length });
    else logger.warn('pk', '再来一局失败', { error: res.error });
    return res.ok ? null : res.error;
  }

  async function closeRoom() {
    if (role === 'host') {
      await cleanupHostResources();
      lastConnectionErrorRef.current = null;
      setHostAddress(null);
      setRole(null);
      setSnapshot(null);
      setConnectionError(null);
      toast('房间已关闭。', 'info');
      logger.info('pk', '房主已关闭房间');
    }
  }

  async function leaveClient() {
    const client = clientRef.current;
    const token = clientToken;
    clientRef.current = null;
    lastConnectionErrorRef.current = null;
    setRole(null);
    setSnapshot(null);
    setClientToken('');
    setMyId('');
    setConnectionError(null);
    if (client && token) {
      logger.info('pk', '加入者退出房间');
      try {
        await client.leave(token);
      } catch {
        // 房主可能已经关闭房间
      }
    }
  }

  const lastHostOptions = useRef<{ subjectId: string; count: number; seconds: number }>({
    subjectId: PK_SUBJECT_ALL,
    count: 10,
    seconds: 20,
  });

  const hostSnapshot = role === 'host' && roomRef.current ? roomRef.current.snapshotFor(roomRef.current.hostToken) : null;
  const view = role === 'host' ? hostSnapshot : role === 'client' ? snapshot : null;
  const meId = role === 'host' ? 'host' : role === 'client' ? myId : null;

  useEffect(() => {
    const phase = view?.room.phase || '';
    if (!phase) {
      lastPhaseRef.current = '';
      return;
    }
    if (phase !== lastPhaseRef.current) {
      lastPhaseRef.current = phase;
      if (phase === 'finished') {
        const winner = view?.results?.ranking[0];
        logger.info('pk', 'PK 对局结束', {
          players: view?.players.length,
          questions: view?.room.questionCount,
          winner: winner?.name,
          winnerCorrect: winner?.correct,
          winnerTotal: winner?.total,
        });
      }
    }
  }, [view?.room.phase, view?.results?.ranking, view?.players.length, view?.room.questionCount]);

  if (role === 'local' && localConfig) {
    const exitLocal = () => {
      setLocalConfig(null);
      setRole(null);
    };
    return localConfig.layout === 'face' ? (
      <PkFaceToFaceGame config={localConfig} subjects={subjects} onExit={exitLocal} />
    ) : (
      <PkLocalGame config={localConfig} subjects={subjects} onExit={exitLocal} />
    );
  }

  if (!role) {
    return (
      <div className="page pk-page">
        <EntryPage
          native={native}
          subjects={subjects}
          error={joinError}
          busy={busy}
          onHost={(opts) => {
            lastHostOptions.current = { subjectId: opts.subjectId, count: opts.count, seconds: opts.seconds };
            void startHost(opts);
          }}
          onJoin={(address, name) => {
            void joinRoom(address, name);
          }}
          onLocal={(config) => {
            setLocalConfig(config);
            setRole('local');
            logger.info('pk', '开始同屏双人', {
              players: 2,
              subject: config.subjectId,
              count: config.count,
              seconds: config.seconds,
            });
          }}
        />
      </div>
    );
  }

  if (!view) {
    return (
      <div className="page pk-page">
        <div className="card pk-loading">
          <LoaderCircle size={22} className="spin" /> 正在连接房间…
        </div>
      </div>
    );
  }

  if (view.room.phase === 'lobby') {
    return (
      <>
        {role === 'client' && connectionError && (
          <div className="pk-alert pk-alert-error pk-connection-alert" role="alert">
            <CircleAlert size={17} /> {connectionError}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void leaveClient()}>
              退出房间
            </button>
          </div>
        )}
        <PkLobbyView
          snapshot={view}
          meId={meId}
          isHost={role === 'host'}
          address={role === 'host' ? hostAddress : null}
          onStart={startGame}
          onClose={closeRoom}
          onLeave={leaveClient}
        />
      </>
    );
  }

  if (view.room.phase === 'playing') {
    return (
      <>
        {role === 'client' && connectionError && (
          <div className="pk-alert pk-alert-error pk-connection-alert" role="alert">
            <CircleAlert size={17} /> {connectionError}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void leaveClient()}>
              退出房间
            </button>
          </div>
        )}
        <PkPlayView
          snapshot={view}
          meId={meId || ''}
          onAnswer={role === 'host' ? handleHostAnswer : handleClientAnswer}
        />
      </>
    );
  }

  return (
    <>
      {role === 'client' && connectionError && (
        <div className="pk-alert pk-alert-error pk-connection-alert" role="alert">
          <CircleAlert size={17} /> {connectionError}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void leaveClient()}>
            退出房间
          </button>
        </div>
      )}
      <PkResultView
        snapshot={view}
        meId={meId}
        isHost={role === 'host'}
        onRematch={rematch}
        onClose={closeRoom}
        onLeave={leaveClient}
      />
    </>
  );
}
