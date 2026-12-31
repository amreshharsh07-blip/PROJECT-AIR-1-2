import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { arrayUnion, deleteDoc, doc, setDoc, updateDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BarChart2,
  Bookmark,
  CheckCircle2,
  Clock,
  Crop,
  Eye,
  FileText,
  FileUp,
  ImagePlus,
  LayoutGrid,
  Lock,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useInstitute } from '../contexts/InstituteContext';
import {
  Subject,
  TestAttemptDoc,
  TestDiagramAsset,
  TestPageAsset,
  TestPaperDoc,
  TestQuestion,
} from '../lib/types';
import { formatTimeRemaining, getSlotLabel, getStudentNameByUid } from '../lib/utils';
import {
  type AnswerKeyEntry,
  type ExtractedOptionDiagramCandidate,
  type ExtractedQuestionCandidate,
  formatScheduledDateTime,
  isQuestionPublishable,
  type PaperVerificationReport,
  reconcileAnswerKeysAndVerifyPaper,
  stripLeadingOptionMarker,
} from '../lib/testVerification';
import {
  cropBBoxFromCanvasAndUpload,
  isSupportedTestPaperFile,
  renderTestPaperFileToPages,
  uploadRenderedPagesToServer,
  uploadTestMediaBlob,
} from '../lib/testMedia';
import { DiagramImage, DiagramZoomModal, MathContent } from './MathContent';
import { type CropTarget, OriginalPageCropModal } from './OriginalPageCropModal';
import { recordStudentMistake } from '../lib/mistakes';
import { syncTestQuestionsToArenaBank } from '../lib/arenaSocket';

type SubView = 'list' | 'builder' | 'attempt' | 'analysis';

interface ExtractionQualityReport extends PaperVerificationReport {
  answerKeyFoundInPdf: boolean;
}

interface ExtractStageTimings {
  renderSec: number;
  uploadSec: number;
  analyzeSec: number;
  cropSec: number;
  pagesCount: number;
  cropsCount: number;
}

interface ExtractLiveTimingRef {
  startedAt: number;
  stage: 'idle' | 'reading' | 'uploading' | 'analyzing' | 'cropping' | 'done';
  stageStartedAt: number;
  batchStartedAt: number;
  currentBatchPages: number;
  initialTotalEstSec: number;
  totalPages: number;
  renderDone: number;
  uploadDone: number;
  pagesAnalyzed: number;
  totalCrops: number;
  cropsDone: number;
  avgSecPerPage: number | null;
  avgSecPerCrop: number | null;
  renderSec: number;
  uploadSec: number;
  analyzeSec: number;
  cropSec: number;
}

function formatClockDuration(seconds: number, withTenths = false): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  if (safe < 60) {
    return withTenths ? `${safe.toFixed(1)}s` : `${Math.round(safe)}s`;
  }
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  if (withTenths) {
    const remFixed = rem.toFixed(1).padStart(4, '0');
    return `${mins}m ${remFixed}s`;
  }
  const remRounded = Math.round(rem);
  if (remRounded === 60) {
    return `${mins + 1}m 00s`;
  }
  return `${mins}m ${String(remRounded).padStart(2, '0')}s`;
}

export function TestCentreView() {
  const {
    institute,
    members,
    partner,
    tests,
    mistakes,
    myAttempts,
    partnerAttempts,
    user,
    refreshPartnerAttempt,
    pushNotification,
    showToast,
  } = useInstitute();

  const [subView, setSubView] = useState<SubView>('list');
  const [selectedTest, setSelectedTest] = useState<TestPaperDoc | null>(null);

  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [editingDraftCreatedAt, setEditingDraftCreatedAt] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [subject, setSubject] = useState<TestPaperDoc['subject']>('Full Syllabus');
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [marksCorrect, setMarksCorrect] = useState(4);
  const [marksWrong, setMarksWrong] = useState(-1);
  const [availabilityType, setAvailabilityType] = useState<'immediate' | 'scheduled'>('immediate');
  const [scheduledFor, setScheduledFor] = useState('');
  const [pdfName, setPdfName] = useState('');
  const [pdfUrl, setPdfUrl] = useState('');
  const [originalFileMime, setOriginalFileMime] = useState('');
  const [pageImages, setPageImages] = useState<TestPageAsset[]>([]);
  const [questions, setQuestions] = useState<TestQuestion[]>([]);
  const [extracting, setExtracting] = useState(false);
  const [extractStage, setExtractStage] = useState<
    'idle' | 'reading' | 'uploading' | 'analyzing' | 'cropping' | 'done'
  >('idle');
  const [extractStatusDetail, setExtractStatusDetail] = useState('');
  const [extractProgress, setExtractProgress] = useState(0);
  const [extractElapsedSec, setExtractElapsedSec] = useState(0);
  const [extractRemainingSec, setExtractRemainingSec] = useState(25);
  const [extractEstimatedTotalSec, setExtractEstimatedTotalSec] = useState(25);
  const [extractCalibrated, setExtractCalibrated] = useState(false);
  const [extractSummary, setExtractSummary] = useState<{
    count: number;
    durationSec: number;
    timings?: ExtractStageTimings;
  } | null>(null);
  const [extractQuality, setExtractQuality] = useState<ExtractionQualityReport | null>(null);
  const [reviewOnlyFilter, setReviewOnlyFilter] = useState(false);
  const [showLiveMathPreview, setShowLiveMathPreview] = useState(true);
  const [builderError, setBuilderError] = useState<string | null>(null);
  const [zoomDiagram, setZoomDiagram] = useState<TestDiagramAsset | null>(null);
  const [cropModalState, setCropModalState] = useState<{
    open: boolean;
    questionIdx: number | null;
    pageIndex: number;
    defaultTarget: CropTarget;
  }>({
    open: false,
    questionIdx: null,
    pageIndex: 0,
    defaultTarget: { kind: 'prompt', position: 'below_prompt' },
  });
  const extractStartRef = useRef<number>(0);
  const extractTimerRef = useRef<number | null>(null);
  const extractTimingRef = useRef<ExtractLiveTimingRef>({
    startedAt: 0,
    stage: 'idle',
    stageStartedAt: 0,
    batchStartedAt: 0,
    currentBatchPages: 0,
    initialTotalEstSec: 25,
    totalPages: 0,
    renderDone: 0,
    uploadDone: 0,
    pagesAnalyzed: 0,
    totalCrops: 0,
    cropsDone: 0,
    avgSecPerPage: null,
    avgSecPerCrop: null,
    renderSec: 0,
    uploadSec: 0,
    analyzeSec: 0,
    cropSec: 0,
  });

  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedSection, setSelectedSection] = useState<'ALL' | Subject>('ALL');
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [draftChoice, setDraftChoice] = useState<number | undefined>(undefined);
  const [marked, setMarked] = useState<string[]>([]);
  const [visitedIds, setVisitedIds] = useState<string[]>([]);
  const [timePerQ, setTimePerQ] = useState<Record<string, number>>({});
  const [secondsLeft, setSecondsLeft] = useState(3600);
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);
  const [showQuestionPaper, setShowQuestionPaper] = useState(false);
  const [showMobilePalette, setShowMobilePalette] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const qStartRef = useRef<number>(Date.now());
  const attemptStartedAtRef = useRef<string>('');
  const attemptEndTimeRef = useRef<number>(0);
  const autoSubmittedRef = useRef<boolean>(false);

  const [analyzing, setAnalyzing] = useState(false);
  const [savingMistakes, setSavingMistakes] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const handleSubmitAttemptRef = useRef<() => Promise<void>>(async () => {});

  const instituteId = institute?.id || '';
  const uid = user?.uid || '';
  const s1Name = getSlotLabel(1, institute, members);
  const s2Name = getSlotLabel(2, institute, members);

  useEffect(() => {
    if (subView !== 'attempt') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const updateRemaining = () => {
      if (attemptEndTimeRef.current <= 0) return;
      const nextSec = Math.max(0, Math.ceil((attemptEndTimeRef.current - Date.now()) / 1000));
      setSecondsLeft(nextSec);
    };

    updateRemaining();
    const timer = window.setInterval(updateRemaining, 1000);
    return () => {
      window.clearInterval(timer);
      document.body.style.overflow = prevOverflow;
    };
  }, [subView]);

  const recordTimeForCurrent = () => {
    if (!selectedTest) return timePerQ;
    const q = selectedTest.questions[currentIndex];
    if (!q) return timePerQ;
    const elapsed = Math.max(1, Math.round((Date.now() - qStartRef.current) / 1000));
    qStartRef.current = Date.now();
    const updated = { ...timePerQ, [q.id]: (timePerQ[q.id] || 0) + elapsed };
    setTimePerQ(updated);
    return updated;
  };

  useEffect(() => {
    return () => {
      if (extractTimerRef.current !== null) {
        window.clearInterval(extractTimerRef.current);
      }
    };
  }, []);

  const stopExtractTimer = () => {
    if (extractTimerRef.current !== null) {
      window.clearInterval(extractTimerRef.current);
      extractTimerRef.current = null;
    }
  };

  const resetBuilder = () => {
    stopExtractTimer();
    setEditingDraftId(null);
    setEditingDraftCreatedAt(null);
    setTitle('');
    setDescription('');
    setSubject('Full Syllabus');
    setDurationMinutes(60);
    setMarksCorrect(4);
    setMarksWrong(-1);
    setAvailabilityType('immediate');
    setScheduledFor('');
    setPdfName('');
    setPdfUrl('');
    setOriginalFileMime('');
    setPageImages([]);
    setQuestions([]);
    setExtracting(false);
    setExtractStage('idle');
    setExtractStatusDetail('');
    setExtractProgress(0);
    setExtractElapsedSec(0);
    setExtractRemainingSec(25);
    setExtractEstimatedTotalSec(25);
    setExtractCalibrated(false);
    setExtractSummary(null);
    setExtractQuality(null);
    setReviewOnlyFilter(false);
    setBuilderError(null);
  };

  const handlePaperUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBuilderError(null);
    setExtractSummary(null);
    setExtractQuality(null);

    if (!isSupportedTestPaperFile(file)) {
      setBuilderError('Please upload a PDF, PNG, JPG, or WEBP question paper.');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setBuilderError('Question paper file must be under 25 MB.');
      return;
    }
    if (!instituteId || !user) {
      setBuilderError('Sign in to an active institute to upload and process question papers.');
      return;
    }

    const sizeMB = file.size / (1024 * 1024);
    const estTotal = Math.max(14, Math.min(90, Math.round(12 + sizeMB * 10)));
    const now = Date.now();
    extractStartRef.current = now;
    extractTimingRef.current = {
      startedAt: now,
      stage: 'reading',
      stageStartedAt: now,
      batchStartedAt: now,
      currentBatchPages: 0,
      initialTotalEstSec: estTotal,
      totalPages: 0,
      renderDone: 0,
      uploadDone: 0,
      pagesAnalyzed: 0,
      totalCrops: 0,
      cropsDone: 0,
      avgSecPerPage: null,
      avgSecPerCrop: null,
      renderSec: 0,
      uploadSec: 0,
      analyzeSec: 0,
      cropSec: 0,
    };

    setExtractEstimatedTotalSec(estTotal);
    setExtractRemainingSec(estTotal);
    setExtractCalibrated(false);
    setExtracting(true);
    setExtractStage('reading');
    setExtractStatusDetail('Rendering document pages at high resolution...');
    setExtractProgress(3);
    setExtractElapsedSec(0);
    setPdfName(file.name);

    const computeLiveRemainingSec = (): { remainingSec: number; calibrated: boolean } => {
      const t = extractTimingRef.current;
      const tickNow = Date.now();
      const elapsed = Math.max(0, (tickNow - t.startedAt) / 1000);
      const stageElapsed = Math.max(0, (tickNow - t.stageStartedAt) / 1000);

      if (t.stage === 'reading') {
        if (t.totalPages > 0 && t.renderDone > 0) {
          const perRender = stageElapsed / t.renderDone;
          const renderLeft = perRender * Math.max(0, t.totalPages - t.renderDone);
          const downstreamEst = t.totalPages * 8.2 + 2.0;
          return { remainingSec: Math.max(2, renderLeft + downstreamEst), calibrated: false };
        }
        return {
          remainingSec: Math.max(3, t.initialTotalEstSec - Math.min(t.initialTotalEstSec * 0.75, elapsed)),
          calibrated: false,
        };
      }

      if (t.stage === 'uploading') {
        const perUpload = t.uploadDone > 0 ? stageElapsed / t.uploadDone : 0.45;
        const uploadLeft = Math.max(0.4, perUpload * Math.max(0, t.totalPages - t.uploadDone));
        const downstreamEst = t.totalPages * 7.8 + Math.max(1.5, t.totalPages * 0.5);
        return { remainingSec: Math.max(2, uploadLeft + downstreamEst), calibrated: false };
      }

      if (t.stage === 'analyzing') {
        const pagesRemainingTotal = Math.max(0, t.totalPages - t.pagesAnalyzed);
        const cropBuffer = Math.max(1.2, t.totalPages * 0.55);
        if (t.avgSecPerPage !== null) {
          const batchElapsed = Math.max(0, (tickNow - t.batchStartedAt) / 1000);
          const inFlightLeft = Math.max(0.8, t.currentBatchPages * t.avgSecPerPage - batchElapsed);
          const queuedPages = Math.max(0, pagesRemainingTotal - t.currentBatchPages);
          const analyzeLeft = inFlightLeft + queuedPages * t.avgSecPerPage;
          return { remainingSec: Math.max(1.5, analyzeLeft + cropBuffer), calibrated: true };
        }
        const initialAnalyzeEst = Math.max(2.5, t.totalPages * 7.8 - stageElapsed);
        return { remainingSec: Math.max(2, initialAnalyzeEst + cropBuffer), calibrated: false };
      }

      if (t.stage === 'cropping') {
        const cropsLeft = Math.max(0, t.totalCrops - t.cropsDone);
        const perCrop = t.avgSecPerCrop ?? 0.45;
        return {
          remainingSec: Math.max(0.5, cropsLeft * perCrop + 0.4),
          calibrated: t.cropsDone > 0 || t.avgSecPerPage !== null,
        };
      }

      return { remainingSec: 0, calibrated: true };
    };

    stopExtractTimer();
    extractTimerRef.current = window.setInterval(() => {
      const elapsed = (Date.now() - extractStartRef.current) / 1000;
      const { remainingSec, calibrated } = computeLiveRemainingSec();
      const roundedRem = Math.max(1, Math.ceil(remainingSec));
      setExtractElapsedSec(elapsed);
      setExtractRemainingSec(roundedRem);
      setExtractEstimatedTotalSec(Math.max(Math.ceil(elapsed) + roundedRem, Math.round(elapsed + remainingSec)));
      setExtractCalibrated(calibrated);
    }, 200);

    try {
      const idToken = await user.getIdToken();
      if (!idToken) throw new Error('Authentication token unavailable. Please sign in again.');

      // Stage 1: Render PDF pages (via pdfjs-dist) or decode uploaded JPG/PNG (3-22%)
      const renderStartMs = Date.now();
      const { mimeType, pages } = await renderTestPaperFileToPages(file, (done, total) => {
        extractTimingRef.current.renderDone = done;
        extractTimingRef.current.totalPages = total;
        setExtractStatusDetail(`Rendering page ${done} of ${total} at high DPI...`);
        setExtractProgress(3 + Math.round((done / Math.max(1, total)) * 19));
      });
      if (pages.length === 0) {
        throw new Error('Could not read any pages from the uploaded file.');
      }
      extractTimingRef.current.renderSec = Number(((Date.now() - renderStartMs) / 1000).toFixed(1));
      extractTimingRef.current.totalPages = pages.length;

      // Stage 2: Persist original file + rendered page PNGs on server (22-40%)
      const uploadStartMs = Date.now();
      extractTimingRef.current.stage = 'uploading';
      extractTimingRef.current.stageStartedAt = uploadStartMs;
      setExtractStage('uploading');
      setExtractStatusDetail(`Storing original ${mimeType === 'application/pdf' ? 'PDF' : 'image'} & page snapshots...`);
      const originalUpload = await uploadTestMediaBlob({
        instituteId,
        blob: file,
        fileName: file.name,
        mimeType,
        kind: 'original',
        idToken,
      });
      setPdfUrl(originalUpload.url);
      setOriginalFileMime(mimeType);
      setExtractProgress(27);

      const uploadedPages = await uploadRenderedPagesToServer(
        instituteId,
        pages,
        file.name.replace(/\.[^.]+$/, ''),
        idToken,
        (done, total) => {
          extractTimingRef.current.uploadDone = done;
          setExtractStatusDetail(`Saving original page ${done} of ${total} for side-by-side verification...`);
          setExtractProgress(27 + Math.round((done / Math.max(1, total)) * 13));
        }
      );
      setPageImages(uploadedPages);
      extractTimingRef.current.uploadSec = Number(((Date.now() - uploadStartMs) / 1000).toFixed(1));

      // Stage 3: Multimodal page-by-page extraction in batches of 2 pages (40-84%)
      const analyzeStartMs = Date.now();
      extractTimingRef.current.stage = 'analyzing';
      extractTimingRef.current.stageStartedAt = analyzeStartMs;
      setExtractStage('analyzing');
      const batchSize = 2;
      const rawCandidates: ExtractedQuestionCandidate[] = [];
      const allAnswerKeys: AnswerKeyEntry[] = [];
      const parserWarnings: string[] = [];
      let detectedTitle = '';
      let detectedSubject: TestPaperDoc['subject'] | undefined;

      for (let start = 0; start < pages.length; start += batchSize) {
        const batch = pages.slice(start, start + batchSize);
        const pageEnd = Math.min(pages.length, start + batch.length);
        extractTimingRef.current.batchStartedAt = Date.now();
        extractTimingRef.current.currentBatchPages = batch.length;
        setExtractStatusDetail(
          `Extracting exact math notation, options & diagram boxes (pages ${start + 1}–${pageEnd} of ${pages.length})...`
        );

        const resp = await fetch('/api/tests/extract-pages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            fileName: file.name,
            pages: batch.map((p) => ({
              pageIndex: p.pageIndex,
              width: p.width,
              height: p.height,
              imageBase64: p.aiBase64,
              mimeType: p.aiMimeType,
            })),
          }),
        });

        const data = (await resp.json().catch(() => ({}))) as {
          error?: string;
          suggestedTitle?: string;
          detectedSubject?: TestPaperDoc['subject'];
          questions?: ExtractedQuestionCandidate[];
          answerKeyEntries?: AnswerKeyEntry[];
          parserWarnings?: string[];
        };

        if (!resp.ok) {
          throw new Error(data.error || `Failed while reading pages ${start + 1}–${pageEnd}.`);
        }

        if (!detectedTitle && data.suggestedTitle) detectedTitle = data.suggestedTitle;
        if (!detectedSubject && data.detectedSubject) detectedSubject = data.detectedSubject;
        if (Array.isArray(data.questions)) rawCandidates.push(...data.questions);
        if (Array.isArray(data.answerKeyEntries)) allAnswerKeys.push(...data.answerKeyEntries);
        if (Array.isArray(data.parserWarnings)) parserWarnings.push(...data.parserWarnings);

        extractTimingRef.current.pagesAnalyzed = pageEnd;
        const analyzeElapsedSoFar = (Date.now() - analyzeStartMs) / 1000;
        extractTimingRef.current.avgSecPerPage = analyzeElapsedSoFar / Math.max(1, pageEnd);
        setExtractProgress(40 + Math.round((pageEnd / pages.length) * 44));
      }
      extractTimingRef.current.analyzeSec = Number(((Date.now() - analyzeStartMs) / 1000).toFixed(1));

      // Stage 4: Crop every detected prompt diagram & option diagram directly from high-DPI page canvases (84-97%)
      const cropStartMs = Date.now();
      const totalCrops = rawCandidates.reduce(
        (sum, c) => sum + (c.diagrams?.length || 0) + (c.optionDiagrams?.length || 0),
        0
      );
      extractTimingRef.current.stage = 'cropping';
      extractTimingRef.current.stageStartedAt = cropStartMs;
      extractTimingRef.current.totalCrops = totalCrops;
      extractTimingRef.current.cropsDone = 0;
      setExtractStage('cropping');
      let cropsCompleted = 0;

      const builtQuestions: TestQuestion[] = [];
      const seenKeySet = new Set<string>();

      for (let i = 0; i < rawCandidates.length && builtQuestions.length < 120; i++) {
        const cand = rawCandidates[i];
        const cleanPrompt = String(cand.prompt ?? '').replace(/[ \t]+\n/g, '\n').trim().slice(0, 4000);
        const promptDiagrams: TestDiagramAsset[] = [];

        if (Array.isArray(cand.diagrams)) {
          for (let dIdx = 0; dIdx < cand.diagrams.length; dIdx++) {
            const d = cand.diagrams[dIdx];
            const srcPage = pages[d.pageIndex] || pages[cand.sourcePageIndex ?? 0] || pages[0];
            if (srcPage && Array.isArray(d.bbox)) {
              const cropped = await cropBBoxFromCanvasAndUpload({
                canvas: srcPage.canvas,
                bbox: d.bbox,
                instituteId,
                fileName: `q${i + 1}_diag${dIdx + 1}.png`,
                idToken,
              }).catch(() => null);
              if (cropped) {
                promptDiagrams.push({
                  id: `diag_${Date.now()}_${i}_${dIdx}`,
                  url: cropped.url,
                  pageIndex: srcPage.pageIndex,
                  bbox: cropped.bbox,
                  position: d.position || 'below_prompt',
                  caption: d.caption,
                  width: cropped.width,
                  height: cropped.height,
                });
              }
            }
            cropsCompleted++;
            extractTimingRef.current.cropsDone = cropsCompleted;
            extractTimingRef.current.avgSecPerCrop =
              (Date.now() - cropStartMs) / 1000 / Math.max(1, cropsCompleted);
            if (totalCrops > 0) {
              setExtractStatusDetail(`Cropping diagrams & figures (${cropsCompleted}/${totalCrops})...`);
              setExtractProgress(84 + Math.round((cropsCompleted / totalCrops) * 13));
            }
          }
        }

        const optDiagramsResult: (TestDiagramAsset | null)[] = [null, null, null, null];
        if (Array.isArray(cand.optionDiagrams)) {
          for (let odIdx = 0; odIdx < cand.optionDiagrams.length; odIdx++) {
            const od: ExtractedOptionDiagramCandidate = cand.optionDiagrams[odIdx];
            const oIdx = Number(od.optionIndex);
            if (!Number.isFinite(oIdx) || oIdx < 0 || oIdx > 3) continue;
            const srcPage = pages[od.pageIndex] || pages[cand.sourcePageIndex ?? 0] || pages[0];
            if (srcPage && Array.isArray(od.bbox)) {
              const cropped = await cropBBoxFromCanvasAndUpload({
                canvas: srcPage.canvas,
                bbox: od.bbox,
                instituteId,
                fileName: `q${i + 1}_opt${String.fromCharCode(65 + oIdx)}.png`,
                idToken,
              }).catch(() => null);
              if (cropped) {
                optDiagramsResult[oIdx] = {
                  id: `optdiag_${Date.now()}_${i}_${oIdx}`,
                  url: cropped.url,
                  pageIndex: srcPage.pageIndex,
                  bbox: cropped.bbox,
                  caption: od.caption,
                  width: cropped.width,
                  height: cropped.height,
                };
              }
            }
            cropsCompleted++;
            extractTimingRef.current.cropsDone = cropsCompleted;
            extractTimingRef.current.avgSecPerCrop =
              (Date.now() - cropStartMs) / 1000 / Math.max(1, cropsCompleted);
            if (totalCrops > 0) {
              setExtractStatusDetail(`Cropping option figures (${cropsCompleted}/${totalCrops})...`);
              setExtractProgress(84 + Math.round((cropsCompleted / totalCrops) * 13));
            }
          }
        }

        const opts = Array.isArray(cand.options)
          ? cand.options.slice(0, 4).map((o) => stripLeadingOptionMarker(String(o ?? '')).slice(0, 1000))
          : [];
        while (opts.length < 4) opts.push('');

        if (!cleanPrompt && promptDiagrams.length === 0) continue;
        const dedupSig = `${cand.originalNumber || ''}:${cleanPrompt.slice(0, 120).toLowerCase()}`;
        if (cleanPrompt.length > 25 && seenKeySet.has(dedupSig)) continue;
        seenKeySet.add(dedupSig);

        const subj = String(cand.subject || 'Physics');
        builtQuestions.push({
          id: `q_${Date.now()}_${builtQuestions.length + 1}`,
          number: builtQuestions.length + 1,
          originalNumber: cand.originalNumber ? String(cand.originalNumber) : String(cand.number || builtQuestions.length + 1),
          subject: (['Physics', 'Chemistry', 'Mathematics'].includes(subj) ? subj : 'Physics') as Subject,
          chapter: String(cand.chapter || 'General').slice(0, 100) || 'General',
          prompt: cleanPrompt,
          options: opts,
          promptDiagrams,
          optionDiagrams: optDiagramsResult,
          sourcePageIndex:
            typeof cand.sourcePageIndex === 'number' && cand.sourcePageIndex >= 0
              ? Math.min(pages.length - 1, cand.sourcePageIndex)
              : 0,
          questionBBox: cand.questionBBox,
          confidence: cand.confidence || 'medium',
          correctIndex: typeof cand.correctIndex === 'number' ? cand.correctIndex : 0,
          explanation: String(cand.explanation || '').slice(0, 1500),
          answerKeySource: cand.answerKeySource === 'pdf_key' ? 'pdf_key' : 'inferred',
          needsReview: Boolean(cand.needsReview),
          reviewNote: cand.reviewNote || '',
        });
      }

      // Stage 5: Reconcile multi-page answer keys & run internal integrity verification (97-100%)
      setExtractStatusDetail('Verifying question numbering, math syntax, diagrams & answer keys...');
      const { questions: verifiedQuestions, report } = reconcileAnswerKeysAndVerifyPaper(
        builtQuestions,
        allAnswerKeys
      );
      const mergedWarnings = Array.from(new Set([...parserWarnings, ...report.warnings])).slice(0, 10);

      stopExtractTimer();
      const cropAndVerifySec = Number(((Date.now() - cropStartMs) / 1000).toFixed(1));
      const totalSec = Math.max(0.1, Number(((Date.now() - extractStartRef.current) / 1000).toFixed(1)));
      extractTimingRef.current.cropSec = cropAndVerifySec;
      extractTimingRef.current.stage = 'done';

      const stageTimings: ExtractStageTimings = {
        renderSec: extractTimingRef.current.renderSec,
        uploadSec: extractTimingRef.current.uploadSec,
        analyzeSec: extractTimingRef.current.analyzeSec,
        cropSec: cropAndVerifySec,
        pagesCount: pages.length,
        cropsCount: totalCrops,
      };

      if (!title.trim()) {
        setTitle(detectedTitle || file.name.replace(/\.[^.]+$/, '').slice(0, 120));
      }
      if (detectedSubject) setSubject(detectedSubject);

      setQuestions(verifiedQuestions);
      setExtractProgress(100);
      setExtractElapsedSec(totalSec);
      setExtractRemainingSec(0);
      setExtractEstimatedTotalSec(Math.round(totalSec));
      setExtractCalibrated(true);
      setExtractStage('done');
      setExtractStatusDetail(
        `Extracted ${verifiedQuestions.length} question(s), ${report.withPromptDiagramsCount + report.withOptionDiagramsCount} with diagrams.`
      );
      setExtractQuality({
        ...report,
        warnings: mergedWarnings,
        answerKeyFoundInPdf: allAnswerKeys.length > 0 || report.verifiedFromKeyCount > 0,
      });
      setExtractSummary({ count: verifiedQuestions.length, durationSec: totalSec, timings: stageTimings });
      showToast(
        report.needsReviewCount > 0
          ? `Extracted ${verifiedQuestions.length} Qs in ${formatClockDuration(totalSec, true)} — review ${report.needsReviewCount} item(s) side-by-side.`
          : `Extracted ${verifiedQuestions.length} exact Qs & diagrams in ${formatClockDuration(totalSec, true)}.`
      );
    } catch (err) {
      stopExtractTimer();
      setExtractStage('idle');
      setExtractProgress(0);
      setExtractStatusDetail('');
      setBuilderError(err instanceof Error ? err.message : 'Question paper extraction failed.');
    } finally {
      setExtracting(false);
    }
  };

  const addBlankQuestion = () => {
    setQuestions((prev) => [
      ...prev,
      {
        id: `q_${Date.now()}_${prev.length + 1}`,
        number: prev.length + 1,
        originalNumber: String(prev.length + 1),
        subject: 'Physics',
        chapter: '',
        prompt: '',
        options: ['', '', '', ''],
        promptDiagrams: [],
        optionDiagrams: [null, null, null, null],
        correctIndex: 0,
        explanation: '',
      },
    ]);
  };

  const updateQuestionField = (idx: number, patch: Partial<TestQuestion>) => {
    setQuestions((prev) => prev.map((q, i) => (i === idx ? { ...q, ...patch } : q)));
  };

  const handleAttachCroppedDiagram = (target: CropTarget, asset: TestDiagramAsset) => {
    const qIdx = cropModalState.questionIdx;
    if (qIdx === null) return;
    setQuestions((prev) =>
      prev.map((q, idx) => {
        if (idx !== qIdx) return q;
        if (target.kind === 'prompt') {
          const nextDiagrams = [...(q.promptDiagrams || []), asset];
          return { ...q, promptDiagrams: nextDiagrams };
        }
        const nextOptDiagrams = [...(q.optionDiagrams || [null, null, null, null])];
        while (nextOptDiagrams.length < 4) nextOptDiagrams.push(null);
        nextOptDiagrams[target.optionIndex] = asset;
        return { ...q, optionDiagrams: nextOptDiagrams };
      })
    );
    showToast(
      target.kind === 'prompt'
        ? 'Diagram attached to question stem.'
        : `Diagram attached to Option ${String.fromCharCode(65 + target.optionIndex)}.`
    );
  };

  const handleSaveTest = async (status: 'draft' | 'published') => {
    if (!instituteId || !uid) return;
    if (!title.trim()) {
      setBuilderError('Enter a test title before saving.');
      return;
    }
    if (status === 'published' && questions.length === 0) {
      setBuilderError('Add or extract at least 1 question before publishing.');
      return;
    }
    if (status === 'published') {
      const broken = questions.findIndex((q) => !isQuestionPublishable(q));
      if (broken !== -1) {
        setBuilderError(
          `Question Q${broken + 1} is incomplete. Ensure prompt and all 4 options (text or diagram) are present before publishing.`
        );
        return;
      }
    }

    const id = editingDraftId || `test_${Date.now()}`;
    const now = new Date().toISOString();
    const createdAt = editingDraftCreatedAt || now;
    const payload: Record<string, unknown> = {
      title: title.trim().slice(0, 140),
      description: description.trim().slice(0, 400),
      subject,
      durationMinutes: Math.max(5, Math.min(360, Number.isFinite(durationMinutes) ? durationMinutes : 60)),
      marksCorrect: Math.max(0, Math.min(20, Number.isFinite(marksCorrect) ? marksCorrect : 4)),
      marksWrong: Math.min(0, Math.max(-10, Number.isFinite(marksWrong) ? marksWrong : -1)),
      availabilityType,
      scheduledFor: availabilityType === 'scheduled' ? scheduledFor : '',
      status,
      pdfName: pdfName.slice(0, 180),
      pdfUrl: pdfUrl.slice(0, 500),
      originalFileMime: originalFileMime.slice(0, 100),
      pageImages: pageImages.slice(0, 60),
      questions: questions.map((q, i) => ({
        ...q,
        number: i + 1,
        originalNumber: (q.originalNumber || String(i + 1)).slice(0, 24),
        chapter: (q.chapter || 'General').slice(0, 100),
        prompt: q.prompt.slice(0, 4000),
        options: q.options.slice(0, 4).map((o) => o.slice(0, 1000)),
        promptDiagrams: (q.promptDiagrams || []).slice(0, 6),
        optionDiagrams: (q.optionDiagrams || [null, null, null, null]).slice(0, 4),
      })),
      submittedByUids: [],
      createdBy: uid,
      createdAt,
      updatedAt: now,
    };

    try {
      await setDoc(doc(db, `institutes/${instituteId}/tests`, id), payload);
      if (status === 'published' && partner?.uid) {
        const myLabel = getStudentNameByUid(uid, institute, members);
        void pushNotification(
          partner.uid,
          `New Test Published: ${String(payload.title)}`,
          `${myLabel} published a ${String(payload.subject)} test (${questions.length} Qs · ${String(payload.durationMinutes)}m).`,
          'tests'
        );
      }
      resetBuilder();
      setSubView('list');
      showToast(status === 'published' ? 'Test published to both students.' : 'Draft saved.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `institutes/${instituteId}/tests/${id}`);
    }
  };

  const handleStartTest = async (test: TestPaperDoc) => {
    if (!instituteId || !uid) {
      showToast('Please sign in to attempt tests.');
      return;
    }
    const existing = myAttempts[test.id];
    if (existing?.status === 'submitted') {
      setSelectedTest(test);
      setSubView('analysis');
      if ((test.submittedByUids?.length ?? 0) === 2) {
        await refreshPartnerAttempt(test.id);
      }
      return;
    }

    if (!Array.isArray(test.questions) || test.questions.length === 0) {
      showToast('This test has no questions yet. Add questions before starting.');
      return;
    }

    const now = new Date().toISOString();
    const initialAnswers = existing?.answers ? { ...existing.answers } : {};
    const initialMarked = existing?.markedForReview ? [...existing.markedForReview] : [];
    const initialTimeMap = existing?.timePerQuestion ? { ...existing.timePerQuestion } : {};
    const startedAt = existing?.startedAt || now;
    const parsedStart = existing?.startedAt ? new Date(existing.startedAt).getTime() : NaN;
    const elapsedSec = Number.isFinite(parsedStart)
      ? Math.max(0, Math.floor((Date.now() - parsedStart) / 1000))
      : 0;
    const totalDurationSec = Math.max(60, (test.durationMinutes || 60) * 60);
    const remainingSec = Math.max(10, totalDurationSec - elapsedSec);
    const firstQ = test.questions[0];

    setSelectedTest(test);
    setSelectedSection('ALL');
    setCurrentIndex(0);
    setAnswers(initialAnswers);
    setDraftChoice(firstQ ? initialAnswers[firstQ.id] : undefined);
    setMarked(initialMarked);
    setTimePerQ(initialTimeMap);
    const initialVisited = new Set<string>([
      ...Object.keys(initialAnswers),
      ...initialMarked,
      ...Object.keys(initialTimeMap),
      ...(firstQ ? [firstQ.id] : []),
    ]);
    setVisitedIds(Array.from(initialVisited));
    attemptEndTimeRef.current = Date.now() + remainingSec * 1000;
    setSecondsLeft(remainingSec);
    setShowQuestionPaper(false);
    setShowMobilePalette(false);
    setShowSubmitConfirm(false);
    autoSubmittedRef.current = false;
    attemptStartedAtRef.current = startedAt;
    qStartRef.current = Date.now();

    // Open the exam interface immediately so slow/offline Firestore writes never block attempting
    setSubView('attempt');

    if (!existing) {
      const attemptId = `${test.id}_${uid}`;
      void setDoc(doc(db, `institutes/${instituteId}/testAttempts`, attemptId), {
        testId: test.id,
        uid,
        status: 'in_progress',
        answers: {},
        markedForReview: [],
        timePerQuestion: {},
        score: 0,
        maxScore: test.questions.length * test.marksCorrect,
        correctCount: 0,
        wrongCount: 0,
        unansweredCount: test.questions.length,
        accuracy: 0,
        startedAt: now,
        updatedAt: now,
      }).catch((err) => {
        console.warn('Initial test attempt create failed (will persist on submit):', err);
        showToast('Started test locally — answers will sync once connection is ready.');
      });
    }
  };

  const persistAttemptProgress = async (
    nextAnswers: Record<string, number>,
    nextMarked: string[],
    nextTimeMap: Record<string, number>
  ) => {
    if (!selectedTest || !instituteId || !uid || submitting) return;
    const attemptId = `${selectedTest.id}_${uid}`;
    let correctCount = 0;
    let wrongCount = 0;
    let unansweredCount = 0;
    selectedTest.questions.forEach((q) => {
      const ans = nextAnswers[q.id];
      if (ans === undefined) unansweredCount++;
      else if (ans === q.correctIndex) correctCount++;
      else wrongCount++;
    });
    const attempted = correctCount + wrongCount;
    try {
      await updateDoc(doc(db, `institutes/${instituteId}/testAttempts`, attemptId), {
        answers: nextAnswers,
        markedForReview: nextMarked.slice(0, 120),
        timePerQuestion: nextTimeMap,
        score: correctCount * selectedTest.marksCorrect + wrongCount * selectedTest.marksWrong,
        correctCount,
        wrongCount,
        unansweredCount,
        accuracy: attempted > 0 ? Math.round((correctCount / attempted) * 100) : 0,
        updatedAt: new Date().toISOString(),
      });
    } catch {
      // Non-fatal background autosave; final submit persists everything reliably
    }
  };

  const handleSubmitAttempt = async (overrideAnswers?: Record<string, number>, overrideMarked?: string[]) => {
    if (!selectedTest || !instituteId || !uid || submitting) return;
    setSubmitting(true);
    const finalAnswers = overrideAnswers ?? answers;
    const finalMarked = overrideMarked ?? marked;
    const finalTimeMap = recordTimeForCurrent();
    let correctCount = 0;
    let wrongCount = 0;
    let unansweredCount = 0;

    selectedTest.questions.forEach((q) => {
      const ans = finalAnswers[q.id];
      if (ans === undefined) unansweredCount++;
      else if (ans === q.correctIndex) correctCount++;
      else wrongCount++;
    });

    const score = correctCount * selectedTest.marksCorrect + wrongCount * selectedTest.marksWrong;
    const maxScore = selectedTest.questions.length * selectedTest.marksCorrect;
    const attempted = correctCount + wrongCount;
    const accuracy = attempted > 0 ? Math.round((correctCount / attempted) * 100) : 0;
    const now = new Date().toISOString();
    const attemptId = `${selectedTest.id}_${uid}`;

    try {
      await setDoc(doc(db, `institutes/${instituteId}/testAttempts`, attemptId), {
        testId: selectedTest.id,
        uid,
        status: 'submitted',
        answers: finalAnswers,
        markedForReview: finalMarked.slice(0, 120),
        timePerQuestion: finalTimeMap,
        score,
        maxScore,
        correctCount,
        wrongCount,
        unansweredCount,
        accuracy,
        startedAt: attemptStartedAtRef.current || now,
        submittedAt: now,
        updatedAt: now,
      });

      await updateDoc(doc(db, `institutes/${instituteId}/tests`, selectedTest.id), {
        submittedByUids: arrayUnion(uid),
        updatedAt: now,
      });

      // Auto-capture wrong answers strictly for the submitting student's Mistake Notebook
      const wrongQs = selectedTest.questions.filter(
        (q) => finalAnswers[q.id] !== undefined && finalAnswers[q.id] !== q.correctIndex
      );
      for (const q of wrongQs.slice(0, 40)) {
        const ansIdx = finalAnswers[q.id];
        const yourOpt =
          (q.options[ansIdx] || '').trim() ||
          (q.optionDiagrams?.[ansIdx] ? `Option ${String.fromCharCode(65 + ansIdx)} (diagram)` : `Option ${String.fromCharCode(65 + ansIdx)}`);
        const correctOpt =
          (q.options[q.correctIndex] || '').trim() ||
          (q.optionDiagrams?.[q.correctIndex]
            ? `Option ${String.fromCharCode(65 + q.correctIndex)} (diagram)`
            : `Option ${String.fromCharCode(65 + q.correctIndex)}`);
        void recordStudentMistake({
          instituteId,
          ownerUid: uid,
          subject: q.subject,
          chapter: q.chapter || 'General',
          questionText: q.prompt || '[Diagram question]',
          options: q.options,
          yourAnswer: yourOpt,
          correctAnswer: correctOpt,
          explanation: q.explanation,
          sourceTestId: selectedTest.id,
          sourceType: 'test',
          sourceName: selectedTest.title,
          questionId: q.id,
          existingMistakes: mistakes,
        });
      }

      if (partner?.uid) {
        const myLabel = getStudentNameByUid(uid, institute, members);
        void pushNotification(
          partner.uid,
          `Test Submitted: ${selectedTest.title}`,
          `${myLabel} has submitted their attempt. Results unlock side-by-side once both finish.`,
          'tests'
        );
      }

      setShowSubmitConfirm(false);
      setShowQuestionPaper(false);
      setShowMobilePalette(false);
      setSubView('analysis');
      showToast(
        wrongQs.length > 0
          ? `Test submitted. ${wrongQs.length} wrong question(s) auto-saved to your Mistake Notebook.`
          : 'Test submitted. Partner answers stay hidden until both finish.'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `institutes/${instituteId}/testAttempts/${attemptId}`);
    } finally {
      setSubmitting(false);
    }
  };

  handleSubmitAttemptRef.current = handleSubmitAttempt;

  // Auto-submit reliably when the exam timer hits 00:00
  useEffect(() => {
    if (
      subView !== 'attempt' ||
      !selectedTest ||
      selectedTest.questions.length === 0 ||
      attemptEndTimeRef.current <= 0 ||
      secondsLeft > 0 ||
      autoSubmittedRef.current
    ) {
      return;
    }
    autoSubmittedRef.current = true;
    showToast('Time is up — submitting your exam automatically.');
    void handleSubmitAttemptRef.current();
  }, [subView, selectedTest, secondsLeft, showToast]);

  const handleSaveWrongToMistakes = async (test: TestPaperDoc, attempt: TestAttemptDoc) => {
    if (!instituteId || !uid || savingMistakes) return;
    const missed = test.questions.filter(
      (q) => attempt.answers[q.id] === undefined || attempt.answers[q.id] !== q.correctIndex
    );
    if (missed.length === 0) {
      showToast('Perfect score — zero wrong or unattempted questions to save!');
      return;
    }
    setSavingMistakes(true);
    try {
      let wrongCount = 0;
      let unattemptedCount = 0;
      for (const q of missed.slice(0, 40)) {
        const ansIdx = attempt.answers[q.id];
        const isUnattempted = ansIdx === undefined;
        if (isUnattempted) unattemptedCount++;
        else wrongCount++;
        const yourOptLabel = isUnattempted
          ? 'Unattempted'
          : (q.options[ansIdx] || '').trim() ||
            (q.optionDiagrams?.[ansIdx] ? `Option ${String.fromCharCode(65 + ansIdx)} (diagram)` : '');
        const correctOptLabel =
          (q.options[q.correctIndex] || '').trim() ||
          (q.optionDiagrams?.[q.correctIndex]
            ? `Option ${String.fromCharCode(65 + q.correctIndex)} (diagram)`
            : '');
        await recordStudentMistake({
          instituteId,
          ownerUid: uid,
          subject: q.subject,
          chapter: q.chapter || 'General',
          questionText: q.prompt || '[Diagram question]',
          options: q.options,
          yourAnswer: yourOptLabel,
          correctAnswer: correctOptLabel,
          explanation: q.explanation,
          sourceTestId: test.id,
          sourceType: 'test',
          sourceName: test.title,
          questionId: q.id,
          existingMistakes: mistakes,
        });
      }
      showToast(
        `Saved ${Math.min(40, missed.length)} question(s) (${wrongCount} wrong, ${unattemptedCount} unattempted) to Mistakes Notebook.`
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `institutes/${instituteId}/mistakes`);
    } finally {
      setSavingMistakes(false);
    }
  };

  useEffect(() => {
    if (!instituteId || !user || tests.length === 0) return;
    const published = tests
      .filter((t) => t.status === 'published' && t.questions.length > 0)
      .map((t) => ({ id: t.id, title: t.title, questions: t.questions }));
    if (published.length > 0) {
      void syncTestQuestionsToArenaBank(instituteId, published);
    }
  }, [instituteId, user, tests]);

  const handleRunAIAnalysis = async (test: TestPaperDoc, attempt: TestAttemptDoc) => {
    setAnalysisError(null);
    setAnalyzing(true);
    try {
      const idToken = await user?.getIdToken();
      if (!idToken) throw new Error('Please sign in to generate AI test analysis.');

      const byChapter: Record<string, { chapter: string; subject: string; correct: number; wrong: number; unanswered: number }> = {};
      test.questions.forEach((q) => {
        const key = `${q.subject}:${q.chapter || 'General'}`;
        if (!byChapter[key]) {
          byChapter[key] = { chapter: q.chapter || 'General', subject: q.subject, correct: 0, wrong: 0, unanswered: 0 };
        }
        const ans = attempt.answers[q.id];
        if (ans === undefined) byChapter[key].unanswered++;
        else if (ans === q.correctIndex) byChapter[key].correct++;
        else byChapter[key].wrong++;
      });

      const resp = await fetch('/api/tests/analyze', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          testTitle: test.title,
          studentName: getStudentNameByUid(uid, institute, members),
          score: attempt.score,
          maxScore: attempt.maxScore,
          accuracy: attempt.accuracy,
          correctCount: attempt.correctCount,
          wrongCount: attempt.wrongCount,
          unansweredCount: attempt.unansweredCount,
          chapterBreakdown: Object.values(byChapter),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Analysis failed.');

      await updateDoc(doc(db, `institutes/${instituteId}/testAttempts`, attempt.id), {
        aiAnalysis: String(data.analysis || '').slice(0, 3900),
        updatedAt: new Date().toISOString(),
      });
      showToast('AI test analysis saved.');
    } catch (err) {
      setAnalysisError(err instanceof Error ? err.message : 'Unable to generate analysis.');
    } finally {
      setAnalyzing(false);
    }
  };

  const historicalGraphData = useMemo(() => {
    return tests
      .filter((t) => myAttempts[t.id]?.status === 'submitted')
      .map((t) => {
        const mine = myAttempts[t.id];
        const other = partnerAttempts[t.id];
        return {
          name: t.title.slice(0, 14),
          you: mine.maxScore > 0 ? Math.round((mine.score / mine.maxScore) * 100) : 0,
          partner: other && other.maxScore > 0 ? Math.round((other.score / other.maxScore) * 100) : undefined,
        };
      });
  }, [tests, myAttempts, partnerAttempts]);

  if (subView === 'builder') {
    return (
      <div className="space-y-6 animate-page-enter">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-50">
              Create &amp; Review Test Paper
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              AI extraction is available exclusively inside the Test Centre. Review all extracted questions before publishing.
            </p>
          </div>
          <button
            onClick={() => {
              resetBuilder();
              setSubView('list');
            }}
            className="kon-btn-secondary"
          >
            Back to Tests
          </button>
        </div>

        <section className="kon-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Upload Question Paper (PDF, JPG, or PNG — Exact Reproduction)
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {pdfName
                ? `Selected: ${pdfName}${pageImages.length > 0 ? ` · ${pageImages.length} page(s) archived` : ''}`
                : 'Preserves LaTeX equations ($x^2$, roots, integrals, fractions, matrices) and extracts every diagram & option image.'}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {pageImages.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setCropModalState({
                    open: true,
                    questionIdx: questions.length > 0 ? 0 : null,
                    pageIndex: 0,
                    defaultTarget: { kind: 'prompt', position: 'below_prompt' },
                  })
                }
                className="kon-btn-secondary !text-xs"
              >
                <Eye className="w-4 h-4" />
                View Original ({pageImages.length}p)
              </button>
            )}
            <label className="kon-btn-primary cursor-pointer">
              <FileUp className="w-4 h-4" />
              {extracting ? `Processing (${extractProgress}%)...` : 'Upload PDF / Image'}
              <input
                type="file"
                accept="application/pdf,image/png,image/jpeg,image/webp"
                className="hidden"
                disabled={extracting}
                onChange={handlePaperUpload}
              />
            </label>
          </div>
        </section>

        {(extracting || extractSummary) && (
          <section
            aria-live="polite"
            className={`kon-card p-4 space-y-3 ${
              extractStage === 'done'
                ? 'border-emerald-500/35 bg-emerald-500/[0.04]'
                : 'border-indigo-500/35 bg-indigo-500/[0.04]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                {extractStage === 'done' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 animate-pulse" />
                )}
                <span>
                  {extractStatusDetail ||
                    (extractStage === 'reading'
                      ? 'Rendering document pages...'
                      : extractStage === 'uploading'
                      ? 'Saving original paper pages...'
                      : extractStage === 'analyzing'
                      ? 'Transcribing exact math, options & diagrams...'
                      : extractStage === 'cropping'
                      ? 'Cropping diagram & option images...'
                      : `Extracted ${extractSummary?.count ?? questions.length} questions faithfully`)}
                </span>
              </div>
              <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {extractStage === 'done' ? '100%' : `${extractProgress}%`}
              </span>
            </div>

            <div className="h-2 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  extractStage === 'done'
                    ? 'bg-emerald-600 dark:bg-emerald-400'
                    : 'bg-indigo-600 dark:bg-indigo-400'
                }`}
                style={{ width: `${extractStage === 'done' ? 100 : extractProgress}%` }}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[11px] text-slate-600 dark:text-slate-400 font-mono tabular-nums">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {extractStage === 'done'
                    ? `Total time required: ${formatClockDuration(
                        extractSummary?.durationSec ?? extractElapsedSec,
                        true
                      )}`
                    : `Elapsed: ${formatClockDuration(extractElapsedSec, true)}`}
                </span>
                {extractStage !== 'done' && (
                  <>
                    <span className="text-slate-400">·</span>
                    <span className="text-indigo-700 dark:text-indigo-300 font-semibold">
                      Time remaining: ~{formatClockDuration(extractRemainingSec)}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span>
                      Est. total: ~{formatClockDuration(extractEstimatedTotalSec)}
                      {extractCalibrated ? ' (live pace)' : ' (calibrating)'}
                    </span>
                  </>
                )}
              </div>
              {extractStage === 'done' && (
                <span className="font-sans text-emerald-700 dark:text-emerald-400 font-medium">
                  Ready for side-by-side review &amp; publishing
                </span>
              )}
            </div>
            {extractStage === 'done' && extractSummary?.timings && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 border-t border-emerald-500/20 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
                <span>Pages: {extractSummary.timings.pagesCount}</span>
                <span>·</span>
                <span>Render: {formatClockDuration(extractSummary.timings.renderSec, true)}</span>
                <span>·</span>
                <span>Upload: {formatClockDuration(extractSummary.timings.uploadSec, true)}</span>
                <span>·</span>
                <span>AI Extract: {formatClockDuration(extractSummary.timings.analyzeSec, true)}</span>
                <span>·</span>
                <span>
                  Crops ({extractSummary.timings.cropsCount}) &amp; Verify:{' '}
                  {formatClockDuration(extractSummary.timings.cropSec, true)}
                </span>
              </div>
            )}
          </section>
        )}

        {builderError && (
          <div className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-800 dark:text-rose-300">
            {builderError}
          </div>
        )}

        <section className="kon-card p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Test Title</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={140}
              placeholder="e.g. Major Test 01 — Mechanics & Electro"
              className="kon-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Subject</label>
            <select
              value={subject}
              onChange={(e) => setSubject(e.target.value as TestPaperDoc['subject'])}
              className="kon-input"
            >
              <option value="Full Syllabus">Full Syllabus</option>
              <option value="Physics">Physics</option>
              <option value="Chemistry">Chemistry</option>
              <option value="Mathematics">Mathematics</option>
              <option value="Combined">Combined</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Duration (mins)</label>
            <input
              type="number"
              min={5}
              max={360}
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(Number(e.target.value))}
              className="kon-input font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Marks (Correct)</label>
            <input
              type="number"
              min={0}
              max={20}
              value={marksCorrect}
              onChange={(e) => setMarksCorrect(Number(e.target.value))}
              className="kon-input font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Marks (Wrong)</label>
            <input
              type="number"
              max={0}
              min={-10}
              value={marksWrong}
              onChange={(e) => setMarksWrong(Number(e.target.value))}
              className="kon-input font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Availability</label>
            <select
              value={availabilityType}
              onChange={(e) => setAvailabilityType(e.target.value as 'immediate' | 'scheduled')}
              className="kon-input"
            >
              <option value="immediate">Immediate</option>
              <option value="scheduled">Scheduled</option>
            </select>
          </div>
          {availabilityType === 'scheduled' && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Scheduled Date &amp; Time
              </label>
              <input
                type="datetime-local"
                value={scheduledFor}
                onChange={(e) => setScheduledFor(e.target.value)}
                className="kon-input font-mono"
              />
            </div>
          )}
        </section>

        {extractQuality && (
          <section className="kon-card p-4 space-y-3 border-slate-200 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Verification &amp; Diagram Extraction Report
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono tabular-nums">
                <span className="text-emerald-700 dark:text-emerald-400">
                  {extractQuality.verifiedFromKeyCount} from PDF key
                </span>
                <span className="text-amber-700 dark:text-amber-400">
                  {extractQuality.inferredKeyCount} inferred
                </span>
                <span className="text-indigo-700 dark:text-indigo-300">
                  {extractQuality.withPromptDiagramsCount + extractQuality.withOptionDiagramsCount} w/ diagrams
                </span>
                <span
                  className={
                    extractQuality.needsReviewCount > 0
                      ? 'text-rose-600 dark:text-rose-400 font-semibold'
                      : 'text-emerald-700 dark:text-emerald-400'
                  }
                >
                  {extractQuality.needsReviewCount} to review
                </span>
              </div>
            </div>
            {extractQuality.warnings.length > 0 && (
              <ul className="space-y-1 text-[11px] text-amber-800 dark:text-amber-300 bg-amber-500/[0.08] border border-amber-500/25 rounded-xl p-3">
                {extractQuality.warnings.map((w, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                Questions ({questions.length})
              </h2>
              {questions.some((q) => q.needsReview) && (
                <button
                  type="button"
                  onClick={() => setReviewOnlyFilter((prev) => !prev)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                    reviewOnlyFilter
                      ? 'bg-amber-500 text-white border-amber-500'
                      : 'bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/30'
                  }`}
                >
                  {reviewOnlyFilter
                    ? 'Showing Flagged Only'
                    : `Review Flagged (${questions.filter((q) => q.needsReview).length})`}
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowLiveMathPreview((prev) => !prev)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                  showLiveMathPreview
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                }`}
              >
                {showLiveMathPreview ? 'KaTeX Preview: ON' : 'KaTeX Preview: OFF'}
              </button>
            </div>
            <button onClick={addBlankQuestion} className="kon-btn-secondary">
              <Plus className="w-3.5 h-3.5" /> Add Question
            </button>
          </div>

          {questions
            .map((q, idx) => ({ q, idx }))
            .filter(({ q }) => (!reviewOnlyFilter ? true : Boolean(q.needsReview)))
            .map(({ q, idx }) => {
              const aboveDiagrams = (q.promptDiagrams || []).filter((d) => d.position === 'above_prompt');
              const belowDiagrams = (q.promptDiagrams || []).filter((d) => d.position !== 'above_prompt');
              return (
                <div
                  key={q.id}
                  className={`kon-card p-4 space-y-3 ${
                    q.needsReview ? 'border-amber-500/50 bg-amber-500/[0.03]' : ''
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                        Q{idx + 1}
                        {q.originalNumber && q.originalNumber !== String(idx + 1)
                          ? ` (Paper #${q.originalNumber})`
                          : ''}
                      </span>
                      {q.answerKeySource === 'pdf_key' && (
                        <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                          Verified PDF key
                        </span>
                      )}
                      {q.answerKeySource === 'manual' && (
                        <span className="text-[10px] font-semibold text-indigo-700 dark:text-indigo-300">
                          Manually verified
                        </span>
                      )}
                      {q.needsReview && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                          <AlertTriangle className="w-3 h-3" />
                          {q.reviewNote || 'Needs review'}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {pageImages.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setCropModalState({
                              open: true,
                              questionIdx: idx,
                              pageIndex: q.sourcePageIndex ?? 0,
                              defaultTarget: { kind: 'prompt', position: 'below_prompt' },
                            })
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-indigo-500/35 bg-indigo-500/10 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20 cursor-pointer"
                        >
                          <Crop className="w-3 h-3" />
                          Page {(q.sourcePageIndex ?? 0) + 1} / Crop Figure
                        </button>
                      )}
                      {q.needsReview && (
                        <button
                          type="button"
                          onClick={() =>
                            updateQuestionField(idx, {
                              needsReview: false,
                              answerKeySource: 'manual',
                              reviewNote: '',
                            })
                          }
                          className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                        >
                          Mark Verified
                        </button>
                      )}
                      <select
                        value={q.subject}
                        onChange={(e) => updateQuestionField(idx, { subject: e.target.value as Subject })}
                        className="kon-input !w-auto !py-1 !px-2 !text-xs"
                      >
                        <option value="Physics">Physics</option>
                        <option value="Chemistry">Chemistry</option>
                        <option value="Mathematics">Mathematics</option>
                      </select>
                      <input
                        value={q.chapter}
                        onChange={(e) => updateQuestionField(idx, { chapter: e.target.value })}
                        placeholder="Chapter"
                        className="kon-input !w-36 !py-1 !px-2 !text-xs"
                      />
                      <button
                        onClick={() => setQuestions((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                        aria-label={`Delete question ${idx + 1}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Side-by-side raw LaTeX editor & rendered KaTeX preview */}
                  <div className={showLiveMathPreview ? 'grid grid-cols-1 lg:grid-cols-2 gap-3' : 'space-y-2'}>
                    <div className="space-y-1.5">
                      <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        Exact Statement (LaTeX: $...$ / $$...$$)
                      </label>
                      <textarea
                        rows={3}
                        value={q.prompt}
                        onChange={(e) => updateQuestionField(idx, { prompt: e.target.value })}
                        placeholder="Question statement with $x^2$, $\\frac{a}{b}$, $\\sqrt{x}$, $\\text{H}_2\\text{O}$..."
                        className="kon-input font-mono text-xs"
                      />
                    </div>
                    {showLiveMathPreview && (
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-2">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                          Rendered Student View
                        </div>
                        {aboveDiagrams.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {aboveDiagrams.map((diag) => (
                              <DiagramImage
                                key={diag.id}
                                compact
                                diagram={diag}
                                onZoom={setZoomDiagram}
                              />
                            ))}
                          </div>
                        )}
                        <MathContent
                          text={q.prompt || '(No text — diagram-only prompt)'}
                          className="text-sm text-slate-900 dark:text-slate-100"
                        />
                        {belowDiagrams.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {belowDiagrams.map((diag) => (
                              <DiagramImage
                                key={diag.id}
                                compact
                                diagram={diag}
                                onZoom={setZoomDiagram}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Stem diagrams management bar */}
                  {(q.promptDiagrams?.length ?? 0) > 0 && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span className="text-[11px] font-medium text-slate-500">Stem Diagrams:</span>
                      {(q.promptDiagrams || []).map((diag, dIdx) => (
                        <div
                          key={diag.id}
                          className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-[11px]"
                        >
                          <button
                            type="button"
                            onClick={() => setZoomDiagram(diag)}
                            className="font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                          >
                            Figure {dIdx + 1}
                          </button>
                          <select
                            value={diag.position || 'below_prompt'}
                            onChange={(e) => {
                              const pos = e.target.value as 'above_prompt' | 'inline' | 'below_prompt';
                              const nextDiags = (q.promptDiagrams || []).map((item) =>
                                item.id === diag.id ? { ...item, position: pos } : item
                              );
                              updateQuestionField(idx, { promptDiagrams: nextDiags });
                            }}
                            className="bg-transparent text-[10px] border-l border-slate-300 dark:border-slate-600 pl-1.5"
                          >
                            <option value="above_prompt">Above</option>
                            <option value="below_prompt">Below</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => {
                              const nextDiags = (q.promptDiagrams || []).filter((item) => item.id !== diag.id);
                              updateQuestionField(idx, { promptDiagrams: nextDiags });
                            }}
                            className="text-slate-400 hover:text-rose-600 cursor-pointer"
                            aria-label="Remove diagram"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Options A, B, C, D with LaTeX preview & per-option diagrams */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {q.options.map((opt, oIdx) => {
                      const optDiagram = q.optionDiagrams?.[oIdx] || null;
                      return (
                        <div
                          key={oIdx}
                          className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-2.5 space-y-2 bg-white/60 dark:bg-slate-900/30"
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="radio"
                              name={`correct_${q.id}`}
                              checked={q.correctIndex === oIdx}
                              onChange={() =>
                                updateQuestionField(idx, {
                                  correctIndex: oIdx,
                                  answerKeySource: 'manual',
                                  needsReview: false,
                                  reviewNote: '',
                                })
                              }
                              aria-label={`Mark option ${String.fromCharCode(65 + oIdx)} correct`}
                              className="accent-indigo-600"
                            />
                            <span className="font-mono text-xs font-bold text-slate-600 dark:text-slate-300">
                              {String.fromCharCode(65 + oIdx)}
                            </span>
                            <input
                              value={opt}
                              onChange={(e) => {
                                const nextOpts = [...q.options];
                                nextOpts[oIdx] = e.target.value;
                                updateQuestionField(idx, { options: nextOpts });
                              }}
                              placeholder={
                                optDiagram
                                  ? `Option ${String.fromCharCode(65 + oIdx)} text (optional w/ image)`
                                  : `Option ${String.fromCharCode(65 + oIdx)} (supports $...$)`
                              }
                              className="kon-input !py-1.5 !px-2.5 !text-xs font-mono flex-1"
                            />
                            {pageImages.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setCropModalState({
                                    open: true,
                                    questionIdx: idx,
                                    pageIndex: q.sourcePageIndex ?? 0,
                                    defaultTarget: { kind: 'option', optionIndex: oIdx as 0 | 1 | 2 | 3 },
                                  })
                                }
                                title={`Crop diagram for Option ${String.fromCharCode(65 + oIdx)}`}
                                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer shrink-0"
                              >
                                <ImagePlus className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                          {showLiveMathPreview && opt.trim() && (
                            <div className="pl-6 text-xs text-slate-800 dark:text-slate-200">
                              <MathContent inline text={opt} />
                            </div>
                          )}
                          {optDiagram && (
                            <div className="pl-6 flex items-start gap-2">
                              <DiagramImage compact diagram={optDiagram} onZoom={setZoomDiagram} />
                              <button
                                type="button"
                                onClick={() => {
                                  const nextOptDiags = [...(q.optionDiagrams || [null, null, null, null])];
                                  while (nextOptDiags.length < 4) nextOptDiags.push(null);
                                  nextOptDiags[oIdx] = null;
                                  updateQuestionField(idx, { optionDiagrams: nextOptDiags });
                                }}
                                className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                title="Remove option diagram"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
        </section>

        <div className="flex justify-end gap-3">
          <button onClick={() => handleSaveTest('draft')} className="kon-btn-secondary">
            Save Draft
          </button>
          <button onClick={() => handleSaveTest('published')} className="kon-btn-primary">
            Publish Test
          </button>
        </div>

        <OriginalPageCropModal
          open={cropModalState.open}
          pages={pageImages}
          initialPageIndex={cropModalState.pageIndex}
          highlightBBox={
            cropModalState.questionIdx !== null
              ? questions[cropModalState.questionIdx]?.questionBBox
              : undefined
          }
          originalFileUrl={pdfUrl || undefined}
          originalFileName={pdfName || undefined}
          questionLabel={
            cropModalState.questionIdx !== null ? `Q${cropModalState.questionIdx + 1}` : undefined
          }
          instituteId={instituteId}
          getIdToken={async () => (user ? user.getIdToken() : '')}
          defaultTarget={cropModalState.defaultTarget}
          onAttachDiagram={handleAttachCroppedDiagram}
          onClose={() => setCropModalState((prev) => ({ ...prev, open: false }))}
        />
        <DiagramZoomModal diagram={zoomDiagram} onClose={() => setZoomDiagram(null)} />
      </div>
    );
  }

  if (subView === 'attempt' && selectedTest) {
    const allQs = selectedTest.questions;
    const q = allQs[currentIndex];
    const presentSubjects = (['Physics', 'Chemistry', 'Mathematics'] as Subject[]).filter((s) =>
      allQs.some((item) => item.subject === s)
    );
    const visibleIndices = allQs
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => selectedSection === 'ALL' || item.subject === selectedSection);

    const getQStatus = (item: TestQuestion) => {
      const hasAns = answers[item.id] !== undefined;
      const isRev = marked.includes(item.id);
      const isVis = visitedIds.includes(item.id);
      if (hasAns && isRev) return 'answered_marked';
      if (isRev) return 'marked';
      if (hasAns) return 'answered';
      if (isVis) return 'not_answered';
      return 'not_visited';
    };

    const statusCounts = allQs.reduce(
      (acc, item) => {
        acc[getQStatus(item)] += 1;
        return acc;
      },
      { not_visited: 0, not_answered: 0, answered: 0, marked: 0, answered_marked: 0 }
    );

    const goTo = (nextIdx: number, nextAnswers?: Record<string, number>, nextMarked?: string[]) => {
      const clamped = Math.max(0, Math.min(allQs.length - 1, nextIdx));
      const nextTime = recordTimeForCurrent();
      const targetQ = allQs[clamped];
      const ansSource = nextAnswers ?? answers;
      setCurrentIndex(clamped);
      setDraftChoice(targetQ ? ansSource[targetQ.id] : undefined);
      if (targetQ) {
        setVisitedIds((prev) => (prev.includes(targetQ.id) ? prev : [...prev, targetQ.id]));
      }
      if (nextAnswers || nextMarked) {
        void persistAttemptProgress(ansSource, nextMarked ?? marked, nextTime);
      }
      setShowMobilePalette(false);
    };

    const handleSaveAndNext = () => {
      if (!q) return;
      const nextAnswers = { ...answers };
      if (draftChoice !== undefined) {
        nextAnswers[q.id] = draftChoice;
      } else {
        delete nextAnswers[q.id];
      }
      const nextMarked = marked.filter((id) => id !== q.id);
      setAnswers(nextAnswers);
      setMarked(nextMarked);
      goTo(currentIndex < allQs.length - 1 ? currentIndex + 1 : currentIndex, nextAnswers, nextMarked);
    };

    const handleSaveAndMarkForReview = () => {
      if (!q) return;
      const nextAnswers = { ...answers };
      if (draftChoice !== undefined) {
        nextAnswers[q.id] = draftChoice;
      }
      const nextMarked = marked.includes(q.id) ? marked : [...marked, q.id];
      setAnswers(nextAnswers);
      setMarked(nextMarked);
      goTo(currentIndex < allQs.length - 1 ? currentIndex + 1 : currentIndex, nextAnswers, nextMarked);
    };

    const handleMarkForReviewAndNext = () => {
      if (!q) return;
      const nextMarked = marked.includes(q.id) ? marked : [...marked, q.id];
      setMarked(nextMarked);
      goTo(currentIndex < allQs.length - 1 ? currentIndex + 1 : currentIndex, answers, nextMarked);
    };

    const handleClearResponse = () => {
      if (!q) return;
      setDraftChoice(undefined);
      const nextAnswers = { ...answers };
      delete nextAnswers[q.id];
      const nextMarked = marked.filter((id) => id !== q.id);
      setAnswers(nextAnswers);
      setMarked(nextMarked);
      const nextTime = recordTimeForCurrent();
      void persistAttemptProgress(nextAnswers, nextMarked, nextTime);
    };

    const handleSelectOption = (idx: number) => {
      if (!q) return;
      setDraftChoice(idx);
      const nextAnswers = { ...answers, [q.id]: idx };
      setAnswers(nextAnswers);
      setVisitedIds((prev) => (prev.includes(q.id) ? prev : [...prev, q.id]));
      const nextTime = recordTimeForCurrent();
      void persistAttemptProgress(nextAnswers, marked, nextTime);
    };

    const handleExitAttempt = () => {
      const nextTime = recordTimeForCurrent();
      void persistAttemptProgress(answers, marked, nextTime);
      setShowMobilePalette(false);
      setShowQuestionPaper(false);
      setShowSubmitConfirm(false);
      setSubView('list');
      showToast('Progress saved. Tap Resume Test anytime to continue.');
    };

    const handleSelectSection = (sec: 'ALL' | Subject) => {
      setSelectedSection(sec);
      if (sec === 'ALL') return;
      const firstMatch = allQs.findIndex((item) => item.subject === sec);
      if (firstMatch !== -1) goTo(firstMatch);
    };

    const candidateName = getStudentNameByUid(uid, institute, members);
    const timerUrgent = secondsLeft <= 300;
    const timerWarning = secondsLeft > 300 && secondsLeft <= 600;

    const statusBadgeClass = (st: ReturnType<typeof getQStatus>) => {
      switch (st) {
        case 'answered':
          return 'bg-emerald-600 text-white border-emerald-700 rounded-t-xl rounded-b-sm';
        case 'not_answered':
          return 'bg-rose-600 text-white border-rose-700 rounded-b-xl rounded-t-sm';
        case 'marked':
          return 'bg-violet-600 text-white border-violet-700 rounded-full';
        case 'answered_marked':
          return 'bg-violet-600 text-white border-violet-700 rounded-full relative after:content-[""] after:w-2.5 after:h-2.5 after:bg-emerald-400 after:rounded-full after:border after:border-white after:absolute after:-bottom-0.5 after:-right-0.5';
        default:
          return 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 rounded';
      }
    };

    const renderPaletteContent = () => (
      <div className="flex flex-col h-full">
        {/* Candidate mini banner */}
        <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-indigo-600 text-white font-display font-bold text-sm flex items-center justify-center shrink-0">
            {candidateName.slice(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0">
            <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-none">Candidate</div>
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate mt-1">
              {candidateName}
            </div>
          </div>
        </div>

        {/* NTA 5-state legend */}
        <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 grid grid-cols-2 gap-x-2 gap-y-2.5 text-[11px] text-slate-700 dark:text-slate-300">
          <div className="flex items-center gap-2">
            <span className={`w-6 h-6 text-[10px] font-mono font-bold border flex items-center justify-center shrink-0 ${statusBadgeClass('not_visited')}`}>
              {statusCounts.not_visited}
            </span>
            <span className="leading-tight">Not Visited</span>
          </div>
          <div className="flex items-center gap-2">
            <span className={`w-6 h-6 text-[10px] font-mono font-bold border flex items-center justify-center shrink-0 ${statusBadgeClass('not_answered')}`}>
              {statusCounts.not_answered}
            </span>
            <span className="leading-tight">Not Answered</span>
          </div>
          <div className="flex items-center gap-2">
            <span className={`w-6 h-6 text-[10px] font-mono font-bold border flex items-center justify-center shrink-0 ${statusBadgeClass('answered')}`}>
              {statusCounts.answered}
            </span>
            <span className="leading-tight">Answered</span>
          </div>
          <div className="flex items-center gap-2">
            <span className={`w-6 h-6 text-[10px] font-mono font-bold border flex items-center justify-center shrink-0 ${statusBadgeClass('marked')}`}>
              {statusCounts.marked}
            </span>
            <span className="leading-tight">Marked Review</span>
          </div>
          <div className="col-span-2 flex items-center gap-2">
            <span className={`w-6 h-6 text-[10px] font-mono font-bold border flex items-center justify-center shrink-0 ${statusBadgeClass('answered_marked')}`}>
              {statusCounts.answered_marked}
            </span>
            <span className="leading-tight">Answered &amp; Marked for Review (will be evaluated)</span>
          </div>
        </div>

        {/* Question number grid */}
        <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {selectedSection === 'ALL' ? 'All Questions' : `${selectedSection} Section`} ({visibleIndices.length})
          </div>
          <div className="grid grid-cols-5 gap-2">
            {visibleIndices.map(({ item, idx }) => {
              const st = getQStatus(item);
              const isCurrent = idx === currentIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => goTo(idx)}
                  className={`h-9 text-xs font-mono font-bold border flex items-center justify-center transition-all cursor-pointer ${statusBadgeClass(st)} ${
                    isCurrent ? 'ring-2 ring-offset-2 ring-indigo-600 dark:ring-offset-slate-900 scale-105' : ''
                  }`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>
        </div>

        {/* Footer Submit CTA */}
        <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 space-y-2">
          <button
            type="button"
            onClick={() => {
              setShowMobilePalette(false);
              setShowQuestionPaper(true);
            }}
            className="w-full py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            Question Paper
          </button>
          <button
            type="button"
            onClick={() => {
              setShowMobilePalette(false);
              setShowSubmitConfirm(true);
            }}
            className="w-full py-2.5 text-xs font-bold uppercase tracking-wide rounded-lg bg-sky-600 hover:bg-sky-700 text-white cursor-pointer"
          >
            Submit Exam
          </button>
        </div>
      </div>
    );

    if (typeof document === 'undefined') return null;

    return createPortal(
      <div className="fixed inset-0 z-[90] h-[100dvh] w-screen bg-slate-100 dark:bg-[#090d16] flex flex-col overflow-hidden">
        {/* Real JEE CBT Top Header */}
        <header className="h-14 shrink-0 bg-[#0b3b75] dark:bg-[#0f172a] text-white px-3 sm:px-5 flex items-center justify-between gap-2 sm:gap-3 border-b border-white/10">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={handleExitAttempt}
              className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white shrink-0 cursor-pointer"
              aria-label="Save and exit test"
              title="Save progress & exit"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="font-display text-sm sm:text-base font-bold truncate leading-tight">
                {selectedTest.title}
              </div>
              <div className="text-[10px] sm:text-[11px] text-sky-200/90 leading-tight truncate">
                PROJECT AIR 1:2 · Computer Based Test · +{selectedTest.marksCorrect} / {selectedTest.marksWrong}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <div
              className={`px-3 py-1 rounded-lg font-mono text-sm sm:text-base font-bold tabular-nums flex items-center gap-1.5 ${
                timerUrgent
                  ? 'bg-rose-600 text-white animate-pulse'
                  : timerWarning
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-white/15 text-white'
              }`}
            >
              <Clock className="w-4 h-4 shrink-0" />
              {formatTimeRemaining(secondsLeft)}
            </div>
            <button
              type="button"
              onClick={() => setShowMobilePalette(true)}
              className="lg:hidden p-2 rounded-lg bg-white/15 hover:bg-white/25 text-white cursor-pointer"
              aria-label="Open Question Palette"
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setShowSubmitConfirm(true)}
              className="hidden sm:inline-flex px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold uppercase tracking-wide cursor-pointer"
            >
              Submit
            </button>
          </div>
        </header>

        {/* Subject Section Tabs */}
        <div className="shrink-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-3 sm:px-5 py-2 flex items-center gap-2 overflow-x-auto">
          <button
            type="button"
            onClick={() => handleSelectSection('ALL')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
              selectedSection === 'ALL'
                ? 'bg-[#0b3b75] dark:bg-indigo-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            All ({statusCounts.answered + statusCounts.answered_marked}/{allQs.length})
          </button>
          {presentSubjects.map((subj) => {
            const subjQs = allQs.filter((item) => item.subject === subj);
            const subjAns = subjQs.filter((item) => answers[item.id] !== undefined).length;
            return (
              <button
                key={subj}
                type="button"
                onClick={() => handleSelectSection(subj)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                  selectedSection === subj
                    ? 'bg-[#0b3b75] dark:bg-indigo-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {subj} ({subjAns}/{subjQs.length})
              </button>
            );
          })}
        </div>

        {/* Main CBT Split Workspace */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Left: Question Panel + Bottom NTA Action Bar */}
          <div className="flex-1 flex flex-col min-w-0 bg-white dark:bg-[#0d1322]">
            {q ? (
              <>
                <div className="shrink-0 px-4 sm:px-6 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-slate-900 dark:text-slate-50">
                      Question No. {currentIndex + 1}
                    </span>
                    <span className="text-slate-400">|</span>
                    <span className="font-medium text-indigo-700 dark:text-indigo-400">{q.subject}</span>
                    {q.chapter && (
                      <>
                        <span className="text-slate-400">·</span>
                        <span className="text-slate-500 dark:text-slate-400 truncate max-w-[200px]">
                          {q.chapter}
                        </span>
                      </>
                    )}
                  </div>
                  <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
                    <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                      +{selectedTest.marksCorrect}
                    </span>
                    <span className="text-rose-600 dark:text-rose-400 font-semibold">
                      {selectedTest.marksWrong}
                    </span>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 space-y-6">
                  {(q.promptDiagrams || []).filter((d) => d.position === 'above_prompt').length > 0 && (
                    <div className="flex flex-wrap gap-3">
                      {(q.promptDiagrams || [])
                        .filter((d) => d.position === 'above_prompt')
                        .map((diag) => (
                          <DiagramImage key={diag.id} diagram={diag} onZoom={setZoomDiagram} />
                        ))}
                    </div>
                  )}

                  {q.prompt && (
                    <MathContent
                      text={q.prompt}
                      className="text-[15px] sm:text-base text-slate-900 dark:text-slate-100 select-text"
                    />
                  )}

                  {(q.promptDiagrams || []).filter((d) => d.position !== 'above_prompt').length > 0 && (
                    <div className="flex flex-wrap gap-3">
                      {(q.promptDiagrams || [])
                        .filter((d) => d.position !== 'above_prompt')
                        .map((diag) => (
                          <DiagramImage key={diag.id} diagram={diag} onZoom={setZoomDiagram} />
                        ))}
                    </div>
                  )}

                  <div className="space-y-3 max-w-3xl">
                    {q.options.map((opt, idx) => {
                      const isSelected = draftChoice === idx;
                      const optDiagram = q.optionDiagrams?.[idx] || null;
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => handleSelectOption(idx)}
                          className={`w-full text-left p-3.5 sm:p-4 rounded-xl border-2 text-sm flex items-start gap-3 transition-all cursor-pointer ${
                            isSelected
                              ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-950 dark:text-indigo-100 font-medium'
                              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          <span
                            className={`w-6 h-6 rounded-full border-2 text-xs font-mono font-bold flex items-center justify-center shrink-0 mt-0.5 ${
                              isSelected
                                ? 'border-indigo-600 bg-indigo-600 text-white'
                                : 'border-slate-400 text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {String.fromCharCode(65 + idx)}
                          </span>
                          <div className="min-w-0 flex-1 space-y-2">
                            {opt && <MathContent inline text={opt} className="leading-relaxed" />}
                            {optDiagram && (
                              <div>
                                <DiagramImage compact diagram={optDiagram} onZoom={setZoomDiagram} />
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Authentic NTA Bottom Action Bar */}
                <div className="shrink-0 px-3 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSaveAndNext}
                      className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold uppercase tracking-wide cursor-pointer"
                    >
                      Save &amp; Next
                    </button>
                    <button
                      type="button"
                      onClick={handleClearResponse}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold cursor-pointer"
                    >
                      Clear Response
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveAndMarkForReview}
                      className="px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold cursor-pointer"
                    >
                      Save &amp; Mark for Review
                    </button>
                    <button
                      type="button"
                      onClick={handleMarkForReviewAndNext}
                      className="px-3 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1"
                    >
                      <Bookmark className="w-3.5 h-3.5" />
                      Mark for Review &amp; Next
                    </button>
                  </div>

                  <div className="flex items-center gap-2 ml-auto">
                    <button
                      type="button"
                      disabled={currentIndex === 0}
                      onClick={() => goTo(currentIndex - 1)}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Back
                    </button>
                    <button
                      type="button"
                      disabled={currentIndex === allQs.length - 1}
                      onClick={() => goTo(currentIndex + 1)}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                    >
                      Next
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-3">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  No questions found in this test paper.
                </p>
                <button
                  type="button"
                  onClick={() => setSubView('list')}
                  className="kon-btn-secondary"
                >
                  Back to Test Centre
                </button>
              </div>
            )}
          </div>

          {/* Right: Desktop NTA Palette */}
          <aside className="hidden lg:flex flex-col w-80 shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            {renderPaletteContent()}
          </aside>
        </div>

        {/* Mobile Palette Slide-Over */}
        {showMobilePalette && (
          <div className="fixed inset-0 z-[100] lg:hidden flex justify-end">
            <div className="fixed inset-0 bg-slate-950/60" onClick={() => setShowMobilePalette(false)} />
            <div className="relative w-80 max-w-[90vw] bg-white dark:bg-slate-900 h-full shadow-2xl flex flex-col">
              <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  Question Palette
                </span>
                <button
                  type="button"
                  onClick={() => setShowMobilePalette(false)}
                  className="p-1 text-slate-500 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 min-h-0">{renderPaletteContent()}</div>
            </div>
          </div>
        )}

        {/* Full Question Paper Modal */}
        {showQuestionPaper && (
          <div className="fixed inset-0 z-[110] bg-slate-950/70 backdrop-blur-[2px] flex items-center justify-center p-4">
            <div className="kon-card max-w-3xl w-full max-h-[85dvh] flex flex-col overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h3 className="font-display text-base font-bold">Question Paper — {selectedTest.title}</h3>
                <button
                  type="button"
                  onClick={() => setShowQuestionPaper(false)}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-5 divide-y divide-slate-200 dark:divide-slate-800">
                {allQs.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setShowQuestionPaper(false);
                      goTo(idx);
                    }}
                    className="w-full text-left py-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 px-2 rounded-lg transition-colors cursor-pointer space-y-2"
                  >
                    <div className="text-[11px] font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                      Q{idx + 1} · {item.subject} · {item.chapter || 'General'}
                    </div>
                    {item.prompt && (
                      <MathContent
                        text={item.prompt}
                        className="text-sm text-slate-900 dark:text-slate-100"
                      />
                    )}
                    {(item.promptDiagrams?.length ?? 0) > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {(item.promptDiagrams || []).map((diag) => (
                          <DiagramImage key={diag.id} compact diagram={diag} onZoom={setZoomDiagram} />
                        ))}
                      </div>
                    )}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Submit Summary Confirmation Modal */}
        {showSubmitConfirm && (
          <div className="fixed inset-0 z-[110] bg-slate-950/70 backdrop-blur-[2px] flex items-center justify-center p-4 animate-fade-in">
            <div className="kon-card max-w-md w-full p-6 space-y-4 animate-modal-in">
              <h3 className="font-display text-lg font-bold">Exam Summary — Confirm Submit</h3>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 p-2.5">
                  <div className="text-emerald-700 dark:text-emerald-400">Answered</div>
                  <div className="font-mono text-lg font-bold">{statusCounts.answered + statusCounts.answered_marked}</div>
                </div>
                <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 p-2.5">
                  <div className="text-rose-700 dark:text-rose-400">Not Answered</div>
                  <div className="font-mono text-lg font-bold">{statusCounts.not_answered}</div>
                </div>
                <div className="rounded-lg bg-violet-500/10 border border-violet-500/30 p-2.5">
                  <div className="text-violet-700 dark:text-violet-400">Marked for Review</div>
                  <div className="font-mono text-lg font-bold">{statusCounts.marked + statusCounts.answered_marked}</div>
                </div>
                <div className="rounded-lg bg-slate-500/10 border border-slate-500/30 p-2.5">
                  <div className="text-slate-600 dark:text-slate-400">Not Visited</div>
                  <div className="font-mono text-lg font-bold">{statusCounts.not_visited}</div>
                </div>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Are you sure you want to submit? Once submitted, your responses are locked. Questions marked as &ldquo;Answered &amp; Marked for Review&rdquo; are evaluated.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setShowSubmitConfirm(false)}
                  className="kon-btn-secondary"
                >
                  Resume Exam
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleSubmitAttempt()}
                  className="px-4 py-2 text-xs font-bold uppercase tracking-wide rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer disabled:opacity-50"
                >
                  {submitting ? 'Submitting...' : 'Yes, Submit Final'}
                </button>
              </div>
            </div>
          </div>
        )}
        <DiagramZoomModal diagram={zoomDiagram} onClose={() => setZoomDiagram(null)} />
      </div>,
      document.body
    );
  }

  if (subView === 'analysis' && selectedTest) {
    const mine = myAttempts[selectedTest.id];
    const bothDone = (selectedTest.submittedByUids?.length ?? 0) === 2;
    const other = bothDone ? partnerAttempts[selectedTest.id] : undefined;

    return (
      <div className="space-y-6 animate-page-enter">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-50">
              {selectedTest.title}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Individual performance analysis &amp; blind comparison status.
            </p>
          </div>
          <button onClick={() => setSubView('list')} className="kon-btn-secondary">
            Back to Tests
          </button>
        </div>

        {mine && (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="kon-card p-4">
                <div className="text-xs text-slate-500">Your Score</div>
                <div className="font-mono text-2xl font-semibold mt-1 tabular-nums">
                  {mine.score} / {mine.maxScore}
                </div>
              </div>
              <div className="kon-card p-4">
                <div className="text-xs text-slate-500">Accuracy</div>
                <div className="font-mono text-2xl font-semibold mt-1 tabular-nums">{mine.accuracy}%</div>
              </div>
              <div className="kon-card p-4">
                <div className="text-xs text-slate-500">Correct / Wrong</div>
                <div className="font-mono text-2xl font-semibold mt-1 tabular-nums">
                  {mine.correctCount} / {mine.wrongCount}
                </div>
              </div>
              <div className="kon-card p-4">
                <div className="text-xs text-slate-500">Unanswered</div>
                <div className="font-mono text-2xl font-semibold mt-1 tabular-nums">
                  {mine.unansweredCount}
                </div>
              </div>
            </div>

            <section className="kon-card p-5">
              <h2 className="font-display text-base font-semibold mb-2">Partner Comparison</h2>
              {!bothDone || !other ? (
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>
                    Partner comparison is locked until both students submit their attempts. Neither student&apos;s answers are revealed during an ongoing test.
                  </span>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                  <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-4">
                    <div className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                      {getStudentNameByUid(uid, institute, members)}
                    </div>
                    <div className="font-mono text-xl font-semibold mt-1 tabular-nums">
                      {mine.score}/{mine.maxScore} · {mine.accuracy}% accuracy
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-4">
                    <div className="text-xs font-semibold text-teal-700 dark:text-teal-400">
                      {getStudentNameByUid(partner?.uid, institute, members)}
                    </div>
                    <div className="font-mono text-xl font-semibold mt-1 tabular-nums">
                      {other.score}/{other.maxScore} · {other.accuracy}% accuracy
                    </div>
                  </div>
                </div>
              )}
            </section>

            <section className="kon-card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold">AI Performance Analysis</h2>
                <div className="flex flex-wrap gap-2">
                  <button
                    disabled={savingMistakes}
                    onClick={() => handleSaveWrongToMistakes(selectedTest, mine)}
                    className="kon-btn-secondary disabled:opacity-60"
                  >
                    {savingMistakes ? 'Saving...' : 'Save Wrong & Unattempted to Notebook'}
                  </button>
                  <button
                    disabled={analyzing}
                    onClick={() => handleRunAIAnalysis(selectedTest, mine)}
                    className="kon-btn-primary"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {analyzing ? 'Analyzing...' : mine.aiAnalysis ? 'Refresh Analysis' : 'Generate AI Analysis'}
                  </button>
                </div>
              </div>
              {analysisError && <p className="text-xs text-rose-600 dark:text-rose-400">{analysisError}</p>}
              {mine.aiAnalysis ? (
                <div className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                  {mine.aiAnalysis}
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  Click Generate AI Analysis for chapter-wise mentor feedback based on your submitted attempt.
                </p>
              )}
            </section>

            {/* Subject-wise Breakdown */}
            <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {(['Physics', 'Chemistry', 'Mathematics'] as Subject[])
                .filter((s) => selectedTest.questions.some((item) => item.subject === s))
                .map((subj) => {
                  const qs = selectedTest.questions.filter((item) => item.subject === subj);
                  let c = 0;
                  let w = 0;
                  let u = 0;
                  let sec = 0;
                  qs.forEach((item) => {
                    const ans = mine.answers[item.id];
                    sec += mine.timePerQuestion?.[item.id] || 0;
                    if (ans === undefined) u++;
                    else if (ans === item.correctIndex) c++;
                    else w++;
                  });
                  const sScore = c * selectedTest.marksCorrect + w * selectedTest.marksWrong;
                  const sMax = qs.length * selectedTest.marksCorrect;
                  const sAcc = c + w > 0 ? Math.round((c / (c + w)) * 100) : 0;
                  return (
                    <div key={subj} className="kon-card p-4 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {subj}
                        </span>
                        <span className="font-mono text-xs font-semibold text-indigo-600 dark:text-indigo-400 tabular-nums">
                          {sScore}/{sMax}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums pt-1">
                        <div className="text-emerald-700 dark:text-emerald-400">Correct: {c}</div>
                        <div className="text-rose-600 dark:text-rose-400">Wrong: {w}</div>
                        <div className="text-slate-500">Skip: {u}</div>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        Accuracy: {sAcc}% · Time: {Math.floor(sec / 60)}m {sec % 60}s
                      </div>
                    </div>
                  );
                })}
            </section>

            {/* Answer Key & Solution Review */}
            <section className="kon-card overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h2 className="font-display text-base font-semibold">Question-by-Question Review</h2>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {selectedTest.questions.length} Questions
                </span>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {selectedTest.questions.map((item, idx) => {
                  const myAns = mine.answers[item.id];
                  const isCorrect = myAns === item.correctIndex;
                  const isUnanswered = myAns === undefined;
                  const timeSpent = mine.timePerQuestion?.[item.id] || 0;
                  return (
                    <div key={item.id} className="p-4 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-slate-900 dark:text-slate-100">Q{idx + 1}</span>
                          <span className="text-slate-500">{item.subject} · {item.chapter || 'General'}</span>
                          <span
                            className={`text-[11px] font-semibold ${
                              isUnanswered
                                ? 'text-slate-500'
                                : isCorrect
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {isUnanswered ? 'Unanswered' : isCorrect ? `Correct (+${selectedTest.marksCorrect})` : `Wrong (${selectedTest.marksWrong})`}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-slate-400 tabular-nums">{timeSpent}s spent</span>
                      </div>
                      <div className="space-y-3">
                        {(item.promptDiagrams || [])
                          .filter((d) => d.position === 'above_prompt')
                          .map((diag) => (
                            <DiagramImage key={diag.id} diagram={diag} onZoom={setZoomDiagram} />
                          ))}
                        {item.prompt && (
                          <MathContent
                            text={item.prompt}
                            className="text-sm text-slate-900 dark:text-slate-100"
                          />
                        )}
                        {(item.promptDiagrams || [])
                          .filter((d) => d.position !== 'above_prompt')
                          .map((diag) => (
                            <DiagramImage key={diag.id} diagram={diag} onZoom={setZoomDiagram} />
                          ))}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                        {item.options.map((opt, oIdx) => {
                          const isKey = oIdx === item.correctIndex;
                          const isMine = oIdx === myAns;
                          const optDiagram = item.optionDiagrams?.[oIdx] || null;
                          return (
                            <div
                              key={oIdx}
                              className={`px-3 py-2 rounded-lg border space-y-1.5 ${
                                isKey
                                  ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200 font-medium'
                                  : isMine
                                  ? 'border-rose-500/60 bg-rose-500/10 text-rose-900 dark:text-rose-200'
                                  : 'border-slate-200/70 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              <div className="flex flex-wrap items-start gap-1.5">
                                <span className="font-mono font-semibold shrink-0">
                                  {String.fromCharCode(65 + oIdx)}.
                                </span>
                                {opt && <MathContent inline text={opt} className="flex-1 min-w-0" />}
                                {isKey && <span className="text-[10px] font-semibold uppercase">(Key)</span>}
                                {isMine && !isKey && <span className="text-[10px] font-semibold uppercase">(You)</span>}
                              </div>
                              {optDiagram && (
                                <div>
                                  <DiagramImage compact diagram={optDiagram} onZoom={setZoomDiagram} />
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                      {item.explanation && (
                        <div className="text-xs text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-900/60 rounded-lg px-3 py-2 leading-relaxed">
                          <span className="font-semibold text-slate-700 dark:text-slate-300">Solution: </span>
                          <MathContent inline text={item.explanation} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          </>
        )}
        <DiagramZoomModal diagram={zoomDiagram} onClose={() => setZoomDiagram(null)} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Test Centre
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            Upload PDF, JPG, or PNG papers with exact math &amp; diagram preservation, take independent timed attempts, and unlock comparison after both submit.
          </p>
        </div>
        <button
          onClick={() => {
            resetBuilder();
            setSubView('builder');
          }}
          className="kon-btn-primary self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          Create / Upload Test Paper
        </button>
      </div>

      {historicalGraphData.length > 0 && (
        <section className="kon-card p-5">
          <div className="flex items-center gap-2 mb-4">
            <BarChart2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <h2 className="font-display text-base font-semibold">Historical Test Scores (%)</h2>
          </div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={historicalGraphData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#64748b" opacity={0.18} />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    border: '1px solid rgba(148,163,184,0.2)',
                    borderRadius: '10px',
                    fontSize: '12px',
                    color: '#f8fafc',
                  }}
                />
                <Bar dataKey="you" name={getStudentNameByUid(uid, institute, members)} fill="#4F46E5" radius={[6, 6, 0, 0]} />
                <Bar dataKey="partner" name={uid === institute?.student1Uid ? s2Name : s1Name} fill="#0F766E" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      <section className="kon-card divide-y divide-slate-100 dark:divide-slate-800/80 overflow-hidden">
        {tests.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500 dark:text-slate-400">
            No tests created yet. Upload a PDF, JPG, or PNG question paper or author your first mock test manually.
          </div>
        ) : (
          tests.map((test) => {
            const mine = myAttempts[test.id];
            const submittedCount = test.submittedByUids?.length || 0;
            const isDraft = test.status === 'draft';
            const isScheduledLocked =
              test.availabilityType === 'scheduled' &&
              test.scheduledFor &&
              new Date(test.scheduledFor).getTime() > Date.now();

            return (
              <div
                key={test.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/50 dark:hover:bg-slate-800/20 transition-colors"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {test.title}
                    </span>
                    {isDraft && (
                      <span className="text-xs font-medium text-amber-600 dark:text-amber-400">Draft</span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    {test.subject} · {test.questions.length} Qs · {test.durationMinutes} min · +{test.marksCorrect}/
                    {test.marksWrong} · {submittedCount}/2 submitted
                    {test.availabilityType === 'scheduled' && test.scheduledFor
                      ? isScheduledLocked
                        ? ` · Opens ${formatScheduledDateTime(test.scheduledFor)}`
                        : ` · Scheduled ${formatScheduledDateTime(test.scheduledFor)}`
                      : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {isDraft && test.createdBy === uid ? (
                    <>
                      <button
                        onClick={() => {
                          setEditingDraftId(test.id);
                          setEditingDraftCreatedAt(test.createdAt);
                          setTitle(test.title);
                          setDescription(test.description || '');
                          setSubject(test.subject);
                          setDurationMinutes(test.durationMinutes);
                          setMarksCorrect(test.marksCorrect);
                          setMarksWrong(test.marksWrong);
                          setAvailabilityType(test.availabilityType || 'immediate');
                          setScheduledFor(test.scheduledFor || '');
                          setPdfName(test.pdfName || '');
                          setPdfUrl(test.pdfUrl || '');
                          setOriginalFileMime(test.originalFileMime || '');
                          setPageImages(test.pageImages || []);
                          setQuestions(test.questions);
                          setSubView('builder');
                        }}
                        className="kon-btn-secondary !py-1.5 !px-3"
                      >
                        Review &amp; Publish
                      </button>
                      <button
                        onClick={async () => {
                          try {
                            await deleteDoc(doc(db, `institutes/${instituteId}/tests`, test.id));
                            showToast('Draft deleted.');
                          } catch (err) {
                            handleFirestoreError(err, OperationType.DELETE, `institutes/${instituteId}/tests/${test.id}`);
                          }
                        }}
                        aria-label={`Delete draft ${test.title}`}
                        className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  ) : mine?.status === 'submitted' ? (
                    <button
                      onClick={() => handleStartTest(test)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl border border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Analysis ({mine.score}/{mine.maxScore})
                    </button>
                  ) : (
                    <button
                      disabled={Boolean(isScheduledLocked) || isDraft}
                      onClick={() => handleStartTest(test)}
                      className="kon-btn-primary !py-1.5 !px-4"
                    >
                      {mine?.status === 'in_progress' ? 'Resume Test' : 'Start Test'}
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}
