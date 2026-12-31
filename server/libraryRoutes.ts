import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import {
  BankDifficulty,
  BankSubject,
  LIBRARY_MEDIA_ROOT,
  LibraryPdfDoc,
  UnifiedQuestion,
  addOrUpdateQuestions,
  deleteLibraryDocById,
  deleteQuestionById,
  getAllAvailableQuestions,
  getLibraryDocById,
  listLibraryDocs,
  updateQuestionById,
  upsertLibraryDoc,
} from './questionBank.js';
import { ensurePlayerProfile, getArenaOverview } from './arenaStore.js';

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const MAX_LIBRARY_PDF_BYTES = 40 * 1024 * 1024;

function sanitizeHeaderFilename(name: string): string {
  return (name || 'document.pdf').replace(/[\r\n"\\]/g, '_').slice(0, 180);
}

function normalizeSubject(raw: unknown): BankSubject | 'Combined' {
  const s = String(raw || '').trim();
  if (s === 'Physics' || s === 'Chemistry' || s === 'Mathematics') return s;
  return 'Combined';
}

function normalizeStrictSubject(raw: unknown): BankSubject {
  const s = String(raw || '').trim();
  if (s === 'Physics' || s === 'Chemistry' || s === 'Mathematics') return s;
  return 'Physics';
}

function normalizeDifficulty(raw: unknown): BankDifficulty {
  const s = String(raw || '').trim();
  if (s === 'Easy' || s === 'Medium' || s === 'Hard') return s;
  return 'Medium';
}

export function createLibraryAndArenaRouter(
  verifyFirebaseUser: (req: Request) => Promise<{ uid: string; email?: string } | null>
) {
  const router = express.Router();

  // ---- Persistent Library PDF Upload (Binary stream) ----
  router.post(
    '/library/upload',
    express.raw({ type: '*/*', limit: '42mb' }),
    async (req: Request, res: Response) => {
      try {
        const caller = await verifyFirebaseUser(req);
        if (!caller) {
          res.status(401).json({ error: 'Authentication required to upload to Question Library.' });
          return;
        }

        const instituteId = String(req.query.instituteId || '').trim();
        if (!SAFE_ID_REGEX.test(instituteId)) {
          res.status(400).json({ error: 'Invalid institute identifier.' });
          return;
        }

        const rawMime = String(req.query.mimeType || req.headers['content-type'] || 'application/pdf')
          .split(';')[0]
          .trim()
          .toLowerCase();
        if (rawMime !== 'application/pdf') {
          res.status(400).json({ error: 'Question Library uploads accept PDF documents (.pdf).' });
          return;
        }

        const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
        if (buf.length === 0 || buf.length > MAX_LIBRARY_PDF_BYTES) {
          res.status(400).json({ error: 'PDF size must be between 1 byte and 40 MB.' });
          return;
        }

        const docId = `lib_${crypto.randomBytes(10).toString('hex')}`;
        const rawFileName = String(req.query.fileName || 'question-bank.pdf');
        const cleanFileName = sanitizeHeaderFilename(rawFileName);
        const title = String(req.query.title || cleanFileName.replace(/\.pdf$/i, '')).trim().slice(0, 140) || 'JEE Reference PDF';
        const subject = normalizeSubject(req.query.subject);
        const chapter = String(req.query.chapter || 'General').trim().slice(0, 100) || 'General';
        const topic = String(req.query.topic || 'Core Practice').trim().slice(0, 100) || 'Core Practice';
        const pageCount = Math.max(0, Math.floor(Number(req.query.pageCount || 0) || 0));
        const uploadedByName = String(req.query.uploadedByName || caller.email?.split('@')[0] || 'Student').slice(0, 80);

        const instDir = path.join(LIBRARY_MEDIA_ROOT, instituteId);
        await fs.promises.mkdir(instDir, { recursive: true });
        await fs.promises.writeFile(path.join(instDir, `${docId}.pdf`), buf);

        const now = new Date().toISOString();
        const doc: LibraryPdfDoc = {
          id: docId,
          instituteId,
          uploadedBy: caller.uid,
          uploadedByName,
          fileName: cleanFileName,
          title,
          subject,
          chapter,
          topic,
          fileUrl: `/api/library/file/${instituteId}/${docId}`,
          mimeType: 'application/pdf',
          size: buf.length,
          pageCount,
          extractedCount: 0,
          verifiedCount: 0,
          createdAt: now,
          updatedAt: now,
        };

        await upsertLibraryDoc(doc);
        res.json({ doc });
      } catch (err) {
        console.error('Library upload error:', err);
        res.status(500).json({ error: 'Failed to store PDF in Question Library.' });
      }
    }
  );

  // ---- Inline / Range-Supported Persistent PDF Viewer Stream ----
  router.get('/library/file/:instituteId/:docId', async (req: Request, res: Response) => {
    try {
      const { instituteId, docId } = req.params;
      if (!SAFE_ID_REGEX.test(instituteId) || !SAFE_ID_REGEX.test(docId)) {
        res.status(400).send('Invalid library document path.');
        return;
      }

      const filePath = path.join(LIBRARY_MEDIA_ROOT, instituteId, `${docId}.pdf`);
      if (!fs.existsSync(filePath)) {
        res.status(404).send('Library PDF not found.');
        return;
      }

      const docMeta = getLibraryDocById(docId);
      const stat = await fs.promises.stat(filePath);
      const total = stat.size;
      const disposition = req.query.download === '1' ? 'attachment' : 'inline';
      const safeName = sanitizeHeaderFilename(docMeta?.fileName || `${docId}.pdf`);

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.setHeader(
        'Content-Disposition',
        `${disposition}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`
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
        fs.createReadStream(filePath, { start, end }).pipe(res);
        return;
      }

      res.status(200);
      res.setHeader('Content-Length', String(total));
      fs.createReadStream(filePath).pipe(res);
    } catch (err) {
      console.error('Library stream error:', err);
      res.status(500).send('Unable to load library PDF.');
    }
  });

  // ---- List Library PDFs ----
  router.get('/library/docs', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseUser(req);
      if (!caller) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const instituteId = String(req.query.instituteId || '').trim();
      const subject = String(req.query.subject || 'ALL').trim();
      const chapter = String(req.query.chapter || 'ALL').trim();
      const search = String(req.query.search || '').trim().toLowerCase();

      let docs = listLibraryDocs(instituteId || undefined);
      if (subject !== 'ALL') docs = docs.filter((d) => d.subject === subject);
      if (chapter !== 'ALL') docs = docs.filter((d) => d.chapter.toLowerCase() === chapter.toLowerCase());
      if (search) {
        docs = docs.filter((d) =>
          `${d.title} ${d.fileName} ${d.subject} ${d.chapter} ${d.topic} ${d.uploadedByName}`
            .toLowerCase()
            .includes(search)
        );
      }

      res.json({ docs });
    } catch (err) {
      console.error('Library list error:', err);
      res.status(500).json({ error: 'Failed to load Question Library PDFs.' });
    }
  });

  // ---- Organize / Rename Library PDF ----
  router.patch('/library/docs/:docId', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseUser(req);
      if (!caller) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const { docId } = req.params;
      const existing = getLibraryDocById(docId);
      if (!existing) {
        res.status(404).json({ error: 'Library PDF not found.' });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const updated: LibraryPdfDoc = {
        ...existing,
        title: typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 140) : existing.title,
        subject: body.subject ? normalizeSubject(body.subject) : existing.subject,
        chapter: typeof body.chapter === 'string' && body.chapter.trim() ? body.chapter.trim().slice(0, 100) : existing.chapter,
        topic: typeof body.topic === 'string' && body.topic.trim() ? body.topic.trim().slice(0, 100) : existing.topic,
        pageCount:
          typeof body.pageCount === 'number' && Number.isFinite(body.pageCount)
            ? Math.max(0, Math.floor(body.pageCount))
            : existing.pageCount,
        updatedAt: new Date().toISOString(),
      };

      await upsertLibraryDoc(updated);
      res.json({ doc: updated });
    } catch (err) {
      console.error('Library update error:', err);
      res.status(500).json({ error: 'Failed to update Library PDF details.' });
    }
  });

  // ---- Delete Library PDF ----
  router.delete('/library/docs/:docId', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseUser(req);
      if (!caller) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const { docId } = req.params;
      const existing = getLibraryDocById(docId);
      if (!existing) {
        res.status(404).json({ error: 'Library PDF not found.' });
        return;
      }

      const filePath = path.join(LIBRARY_MEDIA_ROOT, existing.instituteId, `${docId}.pdf`);
      await fs.promises.unlink(filePath).catch(() => {});
      await deleteLibraryDocById(docId);
      res.json({ ok: true });
    } catch (err) {
      console.error('Library delete error:', err);
      res.status(500).json({ error: 'Failed to delete Library PDF.' });
    }
  });

  // ---- Browse Unified Question Bank (Curated + Verified Library + Test Centre) ----
  router.get('/library/questions', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseUser(req);
      if (!caller) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const instituteId = String(req.query.instituteId || '').trim() || undefined;
      const subject = String(req.query.subject || 'ALL');
      const chapter = String(req.query.chapter || 'ALL');
      const topic = String(req.query.topic || 'ALL');
      const difficulty = String(req.query.difficulty || 'ALL');
      const status = String(req.query.status || 'verified');
      const sourceType = String(req.query.sourceType || 'ALL');
      const search = String(req.query.search || '');
      const includeCurated = req.query.includeCurated !== '0';

      const questions = getAllAvailableQuestions({
        instituteId,
        subject,
        chapter,
        topic,
        difficulty,
        status,
        sourceType,
        search,
        includeCurated,
      });

      const allForFacets = getAllAvailableQuestions({
        instituteId,
        status: status === 'ALL' ? 'ALL' : status,
        includeCurated: true,
      });

      const chapters = Array.from(new Set(allForFacets.map((q) => q.chapter).filter(Boolean))).sort();
      const topics = Array.from(new Set(allForFacets.map((q) => q.topic).filter(Boolean))).sort();

      res.json({
        questions,
        facets: { chapters, topics },
        counts: {
          total: allForFacets.length,
          verified: getAllAvailableQuestions({ instituteId, status: 'verified', includeCurated: true }).length,
          pending: getAllAvailableQuestions({ instituteId, status: 'pending_verification', includeCurated: false }).length,
        },
      });
    } catch (err) {
      console.error('Library questions list error:', err);
      res.status(500).json({ error: 'Failed to load questions from Question Bank.' });
    }
  });

  // ---- Save Batch of Extracted Library Questions ----
  router.post('/library/questions/batch', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseUser(req);
      if (!caller) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const { instituteId, sourceDocId, sourceName, questions } = (req.body ?? {}) as {
        instituteId?: string;
        sourceDocId?: string;
        sourceName?: string;
        questions?: Array<Record<string, unknown>>;
      };

      if (!Array.isArray(questions) || questions.length === 0) {
        res.status(400).json({ error: 'Provide extracted questions to save.' });
        return;
      }

      const now = new Date().toISOString();
      const cleanBatch: UnifiedQuestion[] = [];

      for (const raw of questions.slice(0, 150)) {
        const prompt = String(raw.prompt ?? '').trim().slice(0, 4000);
        const optsRaw = Array.isArray(raw.options) ? raw.options : [];
        const options: [string, string, string, string] = [
          String(optsRaw[0] ?? '').trim().slice(0, 1000),
          String(optsRaw[1] ?? '').trim().slice(0, 1000),
          String(optsRaw[2] ?? '').trim().slice(0, 1000),
          String(optsRaw[3] ?? '').trim().slice(0, 1000),
        ];
        const correctIdxRaw = Number(raw.correctIndex ?? 0);
        const correctIndex =
          Number.isFinite(correctIdxRaw) && correctIdxRaw >= 0 && correctIdxRaw <= 3
            ? Math.floor(correctIdxRaw)
            : 0;

        if (!prompt && !Array.isArray(raw.promptDiagrams)) continue;

        const needsReview = Boolean(raw.needsReview);
        const requestedStatus = String(raw.status || '');
        const status: 'verified' | 'pending_verification' | 'rejected' =
          requestedStatus === 'verified'
            ? 'verified'
            : requestedStatus === 'rejected'
              ? 'rejected'
              : needsReview
                ? 'pending_verification'
                : 'verified';

        cleanBatch.push({
          id:
            typeof raw.id === 'string' && raw.id.trim()
              ? raw.id.trim().slice(0, 120)
              : `libq_${crypto.randomBytes(8).toString('hex')}`,
          subject: normalizeStrictSubject(raw.subject),
          chapter: String(raw.chapter || 'General').trim().slice(0, 100) || 'General',
          topic: String(raw.topic || raw.chapter || 'Practice').trim().slice(0, 100) || 'Practice',
          difficulty: normalizeDifficulty(raw.difficulty),
          prompt,
          options,
          correctIndex,
          explanation: String(raw.explanation || '').trim().slice(0, 1500),
          promptDiagrams: Array.isArray(raw.promptDiagrams) ? (raw.promptDiagrams as UnifiedQuestion['promptDiagrams']) : undefined,
          optionDiagrams: Array.isArray(raw.optionDiagrams) ? (raw.optionDiagrams as UnifiedQuestion['optionDiagrams']) : undefined,
          sourceType: 'library',
          sourceDocId: typeof sourceDocId === 'string' ? sourceDocId : undefined,
          sourceName: String(sourceName || 'Library PDF').slice(0, 140),
          instituteId: typeof instituteId === 'string' ? instituteId : undefined,
          status,
          needsReview,
          reviewNote: typeof raw.reviewNote === 'string' ? raw.reviewNote.slice(0, 240) : undefined,
          createdBy: caller.uid,
          createdAt: now,
          updatedAt: now,
        });
      }

      const saved = await addOrUpdateQuestions(cleanBatch);
      res.json({ savedCount: saved.length, questions: saved });
    } catch (err) {
      console.error('Batch library save error:', err);
      res.status(500).json({ error: 'Failed to save Library questions.' });
    }
  });

  // ---- Edit / Verify / Approve / Reject Single Library Question ----
  router.patch('/library/questions/:questionId', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseUser(req);
      if (!caller) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const { questionId } = req.params;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const patch: Partial<UnifiedQuestion> = {};

      if (typeof body.prompt === 'string') patch.prompt = body.prompt.trim().slice(0, 4000);
      if (Array.isArray(body.options)) {
        patch.options = [
          String(body.options[0] ?? '').slice(0, 1000),
          String(body.options[1] ?? '').slice(0, 1000),
          String(body.options[2] ?? '').slice(0, 1000),
          String(body.options[3] ?? '').slice(0, 1000),
        ];
      }
      if (typeof body.correctIndex === 'number' && body.correctIndex >= 0 && body.correctIndex <= 3) {
        patch.correctIndex = Math.floor(body.correctIndex);
      }
      if (typeof body.subject === 'string') patch.subject = normalizeStrictSubject(body.subject);
      if (typeof body.chapter === 'string') patch.chapter = body.chapter.trim().slice(0, 100) || 'General';
      if (typeof body.topic === 'string') patch.topic = body.topic.trim().slice(0, 100) || 'Practice';
      if (typeof body.difficulty === 'string') patch.difficulty = normalizeDifficulty(body.difficulty);
      if (typeof body.explanation === 'string') patch.explanation = body.explanation.trim().slice(0, 1500);
      if (body.status === 'verified' || body.status === 'pending_verification' || body.status === 'rejected') {
        patch.status = body.status;
        if (body.status === 'verified') {
          patch.needsReview = false;
          patch.reviewNote = '';
        }
      }

      const updated = await updateQuestionById(questionId, patch);
      if (!updated) {
        res.status(404).json({ error: 'Question not found (built-in curated items are read-only).' });
        return;
      }
      res.json({ question: updated });
    } catch (err) {
      console.error('Update library question error:', err);
      res.status(500).json({ error: 'Failed to update question.' });
    }
  });

  router.delete('/library/questions/:questionId', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseUser(req);
      if (!caller) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      const deleted = await deleteQuestionById(req.params.questionId);
      if (!deleted) {
        res.status(404).json({ error: 'Question not found.' });
        return;
      }
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete question.' });
    }
  });

  // ---- Sync Published Test Centre Questions into Unified Server Bank ----
  router.post('/arena/sync-test-questions', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseUser(req);
      if (!caller) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      const { instituteId, papers } = (req.body ?? {}) as {
        instituteId?: string;
        papers?: Array<{
          id: string;
          title: string;
          questions: Array<Record<string, unknown>>;
        }>;
      };
      if (!Array.isArray(papers)) {
        res.status(400).json({ error: 'Provide papers list to sync.' });
        return;
      }

      const now = new Date().toISOString();
      const batch: UnifiedQuestion[] = [];
      for (const paper of papers.slice(0, 40)) {
        const paperId = String(paper?.id || '').trim();
        const paperTitle = String(paper?.title || 'Test Paper').slice(0, 140);
        const qList = Array.isArray(paper?.questions) ? paper.questions : [];
        for (const raw of qList.slice(0, 120)) {
          const qId = String(raw.id || `tq_${crypto.randomBytes(6).toString('hex')}`);
          const optsRaw = Array.isArray(raw.options) ? raw.options : [];
          const options: [string, string, string, string] = [
            String(optsRaw[0] ?? '').slice(0, 1000),
            String(optsRaw[1] ?? '').slice(0, 1000),
            String(optsRaw[2] ?? '').slice(0, 1000),
            String(optsRaw[3] ?? '').slice(0, 1000),
          ];
          const cIdx = Number(raw.correctIndex ?? 0);
          batch.push({
            id: `tc_${paperId}_${qId}`,
            subject: normalizeStrictSubject(raw.subject),
            chapter: String(raw.chapter || 'Test Practice').slice(0, 100),
            topic: String(raw.chapter || 'Test Practice').slice(0, 100),
            difficulty: 'Medium',
            prompt: String(raw.prompt || '').slice(0, 4000),
            options,
            correctIndex: Number.isFinite(cIdx) && cIdx >= 0 && cIdx <= 3 ? Math.floor(cIdx) : 0,
            explanation: String(raw.explanation || '').slice(0, 1500),
            promptDiagrams: Array.isArray(raw.promptDiagrams)
              ? (raw.promptDiagrams as UnifiedQuestion['promptDiagrams'])
              : undefined,
            optionDiagrams: Array.isArray(raw.optionDiagrams)
              ? (raw.optionDiagrams as UnifiedQuestion['optionDiagrams'])
              : undefined,
            sourceType: 'test_centre',
            sourceDocId: paperId,
            sourceName: `Test Centre: ${paperTitle}`,
            instituteId: typeof instituteId === 'string' ? instituteId : undefined,
            status: 'verified',
            createdBy: caller.uid,
            createdAt: now,
            updatedAt: now,
          });
        }
      }

      if (batch.length > 0) {
        await addOrUpdateQuestions(batch);
      }
      res.json({ syncedCount: batch.length });
    } catch (err) {
      console.error('Sync test questions error:', err);
      res.status(500).json({ error: 'Failed to sync Test Centre questions.' });
    }
  });

  // ---- Central Gaming Arena Overview, Profile, Global Leaderboard & Central Villain ----
  router.get('/arena/overview', async (req: Request, res: Response) => {
    try {
      const caller = await verifyFirebaseUser(req);
      if (!caller) {
        res.status(401).json({ error: 'Authentication required to load Gaming Arena overview.' });
        return;
      }

      const targetUid = typeof req.query.targetUid === 'string' && req.query.targetUid.trim()
        ? req.query.targetUid.trim()
        : caller.uid;

      if (targetUid === caller.uid && req.query.displayName) {
        await ensurePlayerProfile({
          uid: caller.uid,
          displayName: String(req.query.displayName).slice(0, 60),
          photoURL: typeof req.query.photoURL === 'string' ? req.query.photoURL.slice(0, 500) : undefined,
          instituteId: typeof req.query.instituteId === 'string' ? req.query.instituteId.slice(0, 128) : undefined,
        });
      }

      res.json(getArenaOverview(targetUid));
    } catch (err) {
      console.error('Arena overview error:', err);
      res.status(500).json({ error: 'Failed to load Gaming Arena stats.' });
    }
  });

  return router;
}
