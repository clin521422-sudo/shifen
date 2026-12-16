import type { GradeResult, Question, UserAnswer, Verdict } from '../types';

/** 保守的答案归一化：忽略大小写、空白、常见标点与常见符号写法差异 */
export function normalizeAnswer(value: string): string {
  let s = String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .trim();
  s = s.replace(/^["'“”‘’]+|["'“”‘’]+$/g, '');
  s = s.replace(/\s+/g, '');
  s = s.replace(/[。．.；;，,、]+$/g, '');
  s = s.replace(/<->|<=>|↔|⇔/g, '↔');
  s = s.replace(/->|=>|→|⇒|⟶/g, '→');
  s = s.replace(/<=|≤/g, '≤');
  s = s.replace(/>=|≥/g, '≥');
  s = s.replace(/&&/g, '∧').replace(/\|\|/g, '∨');
  // 逻辑/量词题的常见键盘写法与中文连接词：~、! 视作 ¬；&、且 视作 ∧；|、或 视作 ∨
  s = s.replace(/~/g, '¬').replace(/!/g, '¬').replace(/&/g, '∧').replace(/\|/g, '∨');
  s = s.replace(/且/g, '∧').replace(/或/g, '∨');
  return s;
}

/** 纯数字答案支持 0.5 / .5 / 0.50 等价（带百分号时仅与百分号答案互通） */
function numericEquivalent(a: string, b: string): boolean {
  const parse = (x: string) => {
    const pct = x.endsWith('%');
    const body = pct ? x.slice(0, -1) : x;
    if (!/^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(body)) return null;
    const n = Number(body);
    if (!Number.isFinite(n)) return null;
    return { n, pct };
  };
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return false;
  return pa.pct === pb.pct && Math.abs(pa.n - pb.n) < 1e-9;
}

export function blankMatches(user: string, expected: string, alternatives: string[] = []): boolean {
  const u = normalizeAnswer(user);
  if (!u) return false;
  const candidates = [expected, ...alternatives];
  for (const c of candidates) {
    const n = normalizeAnswer(c);
    if (!n) continue;
    if (u === n) return true;
    if (numericEquivalent(u, n)) return true;
  }
  return false;
}

export function keywordCoverage(
  userText: string,
  keyPoints: string[] = [],
): { matched: number; total: number; ratio: number; matchedPoints: string[]; missingPoints: string[] } {
  const user = normalizeAnswer(userText);
  const points = keyPoints.filter((k) => k && k.trim());
  const matchedPoints: string[] = [];
  const missingPoints: string[] = [];
  for (const point of points) {
    const p = normalizeAnswer(point);
    if (p && user.includes(p)) matchedPoints.push(point);
    else missingPoints.push(point);
  }
  const total = points.length;
  return {
    matched: matchedPoints.length,
    total,
    ratio: total ? matchedPoints.length / total : 0,
    matchedPoints,
    missingPoints,
  };
}

export function normalizeCode(value: string): string {
  return String(value ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n\r]*/g, '')
    .replace(/\s+/g, '')
    .trim();
}

export function codeExactMatch(userCode: string, referenceCode: string): boolean {
  const u = normalizeCode(userCode);
  return !!u && u === normalizeCode(referenceCode);
}

export function isAnswerEmpty(question: Question, answer?: UserAnswer): boolean {
  if (!answer) return true;
  if (question.type === 'single' || question.type === 'multiple' || question.type === 'judge') {
    return !answer.choice || answer.choice.length === 0;
  }
  if (question.type === 'fill') {
    return !answer.blanks || answer.blanks.every((b) => !String(b ?? '').trim());
  }
  return !String(answer.text ?? '').trim();
}

export function expectedChoiceKeys(question: Question): string[] {
  return Array.isArray(question.answer) ? question.answer : [];
}

export function expectedBlanks(question: Question): { answer: string; alternatives?: string[] }[] {
  return question.blanks ?? [];
}

/** 本地可判定的题型（选择/判断/填空）以及代码完全一致；简答与不完全一致的代码交给 AI 或自评 */
export function gradeLocalQuestion(question: Question, answer: UserAnswer): GradeResult {
  const type = question.type;
  if (type === 'single' || type === 'multiple' || type === 'judge') {
    const selected = answer.choice ?? [];
    const expected = expectedChoiceKeys(question);
    if (selected.length === 0) {
      return { verdict: 'wrong', ratio: 0, source: 'local', feedback: '还没有作答。' };
    }
    const selectedSet = new Set(selected);
    const expectedSet = new Set(expected);
    const exact = selectedSet.size === expectedSet.size && [...expectedSet].every((k) => selectedSet.has(k));
    if (exact) return { verdict: 'correct', ratio: 1, source: 'local', feedback: '' };

    let feedback = '';
    if (type === 'multiple') {
      const missing = expected.filter((k) => !selectedSet.has(k));
      const extra = selected.filter((k) => !expectedSet.has(k));
      const parts: string[] = [];
      if (missing.length) parts.push(`少选了 ${missing.join('、')}`);
      if (extra.length) parts.push(`多选了 ${extra.join('、')}`);
      feedback = parts.length ? `${parts.join('；')}。多选题需要全部选对。` : '选项组合不正确。';
    }
    return { verdict: 'wrong', ratio: 0, source: 'local', feedback };
  }

  if (type === 'fill') {
    const blanks = expectedBlanks(question);
    const userBlanks = answer.blanks ?? [];
    const results = blanks.map((blank, i) => blankMatches(userBlanks[i] ?? '', blank.answer, blank.alternatives));
    const correctCount = results.filter(Boolean).length;
    const total = blanks.length || 1;
    const ratio = correctCount / total;
    if (correctCount === total && total > 0) {
      return { verdict: 'correct', ratio: 1, source: 'local', feedback: '', blankResults: results };
    }
    return {
      verdict: correctCount > 0 ? 'partial' : 'wrong',
      ratio,
      source: 'local',
      feedback: correctCount > 0 ? `答对 ${correctCount}/${total} 个空。` : '没有答对任何空。',
      blankResults: results,
    };
  }

  if (type === 'short') {
    const coverage = keywordCoverage(answer.text ?? '', question.keyPoints ?? []);
    return {
      verdict: 'wrong',
      ratio: 0,
      source: 'local',
      needsSelf: true,
      keywordCoverage: coverage.ratio,
      feedback: `本地要点覆盖 ${coverage.matched}/${coverage.total}，仅供参考，请对照参考答案自评或让 AI 判题。`,
    };
  }

  if (type === 'code') {
    const reference = question.program?.fullCode ?? '';
    if (reference && codeExactMatch(answer.text ?? '', reference)) {
      return { verdict: 'correct', ratio: 1, source: 'local', feedback: '与参考代码逐 token 一致。' };
    }
    return {
      verdict: 'wrong',
      ratio: 0,
      source: 'local',
      needsSelf: true,
      feedback: '本地仅能检查“与参考代码逐 token 一致”；变量名或写法不同请让 AI 判题或对照参考代码自评。',
    };
  }

  return { verdict: 'wrong', ratio: 0, source: 'local', feedback: '暂不支持该题型。' };
}

export function formatOptionText(question: Question, key: string): string {
  const opt = question.options?.find((o) => o.key === key);
  return opt ? `${key}. ${opt.text}` : key;
}

export function formatReferenceAnswer(question: Question): string {
  switch (question.type) {
    case 'single':
    case 'multiple':
      return expectedChoiceKeys(question)
        .map((k) => formatOptionText(question, k))
        .join('；');
    case 'judge':
      return expectedChoiceKeys(question).join('');
    case 'fill':
      return expectedBlanks(question)
        .map((b, i) => `第${i + 1}空：${b.answer}`)
        .join('；');
    case 'short':
      return typeof question.answer === 'string' ? question.answer : '';
    case 'code':
      return question.program?.fullCode ?? '';
    default:
      return '';
  }
}

/** 给 AI 阅卷用的纯文本参考答案 */
export function referenceAnswerForAI(question: Question): string {
  if (question.type === 'fill') {
    return expectedBlanks(question)
      .map((b, i) => `第${i + 1}空：${b.answer}${b.alternatives?.length ? `（也可接受：${b.alternatives.join('、')}）` : ''}`)
      .join('\n');
  }
  if (question.type === 'code') {
    return question.program?.fullCode ?? '';
  }
  return formatReferenceAnswer(question);
}

export function formatUserAnswer(question: Question, answer: UserAnswer | undefined): string {
  if (!answer) return '未作答';
  if (question.type === 'single' || question.type === 'multiple' || question.type === 'judge') {
    const selected = answer.choice ?? [];
    if (!selected.length) return '未作答';
    return selected.map((k) => formatOptionText(question, k)).join('；');
  }
  if (question.type === 'fill') {
    const blanks = answer.blanks ?? [];
    if (blanks.every((b) => !String(b ?? '').trim())) return '未作答';
    return blanks.map((b, i) => `第${i + 1}空：${b || '（空）'}`).join('；');
  }
  const text = String(answer.text ?? '').trim();
  return text || '未作答';
}

export function verdictLabel(verdict: Verdict | 'pending'): string {
  switch (verdict) {
    case 'correct':
      return '回答正确';
    case 'partial':
      return '部分正确';
    case 'wrong':
      return '回答错误';
    case 'pending':
      return '待批改';
    default:
      return '';
  }
}
