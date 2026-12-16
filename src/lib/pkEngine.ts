import type { Question, Subject } from '../types';

/**
 * 局域网 PK 房间状态机（宿主手机上的 JS 权威状态）。
 * 只用于 friend 间的休闲答题对战：主机选科目/题量/每题时间，所有人在各自设备上按自己的节奏
 * 答同一套单选/多选/判断题；答对越多、用时越短排名越高；整局有总时限，到点自动结算。
 *
 * 这是纯 TS 模块，不依赖 React / DOM / 网络，便于单测；HTTP 协议层见 pkServer.ts。
 */

export const PK_PLAYER_LIMIT = 8;
export const PK_COUNT_OPTIONS = [5, 10, 15, 20] as const;
export const PK_SECONDS_OPTIONS = [15, 20, 30] as const;
export const PK_SUBJECT_ALL = '__all__';
export type PkPhase = 'lobby' | 'playing' | 'finished';
export type PkQuestionType = 'single' | 'multiple' | 'judge';

export interface PkOption {
  key: string;
  text: string;
}

export interface PkQuestionPublic {
  id: string;
  index: number;
  type: PkQuestionType;
  stem: string;
  options?: PkOption[];
  snippet?: string;
  subjectName: string;
}

export interface PkQuestionFull extends PkQuestionPublic {
  answer: string[];
  explanation: string;
}

export interface PkPlayerPublic {
  id: string;
  name: string;
  isHost: boolean;
  answered: number;
  correct: number;
  finished: boolean;
  finishedAt: number | null;
  durationMs: number | null;
  rank?: number;
}

export interface PkMyAnswer {
  choice: string[];
  correct: boolean;
}

export interface PkRoomInfo {
  title: string;
  subjectName: string;
  questionCount: number;
  secondsPerQuestion: number;
  totalSeconds: number;
  hostName: string;
  phase: PkPhase;
  startedAt: number | null;
  deadline: number | null;
  finishedAt: number | null;
  serverNow: number;
}

export interface PkResultRow {
  playerId: string;
  name: string;
  isHost: boolean;
  correct: number;
  total: number;
  answered: number;
  finished: boolean;
  durationMs: number;
  rank: number;
}

export interface PkResults {
  finishedAt: number;
  ranking: PkResultRow[];
  questions: Array<PkQuestionPublic & { correctAnswer: string[]; explanation: string }>;
}

export interface PkSnapshot {
  room: PkRoomInfo;
  players: PkPlayerPublic[];
  questions: PkQuestionPublic[];
  me: { id: string; name: string; isHost: boolean; answers: Record<string, PkMyAnswer> } | null;
  results?: PkResults;
}

export interface PkJoinSuccess {
  ok: true;
  playerId: string;
  token: string;
  name: string;
}

export interface PkJoinFailure {
  ok: false;
  error: string;
}

export interface PkAnswerFeedback {
  ok: true;
  qid: string;
  correct: boolean;
  correctAnswer: string[];
  explanation: string;
  answered: number;
  total: number;
  finished: boolean;
}

export type PkAnswerResult = PkAnswerFeedback | { ok: false; error: string };

interface InternalPlayer {
  id: string;
  token: string;
  name: string;
  isHost: boolean;
  joinedAt: number;
  answers: Record<string, { choice: string[]; correct: boolean; at: number }>;
  finishedAt: number | null;
}

function randomToken(): string {
  const bytes = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && 'getRandomValues' in crypto) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function cleanName(name: unknown): string {
  return String(name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().replace(/\s+/g, ' ').slice(0, 12);
}

function uniqueName(players: InternalPlayer[], base: string): string {
  const names = new Set(players.map((p) => p.name));
  if (!names.has(base)) return base;
  for (let i = 2; i < 100; i++) {
    const candidate = `${base}(${i})`;
    if (!names.has(candidate)) return candidate;
  }
  return `${base}(${randomToken().slice(0, 2)})`;
}

/** 从题库里抽一套适合 PK 的客观题（单选/多选/判断），题目带答案与解析由主机的引擎保管，不下发。 */
export function selectPkQuestions(
  subjects: Subject[],
  subjectId: string,
  count: number,
): { questions: PkQuestionFull[]; subjectName: string; available: number } {
  const chosen = subjectId === PK_SUBJECT_ALL ? subjects : subjects.filter((s) => s.id === subjectId);
  const pool: { q: Question; subjectName: string }[] = [];
  for (const s of chosen) {
    for (const q of s.questions) {
      if (q.type !== 'single' && q.type !== 'multiple' && q.type !== 'judge') continue;
      const answer = Array.isArray(q.answer) ? q.answer.map((a) => String(a).trim()) : [];
      if (!answer.length) continue;
      if ((q.type === 'single' || q.type === 'multiple') && (!q.options || q.options.length < 2)) continue;
      pool.push({ q, subjectName: s.name });
    }
  }
  // Fisher-Yates
  const shuffled = [...pool];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const picked = shuffled.slice(0, Math.max(0, Math.min(count, shuffled.length)));
  const questions: PkQuestionFull[] = picked.map(({ q, subjectName }, index) => ({
    id: q.id,
    index,
    type: q.type as PkQuestionType,
    stem: q.stem,
    options: q.type === 'judge' ? undefined : q.options?.map((o) => ({ key: o.key, text: o.text })),
    ...(q.snippet ? { snippet: q.snippet } : {}),
    subjectName,
    answer: Array.isArray(q.answer) ? q.answer.map((a) => String(a).trim()) : [],
    explanation: q.explanation || '',
  }));
  return {
    questions,
    subjectName: subjectId === PK_SUBJECT_ALL ? '全部科目' : chosen[0]?.name || '题库',
    available: pool.length,
  };
}

export class PkRoom {
  readonly hostToken: string;
  readonly hostPlayerId = 'host';
  private subjectName: string;
  private questions: PkQuestionFull[];
  private secondsPerQuestion: number;
  private phase: PkPhase = 'lobby';
  private players: InternalPlayer[] = [];
  private startedAt: number | null = null;
  private deadline: number | null = null;
  private finishedAt: number | null = null;
  private readonly onUpdate?: () => void;

  constructor(opts: {
    hostName: string;
    subjectName: string;
    questions: PkQuestionFull[];
    secondsPerQuestion: number;
    onUpdate?: () => void;
  }) {
    if (!opts.questions.length) throw new Error('没有可用的 PK 题目');
    this.subjectName = opts.subjectName;
    this.questions = opts.questions;
    this.secondsPerQuestion = Math.max(5, Math.min(120, Math.floor(opts.secondsPerQuestion || 20)));
    this.onUpdate = opts.onUpdate;
    this.hostToken = `host-${randomToken()}`;
    this.players.push({
      id: this.hostPlayerId,
      token: this.hostToken,
      name: cleanName(opts.hostName) || '房主',
      isHost: true,
      joinedAt: Date.now(),
      answers: {},
      finishedAt: null,
    });
  }

  private emit() {
    try {
      this.onUpdate?.();
    } catch {
      // UI 刷新失败不影响状态机
    }
  }

  private totalSeconds(): number {
    return this.questions.length * this.secondsPerQuestion;
  }

  private findPlayerByToken(token: string | null | undefined): InternalPlayer | undefined {
    if (!token) return undefined;
    return this.players.find((p) => p.token === token);
  }

  private playerPublic(p: InternalPlayer): PkPlayerPublic {
    const entries = Object.entries(p.answers);
    return {
      id: p.id,
      name: p.name,
      isHost: p.isHost,
      answered: entries.length,
      correct: entries.filter(([, a]) => a.correct).length,
      finished: p.finishedAt !== null,
      finishedAt: p.finishedAt,
      durationMs: p.finishedAt !== null && this.startedAt !== null ? Math.max(0, p.finishedAt - this.startedAt) : null,
    };
  }

  private rankPlayers(): PkResultRow[] {
    const total = this.questions.length;
    const deadline = this.deadline ?? Date.now();
    const rows = this.players.map((p) => {
      const answers = Object.values(p.answers);
      const correct = answers.filter((a) => a.correct).length;
      const finish = p.finishedAt ?? deadline;
      const durationMs = this.startedAt !== null ? Math.max(0, finish - this.startedAt) : 0;
      return {
        playerId: p.id,
        name: p.name,
        isHost: p.isHost,
        correct,
        total,
        answered: answers.length,
        finished: p.finishedAt !== null,
        durationMs,
        rank: 0,
      };
    });
    rows.sort((a, b) => {
      if (b.correct !== a.correct) return b.correct - a.correct;
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      if (a.durationMs !== b.durationMs) return a.durationMs - b.durationMs;
      const pa = this.players.find((p) => p.id === a.playerId);
      const pb = this.players.find((p) => p.id === b.playerId);
      return (pa?.joinedAt ?? 0) - (pb?.joinedAt ?? 0);
    });
    rows.forEach((row, i) => {
      row.rank = i + 1;
    });
    return rows;
  }

  /** 每 200–300ms 调一次：检查总时限与“所有人都答完”。不调用则不会自动结算。 */
  tick(now = Date.now()): void {
    if (this.phase !== 'playing') return;
    const deadlineHit = this.deadline !== null && now >= this.deadline;
    const allFinished = this.players.length > 0 && this.players.every((p) => p.finishedAt !== null);
    if (deadlineHit || allFinished) {
      this.phase = 'finished';
      this.finishedAt = now;
      this.emit();
    }
  }

  join(rawName: unknown): PkJoinSuccess | PkJoinFailure {
    this.tick();
    if (this.phase !== 'lobby') return { ok: false, error: '这一局已经开始或结束了，等房主开下一局再加入吧。' };
    if (this.players.length >= PK_PLAYER_LIMIT) return { ok: false, error: `房间最多 ${PK_PLAYER_LIMIT} 人，已经满了。` };
    const base = cleanName(rawName);
    if (!base) return { ok: false, error: '请先起一个昵称（1–12 个字）。' };
    const name = uniqueName(this.players, base);
    const id = `p-${randomToken().slice(0, 8)}`;
    const token = randomToken();
    this.players.push({ id, token, name, isHost: false, joinedAt: Date.now(), answers: {}, finishedAt: null });
    this.emit();
    return { ok: true, playerId: id, token, name };
  }

  start(): { ok: true } | { ok: false; error: string } {
    this.tick();
    if (this.phase === 'playing') return { ok: false, error: '游戏已经在进行中。' };
    if (this.phase === 'finished') return { ok: false, error: '本局已结束，请先再来一局。' };
    if (this.players.length < 2) return { ok: false, error: '至少需要 2 名玩家（含房主）才能开始 PK。' };
    const now = Date.now();
    this.phase = 'playing';
    this.startedAt = now;
    this.deadline = now + this.totalSeconds() * 1000;
    this.finishedAt = null;
    for (const p of this.players) {
      p.answers = {};
      p.finishedAt = null;
    }
    this.emit();
    return { ok: true };
  }

  snapshotFor(token?: string | null): PkSnapshot {
    const now = Date.now();
    const me = this.findPlayerByToken(token);
    const questionsPublic: PkQuestionPublic[] = this.phase === 'lobby'
      ? []
      : this.questions.map(({ answer: _answer, explanation: _explanation, ...pub }) => pub);
    const snapshot: PkSnapshot = {
      room: {
        title: `${this.subjectName} · 局域网 PK`,
        subjectName: this.subjectName,
        questionCount: this.questions.length,
        secondsPerQuestion: this.secondsPerQuestion,
        totalSeconds: this.totalSeconds(),
        hostName: this.players.find((p) => p.isHost)?.name || '房主',
        phase: this.phase,
        startedAt: this.startedAt,
        deadline: this.deadline,
        finishedAt: this.finishedAt,
        serverNow: now,
      },
      players: this.players.map((p) => this.playerPublic(p)),
      questions: questionsPublic,
      me: me
        ? {
            id: me.id,
            name: me.name,
            isHost: me.isHost,
            answers: Object.fromEntries(
              Object.entries(me.answers).map(([qid, a]) => [qid, { choice: a.choice, correct: a.correct }]),
            ),
          }
        : null,
    };
    if (this.phase === 'finished') {
      snapshot.results = {
        finishedAt: this.finishedAt ?? now,
        ranking: this.rankPlayers(),
        questions: this.questions.map(({ answer, ...pub }) => ({ ...pub, correctAnswer: answer, explanation: this.questions.find((q) => q.id === pub.id)?.explanation || '' })),
      };
    }
    return snapshot;
  }

  getPlayerIdByToken(token: string | null | undefined): string | null {
    return this.findPlayerByToken(token)?.id ?? null;
  }

  answer(playerId: string, qid: string, rawChoice: unknown): PkAnswerResult {
    this.tick();
    if (this.phase !== 'playing') return { ok: false, error: '当前不在答题阶段。' };
    const player = this.players.find((p) => p.id === playerId);
    if (!player) return { ok: false, error: '玩家不存在或已离开房间。' };
    const q = this.questions.find((x) => x.id === qid);
    if (!q) return { ok: false, error: '题目不存在。' };
    if (player.answers[qid]) return { ok: false, error: '这道题已经作答过了。' };
    if (!Array.isArray(rawChoice) || rawChoice.length === 0) return { ok: false, error: '请选择一个答案。' };
    let choice = [...new Set(rawChoice.map((x) => String(x).trim()).filter(Boolean))];
    if (q.type === 'judge') {
      const mapped = choice.map((c) => (['正确', '对', 'true', '√'].includes(c) ? '正确' : ['错误', '错', 'false', '×'].includes(c) ? '错误' : c));
      if (mapped.length !== 1 || !['正确', '错误'].includes(mapped[0])) return { ok: false, error: '判断题只能选择“正确”或“错误”。' };
      choice = mapped;
    } else {
      const valid = new Set((q.options || []).map((o) => o.key));
      if (choice.some((c) => !valid.has(c))) return { ok: false, error: '选项不存在。' };
      if (q.type === 'single' && choice.length !== 1) return { ok: false, error: '单选题只能选择一个选项。' };
    }
    const correctSet = new Set(q.answer);
    const correct = choice.length === correctSet.size && choice.every((c) => correctSet.has(c));
    const now = Date.now();
    player.answers[qid] = { choice, correct, at: now };
    const answered = Object.keys(player.answers).length;
    if (answered >= this.questions.length && player.finishedAt === null) {
      player.finishedAt = now;
    }
    this.tick(now);
    this.emit();
    return {
      ok: true,
      qid,
      correct,
      correctAnswer: [...q.answer],
      explanation: q.explanation || '',
      answered,
      total: this.questions.length,
      finished: player.finishedAt !== null,
    };
  }

  /** 玩家主动离开房间（大厅/游戏中/结算页均可）；房主不会被移除。 */
  leave(token: string): { ok: true } | { ok: false; error: string } {
    const player = this.findPlayerByToken(token);
    if (!player) return { ok: false, error: '玩家不存在。' };
    if (player.isHost) return { ok: false, error: '房主不能离开自己的房间，请关闭房间。' };
    this.players = this.players.filter((p) => p.id !== player.id);
    if (this.phase === 'playing' && this.players.length > 0 && this.players.every((p) => p.finishedAt !== null)) {
      this.tick();
    }
    this.emit();
    return { ok: true };
  }

  /** 房主在结算页点“再来一局”：保留玩家和 token，换一套题，回到大厅。 */
  rematch(questions: PkQuestionFull[], subjectName: string): { ok: true } | { ok: false; error: string } {
    if (!questions.length) return { ok: false, error: '没有可用的新题目。' };
    this.questions = questions;
    this.subjectName = subjectName;
    this.phase = 'lobby';
    this.startedAt = null;
    this.deadline = null;
    this.finishedAt = null;
    for (const p of this.players) {
      p.answers = {};
      p.finishedAt = null;
    }
    this.emit();
    return { ok: true };
  }
}
