/** 内置科目 id 或导入题库的自定义科目 id（custom-... / append-... 作为载体时不会出现在科目列表） */
export type SubjectId = string;
export type QuestionType = 'single' | 'multiple' | 'judge' | 'fill' | 'short' | 'code';
export type Difficulty = 1 | 2 | 3;
export type Verdict = 'correct' | 'partial' | 'wrong';
export type GradeSource = 'local' | 'ai' | 'self';
export type StudyRating = 'again' | 'hard' | 'good';
export type Theme = 'light' | 'dark';

export interface Option {
  key: string;
  text: string;
}

export interface Blank {
  answer: string;
  alternatives?: string[];
}

export interface CodeBlank {
  id: number;
  answer: string;
  alternatives?: string[];
  hint?: string;
}

export interface Program {
  language?: string;
  topic?: string;
  fullCode: string;
  clozeCode: string;
  blanks: CodeBlank[];
  sampleInput?: string;
  sampleOutput?: string;
}

export interface RawQuestion {
  id: string;
  chapter: string;
  type: QuestionType;
  difficulty: Difficulty;
  stem: string;
  explanation: string;
  source: string;
  options?: Option[];
  answer?: string[] | string;
  blanks?: Blank[];
  keyPoints?: string[];
  images?: string[];
  tags?: string[];
  snippet?: string;
  snippetLanguage?: string;
  program?: Program;
}

export interface Chapter {
  id: string;
  name: string;
}

export interface RawSubject {
  id: SubjectId;
  name: string;
  shortName: string;
  description: string;
  sourceNote: string;
  chapters: Chapter[];
  questions: RawQuestion[];
}

export interface Question extends Omit<RawQuestion, 'id'> {
  id: string;
  subjectId: SubjectId;
}

export interface Subject extends Omit<RawSubject, 'questions'> {
  questions: Question[];
}

export interface ChapterWithQuestions extends Chapter {
  questions: Question[];
}

export interface UserAnswer {
  choice?: string[];
  blanks?: string[];
  text?: string;
}

export interface GradeResult {
  verdict: Verdict;
  ratio: number;
  source: GradeSource;
  feedback?: string;
  blankResults?: boolean[];
  keywordCoverage?: number;
  /** true 表示本地无法定论，需要 AI 或自评；此时不应记录成绩 */
  needsSelf?: boolean;
}

export interface ProgressEntry {
  seen: number;
  correct: number;
  wrong: number;
  streak: number;
  mastery: number; // 0 生疏 / 1 初步 / 2 熟悉 / 3 掌握
  lastSeen: number | null;
  dueAt: number | null;
  bookmarked?: boolean;
}

export interface WrongEntry {
  wrongCount: number;
  addedAt: number;
  lastWrongAt: number | null;
  correctStreak: number;
  resolved: boolean;
  resolvedAt: number | null;
  manual?: boolean;
}

export interface DayStats {
  study: number;
  answered: number;
  correct: number;
  wrong: number;
}

export interface StreakState {
  current: number;
  longest: number;
  lastActiveDate: string | null;
}

export interface Settings {
  apiKey: string;
  baseUrl: string;
  model: string;
  aiAutoGrade: boolean;
  dailyGoal: number;
  theme: Theme;
  /** 自己练习时随机展示选项顺序（保留 A/B/C/D 字母，PK 暂不生效）。 */
  randomizeOptions: boolean;
  /** 即时测试/模拟考试：点选单选/判断题后自动提交并进入下一题（最后一道除外）。 */
  autoNextChoice: boolean;
}

export interface HistoryEntry {
  id: string;
  kind: 'study' | 'test' | 'wrong' | 'program';
  title: string;
  subjectIds: SubjectId[];
  at: number;
  total: number;
  correct: number;
  durationSec?: number;
}

export interface ExamConfig {
  subjectIds: SubjectId[];
  chapters: string[];
  questionCount: number;
  durationMin: number;
  includeSubjective: boolean;
  includeCode: boolean;
}

export interface ExamGrade {
  verdict: Verdict | 'pending';
  ratio: number;
  source: GradeSource | 'pending';
  feedback?: string;
}

export interface ExamDraft {
  config: ExamConfig;
  title: string;
  questionIds: string[];
  answers: Record<string, UserAnswer>;
  flagged: string[];
  startedAt: number;
  endsAt: number;
}

export interface ExamAttempt {
  id: string;
  title: string;
  config: ExamConfig;
  subjectIds: SubjectId[];
  questionIds: string[];
  answers: Record<string, UserAnswer>;
  grades: Record<string, ExamGrade>;
  flagged: string[];
  startedAt: number;
  submittedAt: number;
  durationSec: number;
}

export type BankImportMode = 'subject' | 'append';

/** 用户导入的题库包：subject 模式成为独立科目；append 模式把题目追加到已有科目 */
export interface CustomBank {
  id: string;
  mode: BankImportMode;
  /** append 模式的目标科目（内置或先前的自定义科目） */
  targetSubjectId?: SubjectId;
  name: string;
  shortName: string;
  description: string;
  sourceNote: string;
  chapters: Chapter[];
  questions: RawQuestion[];
  createdAt: number;
}

export interface AppState {
  version: number;
  settings: Settings;
  progress: Record<string, ProgressEntry>;
  wrong: Record<string, WrongEntry>;
  daily: Record<string, DayStats>;
  streak: StreakState;
  history: HistoryEntry[];
  exams: ExamAttempt[];
  examDraft: ExamDraft | null;
  customBanks: CustomBank[];
}

export type ExamQuestionOutcome =
  | { qid: string; kind: 'correct' }
  | { qid: string; kind: 'wrong' }
  | { qid: string; kind: 'pending' };
