import { describe, expect, it } from 'vitest';
import {
  blankMatches,
  codeExactMatch,
  gradeLocalQuestion,
  isAnswerEmpty,
  keywordCoverage,
  normalizeAnswer,
  normalizeCode,
} from './grading';
import type { Question } from '../types';

function makeQ(partial: Partial<Question>): Question {
  return {
    id: 't-1',
    subjectId: 'discrete',
    chapter: 'ch1',
    type: 'single',
    difficulty: 1,
    stem: '题干',
    explanation: '解析',
    source: '测试',
    ...partial,
  };
}

describe('normalizeAnswer / blankMatches', () => {
  it('兼容逻辑符号的常见键盘写法（~、!、&、|、且、或）', () => {
    expect(blankMatches('~p→q', '¬p→q')).toBe(true);
    expect(blankMatches('!p→q', '¬p→q')).toBe(true);
    expect(blankMatches('p且q', 'p∧q')).toBe(true);
    expect(blankMatches('p或q', 'p∨q')).toBe(true);
    expect(blankMatches('∃x(P(x)&∀y(P(y)->y=x))', '∃x(P(x)∧∀y(P(y)→y=x))')).toBe(true);
  });

  it('忽略大小写、空白、全半角和常见标点', () => {
    expect(normalizeAnswer('  JVM  ')).toBe('jvm');
    expect(normalizeAnswer('建立 - 传输 - 释放')).toBe('建立-传输-释放');
    expect(normalizeAnswer('p -> q')).toBe('p→q');
    expect(normalizeAnswer('p→q')).toBe('p→q');
    expect(normalizeAnswer('O(n)')).toBe('o(n)');
  });

  it('支持数字等价写法', () => {
    expect(blankMatches('0.5', '0.5')).toBe(true);
    expect(blankMatches('.5', '0.5')).toBe(true);
    expect(blankMatches('0.50', '0.5')).toBe(true);
    expect(blankMatches('50%', '50%')).toBe(true);
    expect(blankMatches('50', '50%')).toBe(false);
    expect(blankMatches('101', '100')).toBe(false);
  });

  it('接受 alternatives 中的等价答案', () => {
    expect(blankMatches('p→q', 'p→q')).toBe(true);
    expect(blankMatches('p=>q', 'p→q', ['p=>q'])).toBe(true);
    expect(blankMatches('pq', 'p→q')).toBe(false);
    expect(blankMatches('', 'p→q')).toBe(false);
  });
});

describe('keywordCoverage', () => {
  it('按要点统计覆盖与缺失', () => {
    const c = keywordCoverage('数据设计、接口设计和过程设计', ['数据设计', '软件结构设计', '接口设计', '过程设计']);
    expect(c.matched).toBe(3);
    expect(c.total).toBe(4);
    expect(c.missingPoints).toEqual(['软件结构设计']);
    expect(c.ratio).toBe(0.75);
  });
});

describe('gradeLocalQuestion', () => {
  it('单选题严格匹配选项 key', () => {
    const q = makeQ({ type: 'single', options: [{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }], answer: ['B'] });
    expect(gradeLocalQuestion(q, { choice: ['B'] }).verdict).toBe('correct');
    const wrong = gradeLocalQuestion(q, { choice: ['A'] });
    expect(wrong.verdict).toBe('wrong');
    expect(wrong.source).toBe('local');
  });

  it('多选题给出少选/多选反馈', () => {
    const q = makeQ({ type: 'multiple', options: [{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }, { key: 'C', text: 'c' }], answer: ['A', 'C'] });
    expect(gradeLocalQuestion(q, { choice: ['A', 'C'] }).verdict).toBe('correct');
    expect(gradeLocalQuestion(q, { choice: ['A'] }).feedback).toContain('少选');
    expect(gradeLocalQuestion(q, { choice: ['A', 'B'] }).feedback).toContain('多选');
    expect(gradeLocalQuestion(q, { choice: ['B'] }).verdict).toBe('wrong');
  });

  it('判断题按 正确/错误 匹配', () => {
    const q = makeQ({ type: 'judge', answer: ['错误'] });
    expect(gradeLocalQuestion(q, { choice: ['错误'] }).verdict).toBe('correct');
    expect(gradeLocalQuestion(q, { choice: ['正确'] }).verdict).toBe('wrong');
  });

  it('填空题逐空判分并返回 blankResults；部分正确为 partial', () => {
    const q = makeQ({
      type: 'fill',
      blanks: [{ answer: 'A' }, { answer: 'B', alternatives: ['b2'] }],
    });
    const all = gradeLocalQuestion(q, { blanks: ['a', 'b2'] });
    expect(all.verdict).toBe('correct');
    expect(all.blankResults).toEqual([true, true]);
    const partial = gradeLocalQuestion(q, { blanks: ['a', 'x'] });
    expect(partial.verdict).toBe('partial');
    expect(partial.ratio).toBe(0.5);
    expect(partial.blankResults).toEqual([true, false]);
    expect(gradeLocalQuestion(q, { blanks: ['', ''] }).verdict).toBe('wrong');
  });

  it('简答题不本地定论，只给关键词覆盖建议', () => {
    const q = makeQ({ type: 'short', answer: '参考答案', keyPoints: ['数据设计', '接口设计', '过程设计'], explanation: '解析' });
    const r = gradeLocalQuestion(q, { text: '数据设计 接口设计' });
    expect(r.needsSelf).toBe(true);
    expect(r.verdict).not.toBe('correct');
    expect(r.keywordCoverage).toBeCloseTo(2 / 3);
  });

  it('程序题本地只接受和参考代码逐 token 一致', () => {
    const q = makeQ({
      type: 'code',
      explanation: '解析',
      program: {
        fullCode: 'public class Main {\n    public static void main(String[] args) {\n        System.out.println("hi");\n    }\n}',
        clozeCode: 'public class Main {\n    public static void main(String[] args) {\n        System.out.{{1}}("hi");\n    }\n}',
        blanks: [{ id: 1, answer: 'println' }],
      },
    });
    const exact = gradeLocalQuestion(q, { text: 'public class Main { public static void main(String[] args) { System.out.println("hi"); } }' });
    expect(exact.verdict).toBe('correct');
    const different = gradeLocalQuestion(q, { text: 'public class Main {}' });
    expect(different.needsSelf).toBe(true);
    expect(different.verdict).not.toBe('correct');
  });
});

describe('normalizeCode / isAnswerEmpty', () => {
  it('忽略注释与空白', () => {
    expect(normalizeCode('a + b; // comment\n/* x */ c')).toBe('a+b;c');
    expect(codeExactMatch('int a=1; // hi', 'int a=1;')).toBe(true);
  });

  it('正确判断空答案', () => {
    const single = makeQ({ type: 'single', options: [], answer: ['A'] });
    expect(isAnswerEmpty(single, {})).toBe(true);
    expect(isAnswerEmpty(single, { choice: ['A'] })).toBe(false);
    const fill = makeQ({ type: 'fill', blanks: [{ answer: 'A' }, { answer: 'B' }] });
    expect(isAnswerEmpty(fill, { blanks: [' ', ''] })).toBe(true);
    expect(isAnswerEmpty(fill, { blanks: ['A', ''] })).toBe(false);
    expect(isAnswerEmpty(makeQ({ type: 'short', explanation: 'x' }), { text: '  ' })).toBe(true);
    expect(isAnswerEmpty(makeQ({ type: 'short', explanation: 'x' }), { text: '回答' })).toBe(false);
  });
});
