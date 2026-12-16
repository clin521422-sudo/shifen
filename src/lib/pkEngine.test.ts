import { describe, expect, it } from 'vitest';
import {
  PK_SUBJECT_ALL,
  PkRoom,
  selectPkQuestions,
} from './pkEngine';
import { createPkRequestHandler } from './pkServer';
import type { Question, Subject } from '../types';
import type { LanRequestEvent } from './lanHttpServer';

function q(partial: Partial<Question> & Pick<Question, 'id' | 'type' | 'stem' | 'answer'>): Question {
  return {
    chapter: 'ch1',
    difficulty: 1,
    explanation: `解析 ${partial.id}`,
    source: 'test',
    ...partial,
  } as Question;
}

function makeSubject(id: string, name: string, questions: Question[]): Subject {
  return { id, name, shortName: name, description: '', sourceNote: '', chapters: [{ id: 'ch1', name: '第一章' }], questions };
}

const s1 = makeSubject('s1', '科目一', [
  q({ id: 's1-1', type: 'single', stem: '单选1', options: [{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }], answer: ['A'] }),
  q({ id: 's1-2', type: 'multiple', stem: '多选1', options: [{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }, { key: 'C', text: 'c' }], answer: ['A', 'C'] }),
  q({ id: 's1-3', type: 'judge', stem: '判断1', answer: ['正确'] }),
  q({ id: 's1-4', type: 'short', stem: '简答1', answer: '答案' }),
  q({ id: 's1-5', type: 'fill', stem: '填空1 ______', blanks: [{ answer: 'x' }] }),
  q({ id: 's1-6', type: 'code', stem: '程序1', program: { fullCode: 'x', clozeCode: '{{1}}', blanks: [{ id: 1, answer: 'x' }] } }),
]);
const s2 = makeSubject('s2', '科目二', [
  q({ id: 's2-1', type: 'judge', stem: '判断2', answer: ['错误'] }),
  q({ id: 's2-2', type: 'single', stem: '单选2', options: [{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }], answer: ['B'] }),
]);
const subjects = [s1, s2];

function makeRoom(questionCount = 3) {
  const picked = selectPkQuestions(subjects, PK_SUBJECT_ALL, questionCount);
  const room = new PkRoom({ hostName: '房主', subjectName: picked.subjectName, questions: picked.questions, secondsPerQuestion: 20 });
  return { room, picked };
}

describe('selectPkQuestions', () => {
  it('只抽单选/多选/判断，按题量截断并带科目名，不把答案放进公开题', () => {
    const res = selectPkQuestions(subjects, PK_SUBJECT_ALL, 10);
    expect(res.subjectName).toBe('全部科目');
    expect(res.available).toBe(5); // s1: 3, s2: 2；short/fill/code 排除
    expect(res.questions).toHaveLength(5);
    expect(res.questions.every((x) => ['single', 'multiple', 'judge'].includes(x.type))).toBe(true);
    expect(new Set(res.questions.map((x) => x.id)).size).toBe(5);
    const single = selectPkQuestions(subjects, 's2', 10);
    expect(single.subjectName).toBe('科目二');
    expect(single.questions.map((x) => x.id).sort()).toEqual(['s2-1', 's2-2']);
    expect(selectPkQuestions(subjects, 's1', 2).questions).toHaveLength(2);
    expect(selectPkQuestions(subjects, 'nope', 10).questions).toHaveLength(0);
  });
});

describe('PkRoom 状态机', () => {
  it('至少 2 人才能开始；加入返回 token；房间最多 8 人', () => {
    const { room } = makeRoom(2);
    expect(room.start().ok).toBe(false);
    const joined = room.join('小明');
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;
    expect(room.snapshotFor(joined.token)?.me?.name).toBe('小明');
    for (let i = 0; i < 6; i++) expect(room.join(`玩家${i}`).ok).toBe(true);
    const full = room.join('第九人');
    expect(full.ok).toBe(false);
    if (!full.ok) expect(full.error).toContain('最多 8 人');
    expect(room.start().ok).toBe(true);
  });

  it('作答：单选/多选/判断判分、不能重复作答、答对数和完成状态正确', () => {
    const picked = selectPkQuestions(subjects, 's1', 3);
    const room = new PkRoom({ hostName: '房主', subjectName: '科目一', questions: picked.questions, secondsPerQuestion: 20 });
    const joined = room.join('小明');
    if (!joined.ok) throw new Error('join failed');
    expect(room.start().ok).toBe(true);
    // 题目是随机顺序；按题型取题，避免依赖洗牌结果
    const q1 = picked.questions.find((x) => x.type === 'single')!;
    const q2 = picked.questions.find((x) => x.type === 'multiple')!;
    const q3 = picked.questions.find((x) => x.type === 'judge')!;
    expect(q1 && q2 && q3).toBeTruthy();
    const host = room.answer('host', q1.id, [q1.answer[0]]);
    expect(host.ok).toBe(true);
    if (host.ok) expect(host.correct).toBe(true);
    expect(room.answer('host', q1.id, [q1.answer[0]]).ok).toBe(false);
    const wrong = room.answer(joined.playerId, q2.id, ['__nope__']);
    expect(wrong.ok).toBe(false);
    const rightMulti = room.answer(joined.playerId, q2.id, q2.answer);
    expect(rightMulti.ok).toBe(true);
    if (rightMulti.ok) expect(rightMulti.correctAnswer.sort()).toEqual([...q2.answer].sort());
    const judge = room.answer(joined.playerId, q3.id, ['错误']);
    expect(judge.ok).toBe(true);
    if (judge.ok) expect(judge.correct).toBe(judge.correctAnswer[0] === '错误');
    const snap = room.snapshotFor(joined.token);
    expect(snap.questions.every((x) => !('answer' in x))).toBe(true);
    expect(JSON.stringify(snap.questions)).not.toContain('correctAnswer');
    expect(snap.me?.answers[q2.id].correct).toBe(true);
    expect(snap.players.find((p) => p.id === joined.playerId)?.correct).toBeGreaterThan(0);
  });

  it('所有人都答完后自动结束，并生成结果与排名（答对多者在前，同分用时短者在前）', () => {
    const picked = selectPkQuestions(subjects, 's1', 2);
    const room = new PkRoom({ hostName: '房主', subjectName: '科目一', questions: picked.questions, secondsPerQuestion: 20 });
    const joined = room.join('小明');
    if (!joined.ok) throw new Error('join failed');
    expect(room.start().ok).toBe(true);
    // 房主全对
    for (const x of picked.questions) expect(room.answer('host', x.id, x.answer).ok).toBe(true);
    // 小明全错但答完
    for (const x of picked.questions) {
      const wrongChoice = x.type === 'judge' ? [x.answer[0] === '正确' ? '错误' : '正确'] : [x.options?.find((o) => !x.answer.includes(o.key))?.key || x.options?.[0].key || 'A'];
      expect(room.answer(joined.playerId, x.id, wrongChoice).ok).toBe(true);
    }
    room.tick();
    const snap = room.snapshotFor(joined.token);
    expect(snap.room.phase).toBe('finished');
    expect(snap.results?.ranking[0].name).toBe('房主');
    expect(snap.results?.ranking[0].correct).toBe(2);
    expect(snap.results?.ranking[1].correct).toBe(0);
    expect(snap.room.deadline).not.toBeNull();
  });

  it('超过总时限后 tick 自动结算；未答完玩家保留当前答对数', () => {
    const picked = selectPkQuestions(subjects, 's1', 2);
    const room = new PkRoom({ hostName: '房主', subjectName: '科目一', questions: picked.questions, secondsPerQuestion: 5 });
    const joined = room.join('小明');
    if (!joined.ok) throw new Error('join failed');
    expect(room.start().ok).toBe(true);
    room.answer('host', picked.questions[0].id, picked.questions[0].answer);
    room.tick(Date.now() + 11_000);
    const snap = room.snapshotFor(joined.token);
    expect(snap.room.phase).toBe('finished');
    expect(snap.results?.ranking.find((r) => r.name === '房主')?.correct).toBe(1);
    expect(snap.results?.ranking.find((r) => r.name === '小明')?.finished).toBe(false);
  });

  it('结算页答案与解析可查看；房主 rematch 保留玩家与 token 并回到大厅', () => {
    const { room, picked } = makeRoom(1);
    const joined = room.join('小明');
    if (!joined.ok) throw new Error('join failed');
    expect(room.start().ok).toBe(true);
    for (const x of picked.questions) room.answer('host', x.id, x.answer);
    for (const x of picked.questions) room.answer(joined.playerId, x.id, x.type === 'judge' ? ['错误'] : [x.options?.[0].key || 'A']);
    room.tick();
    const done = room.snapshotFor(joined.token);
    expect(done.results?.questions[0].correctAnswer).toEqual(picked.questions[0].answer);
    expect(done.results?.questions[0].explanation).toBeTruthy();
    // rematch
    const next = selectPkQuestions(subjects, 's2', 1);
    expect(room.rematch(next.questions, next.subjectName).ok).toBe(true);
    const lobby = room.snapshotFor(joined.token);
    expect(lobby.room.phase).toBe('lobby');
    expect(lobby.me?.id).toBe(joined.playerId);
    expect(lobby.players).toHaveLength(2);
    expect(lobby.questions).toHaveLength(0);
    expect(room.start().ok).toBe(true);
  });

  it('玩家主动 leave 后被移除；房主不可 leave', () => {
    const { room } = makeRoom(1);
    const joined = room.join('小明');
    if (!joined.ok) throw new Error('join failed');
    expect(room.leave(room.hostToken).ok).toBe(false);
    expect(room.leave(joined.token).ok).toBe(true);
    expect(room.getPlayerIdByToken(joined.token)).toBeNull();
    expect(room.leave('bogus').ok).toBe(false);
  });
});

function ev(method: string, path: string, query: Record<string, string> = {}, body?: unknown): LanRequestEvent {
  return {
    requestId: 'req-' + Math.random(),
    method,
    path,
    query,
    headers: { 'content-type': 'application/json' },
    bodyText: body === undefined ? undefined : JSON.stringify(body),
  };
}

function parseBody(res: { bodyText?: string }): Record<string, unknown> {
  return JSON.parse(res.bodyText || '{}') as Record<string, unknown>;
}

describe('createPkRequestHandler（本地 HTTP 协议）', () => {
  it('OPTIONS 预检、join、state、answer、leave 全流程与 CORS', async () => {
    const { room } = makeRoom(2);
    const handler = createPkRequestHandler(room);
    const opt = await handler(ev('OPTIONS', '/pk/join'));
    expect(opt.status).toBe(204);
    expect(opt.headers['access-control-allow-origin']).toBe('*');

    const joinRes = await handler(ev('POST', '/pk/join', {}, { name: '小明' }));
    expect(joinRes.status).toBe(200);
    const join = parseBody(joinRes);
    expect(join.ok).toBe(true);
    expect(typeof join.token).toBe('string');
    expect((join.snapshot as { room: { phase: string } }).room.phase).toBe('lobby');

    const stateRes = await handler(ev('GET', '/pk/state', { token: String(join.token) }));
    expect(stateRes.status).toBe(200);
    expect(parseBody(stateRes).ok).toBe(true);
    expect(stateRes.headers['access-control-allow-origin']).toBe('*');
    expect(stateRes.headers['content-type']).toContain('application/json');

    const badState = await handler(ev('GET', '/pk/state', { token: 'nope' }));
    expect(badState.status).toBe(401);

    expect(room.start().ok).toBe(true);
    const q1 = room.snapshotFor(null).questions[0];
    const choice = q1.type === 'judge' ? ['正确'] : [q1.options?.[0]?.key || 'A'];
    const ansRes = await handler(ev('POST', '/pk/answer', {}, { token: join.token, qid: q1.id, choice }));
    expect(ansRes.status).toBe(200);
    const ans = parseBody(ansRes);
    expect(ans.ok).toBe(true);
    expect(typeof ans.correct).toBe('boolean');
    expect(ans.snapshot).toBeTruthy();

    const leaveRes = await handler(ev('POST', '/pk/leave', {}, { token: join.token }));
    expect(leaveRes.status).toBe(200);
    expect(parseBody(leaveRes).ok).toBe(true);
    expect(room.getPlayerIdByToken(String(join.token))).toBeNull();

    const health = await handler(ev('GET', '/pk/health'));
    expect(parseBody(health).app).toBe('shifen-pk');
    const unknown = await handler(ev('GET', '/nope'));
    expect(unknown.status).toBe(404);
  });

  it('join 拒绝无效昵称与已开始的房间；answer 拒绝无效 token', async () => {
    const { room } = makeRoom(1);
    const handler = createPkRequestHandler(room);
    const blank = await handler(ev('POST', '/pk/join', {}, { name: '   ' }));
    const b = parseBody(blank);
    expect(b.ok).toBe(false);
    const joined = await handler(ev('POST', '/pk/join', {}, { name: 'A' }));
    expect(parseBody(joined).ok).toBe(true);
    expect(room.start().ok).toBe(true);
    const late = await handler(ev('POST', '/pk/join', {}, { name: '迟到' }));
    expect(parseBody(late).ok).toBe(false);
    const ans = await handler(ev('POST', '/pk/answer', {}, { token: 'bad', qid: 'x', choice: ['A'] }));
    expect(ans.status).toBe(401);
    const badJson = await handler({ ...ev('POST', '/pk/join'), bodyText: '{oops' });
    expect(badJson.status).toBe(400);
  });
});
