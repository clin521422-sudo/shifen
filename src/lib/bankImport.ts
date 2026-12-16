import type { BankImportMode, Chapter, CustomBank, Difficulty, Option, QuestionType, RawQuestion, Subject } from '../types';

/**
 * 题库导入（不调用 AI）：
 * - 用户把 buildBankPrompt() 生成的提示词 + 自己的资料交给任意 AI，得到题库 JSON；
 * - 这里负责严格校验、生成稳定 id，并构建可持久化的 CustomBank；
 * - 支持两种去处：新建独立科目（subject）或追加到已有科目（append）。
 * 纯函数、无 React/DOM 依赖，便于单测与复用。
 */

const TYPES: QuestionType[] = ['single', 'multiple', 'judge', 'fill', 'short', 'code'];
const MAX_QUESTIONS = 1200;

class BankError extends Error {}

function fail(message: string): never {
  throw new BankError(message);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function reqRecord(v: unknown, label: string): Record<string, unknown> {
  if (!isRecord(v)) fail(`${label} 必须是对象`);
  return v;
}

function reqString(v: unknown, label: string): string {
  if (typeof v !== 'string' || !v.trim()) fail(`${label} 不能为空`);
  return v.trim();
}

function optString(v: unknown, label: string): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') fail(`${label} 必须是文本`);
  return v.trim();
}

function optStringArray(v: unknown, label: string): string[] | undefined {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v)) fail(`${label} 必须是字符串数组`);
  return v.map((item, i) => reqString(item, `${label}[${i}]`));
}

function normalizeDifficulty(v: unknown, label: string): Difficulty {
  if (v === undefined || v === null) return 2;
  if (v === 1 || v === 2 || v === 3) return v;
  if (typeof v === 'string') {
    const s = v.trim();
    if (s === '简单' || s === '容易' || s === 'easy') return 1;
    if (s === '中等' || s === '一般' || s === 'medium') return 2;
    if (s === '偏难' || s === '困难' || s === 'hard' || s === '难') return 3;
    const n = Number(s);
    if (n === 1 || n === 2 || n === 3) return n;
  }
  if (typeof v === 'number' && (v === 1 || v === 2 || v === 3)) return v;
  fail(`${label} 只能是 1（简单）/ 2（中等）/ 3（偏难）`);
}

function parseChapters(raw: unknown, label: string): Chapter[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) fail(`${label} 必须是数组`);
  const out: Chapter[] = [];
  const seen = new Set<string>();
  raw.forEach((item, i) => {
    const obj = reqRecord(item, `${label}[${i}]`);
    const id = reqString(obj.id, `${label}[${i}].id`);
    const name = reqString(obj.name, `${label}[${i}].name`);
    if (id.length > 80) fail(`${label}[${i}].id 过长`);
    if (seen.has(id)) fail(`${label} 中章节 id 重复：${id}`);
    seen.add(id);
    out.push({ id, name });
  });
  return out;
}

function parseOptions(raw: unknown, label: string): Option[] {
  if (!Array.isArray(raw) || raw.length < 2) fail(`${label} 至少需要 2 个选项`);
  if (raw.length > 10) fail(`${label} 选项不能超过 10 个`);
  const keys = new Set<string>();
  const options: Option[] = [];
  raw.forEach((item, i) => {
    const obj = reqRecord(item, `${label}[${i}]`);
    const key = reqString(obj.key, `${label}[${i}].key`);
    const text = reqString(obj.text, `${label}[${i}].text`);
    if (key.length > 8) fail(`${label}[${i}].key 过长`);
    if (keys.has(key)) fail(`${label} 中选项 key 重复：${key}`);
    keys.add(key);
    options.push({ key, text });
  });
  return options;
}

function parseAnswerKeys(raw: unknown, options: Option[], type: 'single' | 'multiple', label: string): string[] {
  const valid = new Set(options.map((o) => o.key));
  let keys: string[];
  if (Array.isArray(raw)) {
    keys = raw.map((item, i) => reqString(item, `${label}[${i}]`));
  } else if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s) fail(`${label} 不能为空`);
    if (s.includes(',') || s.includes('，') || s.includes('、')) {
      keys = s.split(/[,，、]/).map((x) => x.trim()).filter(Boolean);
    } else if (type === 'multiple' && [...s].every((ch) => valid.has(ch))) {
      keys = [...s];
    } else {
      keys = [s];
    }
  } else {
    fail(`${label} 必须是选项 key 数组`);
  }
  keys.forEach((k, i) => {
    if (!valid.has(k)) fail(`${label}[${i}] 不是有效选项 key：${k}`);
  });
  if (new Set(keys).size !== keys.length) fail(`${label} 不能有重复选项`);
  if (type === 'single' && keys.length !== 1) fail(`${label} 单选题必须恰好 1 个正确选项，实际 ${keys.length} 个`);
  if (type === 'multiple' && keys.length < 2) fail(`${label} 多选题至少需要 2 个正确选项；若只有一个正确答案请改成 single`);
  return keys;
}

function normalizeJudge(raw: unknown, label: string): '正确' | '错误' {
  const s = Array.isArray(raw) ? raw[0] : raw;
  if (s === true || s === false) return s ? '正确' : '错误';
  const t = String(s ?? '').trim().toLowerCase();
  if (['正确', '对', 'true', 't', 'yes', '√', '正确（√）'].includes(t)) return '正确';
  if (['错误', '错', 'false', 'f', 'no', '×', '错误（×）'].includes(t)) return '错误';
  fail(`${label} 必须是 ["正确"] 或 ["错误"]`);
}

function parseProgram(raw: unknown, label: string): NonNullable<RawQuestion['program']> {
  const p = reqRecord(raw, label);
  const fullCode = reqString(p.fullCode, `${label}.fullCode`);
  const clozeCode = reqString(p.clozeCode, `${label}.clozeCode`);
  if (fullCode === clozeCode) fail(`${label}.clozeCode 与 fullCode 相同，没有挖空`);
  if (!Array.isArray(p.blanks) || p.blanks.length === 0) fail(`${label}.blanks 必须是非空数组`);
  const blanks = p.blanks.map((item, i) => {
    const obj = reqRecord(item, `${label}.blanks[${i}]`);
    const id = obj.id;
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 1) fail(`${label}.blanks[${i}].id 必须为正整数`);
    const answer = reqString(obj.answer, `${label}.blanks[${i}].answer`);
    const blank: NonNullable<RawQuestion['program']>['blanks'][number] = { id, answer };
    if (obj.alternatives !== undefined) blank.alternatives = optStringArray(obj.alternatives, `${label}.blanks[${i}].alternatives`);
    if (obj.hint !== undefined) blank.hint = optString(obj.hint, `${label}.blanks[${i}].hint`);
    return blank;
  });
  const ids = new Set(blanks.map((b) => b.id));
  if (ids.size !== blanks.length) fail(`${label}.blanks 中 id 重复`);
  const placeholders = [...clozeCode.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
  if (placeholders.length === 0) fail(`${label}.clozeCode 中至少需要一个 {{n}} 占位符`);
  const placeholderSet = new Set(placeholders);
  placeholders.forEach((id) => {
    if (!ids.has(id)) fail(`${label}.clozeCode 中的 {{${id}}} 没有对应 blank`);
  });
  ids.forEach((id) => {
    if (!placeholderSet.has(id)) fail(`${label}.blanks 中的 id=${id} 在 clozeCode 中没有 {{${id}}} 占位符`);
  });
  const language = optString(p.language, `${label}.language`);
  if (language && language !== 'java') fail(`${label}.language 目前只支持 "java"`);
  const program: NonNullable<RawQuestion['program']> = {
    language: 'java',
    fullCode,
    clozeCode,
    blanks,
  };
  const topic = optString(p.topic, `${label}.topic`);
  if (topic) program.topic = topic;
  const sampleInput = optString(p.sampleInput, `${label}.sampleInput`);
  if (sampleInput !== undefined) program.sampleInput = sampleInput;
  const sampleOutput = optString(p.sampleOutput, `${label}.sampleOutput`);
  if (sampleOutput !== undefined) program.sampleOutput = sampleOutput;
  return program;
}

interface QuestionContext {
  id: string;
  index: number;
  chapter: string;
  sourceFallback: string;
  warnings: string[];
}

function parseQuestion(raw: unknown, label: string, ctx: QuestionContext): RawQuestion {
  const obj = reqRecord(raw, label);
  const type = obj.type;
  if (typeof type !== 'string' || !TYPES.includes(type as QuestionType)) {
    fail(`${label}.type 必须是 single / multiple / judge / fill / short / code 之一`);
  }
  const qtype = type as QuestionType;
  const stem = reqString(obj.stem, `${label}.stem`);
  if (stem.length > 12000) fail(`${label}.stem 过长（最多 12000 字）`);
  const explanation = optString(obj.explanation, `${label}.explanation`) ?? '';
  if (!explanation) ctx.warnings.push(`${label} 没有提供 explanation（解析）`);
  const source = optString(obj.source, `${label}.source`) || ctx.sourceFallback;
  const question: RawQuestion = {
    id: ctx.id,
    chapter: ctx.chapter,
    type: qtype,
    difficulty: normalizeDifficulty(obj.difficulty, `${label}.difficulty`),
    stem,
    explanation,
    source,
  };
  if (Array.isArray(obj.images) && obj.images.length) {
    ctx.warnings.push(`${label} 含有图片字段，导入不支持图片，已忽略；请把图片内容转写到题干`);
  }
  const tags = optStringArray(obj.tags, `${label}.tags`);
  if (tags?.length) question.tags = tags;
  const snippet = optString(obj.snippet, `${label}.snippet`);
  if (snippet) question.snippet = snippet;
  const snippetLanguage = optString(obj.snippetLanguage, `${label}.snippetLanguage`);
  if (snippetLanguage) question.snippetLanguage = snippetLanguage;

  if (qtype === 'single' || qtype === 'multiple') {
    const options = parseOptions(obj.options, `${label}.options`);
    question.options = options;
    question.answer = parseAnswerKeys(obj.answer, options, qtype, `${label}.answer`);
  } else if (qtype === 'judge') {
    question.answer = [normalizeJudge(obj.answer, `${label}.answer`)];
  } else if (qtype === 'fill') {
    let rawBlanks: unknown = obj.blanks;
    // 容错：允许 AI 把填空答案写成 answer: ["空1", "空2"]
    if (rawBlanks === undefined && Array.isArray(obj.answer)) {
      rawBlanks = (obj.answer as unknown[]).map((a) => ({ answer: a }));
      ctx.warnings.push(`${label} 用 answer 数组代替了 blanks，已自动转换`);
    }
    if (!Array.isArray(rawBlanks) || rawBlanks.length === 0) fail(`${label}.blanks 必须是非空数组`);
    question.blanks = rawBlanks.map((item, i) => {
      const b = reqRecord(item, `${label}.blanks[${i}]`);
      const blank: NonNullable<RawQuestion['blanks']>[number] = {
        answer: reqString(b.answer, `${label}.blanks[${i}].answer`),
      };
      if (b.alternatives !== undefined) blank.alternatives = optStringArray(b.alternatives, `${label}.blanks[${i}].alternatives`);
      return blank;
    });
  } else if (qtype === 'short') {
    question.answer = reqString(obj.answer, `${label}.answer`);
    const kp = optStringArray(obj.keyPoints, `${label}.keyPoints`);
    if (kp?.length) question.keyPoints = kp;
    else ctx.warnings.push(`${label} 没有提供 keyPoints（参考要点），AI/自评时提示会少一些`);
  } else if (qtype === 'code') {
    question.program = parseProgram(obj.program, `${label}.program`);
    question.answer = '参考代码见 program.fullCode；挖空模板见 program.clozeCode。';
  }
  return question;
}

function makeToken(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function normalizeShortName(raw: unknown, fallback: string): string {
  const s = optString(raw, 'shortName');
  return (s || fallback).slice(0, 8);
}

export interface BankImportTarget {
  id: string;
  name: string;
  shortName: string;
  chapters: Chapter[];
}

export interface BankImportOptions {
  mode: BankImportMode;
  /** append 模式必填：要追加到的科目 */
  target?: BankImportTarget;
  /** 测试用，可固定 id / 时间 */
  bankId?: string;
  now?: number;
}

export type BankImportResult =
  | { ok: true; bank: CustomBank; warnings: string[] }
  | { ok: false; error: string };

export function parseBankImport(raw: unknown, options: BankImportOptions): BankImportResult {
  try {
    const mode = options.mode;
    let wrapper: Record<string, unknown>;
    if (Array.isArray(raw)) {
      if (mode === 'subject') fail('新建科目模式需要一个包含 name、chapters、questions 的 JSON 对象，不能直接是题目数组');
      wrapper = { questions: raw };
    } else {
      wrapper = reqRecord(raw, '导入内容');
    }
    if (!Array.isArray(wrapper.questions)) fail('缺少 questions 数组');
    if (wrapper.questions.length === 0) fail('questions 不能为空');
    if (wrapper.questions.length > MAX_QUESTIONS) fail(`一次最多导入 ${MAX_QUESTIONS} 道题，当前 ${wrapper.questions.length} 道`);

    let target: BankImportTarget | undefined;
    if (mode === 'append') {
      if (!options.target) fail('追加模式需要指定目标科目');
      target = options.target;
      if (!target) fail('目标科目不存在');
    }

    const targetChapters = target ? target.chapters : [];
    const rawChapters = parseChapters(wrapper.chapters, 'chapters');
    const chapterMap = new Map<string, Chapter>();
    const chapterWarnings: string[] = [];
    for (const ch of targetChapters) chapterMap.set(ch.id, ch);
    for (const ch of rawChapters) {
      const existing = chapterMap.get(ch.id);
      if (existing) {
        if (existing.name !== ch.name) chapterWarnings.push(`章节 ${ch.id} 已存在，沿用原名称「${existing.name}」`);
      } else {
        chapterMap.set(ch.id, ch);
      }
    }

    const bankId = options.bankId || `${mode === 'append' ? 'append' : 'custom'}-${options.now ?? Date.now()}-${makeToken().slice(-4)}`;
    const defaultChapter = chapterMap.values().next().value?.id || 'ch1';

    const sourceFallback =
      mode === 'subject'
        ? optString(wrapper.sourceNote, 'sourceNote') || '用户导入的自定义题库'
        : target
          ? `用户导入并追加到「${target.name}」`
          : '用户导入';
    const warnings: string[] = [...chapterWarnings];
    const questions = wrapper.questions.map((item, i) => {
      const label = `questions[${i}]`;
      const obj = reqRecord(item, label);
      let chapter = typeof obj.chapter === 'string' && obj.chapter.trim() ? obj.chapter.trim() : '';
      if (!chapter) {
        chapter = defaultChapter;
        if (!chapterMap.has(chapter)) {
          chapterMap.set(chapter, { id: chapter, name: '全部题目' });
        }
        warnings.push(`${label} 没有 chapter，已放入「${chapterMap.get(chapter)?.name || chapter}」`);
      }
      if (!chapterMap.has(chapter)) {
        chapterMap.set(chapter, { id: chapter, name: chapter });
        warnings.push(`${label} 的章节 ${chapter} 未在 chapters 中声明，已自动创建`);
      }
      return parseQuestion(obj, label, {
        id: `${bankId}-q${String(i + 1).padStart(3, '0')}`,
        index: i,
        chapter,
        sourceFallback,
        warnings,
      });
    });

    let name: string;
    let shortName: string;
    let description: string;
    let sourceNote: string;
    if (mode === 'subject') {
      name = reqString(wrapper.name, 'name');
      shortName = normalizeShortName(wrapper.shortName, name);
      description = optString(wrapper.description, 'description') || `用户导入的自定义题库（${questions.length} 题）`;
      sourceNote = optString(wrapper.sourceNote, 'sourceNote') || '用户导入，AI 辅助整理；答案请自行核对';
    } else {
      if (!target) fail('目标科目不存在');
      name = `${target.name} · 导入题目`;
      shortName = target.shortName;
      description = optString(wrapper.description, 'description') || `追加到「${target.name}」的导入题目`;
      sourceNote = optString(wrapper.sourceNote, 'sourceNote') || `用户导入并追加到「${target.name}」`;
    }

    const chapters = [...chapterMap.values()];
    const bank: CustomBank = {
      id: bankId,
      mode,
      ...(mode === 'append' ? { targetSubjectId: target!.id } : {}),
      name,
      shortName,
      description,
      sourceNote,
      chapters,
      questions,
      createdAt: options.now ?? Date.now(),
    };
    return { ok: true, bank, warnings };
  } catch (e) {
    return { ok: false, error: e instanceof BankError ? e.message : '题库内容格式不正确，无法导入。' };
  }
}

/** 读取本地存储/备份里的已导入题库：必须已有稳定 id，保留 id 与题目 id。 */
export function parseStoredBank(raw: unknown): { ok: true; bank: CustomBank } | { ok: false; error: string } {
  try {
    const obj = reqRecord(raw, '题库');
    const mode = obj.mode;
    if (mode !== 'subject' && mode !== 'append') fail('题库 mode 必须是 subject 或 append');
    const id = reqString(obj.id, '题库 id');
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,90}$/.test(id)) fail('题库 id 格式不正确');
    const targetSubjectId = mode === 'append' ? reqString(obj.targetSubjectId, '题库 targetSubjectId') : undefined;
    if (!Array.isArray(obj.questions) || obj.questions.length === 0) fail('题库 questions 不能为空');
    if (obj.questions.length > MAX_QUESTIONS) fail('题库题目数量超出上限');
    const chapters = parseChapters(obj.chapters, '题库 chapters');
    if (!chapters.length) fail('题库 chapters 不能为空');
    const chapterIds = new Set(chapters.map((c) => c.id));
    const sourceFallback = optString(obj.sourceNote, '题库 sourceNote') || '用户导入的自定义题库';
    const warnings: string[] = [];
    const ids = new Set<string>();
    const questions = obj.questions.map((item, i) => {
      const qobj = reqRecord(item, `题库 questions[${i}]`);
      const qid = reqString(qobj.id, `题库 questions[${i}].id`);
      if (qid.length > 140) fail(`题库 questions[${i}].id 过长`);
      if (ids.has(qid)) fail(`题库中题目 id 重复：${qid}`);
      ids.add(qid);
      let chapter = typeof qobj.chapter === 'string' && qobj.chapter.trim() ? qobj.chapter.trim() : '';
      if (!chapter || !chapterIds.has(chapter)) {
        fail(`题库 questions[${i}].chapter 不在 chapters 中（${chapter || '空'}）`);
      }
      return parseQuestion(qobj, `题库 questions[${i}]`, { id: qid, index: i, chapter, sourceFallback, warnings });
    });
    const name = reqString(obj.name, '题库 name');
    const bank: CustomBank = {
      id,
      mode,
      ...(mode === 'append' ? { targetSubjectId } : {}),
      name,
      shortName: normalizeShortName(obj.shortName, name),
      description: optString(obj.description, '题库 description') || '',
      sourceNote: sourceFallback,
      chapters,
      questions,
      createdAt: typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) ? obj.createdAt : Date.now(),
    };
    return { ok: true, bank };
  } catch (e) {
    return { ok: false, error: e instanceof BankError ? e.message : '题库内容格式不正确' };
  }
}

export function sanitizeStoredBanks(raw: unknown): CustomBank[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomBank[] = [];
  const ids = new Set<string>();
  const qids = new Set<string>();
  for (const item of raw) {
    const parsed = parseStoredBank(item);
    if (!parsed.ok) continue;
    const bank = parsed.bank;
    if (ids.has(bank.id)) continue;
    if (bank.questions.some((q) => qids.has(q.id))) continue;
    ids.add(bank.id);
    for (const q of bank.questions) qids.add(q.id);
    out.push(bank);
  }
  return out;
}

export function existingAppendTargets(subjects: Subject[]): BankImportTarget[] {
  return subjects.map((s) => ({ id: s.id, name: s.name, shortName: s.shortName, chapters: s.chapters }));
}

/**
 * 生成给别的 AI 用的提示词。App 本身不调用 AI；用户复制后粘贴到任意聊天型 AI，
 * 再把 AI 输出的 JSON 粘回导入页即可。
 */
export function buildBankPrompt(options: {
  mode: BankImportMode;
  targetName?: string;
  targetChapters?: Chapter[];
}): string {
  const { mode } = options;
  const targetName = options.targetName || '目标科目';
  const existingChapters = (options.targetChapters || []).map((c) => `${c.id}（${c.name}）`).join('、');

  const header = mode === 'append'
    ? `你是一名严谨的大学课程出题/整理助手。请把我提供的资料整理成「拾分」App 可导入的题库 JSON，并追加到已有科目「${targetName}」。${existingChapters ? `\n该科目已有章节：${existingChapters}。如果新题属于已有章节，请直接使用对应章节 id；如果是新章节，请在 chapters 中补充新的 id 和名称。` : ''}`
    : '你是一名严谨的大学课程出题/整理助手。请把我提供的资料整理成「拾分」App 可导入的独立题库 JSON，作为一门新的自定义科目。';

  const wrapper = mode === 'append'
    ? `{
  "chapters": [ { "id": "ch1", "name": "第一章 ……" } ],
  "questions": [ /* 下面格式的题目 */ ]
}`
    : `{
  "name": "科目名称（例如：数据库原理）",
  "shortName": "2-4 字简称（例如：数据库）",
  "description": "一句话介绍",
  "sourceNote": "资料出处与整理说明",
  "chapters": [ { "id": "ch1", "name": "第一章 ……" } ],
  "questions": [ /* 下面格式的题目 */ ]
}`;

  const body = `【题目对象字段（所有题型通用）】
- "chapter": 章节 id（必须出现在 chapters 中）
- "type": "single" | "multiple" | "judge" | "fill" | "short" | "code"
- "difficulty": 1（简单）/ 2（中等）/ 3（偏难），可省略（默认 2）
- "stem": 题干（纯文本，不要 HTML；不要引用图片；如原题有图，请把图意转写进题干）
- "explanation": 解析（必须写，讲清为什么）
- "source": 题目来源（如“课堂练习”“老师课件”“教材第3章”，不知道可写“用户提供资料”）
- 不要输出 id（导入时系统会自动生成）；不要输出 images。

【各题型格式】
1. 单选：{ "type": "single", "stem": "……（ ）", "options": [{"key":"A","text":"……"},{"key":"B","text":"……"},{"key":"C","text":"……"},{"key":"D","text":"……"}], "answer": ["A"] }
2. 多选：{ "type": "multiple", "options": [...2~8 个选项...], "answer": ["A","C"] }（answer 至少 2 个选项 key）
3. 判断：{ "type": "judge", "stem": "……（ ）", "answer": ["正确"] }（只能是 ["正确"] 或 ["错误"]）
4. 填空：{ "type": "fill", "stem": "…… ______ …… ______ ……", "blanks": [{"answer":"第一空"},{"answer":"第二空","alternatives":["可接受的同义写法"]}] }
   - 每个 ______ 对应一个 blank；严格按出现顺序排列；alternatives 可选。
5. 简答/分析：{ "type": "short", "stem": "……", "answer": "完整参考答案（可分点）", "keyPoints": ["要点1","要点2","要点3"] }
   - keyPoints 写短词/短语，便于 AI 判题与自评；不要只写“略”。
6. 程序题（Java）：{ "type": "code", "stem": "题面 + 输入输出说明", "program": { "language": "java", "fullCode": "能直接编译运行的完整 Java 代码", "clozeCode": "把关键代码替换为 {{1}}、{{2}}… 的挖空模板", "blanks": [{"id":1,"answer":"被替换的原文","hint":"提示（可选）"}], "sampleInput": "示例输入（可选）", "sampleOutput": "示例输出（可选）" } }
   - clozeCode 中的每个 {{n}} 必须且只能对应 blanks 中一个 id；每个 blank 的 answer 应原样出现在 fullCode 中；fullCode 不能与 clozeCode 相同；class 名请用 Main（除非题目另有要求）。

【质量要求（非常重要）】
1. 只依据我提供的资料出题；资料没有的知识点不要编造，不确定的内容不要硬出题。
2. 每道题都必须有唯一确定的正确答案；出完后逐题自查：计算/推导/选项/答案/解析是否一致，单选是否只有一个正确答案，多选是否至少两个，填空题空数是否与 blanks 一致，程序题代码是否能编译、示例输出是否匹配。
3. 选项不要重复、不要出现“以上都对/都不对”这类依赖其他选项的表述（除非资料原文如此）。
4. 解析要具体，不能只写“见课本”；题干不要保留“单选题”“第X题”等原始标记；不要把答案直接写进题干。
5. 题量根据资料内容决定；每道题都要有教育价值，不要为凑数重复出题或出过于简单的送分题。
6. 只输出 JSON：不要 Markdown 代码块、不要 \`\`\` 围栏、不要任何解释文字或前后缀。`;

  return `${header}

${body}

【输出格式】
${wrapper}

现在请阅读我随后提供的资料（或本消息附带的资料），按以上要求输出 JSON。`;
}
