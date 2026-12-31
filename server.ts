import dotenv from 'dotenv';
dotenv.config();

import http from 'http';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { createLibraryAndArenaRouter } from './server/libraryRoutes.js';
import { attachArenaWebSocketServer } from './server/arenaWs.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const app = express();

app.use(express.json({ limit: '20mb' }));

const MAX_DOUBT_MEDIA_BYTES = 200 * 1024 * 1024; // 200 MB
const DOUBT_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB
const DOUBT_MEDIA_ROOT = path.join(__dirname, '.doubt-media');
const DOUBT_MEDIA_TMP = path.join(DOUBT_MEDIA_ROOT, '_tmp');
const TEST_MEDIA_ROOT = path.join(__dirname, '.test-media');
const MAX_TEST_MEDIA_BYTES = 25 * 1024 * 1024; // 25 MB per file
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

let cachedFirebaseApiKey: string | null = null;
function getFirebaseApiKey(): string | null {
  if (cachedFirebaseApiKey) return cachedFirebaseApiKey;
  try {
    const raw = fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { apiKey?: string };
    if (parsed.apiKey) {
      cachedFirebaseApiKey = parsed.apiKey;
      return cachedFirebaseApiKey;
    }
  } catch {
    // ignore
  }
  return null;
}

const tokenVerifyCache = new Map<string, { user: { uid: string; email?: string }; expiresAt: number }>();

async function verifyFirebaseToken(idToken: string): Promise<{ uid: string; email?: string } | null> {
  const clean = idToken.trim();
  if (!clean) return null;

  const cached = tokenVerifyCache.get(clean);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.user;
  }

  const apiKey = getFirebaseApiKey();
  if (!apiKey) return null;

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: clean }),
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      users?: Array<{ localId?: string; email?: string; disabled?: boolean }>;
    };
    const account = data.users?.[0];
    if (!account?.localId || account.disabled) return null;
    const user = { uid: account.localId, email: account.email };
    if (tokenVerifyCache.size > 500) tokenVerifyCache.clear();
    tokenVerifyCache.set(clean, { user, expiresAt: Date.now() + 60_000 });
    return user;
  } catch {
    return null;
  }
}

async function verifyFirebaseUser(req: Request): Promise<{ uid: string; email?: string } | null> {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  return verifyFirebaseToken(match[1]);
}

app.use('/api', createLibraryAndArenaRouter(verifyFirebaseUser));

function sanitizeHeaderFilename(name: string): string {
  return (name || 'attachment')
    .replace(/[\r\n"\\]/g, '_')
    .slice(0, 180);
}

function pipeFileStream(filePath: string, res: Response, options?: { start?: number; end?: number }) {
  const stream = options ? fs.createReadStream(filePath, options) : fs.createReadStream(filePath);
  const cleanup = () => {
    if (!stream.destroyed) {
      stream.destroy();
    }
  };
  res.once('close', cleanup);
  stream.on('error', (err) => {
    console.error('Media file stream read error:', err);
    res.off('close', cleanup);
    if (!res.headersSent) {
      res.status(500).send('Unable to load media file');
    } else if (!res.writableEnded) {
      res.destroy(err);
    }
  });
  stream.pipe(res);
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    aiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
  });
});

app.get('/api/notifications/status', (_req: Request, res: Response) => {
  const vapidConfigured = Boolean(process.env.VITE_FIREBASE_VAPID_KEY && process.env.VITE_FIREBASE_VAPID_KEY.trim().length > 10);
  const backgroundPushServerConfigured = Boolean(
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON && process.env.FIREBASE_SERVICE_ACCOUNT_JSON.trim().length > 10
  );
  res.json({
    vapidConfigured,
    backgroundPushServerConfigured,
  });
});

function stripOptionPrefix(raw: string): string {
  return String(raw ?? '')
    .replace(/^\s*(?:\(?[A-Da-d1-4][).:]\s*)/, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function clampBBoxServer(raw: unknown): [number, number, number, number] | undefined {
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

function mapLetterToIndex(letter: unknown, fallbackIdx: unknown): number | null {
  if (typeof letter === 'string') {
    const clean = letter.trim().toUpperCase();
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

// Test Centre ONLY: Extract JEE questions, options, and answer keys from uploaded PDF
app.post('/api/tests/extract-pdf', async (req: Request, res: Response) => {
  try {
    const caller = await verifyFirebaseUser(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required to extract PDF question papers.' });
      return;
    }

    const { pdfBase64, fileName } = req.body ?? {};
    if (typeof pdfBase64 !== 'string' || pdfBase64.length < 20) {
      res.status(400).json({ error: 'Please upload a valid PDF question paper.' });
      return;
    }
    if (pdfBase64.length > 16 * 1024 * 1024) {
      res.status(400).json({ error: 'PDF payload exceeds 12MB limit. Please upload a smaller PDF.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable PDF question extraction.',
      });
      return;
    }

    const cleanBase64 = pdfBase64.includes(',') ? pdfBase64.split(',')[1] : pdfBase64;
    const safeName = typeof fileName === 'string' ? fileName.slice(0, 120) : 'question-paper.pdf';

    const runExtraction = async () =>
      ai.interactions.create({
        model: 'gemini-helium',
        generation_config: { thinking_level: 'high' },
        system_instruction: [
          'You are an ultra-precise JEE Main/Advanced question-paper transcriber.',
          'Reproduce EVERY multiple-choice question (MCQ) from the attached PDF verbatim in exact paper order (up to 90 questions).',
          'STRICT NON-DISTORTION RULES:',
          '1. NEVER rewrite, paraphrase, simplify, or change wording, numerical values, units, punctuation, paragraph breaks, or option order.',
          '2. EXACT MATHEMATICAL NOTATION (KaTeX LaTeX): Format EVERY mathematical/chemical expression using LaTeX wrapped in `$...$` (inline) or `$$...$$` (display/aligned blocks). Examples: `$x^2$`, `$x^3$`, `$\\sqrt{x}$`, `$\\int_a^b f(x)\\,dx$`, `$\\frac{a}{b}$`, `$\\text{H}_2\\text{O}$`, `$\\text{CO}_2$`, `$\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}$`, `$\\lim_{x\\to 0}$`, `$\\sum_{i=1}^n$`, `$\\vec{F}$`, `$\\alpha, \\beta, \\theta, \\Delta, \\pi$`. NEVER flatten fractions, roots, matrices, integrals, subscripts, or superscripts into plain text.',
          '3. Extract all 4 options WITHOUT leading labels like "(A)", "A.", or "(1)". Never reorder options.',
          '4. Answer key accuracy: Search all pages for an Answer Key table or Solutions section and match by exact question number. If matched, set answerKeySource="pdf_key" and correctOptionLetter ("A".."D"). If absent, solve carefully and set answerKeySource="inferred", needsReview=true (or "UNKNOWN" if unsure).',
          '5. If a question or option depends on a diagram, circuit, graph, or figure, set needsReview=true and note it in reviewNote.',
          '6. Classify subject strictly as "Physics", "Chemistry", or "Mathematics" and assign the chapter.',
        ].join('\n'),
        input: [
          {
            type: 'document',
            mime_type: 'application/pdf',
            data: cleanBase64,
          },
          {
            type: 'text',
            text: `Transcribe "${safeName}" verbatim into the structured JSON schema with exact KaTeX LaTeX ($...$ / $$...$$) and cross-check every question against the answer key.`,
          },
        ],
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              suggestedTitle: { type: 'string' },
              detectedSubject: {
                type: 'string',
                enum: ['Full Syllabus', 'Physics', 'Chemistry', 'Mathematics', 'Combined'],
              },
              answerKeyFoundInPdf: { type: 'boolean' },
              parserWarnings: {
                type: 'array',
                items: { type: 'string' },
              },
              questions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    number: { type: 'integer' },
                    subject: { type: 'string', enum: ['Physics', 'Chemistry', 'Mathematics'] },
                    chapter: { type: 'string' },
                    prompt: { type: 'string' },
                    options: {
                      type: 'array',
                      items: { type: 'string' },
                    },
                    correctOptionLetter: {
                      type: 'string',
                      enum: ['A', 'B', 'C', 'D', 'UNKNOWN'],
                    },
                    correctIndex: { type: 'integer' },
                    answerKeySource: {
                      type: 'string',
                      enum: ['pdf_key', 'inferred'],
                    },
                    needsReview: { type: 'boolean' },
                    reviewNote: { type: 'string' },
                    explanation: { type: 'string' },
                  },
                  required: [
                    'number',
                    'subject',
                    'chapter',
                    'prompt',
                    'options',
                    'correctOptionLetter',
                    'answerKeySource',
                  ],
                },
              },
            },
            required: ['suggestedTitle', 'detectedSubject', 'answerKeyFoundInPdf', 'questions'],
          },
        },
      });

    let interaction;
    try {
      interaction = await runExtraction();
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message : '';
      if (/429|500|502|503|504|temporar|timeout/i.test(msg)) {
        await new Promise((r) => setTimeout(r, 1200));
        interaction = await runExtraction();
      } else {
        throw firstErr;
      }
    }

    const raw = interaction.output_text?.trim();
    if (!raw) {
      res.status(502).json({ error: 'Extraction returned an empty response. Try a clearer PDF or add questions manually.' });
      return;
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      const match = raw.match(/\{[\s\S]*\}/);
      if (!match) {
        res.status(502).json({ error: 'AI returned malformed output while parsing the PDF. Please try again.' });
        return;
      }
      parsed = JSON.parse(match[0]) as Record<string, unknown>;
    }

    const rawQuestions = Array.isArray(parsed.questions) ? parsed.questions : [];
    const warnings: string[] = Array.isArray(parsed.parserWarnings)
      ? parsed.parserWarnings.map((w) => String(w ?? '').slice(0, 180)).filter(Boolean).slice(0, 8)
      : [];

    let verifiedFromKeyCount = 0;
    let inferredKeyCount = 0;
    let needsReviewCount = 0;
    let diagramFlagCount = 0;
    let duplicatePromptSkipped = 0;
    const seenPrompts = new Set<string>();

    const sanitizedQuestions: Array<Record<string, unknown>> = [];

    for (let i = 0; i < rawQuestions.length && sanitizedQuestions.length < 120; i++) {
      const q = rawQuestions[i] as Record<string, unknown>;
      const prompt = String(q.prompt ?? '').replace(/[ \t]+\n/g, '\n').trim().slice(0, 4000);
      if (prompt.length < 3) continue;

      const normPrompt = prompt.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 140);
      if (normPrompt.length > 20 && seenPrompts.has(normPrompt)) {
        duplicatePromptSkipped++;
        continue;
      }
      seenPrompts.add(normPrompt);

      const opts = Array.isArray(q.options)
        ? q.options.slice(0, 4).map((o) => stripOptionPrefix(String(o ?? '')).slice(0, 1000))
        : [];
      while (opts.length < 4) opts.push('');

      const nonEmptyOpts = opts.filter((o) => o.length > 0);
      const uniqueNonEmptyOpts = new Set(nonEmptyOpts.map((o) => o.toLowerCase()));

      const mappedIndex = mapLetterToIndex(q.correctOptionLetter, q.correctIndex);
      const answerKeySource: 'pdf_key' | 'inferred' =
        q.answerKeySource === 'pdf_key' && mappedIndex !== null ? 'pdf_key' : 'inferred';
      const correctIndex = mappedIndex ?? 0;

      const reviewReasons: string[] = [];
      if (typeof q.reviewNote === 'string' && q.reviewNote.trim()) {
        reviewReasons.push(q.reviewNote.trim());
      }
      if (mappedIndex === null) {
        reviewReasons.push('Answer key unknown — select correct option before publishing');
      } else if (answerKeySource === 'inferred') {
        if (!reviewReasons.some((r) => /key|inferred|verify/i.test(r))) {
          reviewReasons.push('Answer inferred (no PDF key matched)');
        }
      }
      if (nonEmptyOpts.length < 4) {
        reviewReasons.push(`Only ${nonEmptyOpts.length}/4 options extracted`);
      } else if (uniqueNonEmptyOpts.size < 4) {
        reviewReasons.push('Duplicate option text detected');
      }
      if (/\b(fig\.?|figure|diagram|graph shown|circuit shown|shown in the|adjacent figure)\b/i.test(prompt)) {
        diagramFlagCount++;
        if (!reviewReasons.some((r) => /figure|diagram|graph/i.test(r))) {
          reviewReasons.push('References diagram/figure — verify wording');
        }
      }

      const needsReview = Boolean(q.needsReview || reviewReasons.length > 0);
      if (answerKeySource === 'pdf_key') verifiedFromKeyCount++;
      else inferredKeyCount++;
      if (needsReview) needsReviewCount++;

      const subj = String(q.subject ?? 'Physics');
      const idx = sanitizedQuestions.length;
      sanitizedQuestions.push({
        id: `q_${Date.now()}_${idx + 1}`,
        number: idx + 1,
        subject: ['Physics', 'Chemistry', 'Mathematics'].includes(subj) ? subj : 'Physics',
        chapter: String(q.chapter ?? 'General').trim().slice(0, 100) || 'General',
        prompt,
        options: opts,
        correctIndex,
        explanation: String(q.explanation ?? '').trim().slice(0, 600),
        answerKeySource,
        needsReview,
        reviewNote: reviewReasons.join(' · ').slice(0, 220),
      });
    }

    if (duplicatePromptSkipped > 0) {
      warnings.push(`Removed ${duplicatePromptSkipped} duplicate question(s) automatically.`);
    }
    if (diagramFlagCount > 0) {
      warnings.push(`${diagramFlagCount} question(s) reference a figure or diagram — verify manually.`);
    }
    if (!parsed.answerKeyFoundInPdf && sanitizedQuestions.length > 0) {
      warnings.push('No official answer key table was found in this PDF. Please verify every highlighted answer before publishing.');
    }

    res.json({
      suggestedTitle: String(parsed.suggestedTitle ?? safeName.replace(/\.pdf$/i, '')).slice(0, 140),
      detectedSubject: ['Full Syllabus', 'Physics', 'Chemistry', 'Mathematics', 'Combined'].includes(
        String(parsed.detectedSubject)
      )
        ? parsed.detectedSubject
        : 'Full Syllabus',
      questions: sanitizedQuestions,
      qualityReport: {
        totalExtracted: sanitizedQuestions.length,
        answerKeyFoundInPdf: Boolean(parsed.answerKeyFoundInPdf),
        verifiedFromKeyCount,
        inferredKeyCount,
        needsReviewCount,
        warnings,
      },
    });
  } catch (error) {
    console.error('PDF extraction error:', error);
    const msg = error instanceof Error ? error.message : 'Failed to extract PDF question paper.';
    res.status(500).json({ error: msg });
  }
});

// Test Centre ONLY: High-fidelity multimodal page extraction (PDF pages, JPG, PNG)
// Preserves exact verbatim text, KaTeX math notation, and [ymin, xmin, ymax, xmax] bounding boxes for all diagrams & option images
app.post('/api/tests/extract-pages', async (req: Request, res: Response) => {
  try {
    const caller = await verifyFirebaseUser(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required to extract question paper pages.' });
      return;
    }

    const { pages, fileName } = req.body ?? {};
    if (!Array.isArray(pages) || pages.length === 0 || pages.length > 8) {
      res.status(400).json({ error: 'Provide 1 to 8 rendered page images per extraction batch.' });
      return;
    }

    const validPages: Array<{
      pageIndex: number;
      imageBase64: string;
      mimeType: 'image/png' | 'image/jpeg';
    }> = [];

    for (const p of pages) {
      const pageIndex = Number(p?.pageIndex);
      const b64Raw = typeof p?.imageBase64 === 'string' ? p.imageBase64 : '';
      const cleanB64 = b64Raw.includes(',') ? b64Raw.split(',')[1] : b64Raw;
      const mimeType: 'image/png' | 'image/jpeg' = p?.mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
      if (!Number.isFinite(pageIndex) || pageIndex < 0 || cleanB64.length < 40 || cleanB64.length > 9 * 1024 * 1024) {
        res.status(400).json({ error: 'One or more page images are invalid or exceed size limits.' });
        return;
      }
      validPages.push({ pageIndex: Math.floor(pageIndex), imageBase64: cleanB64, mimeType });
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to extract question papers.',
      });
      return;
    }

    const safeName = typeof fileName === 'string' ? fileName.slice(0, 120) : 'question-paper';
    const pageIndexList = validPages.map((p) => p.pageIndex);

    const inputParts: Array<
      | { type: 'text'; text: string }
      | { type: 'image'; mime_type: 'image/png' | 'image/jpeg'; data: string }
    > = [];

    for (const p of validPages) {
      inputParts.push({
        type: 'text',
        text: `=== PAGE ${p.pageIndex + 1} (pageIndex=${p.pageIndex}) ===`,
      });
      inputParts.push({
        type: 'image',
        mime_type: p.mimeType,
        data: p.imageBase64,
      });
    }

    inputParts.push({
      type: 'text',
      text: [
        `File: "${safeName}". Page indices in this batch: ${JSON.stringify(pageIndexList)}.`,
        'Extract EVERY MCQ question and ANY answer key table visible on these pages verbatim into the JSON schema.',
        'Use the exact pageIndex shown above for every sourcePageIndex, questionBBox, diagrams[].pageIndex, and optionDiagrams[].pageIndex.',
        'Remember: ALL bounding boxes are [ymin, xmin, ymax, xmax] integers from 0 to 1000 relative to that specific page image.',
      ].join('\n'),
    });

    const runExtraction = async () =>
      ai.interactions.create({
        model: 'gemini-helium',
        generation_config: { thinking_level: 'high' },
        system_instruction: [
          'You are an exact scientific document & JEE question-paper OCR + layout parser.',
          'Your mandate is 100% EXACT REPRODUCTION of the uploaded paper — NEVER rewrite, paraphrase, simplify, correct, alter numerical values, reorder options, invent replacement questions, or skip diagrams.',
          '',
          '1. EXACT TEXT & PARAGRAPH FIDELITY:',
          '- Copy question statements and option text word-for-word, keeping original punctuation, units, symbols, and line breaks (`\\n`).',
          '- Preserve original question numbering in `originalNumber` (e.g., "1", "14", "Q5"). Also set integer `number` to the numeric question number.',
          '- Do NOT guess or fabricate illegible/cut-off text. If any symbol or number is unclear, transcribe what is legible, set `confidence: "low"`, `needsReview: true`, and describe the unclear spot in `reviewNote`.',
          '',
          '2. EXACT MATHEMATICAL NOTATION (KaTeX LaTeX):',
          '- Wrap inline mathematical/scientific expressions in `$...$` and multi-line/block equations, matrices, or determinants in `$$...$$`.',
          '- Exponents & subscripts: ALWAYS use `$x^2$`, `$x^3$`, `$a_{ij}$`, `$\\text{H}_2\\text{O}$`, `$\\text{CO}_2$`, `$\\text{H}_2\\text{SO}_4$` (never raw `x^2` outside `$` delimiters!).',
          '- Roots, fractions, calculus, limits, summations, vectors, logs, trig, Greek: `$\\sqrt{x}$`, `$\\sqrt[3]{a}$`, `$\\frac{p}{q}$`, `$\\int_a^b f(x)\\,dx$`, `$\\oint$`, `$\\frac{dy}{dx}$`, `$\\lim_{x\\to 0}$`, `$\\sum_{k=1}^{n}$`, `$\\vec{E}$`, `$\\hat{i}$`, `$\\log_{10} x$`, `$\\sin^{-1} x$`, `$\\alpha, \\beta, \\gamma, \\Delta, \\theta, \\lambda, \\mu, \\pi, \\rho, \\sigma, \\phi, \\omega, \\Omega$`.',
          '- Matrices / determinants / aligned equations: `$$\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}$$`, `$$\\begin{vmatrix} 1 & x & x^2 \\\\ 1 & y & y^2 \\\\ 1 & z & z^2 \\end{vmatrix}$$`, `$$\\begin{aligned} ... \\end{aligned}$$`.',
          '- Chemical arrows & states: `$\\rightarrow$`, `$\\rightleftharpoons$`, `$\\xrightarrow{\\Delta}$`, `$\\Delta H$`.',
          '',
          '3. PRESERVE EVERY DIAGRAM, FIGURE, GRAPH, TABLE & OPTION IMAGE:',
          '- For EVERY question, identify ALL visual elements on the page: physics diagrams, free-body diagrams, circuits, geometry figures, coordinate graphs, chemical/molecular structures, tables, and mathematical figures.',
          '- NEVER skip a diagram because it is complex or small!',
          '- Provide `questionBBox`: `[ymin, xmin, ymax, xmax]` (0..1000) tightly framing the entire question block + options on `sourcePageIndex`.',
          '- Provide `diagrams`: array of visual figures in the question stem. Each item has `pageIndex`, `bbox: [ymin, xmin, ymax, xmax]` tightly framing ONLY the diagram/figure/table (include axis labels/circuit values/table cells inside the box, without cutting labels off!), `position` (`"above_prompt" | "inline" | "below_prompt"`), and optional `caption` (e.g., "Circuit diagram").',
          '- Provide `optionDiagrams`: if ANY option A, B, C, or D contains a diagram, graph, chemical structure, circuit, or figure (either pure image OR image + text), include `{ optionIndex: 0|1|2|3, pageIndex, bbox: [ymin, xmin, ymax, xmax], caption }`. Never reorder options A/B/C/D! If an option is a pure diagram with no text, leave `options[optionIndex]` as `""` and NEVER invent fake option text.',
          '',
          '4. ANSWER KEY EXTRACTION:',
          '- If an official Answer Key table or Solutions block appears on any page in this batch, extract EVERY `(number, answer)` pair into `answerKeyEntries` AND match them to questions with `answerKeySource: "pdf_key"`.',
          '- If no key is visible on these pages for a question, set `correctOptionLetter: "UNKNOWN"` or solve internally ONLY with `answerKeySource: "inferred"` and `needsReview: true`.',
          '- Assign `subject` strictly as `"Physics" | "Chemistry" | "Mathematics"` and accurate `chapter` name.',
        ].join('\n'),
        input: inputParts,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              suggestedTitle: { type: 'string' },
              detectedSubject: {
                type: 'string',
                enum: ['Full Syllabus', 'Physics', 'Chemistry', 'Mathematics', 'Combined'],
              },
              parserWarnings: {
                type: 'array',
                items: { type: 'string' },
              },
              answerKeyEntries: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    number: { type: 'integer' },
                    answer: { type: 'string', enum: ['A', 'B', 'C', 'D'] },
                  },
                  required: ['number', 'answer'],
                },
              },
              questions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    number: { type: 'integer' },
                    originalNumber: { type: 'string' },
                    subject: { type: 'string', enum: ['Physics', 'Chemistry', 'Mathematics'] },
                    chapter: { type: 'string' },
                    prompt: { type: 'string' },
                    options: {
                      type: 'array',
                      items: { type: 'string' },
                    },
                    correctOptionLetter: {
                      type: 'string',
                      enum: ['A', 'B', 'C', 'D', 'UNKNOWN'],
                    },
                    answerKeySource: {
                      type: 'string',
                      enum: ['pdf_key', 'inferred'],
                    },
                    sourcePageIndex: { type: 'integer' },
                    questionBBox: {
                      type: 'array',
                      items: { type: 'integer' },
                    },
                    diagrams: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          pageIndex: { type: 'integer' },
                          bbox: {
                            type: 'array',
                            items: { type: 'integer' },
                          },
                          position: {
                            type: 'string',
                            enum: ['above_prompt', 'inline', 'below_prompt'],
                          },
                          caption: { type: 'string' },
                        },
                        required: ['pageIndex', 'bbox', 'position'],
                      },
                    },
                    optionDiagrams: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          optionIndex: { type: 'integer' },
                          pageIndex: { type: 'integer' },
                          bbox: {
                            type: 'array',
                            items: { type: 'integer' },
                          },
                          caption: { type: 'string' },
                        },
                        required: ['optionIndex', 'pageIndex', 'bbox'],
                      },
                    },
                    confidence: {
                      type: 'string',
                      enum: ['high', 'medium', 'low'],
                    },
                    needsReview: { type: 'boolean' },
                    reviewNote: { type: 'string' },
                    explanation: { type: 'string' },
                  },
                  required: [
                    'number',
                    'originalNumber',
                    'subject',
                    'chapter',
                    'prompt',
                    'options',
                    'correctOptionLetter',
                    'answerKeySource',
                    'sourcePageIndex',
                    'confidence',
                  ],
                },
              },
            },
            required: ['questions', 'answerKeyEntries'],
          },
        },
      });

    let interaction;
    try {
      interaction = await runExtraction();
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message : '';
      if (/429|500|502|503|504|temporar|timeout/i.test(msg)) {
        await new Promise((r) => setTimeout(r, 1200));
        interaction = await runExtraction();
      } else {
        throw firstErr;
      }
    }

    const raw = interaction.output_text?.trim();
    if (!raw) {
      res.status(502).json({ error: 'Page extraction returned an empty response.' });
      return;
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      const match = raw.match(/\{[\s\S]*\}/);
      if (!match) {
        res.status(502).json({ error: 'AI returned malformed JSON while extracting pages.' });
        return;
      }
      parsed = JSON.parse(match[0]) as Record<string, unknown>;
    }

    const validPageSet = new Set(pageIndexList);
    const fallbackPageIdx = pageIndexList[0] ?? 0;

    const rawAnswerKeys = Array.isArray(parsed.answerKeyEntries) ? parsed.answerKeyEntries : [];
    const answerKeyEntries: Array<{ number: number; answer: 'A' | 'B' | 'C' | 'D' }> = [];
    for (const entry of rawAnswerKeys) {
      const rec = entry as Record<string, unknown>;
      const num = Number(rec?.number);
      const ans = String(rec?.answer ?? '').trim().toUpperCase();
      if (Number.isFinite(num) && num > 0 && ['A', 'B', 'C', 'D'].includes(ans)) {
        answerKeyEntries.push({
          number: Math.floor(num),
          answer: ans as 'A' | 'B' | 'C' | 'D',
        });
      }
    }

    const rawQuestions = Array.isArray(parsed.questions) ? parsed.questions : [];
    const questionsOut: Array<Record<string, unknown>> = [];

    for (let i = 0; i < rawQuestions.length && questionsOut.length < 120; i++) {
      const q = rawQuestions[i] as Record<string, unknown>;
      const prompt = String(q.prompt ?? '').replace(/[ \t]+\n/g, '\n').trim().slice(0, 4000);

      const rawDiagrams = Array.isArray(q.diagrams) ? q.diagrams : [];
      const diagrams: Array<{
        pageIndex: number;
        bbox: [number, number, number, number];
        position: 'above_prompt' | 'inline' | 'below_prompt';
        caption?: string;
      }> = [];

      for (const d of rawDiagrams.slice(0, 6)) {
        const dr = d as Record<string, unknown>;
        const bbox = clampBBoxServer(dr?.bbox);
        if (!bbox) continue;
        const pIdx = Number(dr?.pageIndex);
        const safePIdx = validPageSet.has(Math.floor(pIdx)) ? Math.floor(pIdx) : fallbackPageIdx;
        const pos = String(dr?.position ?? 'below_prompt');
        diagrams.push({
          pageIndex: safePIdx,
          bbox,
          position:
            pos === 'above_prompt' || pos === 'inline' || pos === 'below_prompt'
              ? pos
              : 'below_prompt',
          caption: typeof dr?.caption === 'string' && dr.caption.trim() ? dr.caption.trim().slice(0, 140) : undefined,
        });
      }

      const rawOptDiagrams = Array.isArray(q.optionDiagrams) ? q.optionDiagrams : [];
      const optionDiagrams: Array<{
        optionIndex: number;
        pageIndex: number;
        bbox: [number, number, number, number];
        caption?: string;
      }> = [];

      for (const od of rawOptDiagrams.slice(0, 4)) {
        const odr = od as Record<string, unknown>;
        const oIdx = Number(odr?.optionIndex);
        const bbox = clampBBoxServer(odr?.bbox);
        if (!Number.isFinite(oIdx) || oIdx < 0 || oIdx > 3 || !bbox) continue;
        const pIdx = Number(odr?.pageIndex);
        const safePIdx = validPageSet.has(Math.floor(pIdx)) ? Math.floor(pIdx) : fallbackPageIdx;
        optionDiagrams.push({
          optionIndex: Math.floor(oIdx),
          pageIndex: safePIdx,
          bbox,
          caption: typeof odr?.caption === 'string' && odr.caption.trim() ? odr.caption.trim().slice(0, 100) : undefined,
        });
      }

      if (prompt.length < 2 && diagrams.length === 0) continue;

      const opts = Array.isArray(q.options)
        ? q.options.slice(0, 4).map((o) => stripOptionPrefix(String(o ?? '')).slice(0, 1000))
        : [];
      while (opts.length < 4) opts.push('');

      const mappedIndex = mapLetterToIndex(q.correctOptionLetter, q.correctIndex);
      const answerKeySource: 'pdf_key' | 'inferred' =
        q.answerKeySource === 'pdf_key' && mappedIndex !== null ? 'pdf_key' : 'inferred';
      const correctIndex = mappedIndex ?? 0;

      const rawSrcPage = Number(q.sourcePageIndex);
      const sourcePageIndex = validPageSet.has(Math.floor(rawSrcPage)) ? Math.floor(rawSrcPage) : fallbackPageIdx;
      const questionBBox = clampBBoxServer(q.questionBBox);

      const subj = String(q.subject ?? 'Physics');
      const conf = String(q.confidence ?? 'medium');
      const confidence: 'high' | 'medium' | 'low' =
        conf === 'high' || conf === 'low' ? conf : 'medium';

      const numRaw = Number(q.number);
      const number = Number.isFinite(numRaw) && numRaw > 0 ? Math.floor(numRaw) : questionsOut.length + 1;
      const originalNumber =
        typeof q.originalNumber === 'string' && q.originalNumber.trim()
          ? q.originalNumber.trim().slice(0, 24)
          : String(number);

      questionsOut.push({
        number,
        originalNumber,
        subject: ['Physics', 'Chemistry', 'Mathematics'].includes(subj) ? subj : 'Physics',
        chapter: String(q.chapter ?? 'General').trim().slice(0, 100) || 'General',
        prompt,
        options: opts,
        correctOptionLetter: typeof q.correctOptionLetter === 'string' ? q.correctOptionLetter : 'UNKNOWN',
        correctIndex,
        answerKeySource,
        sourcePageIndex,
        questionBBox,
        diagrams,
        optionDiagrams,
        confidence,
        needsReview: Boolean(q.needsReview || confidence === 'low' || mappedIndex === null),
        reviewNote: typeof q.reviewNote === 'string' ? q.reviewNote.trim().slice(0, 240) : '',
        explanation: String(q.explanation ?? '').trim().slice(0, 1500),
      });
    }

    const parserWarnings: string[] = Array.isArray(parsed.parserWarnings)
      ? parsed.parserWarnings.map((w) => String(w ?? '').slice(0, 180)).filter(Boolean).slice(0, 8)
      : [];

    res.json({
      suggestedTitle:
        typeof parsed.suggestedTitle === 'string' && parsed.suggestedTitle.trim()
          ? parsed.suggestedTitle.trim().slice(0, 140)
          : undefined,
      detectedSubject: ['Full Syllabus', 'Physics', 'Chemistry', 'Mathematics', 'Combined'].includes(
        String(parsed.detectedSubject)
      )
        ? parsed.detectedSubject
        : undefined,
      questions: questionsOut,
      answerKeyEntries,
      parserWarnings,
    });
  } catch (error) {
    console.error('Page extraction error:', error);
    const msg = error instanceof Error ? error.message : 'Failed to extract question paper pages.';
    res.status(500).json({ error: msg });
  }
});

// ---- Test Centre Media Persistence (Original PDFs/Images, Rendered Pages, Cropped Diagrams) ----
app.post(
  '/api/test-media/upload',
  express.raw({ type: '*/*', limit: '28mb' }),
  async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseUser(req);
      if (!caller) {
        res.status(401).json({ error: 'Authentication required to store Test Centre files.' });
        return;
      }

      const instituteId = String(req.query.instituteId ?? '');
      const kind = String(req.query.kind ?? 'diagram');
      const rawName = String(req.query.fileName ?? 'test-asset');
      const rawMime = String(req.query.mimeType ?? req.headers['content-type'] ?? 'application/octet-stream')
        .split(';')[0]
        .trim()
        .toLowerCase();

      if (!SAFE_ID_REGEX.test(instituteId)) {
        res.status(400).json({ error: 'Invalid institute identifier.' });
        return;
      }
      if (!['original', 'page', 'diagram'].includes(kind)) {
        res.status(400).json({ error: 'Invalid test media kind.' });
        return;
      }
      const allowedMimes = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);
      if (!allowedMimes.has(rawMime)) {
        res.status(400).json({ error: `Unsupported media type: ${rawMime}` });
        return;
      }

      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
      if (buf.length === 0 || buf.length > MAX_TEST_MEDIA_BYTES) {
        res.status(400).json({ error: 'Test asset size must be between 1 byte and 25 MB.' });
        return;
      }

      const instDir = path.join(TEST_MEDIA_ROOT, instituteId);
      await fs.promises.mkdir(instDir, { recursive: true });

      const fileId = `tst_${kind}_${crypto.randomBytes(10).toString('hex')}`;
      const cleanName = sanitizeHeaderFilename(rawName);
      const binPath = path.join(instDir, `${fileId}.bin`);
      const metaPath = path.join(instDir, `${fileId}.meta.json`);

      await fs.promises.writeFile(binPath, buf);
      await fs.promises.writeFile(
        metaPath,
        JSON.stringify({
          fileId,
          instituteId,
          kind,
          uploadedBy: caller.uid,
          name: cleanName,
          type: rawMime,
          size: buf.length,
          createdAt: new Date().toISOString(),
        })
      );

      res.json({
        url: `/api/test-media/${instituteId}/${fileId}`,
        fileId,
        name: cleanName,
        type: rawMime,
        size: buf.length,
      });
    } catch (err) {
      console.error('Test media upload error:', err);
      res.status(500).json({ error: 'Failed to store Test Centre media asset.' });
    }
  }
);

app.get('/api/test-media/:instituteId/:fileId', async (req: Request, res: Response) => {
  try {
    const { instituteId, fileId } = req.params;
    if (!SAFE_ID_REGEX.test(instituteId) || !SAFE_ID_REGEX.test(fileId)) {
      res.status(400).send('Invalid test media path');
      return;
    }

    const instDir = path.join(TEST_MEDIA_ROOT, instituteId);
    const binPath = path.join(instDir, `${fileId}.bin`);
    const metaPath = path.join(instDir, `${fileId}.meta.json`);
    if (!fs.existsSync(binPath) || !fs.existsSync(metaPath)) {
      res.status(404).send('Test media file not found');
      return;
    }

    const meta = JSON.parse(await fs.promises.readFile(metaPath, 'utf8')) as {
      name: string;
      type: string;
      size: number;
    };
    const stat = await fs.promises.stat(binPath);
    const total = stat.size;
    const contentType = meta.type || 'application/octet-stream';
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    const safeName = sanitizeHeaderFilename(meta.name);

    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(meta.name || 'test-asset')}`
    );

    const range = req.headers.range;
    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = Number.parseInt(parts[0], 10);
      const end = parts[1] ? Number.parseInt(parts[1], 10) : total - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || end >= total || start > end) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(end - start + 1));
      pipeFileStream(binPath, res, { start, end });
      return;
    }

    res.status(200);
    res.setHeader('Content-Length', String(total));
    pipeFileStream(binPath, res);
  } catch (err) {
    console.error('Test media stream error:', err);
    res.status(500).send('Unable to load test media asset');
  }
});

app.delete('/api/test-media/:instituteId/:fileId', async (req: Request, res: Response) => {
  try {
    const caller = await verifyFirebaseUser(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const { instituteId, fileId } = req.params;
    if (!SAFE_ID_REGEX.test(instituteId) || !SAFE_ID_REGEX.test(fileId)) {
      res.status(400).json({ error: 'Invalid test media identifiers.' });
      return;
    }
    const instDir = path.join(TEST_MEDIA_ROOT, instituteId);
    await fs.promises.unlink(path.join(instDir, `${fileId}.bin`)).catch(() => {});
    await fs.promises.unlink(path.join(instDir, `${fileId}.meta.json`)).catch(() => {});
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete test media file.' });
  }
});

app.delete('/api/test-media/:instituteId', async (req: Request, res: Response) => {
  try {
    const caller = await verifyFirebaseUser(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const { instituteId } = req.params;
    if (!SAFE_ID_REGEX.test(instituteId)) {
      res.status(400).json({ error: 'Invalid institute identifier.' });
      return;
    }
    const instDir = path.join(TEST_MEDIA_ROOT, instituteId);
    await fs.promises.rm(instDir, { recursive: true, force: true }).catch(() => {});
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to clear institute test media.' });
  }
});

// Test Centre ONLY: AI Performance Analysis for a submitted test attempt
app.post('/api/tests/analyze', async (req: Request, res: Response) => {
  try {
    const caller = await verifyFirebaseUser(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required to generate test performance analysis.' });
      return;
    }

    const { testTitle, studentName, score, maxScore, accuracy, correctCount, wrongCount, unansweredCount, chapterBreakdown } =
      req.body ?? {};

    if (!testTitle || !Array.isArray(chapterBreakdown)) {
      res.status(400).json({ error: 'Missing required test analysis metrics.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to generate AI performance analysis.',
      });
      return;
    }

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction:
        'You are a senior Kota JEE academic mentor analyzing a mock test attempt. Write crisp, objective, high-signal feedback in plain markdown (max 220 words). Cover: (1) Score & Accuracy verdict, (2) Weakest chapters needing immediate DPP/module drills, (3) Negative-marking discipline & time strategy, and (4) Concrete next 7-day action items. No fluff, no emojis.',
      input: JSON.stringify({
        testTitle: String(testTitle).slice(0, 140),
        studentName: String(studentName ?? 'Student').slice(0, 80),
        score,
        maxScore,
        accuracy,
        correctCount,
        wrongCount,
        unansweredCount,
        chapterBreakdown: chapterBreakdown.slice(0, 40),
      }),
      store: false,
    });

    const analysis = interaction.output_text?.trim() || 'Unable to produce analysis for this attempt.';
    res.json({ analysis: analysis.slice(0, 3900) });
  } catch (error) {
    console.error('Test analysis error:', error);
    const msg = error instanceof Error ? error.message : 'Failed to generate test performance analysis.';
    res.status(500).json({ error: msg });
  }
});

// Personal Notes ONLY: Convert stylus/handwritten canvas image into clean editable text
app.post('/api/notes/recognize', async (req: Request, res: Response) => {
  try {
    const caller = await verifyFirebaseUser(req);
    if (!caller) {
      res.status(401).json({ error: 'Please sign in to convert handwritten notes with AI.' });
      return;
    }

    const { imageBase64, mimeType, subject } = req.body ?? {};
    if (typeof imageBase64 !== 'string' || imageBase64.length < 40) {
      res.status(400).json({ error: 'Please write or draw something on the canvas first.' });
      return;
    }
    if (imageBase64.length > 10 * 1024 * 1024) {
      res.status(400).json({ error: 'Canvas image is too large. Please try clearing extra strokes.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable handwriting conversion.',
      });
      return;
    }

    const cleanBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
    const safeMime = mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
    const subjectHint =
      typeof subject === 'string' && ['Physics', 'Chemistry', 'Mathematics', 'General'].includes(subject)
        ? subject
        : 'General';

    const runRecognition = async () =>
      ai.interactions.create({
        model: 'gemini-helium',
        generation_config: { thinking_level: 'low' },
        system_instruction: [
          'You are an ultra-accurate handwriting and stylus-note OCR transcriber for JEE (Physics, Chemistry, Mathematics) students.',
          'Transcribe ONLY what is actually written or drawn in the image faithfully and cleanly.',
          'Rules:',
          '1. Output clean, readable plain text (preserving line breaks, headings, bullets, and numbered steps).',
          '2. Render mathematical expressions, exponents, subscripts, fractions, integrals, vectors, Greek symbols, and chemical equations clearly using clean Unicode/ASCII notation (e.g., x², √(a² + b²), H₂SO₄, θ, α, Δ, ∫, →, ≤, ≥, ≠, π, Σ).',
          '3. Preserve English, Hinglish, or Hindi text faithfully as written.',
          '4. If there is a small labeled diagram/graph/circuit with annotations, transcribe its labels and summarize what it depicts concisely in brackets like [Diagram: ...].',
          '5. Do NOT invent answers, solve unsolved problems unless written, or add introductory chatter like "Here is the transcribed text:". Output ONLY the transcribed content.',
          '6. If the canvas appears blank or completely unreadable, respond with exactly: [BLANK]',
        ].join('\n'),
        input: [
          {
            type: 'image',
            mime_type: safeMime,
            data: cleanBase64,
          },
          {
            type: 'text',
            text: `Transcribe this handwritten ${subjectHint} note accurately into clean editable text.`,
          },
        ],
        store: false,
      });

    let interaction;
    try {
      interaction = await runRecognition();
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message : '';
      if (/429|500|502|503|504|temporar|timeout/i.test(msg)) {
        await new Promise((r) => setTimeout(r, 900));
        interaction = await runRecognition();
      } else {
        throw firstErr;
      }
    }

    const rawText = interaction.output_text?.trim() || '';
    if (!rawText || rawText === '[BLANK]') {
      res.status(422).json({
        error: 'Could not detect clear handwriting on the canvas. Try writing slightly larger or darker.',
      });
      return;
    }

    res.json({ text: rawText.slice(0, 12000) });
  } catch (error) {
    console.error('Handwriting recognition error:', error);
    const msg = error instanceof Error ? error.message : 'Failed to convert handwritten note.';
    res.status(500).json({ error: msg });
  }
});

// ---- Doubt Room Media Upload (Chunked up to 200 MB) & Range Streaming ----
app.post('/api/doubt-media/upload-init', async (req: Request, res: Response) => {
  try {
    const caller = await verifyFirebaseUser(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required to upload Doubt Room media.' });
      return;
    }

    const { instituteId, fileName, mimeType, size } = req.body ?? {};
    if (typeof instituteId !== 'string' || !SAFE_ID_REGEX.test(instituteId)) {
      res.status(400).json({ error: 'Invalid institute identifier.' });
      return;
    }
    const byteSize = Number(size);
    if (!Number.isFinite(byteSize) || byteSize <= 0 || byteSize > MAX_DOUBT_MEDIA_BYTES) {
      res.status(400).json({ error: 'File size must be between 1 byte and 200 MB.' });
      return;
    }

    await fs.promises.mkdir(DOUBT_MEDIA_TMP, { recursive: true });
    const fileId = `med_${crypto.randomBytes(12).toString('hex')}`;
    const cleanName = sanitizeHeaderFilename(typeof fileName === 'string' ? fileName : 'attachment');
    const cleanType =
      typeof mimeType === 'string' && mimeType.trim()
        ? mimeType.trim().slice(0, 160)
        : 'application/octet-stream';

    const partPath = path.join(DOUBT_MEDIA_TMP, `${fileId}.part`);
    const manifestPath = path.join(DOUBT_MEDIA_TMP, `${fileId}.json`);
    await fs.promises.writeFile(partPath, Buffer.alloc(0));
    await fs.promises.writeFile(
      manifestPath,
      JSON.stringify({
        fileId,
        instituteId,
        uploadedBy: caller.uid,
        name: cleanName,
        type: cleanType,
        size: Math.floor(byteSize),
        createdAt: new Date().toISOString(),
      })
    );

    res.json({ fileId, chunkSize: DOUBT_CHUNK_BYTES });
  } catch (err) {
    console.error('Doubt media init error:', err);
    res.status(500).json({ error: 'Failed to initialize media upload.' });
  }
});

app.put(
  '/api/doubt-media/upload-chunk/:instituteId/:fileId',
  express.raw({ type: '*/*', limit: '6mb' }),
  async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseUser(req);
      if (!caller) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const { instituteId, fileId } = req.params;
      if (!SAFE_ID_REGEX.test(instituteId) || !SAFE_ID_REGEX.test(fileId)) {
        res.status(400).json({ error: 'Invalid upload identifiers.' });
        return;
      }

      const manifestPath = path.join(DOUBT_MEDIA_TMP, `${fileId}.json`);
      const partPath = path.join(DOUBT_MEDIA_TMP, `${fileId}.part`);
      if (!fs.existsSync(manifestPath) || !fs.existsSync(partPath)) {
        res.status(404).json({ error: 'Upload session expired or not found.' });
        return;
      }

      const manifest = JSON.parse(await fs.promises.readFile(manifestPath, 'utf8')) as {
        instituteId: string;
        uploadedBy: string;
        size: number;
      };
      if (manifest.instituteId !== instituteId || manifest.uploadedBy !== caller.uid) {
        res.status(403).json({ error: 'Not authorized for this upload session.' });
        return;
      }

      const offset = Number(req.query.offset ?? 0);
      const chunk = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
      if (!Number.isFinite(offset) || offset < 0 || offset + chunk.length > manifest.size) {
        res.status(400).json({ error: 'Invalid chunk offset or size.' });
        return;
      }

      const handle = await fs.promises.open(partPath, 'r+');
      try {
        await handle.write(chunk, 0, chunk.length, offset);
      } finally {
        await handle.close();
      }

      res.json({ ok: true, received: offset + chunk.length });
    } catch (err) {
      console.error('Doubt media chunk error:', err);
      res.status(500).json({ error: 'Failed to store uploaded chunk.' });
    }
  }
);

app.post('/api/doubt-media/upload-complete/:instituteId/:fileId', async (req: Request, res: Response) => {
  try {
    const caller = await verifyFirebaseUser(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const { instituteId, fileId } = req.params;
    if (!SAFE_ID_REGEX.test(instituteId) || !SAFE_ID_REGEX.test(fileId)) {
      res.status(400).json({ error: 'Invalid upload identifiers.' });
      return;
    }

    const manifestPath = path.join(DOUBT_MEDIA_TMP, `${fileId}.json`);
    const partPath = path.join(DOUBT_MEDIA_TMP, `${fileId}.part`);
    if (!fs.existsSync(manifestPath) || !fs.existsSync(partPath)) {
      res.status(404).json({ error: 'Upload session not found.' });
      return;
    }

    const manifest = JSON.parse(await fs.promises.readFile(manifestPath, 'utf8')) as {
      fileId: string;
      instituteId: string;
      uploadedBy: string;
      name: string;
      type: string;
      size: number;
      createdAt: string;
    };
    if (manifest.instituteId !== instituteId || manifest.uploadedBy !== caller.uid) {
      res.status(403).json({ error: 'Not authorized for this upload session.' });
      return;
    }

    const stat = await fs.promises.stat(partPath);
    if (stat.size !== manifest.size) {
      res.status(400).json({
        error: `Upload incomplete (${stat.size} of ${manifest.size} bytes received).`,
      });
      return;
    }

    const instDir = path.join(DOUBT_MEDIA_ROOT, instituteId);
    await fs.promises.mkdir(instDir, { recursive: true });
    const binPath = path.join(instDir, `${fileId}.bin`);
    const metaPath = path.join(instDir, `${fileId}.meta.json`);

    await fs.promises.rename(partPath, binPath);
    await fs.promises.writeFile(metaPath, JSON.stringify(manifest));
    await fs.promises.unlink(manifestPath).catch(() => {});

    res.json({
      url: `/api/doubt-media/${instituteId}/${fileId}`,
      name: manifest.name,
      type: manifest.type,
      size: manifest.size,
    });
  } catch (err) {
    console.error('Doubt media complete error:', err);
    res.status(500).json({ error: 'Failed to finalize media upload.' });
  }
});

app.get('/api/doubt-media/:instituteId/:fileId', async (req: Request, res: Response) => {
  try {
    const { instituteId, fileId } = req.params;
    if (!SAFE_ID_REGEX.test(instituteId) || !SAFE_ID_REGEX.test(fileId)) {
      res.status(400).send('Invalid media path');
      return;
    }

    const instDir = path.join(DOUBT_MEDIA_ROOT, instituteId);
    const binPath = path.join(instDir, `${fileId}.bin`);
    const metaPath = path.join(instDir, `${fileId}.meta.json`);
    if (!fs.existsSync(binPath) || !fs.existsSync(metaPath)) {
      res.status(404).send('Media file not found');
      return;
    }

    const meta = JSON.parse(await fs.promises.readFile(metaPath, 'utf8')) as {
      name: string;
      type: string;
      size: number;
    };
    const stat = await fs.promises.stat(binPath);
    const total = stat.size;
    const contentType = meta.type || 'application/octet-stream';
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    const safeName = sanitizeHeaderFilename(meta.name);

    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(meta.name || 'attachment')}`
    );

    const range = req.headers.range;
    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = Number.parseInt(parts[0], 10);
      const end = parts[1] ? Number.parseInt(parts[1], 10) : total - 1;
      if (
        Number.isNaN(start) ||
        Number.isNaN(end) ||
        start < 0 ||
        end >= total ||
        start > end
      ) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(end - start + 1));
      pipeFileStream(binPath, res, { start, end });
      return;
    }

    res.status(200);
    res.setHeader('Content-Length', String(total));
    pipeFileStream(binPath, res);
  } catch (err) {
    console.error('Doubt media stream error:', err);
    res.status(500).send('Unable to load media file');
  }
});

app.delete('/api/doubt-media/:instituteId/:fileId', async (req: Request, res: Response) => {
  try {
    const caller = await verifyFirebaseUser(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const { instituteId, fileId } = req.params;
    if (!SAFE_ID_REGEX.test(instituteId) || !SAFE_ID_REGEX.test(fileId)) {
      res.status(400).json({ error: 'Invalid media identifiers.' });
      return;
    }
    const instDir = path.join(DOUBT_MEDIA_ROOT, instituteId);
    await fs.promises.unlink(path.join(instDir, `${fileId}.bin`)).catch(() => {});
    await fs.promises.unlink(path.join(instDir, `${fileId}.meta.json`)).catch(() => {});
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete media file.' });
  }
});

app.delete('/api/doubt-media/:instituteId', async (req: Request, res: Response) => {
  try {
    const caller = await verifyFirebaseUser(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const { instituteId } = req.params;
    if (!SAFE_ID_REGEX.test(instituteId)) {
      res.status(400).json({ error: 'Invalid institute identifier.' });
      return;
    }
    const instDir = path.join(DOUBT_MEDIA_ROOT, instituteId);
    await fs.promises.rm(instDir, { recursive: true, force: true }).catch(() => {});
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to clear institute media.' });
  }
});

async function startServer() {
  const distPath = path.join(__dirname, 'dist');
  const isProd =
    process.env.NODE_ENV === 'production' ||
    (process.env.NODE_ENV !== 'development' && fs.existsSync(path.join(distPath, 'index.html')));

  // Serve root-scope messaging service worker cleanly in both dev and production
  app.get('/firebase-messaging-sw.js', (_req: Request, res: Response) => {
    const prodSw = path.join(distPath, 'firebase-messaging-sw.js');
    const devSw = path.join(__dirname, 'public', 'firebase-messaging-sw.js');
    const swFile = fs.existsSync(prodSw) ? prodSw : devSw;
    if (!fs.existsSync(swFile)) {
      res.status(404).send('// Service worker not found');
      return;
    }
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Service-Worker-Allowed', '/');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.sendFile(swFile);
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath, { index: false }));
    app.get('*', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  attachArenaWebSocketServer(httpServer, verifyFirebaseToken, { wsPath: '/ws/arena' });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`KON AIR server + Gaming Arena WS listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start KON AIR server:', err);
  process.exit(1);
});
