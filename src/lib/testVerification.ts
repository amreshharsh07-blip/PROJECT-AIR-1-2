import type { Subject, TestQuestion } from './types';

export type NormalizedBBox = [number, number, number, number]; // [ymin, xmin, ymax, xmax] in 0..1000

export interface ExtractedDiagramCandidate {
  pageIndex: number;
  bbox: NormalizedBBox;
  caption?: string;
  position?: 'above_prompt' | 'inline' | 'below_prompt';
}

export interface ExtractedOptionDiagramCandidate {
  optionIndex: number; // 0..3
  pageIndex: number;
  bbox: NormalizedBBox;
  caption?: string;
}

export interface ExtractedQuestionCandidate {
  number?: number;
  originalNumber?: string;
  subject?: string;
  chapter?: string;
  prompt: string;
  options: string[];
  correctOptionLetter?: string;
  correctIndex?: number;
  answerKeySource?: 'pdf_key' | 'inferred' | 'manual';
  sourcePageIndex?: number;
  questionBBox?: NormalizedBBox;
  diagrams?: ExtractedDiagramCandidate[];
  optionDiagrams?: ExtractedOptionDiagramCandidate[];
  confidence?: 'high' | 'medium' | 'low';
  needsReview?: boolean;
  reviewNote?: string;
  explanation?: string;
}

export interface AnswerKeyEntry {
  number: number;
  answer: 'A' | 'B' | 'C' | 'D';
}

export interface PaperVerificationReport {
  totalQuestions: number;
  verifiedFromKeyCount: number;
  inferredKeyCount: number;
  needsReviewCount: number;
  withPromptDiagramsCount: number;
  withOptionDiagramsCount: number;
  missingNumbers: number[];
  warnings: string[];
}

export function clampNormalizedBBox(raw: unknown): NormalizedBBox | undefined {
  if (!Array.isArray(raw) || raw.length !== 4) return undefined;
  const nums = raw.map((n) => Number(n));
  if (nums.some((n) => !Number.isFinite(n))) return undefined;
  const ymin = Math.max(0, Math.min(999, Math.round(nums[0])));
  const xmin = Math.max(0, Math.min(999, Math.round(nums[1])));
  const ymax = Math.max(ymin + 4, Math.min(1000, Math.round(nums[2])));
  const xmax = Math.max(xmin + 4, Math.min(1000, Math.round(nums[3])));
  if (ymax - ymin < 6 || xmax - xmin < 6) return undefined;
  return [ymin, xmin, ymax, xmax];
}

export function stripLeadingOptionMarker(raw: string): string {
  return String(raw ?? '')
    .replace(/^\s*(?:\(?[A-Da-d1-4][).:]\s*)/, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function normalizeQuestionNumber(raw: unknown, fallback: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.floor(raw);
  }
  if (typeof raw === 'string') {
    const m = raw.match(/(\d+)/);
    if (m) {
      const parsed = Number.parseInt(m[1], 10);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return fallback;
}

export function mapOptionLetterToIndex(letter: unknown, fallbackIdx?: unknown): number | null {
  if (typeof letter === 'string') {
    const clean = letter.trim().toUpperCase().replace(/[^A-D1-4UNKNOWN]/g, '');
    if (clean === 'A' || clean === '1') return 0;
    if (clean === 'B' || clean === '2') return 1;
    if (clean === 'C' || clean === '3') return 2;
    if (clean === 'D' || clean === '4') return 3;
    if (clean === 'UNKNOWN' || clean === '') return null;
  }
  if (typeof fallbackIdx === 'number' && Number.isFinite(fallbackIdx)) {
    const idx = Math.floor(fallbackIdx);
    if (idx >= 0 && idx <= 3) return idx;
  }
  return null;
}

/**
 * Checks mathematical delimiter balance ($...$, $$...$$, braces inside math)
 * and common OCR corruption tokens without mutating the student's content.
 */
export function checkMathNotationIntegrity(text: string): string[] {
  const issues: string[] = [];
  if (!text) return issues;

  // Count unescaped $ tokens after removing $$ blocks
  const withoutDisplay = text.replace(/\$\$/g, '');
  const singleDollars = withoutDisplay.match(/(?<!\\)\$/g)?.length ?? 0;
  if (singleDollars % 2 !== 0) {
    issues.push('Unclosed inline math delimiter ($)');
  }
  const doubleDollars = text.match(/\$\$/g)?.length ?? 0;
  if (doubleDollars % 2 !== 0) {
    issues.push('Unclosed display math delimiter ($$)');
  }

  // Check brace balance inside $...$ segments
  const mathSegments = text.match(/\$\$[\s\S]+?\$\$|\$[^$\n]+?\$/g) || [];
  for (const seg of mathSegments) {
    let depth = 0;
    for (let i = 0; i < seg.length; i++) {
      const ch = seg[i];
      const prev = i > 0 ? seg[i - 1] : '';
      if (ch === '{' && prev !== '\\') depth++;
      else if (ch === '}' && prev !== '\\') depth--;
      if (depth < 0) break;
    }
    if (depth !== 0) {
      issues.push('Unbalanced curly braces in mathematical formula');
      break;
    }
  }

  if (/\uFFFD|\?\?\?/.test(text)) {
    issues.push('Unclear or garbled OCR characters detected');
  }

  return issues;
}

const VISUAL_REFERENCE_REGEX =
  /\b(fig\.?|figure|diagram|circuit|graph|plot|curve|table|adjacent|shown\s+(?:in|below|above|here)|following\s+(?:figure|diagram|graph|circuit|table|structure)|free[\s-]body|coordinate\s+system|structure\s+(?:of|shown|below))\b/i;

export function verifyQuestionItem(
  q: TestQuestion,
  options?: { hasPdfKeyMatch?: boolean }
): { needsReview: boolean; reviewReasons: string[] } {
  const reasons: string[] = [];
  if (q.reviewNote && q.reviewNote.trim()) {
    q.reviewNote
      .split('·')
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((s) => {
        if (!reasons.includes(s)) reasons.push(s);
      });
  }

  if (q.confidence === 'low' && !reasons.some((r) => /low confidence|unclear|verify/i.test(r))) {
    reasons.push('Low OCR confidence — verify against original page');
  }

  const mathIssues = [
    ...checkMathNotationIntegrity(q.prompt),
    ...q.options.flatMap((o) => checkMathNotationIntegrity(o)),
  ];
  for (const issue of mathIssues) {
    if (!reasons.includes(issue)) reasons.push(issue);
  }

  const hasPromptDiagrams = (q.promptDiagrams?.length ?? 0) > 0;
  const hasOptionDiagrams = (q.optionDiagrams?.some(Boolean) ?? false);

  for (let oIdx = 0; oIdx < 4; oIdx++) {
    const optText = (q.options[oIdx] || '').trim();
    const optImg = q.optionDiagrams?.[oIdx];
    if (!optText && !optImg) {
      reasons.push(`Option ${String.fromCharCode(65 + oIdx)} missing text and diagram`);
    }
  }

  if (VISUAL_REFERENCE_REGEX.test(q.prompt) && !hasPromptDiagrams && !hasOptionDiagrams) {
    const msg = 'References visual figure/diagram — verify crop on original page';
    if (!reasons.some((r) => /diagram|figure|visual|crop/i.test(r))) {
      reasons.push(msg);
    }
  }

  if (q.answerKeySource === 'inferred' && !options?.hasPdfKeyMatch) {
    if (!reasons.some((r) => /answer|key|inferred/i.test(r))) {
      reasons.push('Answer key inferred (not found in paper)');
    }
  }

  return {
    needsReview: Boolean(q.needsReview || reasons.length > 0),
    reviewReasons: reasons,
  };
}

export function reconcileAnswerKeysAndVerifyPaper(
  questions: TestQuestion[],
  answerKeyEntries: AnswerKeyEntry[]
): { questions: TestQuestion[]; report: PaperVerificationReport } {
  const keyMap = new Map<number, number>();
  for (const entry of answerKeyEntries) {
    const idx = mapOptionLetterToIndex(entry.answer);
    if (idx !== null && entry.number > 0) {
      keyMap.set(entry.number, idx);
    }
  }

  const seenNums = new Set<number>();
  let verifiedFromKeyCount = 0;
  let inferredKeyCount = 0;
  let needsReviewCount = 0;
  let withPromptDiagramsCount = 0;
  let withOptionDiagramsCount = 0;

  const updated = questions.map((q, idx) => {
    const qNum = normalizeQuestionNumber(q.originalNumber || q.number, idx + 1);
    seenNums.add(qNum);

    let nextCorrectIndex = q.correctIndex;
    let nextKeySource = q.answerKeySource;
    let nextReviewNote = q.reviewNote || '';

    const matchedIdx = keyMap.get(qNum);
    const hasKeyMatch = matchedIdx !== undefined || q.answerKeySource === 'pdf_key' || q.answerKeySource === 'manual';
    if (matchedIdx !== undefined && q.answerKeySource !== 'manual') {
      nextCorrectIndex = matchedIdx;
      nextKeySource = 'pdf_key';
      // Strip stale inferred-key notice if we matched the official key from later pages
      nextReviewNote = nextReviewNote
        .split('·')
        .map((s) => s.trim())
        .filter((s) => s && !/answer inferred|answer key unknown|not found in paper/i.test(s))
        .join(' · ');
    }

    const candidate: TestQuestion = {
      ...q,
      number: idx + 1,
      originalNumber: q.originalNumber || String(qNum),
      subject: (['Physics', 'Chemistry', 'Mathematics'].includes(q.subject) ? q.subject : 'Physics') as Subject,
      correctIndex: nextCorrectIndex,
      answerKeySource: nextKeySource,
      reviewNote: nextReviewNote,
    };

    const check = verifyQuestionItem(candidate, { hasPdfKeyMatch: hasKeyMatch });
    const finalNeedsReview =
      matchedIdx !== undefined && q.answerKeySource === 'inferred'
        ? check.reviewReasons.length > 0 || candidate.confidence === 'low'
        : check.needsReview;

    if (candidate.answerKeySource === 'pdf_key' || candidate.answerKeySource === 'manual') {
      verifiedFromKeyCount++;
    } else {
      inferredKeyCount++;
    }
    if (finalNeedsReview) needsReviewCount++;
    if ((candidate.promptDiagrams?.length ?? 0) > 0) withPromptDiagramsCount++;
    if (candidate.optionDiagrams?.some(Boolean)) withOptionDiagramsCount++;

    return {
      ...candidate,
      needsReview: finalNeedsReview,
      reviewNote: check.reviewReasons.join(' · ').slice(0, 260),
    };
  });

  // Check for missing numbers between 1 and max extracted number (when numbering looks sequential)
  const nums = Array.from(seenNums).sort((a, b) => a - b);
  const missingNumbers: number[] = [];
  if (nums.length >= 2) {
    const minN = nums[0];
    const maxN = nums[nums.length - 1];
    if (maxN - minN <= 150 && minN <= 5) {
      for (let n = minN; n <= maxN; n++) {
        if (!seenNums.has(n)) missingNumbers.push(n);
      }
    }
  }

  const warnings: string[] = [];
  if (missingNumbers.length > 0) {
    const preview = missingNumbers.slice(0, 12).map((n) => `Q${n}`).join(', ');
    warnings.push(
      `Possible skipped question number(s): ${preview}${missingNumbers.length > 12 ? ` (+${missingNumbers.length - 12} more)` : ''}. Verify against the original paper.`
    );
  }
  if (keyMap.size === 0 && verifiedFromKeyCount === 0 && updated.length > 0) {
    warnings.push('No official answer key table detected in the uploaded paper. Verify highlighted answers before publishing.');
  }
  if (needsReviewCount > 0) {
    warnings.push(`${needsReviewCount} question(s) flagged for side-by-side verification with the original page.`);
  }

  return {
    questions: updated,
    report: {
      totalQuestions: updated.length,
      verifiedFromKeyCount,
      inferredKeyCount,
      needsReviewCount,
      withPromptDiagramsCount,
      withOptionDiagramsCount,
      missingNumbers,
      warnings,
    },
  };
}

export function isQuestionPublishable(q: TestQuestion): boolean {
  const hasPrompt = Boolean(q.prompt.trim()) || (q.promptDiagrams?.length ?? 0) > 0;
  if (!hasPrompt) return false;
  for (let i = 0; i < 4; i++) {
    const hasOptText = Boolean((q.options[i] || '').trim());
    const hasOptImg = Boolean(q.optionDiagrams?.[i]?.url);
    if (!hasOptText && !hasOptImg) return false;
  }
  return true;
}

export function formatScheduledDateTime(scheduledFor?: string): string {
  if (!scheduledFor) return '';
  const d = new Date(scheduledFor);
  if (Number.isNaN(d.getTime())) return scheduledFor;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}
