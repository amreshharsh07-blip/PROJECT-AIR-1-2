import { addDoc, collection, doc, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import type { MistakeDoc, Subject } from './types';

export interface RecordMistakeInput {
  instituteId: string;
  ownerUid: string;
  subject: Subject;
  chapter: string;
  questionText: string;
  options?: string[];
  yourAnswer?: string;
  correctAnswer?: string;
  explanation?: string;
  lesson?: string;
  sourceTestId?: string;
  sourceType: 'test' | 'game' | 'manual' | 'library';
  sourceName: string;
  questionId?: string;
  existingMistakes: MistakeDoc[];
}

function normalizeTextKey(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 180);
}

export async function recordStudentMistake(input: RecordMistakeInput): Promise<'created' | 'incremented' | 'skipped'> {
  if (!input.instituteId || !input.ownerUid || !input.questionText.trim()) {
    return 'skipped';
  }

  const now = new Date().toISOString();
  const safeSubject: Subject =
    input.subject === 'Chemistry' || input.subject === 'Mathematics' ? input.subject : 'Physics';
  const cleanPrompt = input.questionText.trim().slice(0, 2400);
  const cleanChapter = (input.chapter || 'General').trim().slice(0, 120) || 'General';
  const normPrompt = normalizeTextKey(cleanPrompt);

  // Strict owner isolation: ONLY match existing mistakes owned by this exact student
  const matched = input.existingMistakes.find((m) => {
    if (m.ownerUid !== input.ownerUid) return false;
    if (input.questionId && m.questionId && m.questionId === input.questionId) return true;
    return m.subject === safeSubject && normalizeTextKey(m.questionText) === normPrompt;
  });

  if (matched) {
    const nextRepeat = Math.min(500, (matched.repeatCount ?? 1) + 1);
    const patch: Record<string, unknown> = {
      repeatCount: nextRepeat,
      yourAnswer: (input.yourAnswer || '').slice(0, 480),
      lastAttemptedAt: now,
      resolved: false,
    };
    if (input.correctAnswer) patch.correctAnswer = input.correctAnswer.slice(0, 480);
    if (input.explanation) patch.explanation = input.explanation.slice(0, 1450);
    if (Array.isArray(input.options) && input.options.length > 0) {
      patch.options = input.options.slice(0, 4).map((o) => String(o ?? '').slice(0, 480));
    }
    if (input.sourceName) patch.sourceName = input.sourceName.slice(0, 150);

    await updateDoc(doc(db, 'institutes', input.instituteId, 'mistakes', matched.id), patch);
    return 'incremented';
  }

  const cleanOptions = Array.isArray(input.options)
    ? input.options.slice(0, 4).map((o) => String(o ?? '').slice(0, 480))
    : undefined;

  const newDoc: Record<string, unknown> = {
    ownerUid: input.ownerUid,
    subject: safeSubject,
    chapter: cleanChapter,
    questionText: cleanPrompt,
    yourAnswer: (input.yourAnswer || '').slice(0, 480),
    correctAnswer: (input.correctAnswer || '').slice(0, 480),
    lesson: (input.lesson || input.explanation || 'Review concept and reattempt cleanly.').slice(0, 580),
    sourceType: input.sourceType,
    sourceName: (input.sourceName || 'Practice').slice(0, 150),
    repeatCount: 1,
    revised: false,
    resolved: false,
    lastAttemptedAt: now,
    createdAt: now,
  };

  if (cleanOptions && cleanOptions.length > 0) newDoc.options = cleanOptions;
  if (input.explanation) newDoc.explanation = input.explanation.slice(0, 1450);
  if (input.sourceTestId) newDoc.sourceTestId = input.sourceTestId.slice(0, 128);
  if (input.questionId) newDoc.questionId = input.questionId.slice(0, 150);

  await addDoc(collection(db, 'institutes', input.instituteId, 'mistakes'), newDoc);
  return 'created';
}

export async function toggleMistakeFlag(
  instituteId: string,
  mistakeId: string,
  patch: Partial<Pick<MistakeDoc, 'revised' | 'resolved' | 'lesson'>>
): Promise<void> {
  await updateDoc(doc(db, 'institutes', instituteId, 'mistakes', mistakeId), {
    ...patch,
    lastAttemptedAt: new Date().toISOString(),
  });
}
