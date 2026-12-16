import {
  Blocks,
  BookOpen,
  Coffee,
  MonitorCog,
  Sigma,
  type LucideIcon,
} from 'lucide-react';
import type { Difficulty, QuestionType, SubjectId } from './types';

/** 内置科目（按首页展示顺序）。计算机网络已按用户要求移除，导入题库会作为自定义科目/追加题出现。 */
export const SUBJECT_IDS: SubjectId[] = ['discrete', 'software', 'java', 'os'];

export interface SubjectTheme {
  color: string;
  soft: string;
  deep: string;
  icon: LucideIcon;
  fallbackName: string;
  fallbackShort: string;
}

export const SUBJECT_THEMES: Record<string, SubjectTheme> = {
  discrete: {
    color: '#7A6AE0',
    soft: '#EEEBFF',
    deep: '#4938AE',
    icon: Sigma,
    fallbackName: '离散数学',
    fallbackShort: '离散',
  },
  software: {
    color: '#C47E38',
    soft: '#FBF0DF',
    deep: '#88531D',
    icon: Blocks,
    fallbackName: '软件工程',
    fallbackShort: '软工',
  },
  java: {
    color: '#BC5D7A',
    soft: '#FBE8EE',
    deep: '#85344E',
    icon: Coffee,
    fallbackName: 'Java 程序设计',
    fallbackShort: 'Java',
  },
  os: {
    color: '#3F78A8',
    soft: '#E6F0F8',
    deep: '#28536F',
    icon: MonitorCog,
    fallbackName: '操作系统原理',
    fallbackShort: '操作系统',
  },
};

/** 导入题库（自定义科目）的通用主题；也可用于已从应用移除的旧科目 id 的兼容显示 */
export const CUSTOM_SUBJECT_THEME: SubjectTheme = {
  color: '#3E7F8F',
  soft: '#E4F2F3',
  deep: '#255865',
  icon: BookOpen,
  fallbackName: '自定义题库',
  fallbackShort: '自定',
};

export function getSubjectTheme(id: SubjectId | null | undefined): SubjectTheme {
  if (!id) return CUSTOM_SUBJECT_THEME;
  return SUBJECT_THEMES[id] ?? CUSTOM_SUBJECT_THEME;
}

export const TYPE_ORDER: QuestionType[] = ['single', 'multiple', 'judge', 'fill', 'short', 'code'];

export const TYPE_LABEL: Record<QuestionType, string> = {
  single: '单选',
  multiple: '多选',
  judge: '判断',
  fill: '填空',
  short: '简答',
  code: '程序',
};

export const TYPE_FULL_LABEL: Record<QuestionType, string> = {
  single: '单项选择题',
  multiple: '多项选择题',
  judge: '判断题',
  fill: '填空题',
  short: '简答 / 分析题',
  code: '程序题',
};

export const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  1: '简单',
  2: '中等',
  3: '偏难',
};

export const EXAM_COUNT_OPTIONS = [10, 20, 30, 40, 50];
export const EXAM_DURATION_OPTIONS = [15, 30, 45, 60, 90, 120];
export const TEST_COUNT_OPTIONS = [10, 20, 30, 50];

export const DEFAULT_API_BASE = 'https://api.deepseek.com/v1';
export const DEFAULT_MODEL = 'deepseek-chat';

export const API_PRESETS = [
  { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { id: 'moonshot', name: 'Kimi / Moonshot', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  { id: 'qwen', name: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { id: 'custom', name: '自定义（OpenAI 兼容）', baseUrl: '', model: '' },
];

export const MASTERY_LABELS = ['未掌握', '初步熟悉', '比较熟悉', '已掌握'];

/** SP 特别版（蓝白奶油系）与标准版共用同一份源码，通过 Vite mode / Android sp 构建类型隔离。 */
export const IS_SP_EDITION = import.meta.env.VITE_EDITION === 'sp';
export const APP_NAME = IS_SP_EDITION ? '拾分 SP' : '拾分';
export const APP_TAGLINE = '把不会的，变成会的。';
/** 与 package.json / android versionName 同步；改版本时一并更新（见 CHANGELOG.md）。 */
export const APP_VERSION = IS_SP_EDITION ? '2.4.0-SP' : '2.4.0';
