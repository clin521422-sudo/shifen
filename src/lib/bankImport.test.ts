import { describe, expect, it } from 'vitest';
import { buildBankPrompt, parseBankImport, parseStoredBank, sanitizeStoredBanks } from './bankImport';
import type { Subject } from '../types';

const target: Subject = {
  id: 'java',
  name: 'Java 程序设计',
  shortName: 'Java',
  description: '',
  sourceNote: '',
  chapters: [{ id: 'ch1', name: '第一章 基础' }],
  questions: [],
};

function baseBank() {
  return {
    name: '数据库原理',
    shortName: '数据库',
    description: '测试题库',
    sourceNote: '测试资料',
    chapters: [{ id: 'ch1', name: '绪论' }],
    questions: [
      {
        chapter: 'ch1',
        type: 'single',
        stem: '数据库系统中最核心的软件是（ ）。',
        options: [
          { key: 'A', text: '操作系统' },
          { key: 'B', text: '数据库管理系统' },
          { key: 'C', text: '编译器' },
          { key: 'D', text: '浏览器' },
        ],
        answer: ['B'],
        explanation: 'DBMS 负责数据库管理。',
        source: '测试资料',
      },
      {
        chapter: 'ch1',
        type: 'multiple',
        stem: '下列属于数据库特点的有（ ）。',
        options: [
          { key: 'A', text: '数据结构化' },
          { key: 'B', text: '数据共享' },
          { key: 'C', text: '冗余高' },
          { key: 'D', text: '独立性高' },
        ],
        answer: ['A', 'B', 'D'],
        explanation: '数据库追求低冗余。',
        source: '测试资料',
      },
      {
        chapter: 'ch1',
        type: 'judge',
        stem: '关系就是二维表。（ ）',
        answer: ['正确'],
        explanation: '关系对应二维表。',
        source: '测试资料',
      },
      {
        chapter: 'ch1',
        type: 'fill',
        stem: '唯一标识元组的是 ______ 。',
        blanks: [{ answer: '主键', alternatives: ['主码'] }],
        explanation: '主键唯一标识元组。',
        source: '测试资料',
      },
      {
        chapter: 'ch1',
        type: 'short',
        stem: '简述主键和外键的区别。',
        answer: '主键唯一标识本表元组且不能为空；外键引用另一张表的主键。',
        keyPoints: ['唯一标识', '不能为空', '引用'],
        explanation: '完整性约束。',
        source: '测试资料',
      },
    ],
  };
}

describe('buildBankPrompt', () => {
  it('新建科目与追加模式的提示词都包含完整 JSON 要求和质量要求', () => {
    const newPrompt = buildBankPrompt({ mode: 'subject' });
    expect(newPrompt).toContain('只输出 JSON');
    expect(newPrompt).toContain('"name": "科目名称');
    expect(newPrompt).toContain('clozeCode');
    expect(newPrompt).toContain('单选');
    expect(newPrompt).toContain('质量要求');
    const appendPrompt = buildBankPrompt({
      mode: 'append',
      targetName: 'Java 程序设计',
      targetChapters: [{ id: 'ch1', name: '第一章 基础' }],
    });
    expect(appendPrompt).toContain('Java 程序设计');
    expect(appendPrompt).toContain('ch1（第一章 基础）');
    expect(appendPrompt).toContain('"chapters"');
    expect(appendPrompt).not.toContain('"name": "科目名称');
    expect(appendPrompt.length).toBeGreaterThan(1500);
  });
});

describe('parseBankImport', () => {
  it('新建科目：校验并生成带前缀的题目 id、章节与统计', () => {
    const res = parseBankImport(baseBank(), {
      mode: 'subject',
      bankId: 'custom-test-1',
      now: 1700000000000,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.bank.id).toBe('custom-test-1');
    expect(res.bank.mode).toBe('subject');
    expect(res.bank.questions).toHaveLength(5);
    expect(res.bank.questions.map((q) => q.id)).toEqual([
      'custom-test-1-q001',
      'custom-test-1-q002',
      'custom-test-1-q003',
      'custom-test-1-q004',
      'custom-test-1-q005',
    ]);
    expect(res.bank.questions[0].type).toBe('single');
    expect(res.bank.questions[1].answer).toEqual(['A', 'B', 'D']);
    expect(res.bank.questions[2].answer).toEqual(['正确']);
    expect(res.bank.questions[3].blanks).toEqual([{ answer: '主键', alternatives: ['主码'] }]);
    expect(res.bank.questions[4].keyPoints).toEqual(['唯一标识', '不能为空', '引用']);
    expect(res.bank.chapters).toEqual([{ id: 'ch1', name: '绪论' }]);
  });

  it('追加模式：沿用目标科目、合并章节、忽略题目 id 并写入 targetSubjectId', () => {
    const res = parseBankImport(
      {
        chapters: [{ id: 'ch1', name: '改名不应覆盖' }, { id: 'ch2', name: '第二章' }],
        questions: [
          { chapter: 'ch1', type: 'judge', stem: 'Java 是面向对象语言。（ ）', answer: ['正确'] },
          { chapter: 'ch2', type: 'single', stem: '用于定义类的关键字是（ ）', options: [{ key: 'A', text: 'class' }, { key: 'B', text: 'struct' }], answer: ['A'] },
          { chapter: 'ch3', type: 'fill', stem: 'Java 源文件扩展名是 ______ 。', answer: ['java'] },
        ],
      },
      {
        mode: 'append',
        target: { id: 'java', name: 'Java 程序设计', shortName: 'Java', chapters: [{ id: 'ch1', name: '第一章 基础' }] },
        bankId: 'append-test-1',
      },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.bank.mode).toBe('append');
    expect(res.bank.targetSubjectId).toBe('java');
    expect(res.bank.id).toBe('append-test-1');
    expect(res.bank.name).toBe('Java 程序设计 · 导入题目');
    expect(res.bank.shortName).toBe('Java');
    expect(res.bank.chapters.map((c) => c.name)).toEqual(['第一章 基础', '第二章', 'ch3']);
    expect(res.bank.questions[2].blanks).toEqual([{ answer: 'java' }]);
    expect(res.bank.questions[0].id).toBe('append-test-1-q001');
    expect(res.warnings.some((w) => w.includes('沿用原名称'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('自动创建'))).toBe(true);
  });

  it('程序题按 clozeCode 占位符严格校验', () => {
    const valid = {
      name: 'Java 程序',
      chapters: [{ id: 'ch1', name: '代码' }],
      questions: [
        {
          chapter: 'ch1',
          type: 'code',
          stem: '补全求和方法',
          explanation: '求和',
          source: '测试',
          program: {
            language: 'java',
            fullCode: 'class Main { static int sum(int a,int b){ return a+b; } }',
            clozeCode: 'class Main { static int sum(int a,int b){ return {{1}}; } }',
            blanks: [{ id: 1, answer: 'a+b' }],
          },
        },
      ],
    };
    const ok = parseBankImport(valid, { mode: 'subject', bankId: 'custom-code' });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.bank.questions[0].program?.blanks[0].answer).toBe('a+b');

    const bad = structuredClone(valid);
    bad.questions[0].program.clozeCode = 'class Main { }';
    const res = parseBankImport(bad, { mode: 'subject', bankId: 'custom-code' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/占位符/);
  });

  it('拒绝常见错误：缺名称、无效选项 key、单选多个答案、无效判断、空题目', () => {
    const noName = baseBank() as Partial<ReturnType<typeof baseBank>>;
    delete noName.name;
    let r = parseBankImport(noName, { mode: 'subject' });
    expect(r.ok).toBe(false);

    const badKey = baseBank();
    badKey.questions[0].answer = ['Z'];
    r = parseBankImport(badKey, { mode: 'subject' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('选项 key');

    const singleTwo = baseBank();
    singleTwo.questions[0].answer = ['A', 'B'];
    r = parseBankImport(singleTwo, { mode: 'subject' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('单选题必须恰好 1 个');

    const badJudge = baseBank();
    badJudge.questions[2].answer = ['也许'];
    r = parseBankImport(badJudge, { mode: 'subject' });
    expect(r.ok).toBe(false);

    r = parseBankImport({ name: '空题库', chapters: [], questions: [] }, { mode: 'subject' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('questions 不能为空');
  });

  it('容错：去掉答案字符串/数组下标写法差异、判断题“对/错”、answer 代替 blanks、缺解析提醒', () => {
    const res = parseBankImport(
      {
        name: '容错题库',
        chapters: [{ id: 'c1', name: '一' }],
        questions: [
          { chapter: 'c1', type: 'single', stem: 'A', options: [{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }], answer: 'B' },
          { chapter: 'c1', type: 'multiple', stem: 'B', options: [{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }, { key: 'C', text: 'c' }], answer: 'AC' },
          { chapter: 'c1', type: 'judge', stem: 'C', answer: ['错'] },
          { chapter: 'c1', type: 'fill', stem: 'D ______', answer: ['x'] },
        ],
      },
      { mode: 'subject', bankId: 'custom-loose' },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.bank.questions.map((q) => q.answer)).toEqual([['B'], ['A', 'C'], ['错误'], undefined]);
    expect(res.bank.questions[3].blanks).toEqual([{ answer: 'x' }]);
    expect(res.warnings.length).toBeGreaterThan(0);
  });

  it('自动补齐未声明章节与缺名称时的追加模式', () => {
    const res = parseBankImport(
      {
        questions: [{ chapter: '新章节', type: 'judge', stem: '对错题', answer: ['对'] }],
      },
      {
        mode: 'append',
        target: { id: 'discrete', name: '离散数学', shortName: '离散', chapters: [] },
        bankId: 'append-auto',
      },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.bank.chapters).toEqual([{ id: '新章节', name: '新章节' }]);
    expect(res.bank.name).toBe('离散数学 · 导入题目');
  });
});

describe('stored banks', () => {
  it('parseStoredBank 保留 id 并可往返', () => {
    const res = parseBankImport(baseBank(), { mode: 'subject', bankId: 'custom-store' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const stored = parseStoredBank(JSON.parse(JSON.stringify(res.bank)));
    expect(stored.ok).toBe(true);
    if (stored.ok) expect(stored.bank.questions.map((q) => q.id)).toEqual(res.bank.questions.map((q) => q.id));
  });

  it('sanitizeStoredBanks 丢弃无效/重复项，保留合法项', () => {
    const good = parseBankImport(baseBank(), { mode: 'subject', bankId: 'custom-good' });
    const other = parseBankImport(baseBank(), { mode: 'subject', bankId: 'custom-good2' });
    if (!good.ok || !other.ok) throw new Error('setup failed');
    const bad = { ...good.bank, id: 'custom-bad', questions: [{ id: 'x', chapter: 'nope', type: 'single', stem: 's', options: [], answer: ['A'] }] };
    const out = sanitizeStoredBanks([good.bank, good.bank, bad, { garbage: true }, other.bank]);
    expect(out.map((b) => b.id)).toEqual(['custom-good', 'custom-good2']);
  });
});
