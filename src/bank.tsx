import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { SUBJECT_IDS } from './config';
import { useApp } from './store';
import { logger } from './lib/logger';
import type { CustomBank, Question, RawQuestion, RawSubject, Subject, SubjectId } from './types';

const FILES: { id: SubjectId; file: string }[] = SUBJECT_IDS.map((id) => ({ id, file: `/data/${id}.json` }));

interface BankContextValue {
  subjects: Subject[];
  questions: Question[];
  questionById: Map<string, Question>;
  subjectById: Map<SubjectId, Subject>;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

const BankContext = createContext<BankContextValue | null>(null);
BankContext.displayName = 'ShifenBankContext';

function normalizeQuestion(raw: RawQuestion, subjectId: SubjectId): Question {
  return {
    ...raw,
    difficulty: raw.difficulty ?? 1,
    subjectId,
    images: raw.images ?? [],
    tags: raw.tags ?? [],
    options: raw.options ?? undefined,
    blanks: raw.blanks ?? undefined,
    keyPoints: raw.keyPoints ?? undefined,
    program: raw.program ?? undefined,
  };
}

async function loadAll(): Promise<{ subjects: Subject[]; errors: string[] }> {
  const errors: string[] = [];
  const results = await Promise.all(
    FILES.map(async ({ id, file }) => {
      try {
        const res = await fetch(file, { cache: 'no-cache' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const raw = (await res.json()) as RawSubject;
        const questions = (Array.isArray(raw.questions) ? raw.questions : []).map((q) => normalizeQuestion(q, id));
        const subject: Subject = {
          id,
          name: raw.name || id,
          shortName: raw.shortName || raw.name || id,
          description: raw.description || '',
          sourceNote: raw.sourceNote || '',
          chapters: Array.isArray(raw.chapters) ? raw.chapters : [],
          questions,
        };
        return subject;
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        errors.push(`${id}: ${message}`);
        logger.error('bank', '内置题库加载失败', { subject: id, error: message });
        return null;
      }
    }),
  );
  const subjects = results.filter((s): s is Subject => s !== null);
  subjects.sort((a, b) => SUBJECT_IDS.indexOf(a.id) - SUBJECT_IDS.indexOf(b.id));
  return { subjects, errors };
}

function cloneSubject(s: Subject): Subject {
  return {
    ...s,
    chapters: s.chapters.map((c) => ({ ...c })),
    questions: [...s.questions],
  };
}

/** 把内置题库与用户导入的题库合并：subject 模式新增科目，append 模式把题目/章节并进目标科目。 */
export function applyCustomBanks(builtIns: Subject[], banks: CustomBank[]): Subject[] {
  const list = builtIns.map(cloneSubject);
  const byId = new Map(list.map((s) => [s.id, s]));
  for (const bank of banks) {
    if (bank.mode === 'append') {
      const target = bank.targetSubjectId ? byId.get(bank.targetSubjectId) : undefined;
      if (!target) continue;
      for (const ch of bank.chapters) {
        if (!target.chapters.some((c) => c.id === ch.id)) target.chapters.push({ ...ch });
      }
      for (const q of bank.questions) target.questions.push(normalizeQuestion(q, target.id));
    } else {
      if (byId.has(bank.id)) continue;
      const subject: Subject = {
        id: bank.id,
        name: bank.name,
        shortName: bank.shortName,
        description: bank.description,
        sourceNote: bank.sourceNote,
        chapters: bank.chapters.map((c) => ({ ...c })),
        questions: bank.questions.map((q) => normalizeQuestion(q, bank.id)),
      };
      list.push(subject);
      byId.set(subject.id, subject);
    }
  }
  const order = (id: SubjectId) => {
    const idx = SUBJECT_IDS.indexOf(id);
    return idx === -1 ? SUBJECT_IDS.length : idx;
  };
  return list.sort((a, b) => order(a.id) - order(b.id));
}

export function BankProvider({ children }: { children: React.ReactNode }) {
  const { state } = useApp();
  const [builtIns, setBuiltIns] = useState<Subject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loadAll()
      .then(({ subjects: loaded, errors }) => {
        if (cancelled) return;
        setBuiltIns(loaded);
        setError(errors.length ? errors.join('；') : null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tick]);

  const subjects = useMemo(() => applyCustomBanks(builtIns, state.customBanks), [builtIns, state.customBanks]);

  const value = useMemo<BankContextValue>(() => {
    const questions: Question[] = [];
    const questionById = new Map<string, Question>();
    const subjectById = new Map<SubjectId, Subject>();
    for (const s of subjects) {
      subjectById.set(s.id, s);
      for (const q of s.questions) {
        questions.push(q);
        questionById.set(q.id, q);
      }
    }
    return { subjects, questions, questionById, subjectById, loading, error, reload };
  }, [subjects, loading, error, reload]);

  return <BankContext.Provider value={value}>{children}</BankContext.Provider>;
}

export function useBank(): BankContextValue {
  const ctx = useContext(BankContext);
  if (!ctx) throw new Error('useBank must be used within BankProvider');
  return ctx;
}

export function useSubjectName(subjectId: SubjectId | null | undefined): string {
  const { subjectById } = useBank();
  if (!subjectId) return '';
  return subjectById.get(subjectId)?.name || subjectId;
}

export function chapterName(subject: Subject | undefined, chapterId: string | undefined): string {
  if (!subject || !chapterId) return '';
  return subject.chapters.find((c) => c.id === chapterId)?.name || chapterId;
}
