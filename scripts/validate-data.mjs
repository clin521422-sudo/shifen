#!/usr/bin/env node
// 拾分演示题库校验器（零依赖）
// 用法：node scripts/validate-data.mjs [discrete|software|java|os]
// 本仓库只带演示题库：保留完整结构校验，数量下限按演示规模调整为每科 6 题。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'public', 'data');
const PUBLIC_DIR = path.join(ROOT, 'public');
const ALL_SUBJECTS = ['discrete', 'software', 'java', 'os'];
const TYPES = new Set(['single', 'multiple', 'judge', 'fill', 'short', 'code']);
// 演示题库建议下限（仅用于提示，不是硬性错误；结构错误仍会失败）。
const SUBJECT_META = {
  discrete: { name: '离散数学', min: 6 },
  software: { name: '软件工程', min: 6 },
  java: { name: 'Java 程序设计', min: 6 },
  os: { name: '操作系统原理', min: 6 },
};

const target = process.argv[2];
if (target && !ALL_SUBJECTS.includes(target)) {
  console.error(`未知科目：${target}。可选：${ALL_SUBJECTS.join(', ')}`);
  process.exit(2);
}
const subjects = target ? [target] : ALL_SUBJECTS;

let totalErrors = 0;
let totalWarnings = 0;

function makeReporter(subject) {
  const errors = [];
  const warnings = [];
  const err = (where, msg) => errors.push(`  [ERROR] ${where}: ${msg}`);
  const warn = (where, msg) => warnings.push(`  [WARN ] ${where}: ${msg}`);
  return { errors, warnings, err, warn };
}

function validateSubject(subject) {
  const rep = makeReporter(subject);
  const { err, warn } = rep;
  const file = path.join(DATA_DIR, `${subject}.json`);
  if (!fs.existsSync(file)) {
    err('文件', `缺少 ${path.relative(ROOT, file)}`);
    return rep;
  }
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    err('JSON', `解析失败：${e.message}`);
    return rep;
  }

  // ---------- 顶层 ----------
  if (data.id !== subject) err('顶层', `id 应为 "${subject}"，实际为 ${JSON.stringify(data.id)}`);
  for (const field of ['name', 'shortName', 'description', 'sourceNote']) {
    if (typeof data[field] !== 'string' || !data[field].trim()) err('顶层', `缺少非空字段 ${field}`);
  }
  if (!Array.isArray(data.chapters) || data.chapters.length === 0) {
    err('chapters', '必须为非空数组');
    return rep;
  }
  const chapters = new Map();
  data.chapters.forEach((ch, i) => {
    const where = `chapters[${i}]`;
    if (!ch || typeof ch !== 'object') return err(where, '必须是对象');
    if (typeof ch.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(ch.id)) {
      err(where, `id 应为小写英文/数字/连字符，实际 ${JSON.stringify(ch.id)}`);
    } else if (chapters.has(ch.id)) {
      err(where, `章节 id 重复：${ch.id}`);
    } else {
      chapters.set(ch.id, ch);
    }
    if (typeof ch.name !== 'string' || !ch.name.trim()) err(where, 'name 不能为空');
  });
  if (!Array.isArray(data.questions)) {
    err('questions', '必须为数组');
    return rep;
  }

  const ids = new Map();
  const stems = new Map();
  const seenPerChapter = new Map();
  const typeCount = {};
  const chapterCount = {};
  let codeCount = 0;

  data.questions.forEach((q, i) => {
    const base = `questions[${i}]`;
    const where = `${base}${q && q.id ? ` (${q.id})` : ''}`;
    if (!q || typeof q !== 'object') return err(base, '必须是对象');
    // 公共字段
    if (typeof q.id !== 'string' || !q.id.trim()) {
      err(where, '缺少 id');
    } else {
      if (!q.id.startsWith(`${subject}-`)) err(where, `id 必须以 "${subject}-" 开头`);
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(q.id)) err(where, 'id 只能包含字母数字 . _ -');
      if (ids.has(q.id)) err(where, `id 重复，首次出现在 questions[${ids.get(q.id)}]`);
      else ids.set(q.id, i);
      if (q.id.length > 64) warn(where, 'id 过长');
    }
    if (typeof q.chapter !== 'string' || !chapters.has(q.chapter)) {
      err(where, `chapter 无效：${JSON.stringify(q.chapter)}（应为 ${[...chapters.keys()].join(' / ')}）`);
    } else {
      chapterCount[q.chapter] = (chapterCount[q.chapter] || 0) + 1;
    }
    if (!TYPES.has(q.type)) err(where, `type 无效：${JSON.stringify(q.type)}`);
    else typeCount[q.type] = (typeCount[q.type] || 0) + 1;
    if (![1, 2, 3].includes(q.difficulty)) err(where, `difficulty 必须为 1/2/3，实际 ${JSON.stringify(q.difficulty)}`);
    if (typeof q.stem !== 'string' || !q.stem.trim()) err(where, 'stem 不能为空');
    if (typeof q.explanation !== 'string' || !q.explanation.trim()) err(where, 'explanation 不能为空（每题都要有解析）');
    if (typeof q.source !== 'string' || !q.source.trim()) err(where, 'source 不能为空');

    const textFields = [
      ['stem', q.stem],
      ['explanation', q.explanation],
    ];
    if (Array.isArray(q.options)) q.options.forEach((o, oi) => textFields.push([`options[${oi}].text`, o && o.text]));
    if (Array.isArray(q.blanks)) q.blanks.forEach((b, bi) => textFields.push([`blanks[${bi}].answer`, b && b.answer]));
    for (const [name, value] of textFields) {
      if (typeof value !== 'string') continue;
      if (typeof value === 'string' && /<\s*(script|div|span|p|br|img|table|td|tr)\b/i.test(value)) {
        warn(where, `${name} 含 HTML 标签，请改为纯文本/轻量 Markdown`);
      }
      if (/正确答案[：:]|我的答案[：:]|AI讲解|答案解析[：:]|\u00a0|&nbsp;/.test(value)) {
        warn(where, `${name} 疑似残留网页内容（正确答案/我的答案/AI讲解/&nbsp; 等）`);
      }
    }

    if (q.images !== undefined) {
      if (!Array.isArray(q.images) || q.images.length === 0) warn(where, 'images 存在但不是非空数组');
      else {
        q.images.forEach((img, ii) => {
          if (typeof img !== 'string' || !img.startsWith('/assets/questions/')) {
            err(where, `images[${ii}] 必须以 /assets/questions/ 开头：${JSON.stringify(img)}`);
          } else {
            const rel = img.replace(/^\//, '');
            const abs = path.join(PUBLIC_DIR, rel);
            if (!fs.existsSync(abs)) err(where, `图片文件不存在：public/${rel}`);
          }
        });
      }
    }
    if (q.tags !== undefined && (!Array.isArray(q.tags) || q.tags.some((t) => typeof t !== 'string' || !t.trim()))) {
      err(where, 'tags 必须是非空字符串数组');
    }
    if (q.snippet !== undefined && (typeof q.snippet !== 'string' || !q.snippet.trim())) {
      err(where, 'snippet 必须是非空字符串');
    }
    if (q.snippetLanguage !== undefined && typeof q.snippetLanguage !== 'string') err(where, 'snippetLanguage 必须是字符串');

    // 题型校验
    if (q.type === 'single' || q.type === 'multiple') {
      if (!Array.isArray(q.options) || q.options.length < 2) {
        err(where, 'options 至少需要 2 个选项');
      } else {
        const keys = new Set();
        q.options.forEach((o, oi) => {
          if (!o || typeof o !== 'object') return err(where, `options[${oi}] 必须是对象`);
          if (typeof o.key !== 'string' || !o.key.trim()) err(where, `options[${oi}].key 不能为空`);
          else if (keys.has(o.key)) err(where, `选项 key 重复：${o.key}`);
          else keys.add(o.key);
          if (typeof o.text !== 'string' || !o.text.trim()) err(where, `options[${oi}].text 不能为空`);
        });
        if (!Array.isArray(q.answer) || q.answer.length === 0) {
          err(where, 'answer 必须是非空数组（选项 key）');
        } else {
          if (q.type === 'single' && q.answer.length !== 1) err(where, `单选题 answer 必须恰好 1 项，实际 ${q.answer.length} 项`);
          if (q.type === 'multiple' && q.answer.length < 2) warn(where, `多选题只有 ${q.answer.length} 个正确项，请确认不是单选`);
          if (new Set(q.answer).size !== q.answer.length) err(where, 'answer 中有重复项');
          q.answer.forEach((a) => {
            if (!keys.has(a)) err(where, `answer 中的 ${JSON.stringify(a)} 不在 options key 中`);
          });
        }
      }
    } else if (q.type === 'judge') {
      if (!Array.isArray(q.answer) || q.answer.length !== 1 || !['正确', '错误'].includes(q.answer[0])) {
        err(where, '判断题 answer 必须是 ["正确"] 或 ["错误"]');
      }
    } else if (q.type === 'fill') {
      if (!Array.isArray(q.blanks) || q.blanks.length === 0) {
        err(where, '填空题需要非空 blanks 数组');
      } else {
        q.blanks.forEach((b, bi) => {
          if (!b || typeof b !== 'object') return err(where, `blanks[${bi}] 必须是对象`);
          if (typeof b.answer !== 'string' || !b.answer.trim()) err(where, `blanks[${bi}].answer 不能为空`);
          if (b.alternatives !== undefined) {
            if (!Array.isArray(b.alternatives) || b.alternatives.some((a) => typeof a !== 'string')) {
              err(where, `blanks[${bi}].alternatives 必须是字符串数组`);
            }
          }
        });
      }
    } else if (q.type === 'short') {
      if (typeof q.answer !== 'string' || !q.answer.trim()) err(where, '简答题需要非空 answer');
      if (!Array.isArray(q.keyPoints) || q.keyPoints.length === 0) {
        err(where, '简答题需要非空 keyPoints（用于关键词辅助判分）');
      } else if (q.keyPoints.some((k) => typeof k !== 'string' || !k.trim())) {
        err(where, 'keyPoints 每项必须是非空字符串');
      } else if (q.keyPoints.length > 12) {
        warn(where, `keyPoints 有 ${q.keyPoints.length} 项，建议 2–8 项`);
      }
    } else if (q.type === 'code') {
      codeCount++;
      const p = q.program;
      if (!p || typeof p !== 'object') {
        err(where, '程序题缺少 program 对象');
      } else {
        if (p.language !== undefined && p.language !== 'java') warn(where, `program.language 目前只支持 java，实际 ${JSON.stringify(p.language)}`);
        if (typeof p.fullCode !== 'string' || !p.fullCode.trim()) err(where, 'program.fullCode 不能为空');
        if (typeof p.clozeCode !== 'string' || !p.clozeCode.trim()) err(where, 'program.clozeCode 不能为空');
        if (!Array.isArray(p.blanks) || p.blanks.length === 0) {
          err(where, 'program.blanks 必须是非空数组');
        } else if (typeof p.clozeCode === 'string' && typeof p.fullCode === 'string') {
          const seen = new Map();
          const re = /\{\{(\d+)\}\}/g;
          let m;
          while ((m = re.exec(p.clozeCode))) {
            const id = Number(m[1]);
            seen.set(id, (seen.get(id) || 0) + 1);
          }
          const blankIds = new Set();
          p.blanks.forEach((b, bi) => {
            if (!b || typeof b !== 'object') return err(where, `program.blanks[${bi}] 必须是对象`);
            if (!Number.isInteger(b.id) || b.id < 1) err(where, `program.blanks[${bi}].id 必须为正整数`);
            else if (blankIds.has(b.id)) err(where, `program.blanks id 重复：${b.id}`);
            else blankIds.add(b.id);
            if (typeof b.answer !== 'string' || !b.answer.trim()) err(where, `program.blanks[${bi}].answer 不能为空`);
            if (b.alternatives !== undefined && (!Array.isArray(b.alternatives) || b.alternatives.some((a) => typeof a !== 'string'))) {
              err(where, `program.blanks[${bi}].alternatives 必须是字符串数组`);
            }
            if (b.hint !== undefined && typeof b.hint !== 'string') err(where, `program.blanks[${bi}].hint 必须是字符串`);
            if (typeof b.answer === 'string' && typeof p.fullCode === 'string' && !p.fullCode.includes(b.answer.trim())) {
              warn(where, `program.blanks[${bi}].answer 未在 fullCode 中原样出现（${JSON.stringify(b.answer)}），若做了等价替换请确认`);
            }
          });
          for (const [id, count] of seen) {
            if (!blankIds.has(id)) err(where, `clozeCode 中的占位符 {{${id}}} 没有对应 blank`);
            if (count !== 1) err(where, `占位符 {{${id}}} 出现 ${count} 次，应恰好 1 次`);
          }
          for (const id of blankIds) {
            if (!seen.has(id)) err(where, `blank id=${id} 在 clozeCode 中没有占位符 {{${id}}}`);
          }
          if (p.fullCode.trim() === p.clozeCode.trim()) err(where, 'clozeCode 与 fullCode 相同，没有挖空');
        }
        if (p.sampleInput !== undefined && typeof p.sampleInput !== 'string') err(where, 'program.sampleInput 必须是字符串');
        if (p.sampleOutput !== undefined && typeof p.sampleOutput !== 'string') err(where, 'program.sampleOutput 必须是字符串');
        if (p.topic !== undefined && typeof p.topic !== 'string') err(where, 'program.topic 必须是字符串');
      }
    }

    // 重复题干（归一化后）
    if (typeof q.stem === 'string') {
      const norm = q.stem.replace(/\s+/g, '').replace(/[（(]\s*[)）]/g, '').slice(0, 160);
      if (norm.length > 8) {
        if (stems.has(norm)) warn(where, `题干疑似重复（仅空白/括号差异），另一题 ${stems.get(norm)}`);
        else stems.set(norm, q.id || `#${i}`);
      }
    }

    // 章节覆盖计数
    if (typeof q.chapter === 'string' && chapters.has(q.chapter)) {
      seenPerChapter.set(q.chapter, (seenPerChapter.get(q.chapter) || 0) + 1);
    }
  });

  for (const ch of chapters.keys()) {
    if (!seenPerChapter.get(ch)) warn('chapters', `章节 ${ch} 没有任何题目`);
  }
  if (data.questions.length < SUBJECT_META[subject].min) {
    warn('数量', `演示题库当前 ${data.questions.length} 题，少于演示建议量 ${SUBJECT_META[subject].min} 题`);
  }
  if (subject === 'java' && codeCount < 1) warn('数量', 'Java 演示题库建议至少保留 1 道程序题（code）');

  // 汇总
  const typeOrder = ['single', 'multiple', 'judge', 'fill', 'short', 'code'];
  const summary = typeOrder
    .filter((t) => typeCount[t])
    .map((t) => `${t}:${typeCount[t]}`)
    .join('  ');
  console.log(`\n=== ${subject} · ${data.name || SUBJECT_META[subject].name} ===`);
  console.log(`  文件：${path.relative(ROOT, file)}`);
  console.log(`  题目：${data.questions.length} 题（${summary}）`);
  console.log(`  章节：${data.chapters.map((c) => `${c.id}:${chapterCount[c.id] || 0}`).join('  ')}`);
  if (rep.errors.length) {
    console.log(`  错误：${rep.errors.length}`);
    rep.errors.slice(0, 80).forEach((e) => console.log(e));
    if (rep.errors.length > 80) console.log(`  ... 以及另外 ${rep.errors.length - 80} 条错误`);
  }
  if (rep.warnings.length) {
    console.log(`  警告：${rep.warnings.length}`);
    rep.warnings.slice(0, 40).forEach((w) => console.log(w));
    if (rep.warnings.length > 40) console.log(`  ... 以及另外 ${rep.warnings.length - 40} 条警告`);
  }
  if (!rep.errors.length) console.log('  ✅ 校验通过');
  return rep;
}

for (const subject of subjects) {
  const rep = validateSubject(subject);
  totalErrors += rep.errors.length;
  totalWarnings += rep.warnings.length;
}

console.log(`\n合计：${totalErrors} 个错误，${totalWarnings} 个警告`);
process.exit(totalErrors ? 1 : 0);
