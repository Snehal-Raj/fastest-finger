import React, { useEffect, useRef, useState } from 'react';
import { onSnapshot, writeBatch, serverTimestamp } from 'firebase/firestore';
import { onAuthStateChanged, signInAnonymously } from 'firebase/auth';
import { Camera, Upload, CheckCircle2, Clock, AlertTriangle, Sparkles, Lock, EyeOff } from 'lucide-react';
import { auth, db } from './firebase';
import {
  batchRef,
  questionRef,
  submissionRef,
  photoRef,
  nameRef,
  nameKey,
  boardRef,
  solutionRef,
  questionStartMs,
  elapsedFor,
  formatElapsed,
  withRetry,
} from './lib/utils';
import { fileToCanvas, videoToCanvas, checkPhotoQuality, photoHash, stampPhoto, compressCanvas } from './lib/image';
import { BrandLogo, Card, SectionLabel, StatusPill, ErrorNote, Top10Leaderboard } from './components/ui';
import CameraModal from './components/CameraModal';

function readLeft(qid) {
  try {
    const v = JSON.parse(localStorage.getItem(`ff_left_${qid}`) || 'null');
    if (v && typeof v.count === 'number') return v;
  } catch {
    /* ignore */
  }
  return { count: 0, ms: 0 };
}
function writeLeft(qid, v) {
  try {
    localStorage.setItem(`ff_left_${qid}`, JSON.stringify(v));
  } catch {
    /* ignore */
  }
}

export default function StudentPortal({ batchId }) {
  const [user, setUser] = useState(null);
  const [batch, setBatch] = useState(null);
  const [batchNotFound, setBatchNotFound] = useState(false);
  const [question, setQuestion] = useState(null);
  const [mySub, setMySub] = useState(null);
  const [board, setBoard] = useState(null);
  const [solution, setSolution] = useState(null);
  const [connError, setConnError] = useState('');

  const [name, setName] = useState(() => {
    try {
      return localStorage.getItem('ff_student_name') || '';
    } catch {
      return '';
    }
  });
  const [mentor, setMentor] = useState(() => {
    try {
      return localStorage.getItem('ff_mentor_name') || '';
    } catch {
      return '';
    }
  });
  const [mode, setMode] = useState('camera');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [preview, setPreview] = useState(null); // { dataUrl, hash, source }
  const [processing, setProcessing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [now, setNow] = useState(Date.now());
  const [sentPhoto, setSentPhoto] = useState(null); // shown after submitting, never re-downloaded

  const fileInputRef = useRef(null);
  const pickerOpenRef = useRef(false);
  const leftRef = useRef({ count: 0, ms: 0 });
  const hiddenAtRef = useRef(null);
  const [leftCount, setLeftCount] = useState(0);

  const qid = batch?.activeQuestionId || null;
  const isOpen = question?.status === 'open';
  const cameraOnly = Boolean(question?.cameraOnly);

  // --- Anonymous sign-in (no accounts for students) ---
  useEffect(() => {
    return onAuthStateChanged(auth, async (u) => {
      if (u) {
        setUser(u);
      } else {
        try {
          await signInAnonymously(auth);
        } catch {
          setConnError('Could not connect. Check your internet and refresh the page.');
        }
      }
    });
  }, []);

  // --- 1 doc: the batch ---
  useEffect(() => {
    if (!user || !batchId) return;
    return onSnapshot(
      batchRef(batchId),
      (snap) => {
        if (!snap.exists()) {
          setBatchNotFound(true);
          setBatch(null);
        } else {
          setBatchNotFound(false);
          setBatch({ id: snap.id, ...snap.data() });
        }
      },
      () => setConnError('Could not load this class. Refresh the page.')
    );
  }, [user, batchId]);

  // --- 1 doc: the active question ---
  useEffect(() => {
    setQuestion(null);
    setPreview(null);
    setErrorMsg('');
    if (!user || !qid) return;
    return onSnapshot(
      questionRef(batchId, qid),
      (snap) => setQuestion(snap.exists() ? { id: snap.id, ...snap.data({ serverTimestamps: 'estimate' }) } : null),
      () => setQuestion(null)
    );
  }, [user, batchId, qid]);

  // --- 1 doc: my own answer ---
  useEffect(() => {
    setMySub(null);
    if (!user || !qid) return;
    return onSnapshot(
      submissionRef(batchId, qid, user.uid),
      (snap) => setMySub(snap.exists() ? { id: snap.id, ...snap.data({ serverTimestamps: 'estimate' }) } : null),
      () => setMySub(null)
    );
  }, [user, batchId, qid]);

  // --- Leaderboard doc: only subscribed when students are allowed to see it (saves reads) ---
  const boardVisible = Boolean(question && (question.top10Mode === 'live' || question.status !== 'open'));
  useEffect(() => {
    setBoard(null);
    if (!user || !qid || !boardVisible) return;
    return onSnapshot(
      boardRef(batchId, qid),
      (snap) => setBoard(snap.exists() ? snap.data() : null),
      () => setBoard(null)
    );
  }, [user, batchId, qid, boardVisible]);

  // --- Solution: only after I've submitted, or once the question is closed (also enforced by rules) ---
  const solutionAllowed = Boolean(question?.solutionPublished && (mySub || question?.status !== 'open'));
  useEffect(() => {
    setSolution(null);
    if (!user || !qid || !solutionAllowed) return;
    return onSnapshot(
      solutionRef(batchId, qid),
      (snap) => setSolution(snap.exists() ? snap.data() : null),
      () => setSolution(null)
    );
  }, [user, batchId, qid, solutionAllowed]);

  // My own photo, kept on this phone only (saves data)
  useEffect(() => {
    try {
      setSentPhoto(qid ? sessionStorage.getItem(`ff_sent_${qid}`) : null);
    } catch {
      setSentPhoto(null);
    }
  }, [qid]);

  // --- Timer tick ---
  useEffect(() => {
    if (!isOpen) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [isOpen]);

  // --- Leave-the-page tracking (reported to the teacher with the answer) ---
  useEffect(() => {
    if (!qid) return;
    leftRef.current = readLeft(qid);
    setLeftCount(leftRef.current.count);
    hiddenAtRef.current = null;
  }, [qid]);

  useEffect(() => {
    const tracking = () => isOpen && !mySub && qid;
    const onVis = () => {
      if (!tracking()) return;
      if (document.visibilityState === 'hidden') {
        if (pickerOpenRef.current) return; // phone camera / gallery opening is fine
        hiddenAtRef.current = Date.now();
        leftRef.current = { count: leftRef.current.count + 1, ms: leftRef.current.ms };
        writeLeft(qid, leftRef.current);
        setLeftCount(leftRef.current.count);
      } else if (hiddenAtRef.current) {
        leftRef.current = { ...leftRef.current, ms: leftRef.current.ms + (Date.now() - hiddenAtRef.current) };
        hiddenAtRef.current = null;
        writeLeft(qid, leftRef.current);
      }
    };
    const onFocus = () => {
      // File picker closed (picked or cancelled)
      setTimeout(() => {
        pickerOpenRef.current = false;
      }, 800);
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', onFocus);
    };
  }, [isOpen, mySub, qid]);

  // A changed name would no longer match the stamp on the photo
  const onNameChange = (v) => {
    setName(v);
    if (preview) setPreview(null);
  };

  const requireName = () => {
    if (!name.trim()) {
      setErrorMsg('Type your name first. It is printed on your photo.');
      return false;
    }
    if (!mentor.trim()) {
      setErrorMsg("Type your mentor's name first.");
      return false;
    }
    return true;
  };

  const processCanvas = async (canvas, source) => {
    setProcessing(true);
    setErrorMsg('');
    try {
      if (question?.checkPhotos) checkPhotoQuality(canvas);
      const hash = photoHash(canvas);
      const stamped = stampPhoto(canvas, {
        name: name.trim(),
        questionLabel: `Q${question?.number || 1}`,
        sourceLabel: source === 'camera' ? 'Live camera' : 'Uploaded',
      });
      setPreview({ dataUrl: compressCanvas(stamped), hash, source });
      return true;
    } catch (err) {
      setErrorMsg(err.message || 'Could not use this photo. Try again.');
      return false;
    } finally {
      setProcessing(false);
    }
  };

  const onCameraCapture = async (video) => {
    let canvas;
    try {
      canvas = videoToCanvas(video);
    } catch (err) {
      setErrorMsg(err.message);
      return;
    }
    const ok = await processCanvas(canvas, 'camera');
    if (ok) setCameraOpen(false);
  };

  const onFile = async (e) => {
    pickerOpenRef.current = false;
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const canvas = await fileToCanvas(file);
      await processCanvas(canvas, 'upload');
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleSubmit = async () => {
    const trimmed = name.trim();
    if (!trimmed) return setErrorMsg('Please type your name first.');
    if (!nameKey(trimmed)) return setErrorMsg('Please type your real name.');
    const mentorTrimmed = mentor.trim();
    if (!mentorTrimmed) return setErrorMsg("Please type your mentor's name.");
    if (!preview) return setErrorMsg('Please take a photo of your solution first.');
    if (!question || question.status !== 'open') return setErrorMsg('Submissions are closed for this question.');
    if (cameraOnly && preview.source !== 'camera') {
      setPreview(null);
      return setErrorMsg('Your teacher wants a live camera photo for this question.');
    }

    setSubmitting(true);
    setErrorMsg('');
    try {
      localStorage.setItem('ff_student_name', trimmed);
      localStorage.setItem('ff_mentor_name', mentorTrimmed);
    } catch {
      /* ignore */
    }

    // Close any open "away" interval before sending
    const left = { ...leftRef.current };
    try {
      // Answer + photo are sent together: both arrive or neither does
      await withRetry(() => {
        const wb = writeBatch(db);
        wb.set(photoRef(batchId, question.id, user.uid), { photoDataUrl: preview.dataUrl });
        // Locks this name for this question: nobody can send a second answer under it
        wb.set(nameRef(batchId, question.id, nameKey(trimmed)), { uid: user.uid });
        wb.set(submissionRef(batchId, question.id, user.uid), {
          studentName: trimmed,
          mentorName: mentorTrimmed.slice(0, 60),
          hash: preview.hash,
          source: preview.source,
          left: left.count,
          leftMs: Math.round(left.ms),
          status: 'pending',
          createdAt: serverTimestamp(),
        });
        return wb.commit();
      });
      try {
        sessionStorage.setItem(`ff_sent_${question.id}`, preview.dataUrl);
      } catch {
        /* too big for storage — fine */
      }
      setSentPhoto(preview.dataUrl);
      setPreview(null);
    } catch (err) {
      if (err?.code === 'permission-denied') {
        setErrorMsg(
          `Not sent. Either "${trimmed}" has already sent an answer for this question (only one answer per student), or submissions just closed. If it wasn't you, add your surname and try again.`
        );
      } else {
        setErrorMsg('Upload failed (heavy traffic). Tap Submit again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  // ---------------------------------------------------------------------------
  if (batchNotFound) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center">
        <BrandLogo large />
        <div className="mt-8 max-w-md rounded-2xl bg-[#111520] border border-white/10 p-6">
          <AlertTriangle className="w-10 h-10 text-amber-400 mx-auto mb-3" />
          <h2 className="text-lg font-bold">Class link not found</h2>
          <p className="text-sm text-slate-400 mt-2">
            The link <span className="font-mono text-white">{batchId}</span> doesn't exist or was deleted. Ask your teacher for the
            latest link.
          </p>
        </div>
      </div>
    );
  }

  const startMs = questionStartMs(question);
  const top10 = board?.top10 || question?.top10 || [];
  const showBoard = Boolean(question && (boardVisible || top10.length >= 10));
  const myElapsed = mySub ? elapsedFor(mySub, question) : null;
  const effectiveMode = cameraOnly ? 'camera' : mode;

  return (
    <div className="min-h-screen bg-[#090B10] text-white flex flex-col">
      <header className="border-b border-white/10 bg-[#0D1018]/90 backdrop-blur sticky top-0 z-20">
        <div className="max-w-3xl mx-auto px-4 py-3.5 flex items-center justify-between gap-3">
          <BrandLogo />
          {batch && (
            <span className="text-xs font-bold px-3 py-1 rounded-full bg-white/10 text-slate-200 border border-white/10 truncate max-w-[45%]">
              {batch.name}
            </span>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-4 py-7 space-y-6">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-[#D9F933]/30 bg-[#D9F933]/10 text-[#D9F933] text-[11px] font-bold tracking-widest uppercase">
            <span className={`w-2 h-2 rounded-full ${isOpen ? 'bg-[#D9F933] animate-pulse' : 'bg-slate-400'}`} />
            LIVE · {batch?.name || 'Loading…'}
          </div>
          <h1 className="mt-3 text-3xl sm:text-4xl font-black tracking-tight leading-tight">
            Solve it. Snap it. <span className="text-[#D9F933]">Make the Top 10.</span>
          </h1>
          <p className="mt-2 text-sm text-slate-400">
            The fastest correct answers make the board. Speed matters, but only correct answers count.
          </p>
        </div>

        <ErrorNote>{connError}</ErrorNote>

        {/* 01 QUESTION */}
        <Card>
          <SectionLabel num="01">Question</SectionLabel>
          {!question ? (
            <div className="text-center py-8 text-slate-400">
              <Clock className="w-8 h-8 mx-auto mb-2 text-slate-500" />
              <p className="font-semibold text-white">Waiting for your teacher to start a question…</p>
              <p className="text-xs mt-1">Keep this page open. It updates by itself.</p>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between flex-wrap gap-2">
                <StatusPill open={isOpen} />
                <span className="text-lg sm:text-xl font-black font-mono">
                  {isOpen && startMs ? formatElapsed(Math.max(0, now - startMs)).replace(/\.\ds$/, 's') : `Q${question.number || 1}`}
                </span>
              </div>
              {question.text && (
                <p className="text-lg sm:text-xl font-bold text-white whitespace-pre-wrap">{question.text}</p>
              )}
              {question.questionPhoto && (
                <div className="rounded-xl overflow-hidden border border-white/10 bg-black/40">
                  <img src={question.questionPhoto} alt="Question" className="w-full max-h-[460px] object-contain mx-auto" />
                </div>
              )}
            </>
          )}
        </Card>

        {/* 02 YOUR ANSWER */}
        {question && (
          <Card>
            <SectionLabel num="02">Your answer</SectionLabel>

            {mySub ? (
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-4 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2 text-emerald-300 font-bold text-sm">
                    <CheckCircle2 className="w-5 h-5" />
                    Submitted in {formatElapsed(myElapsed)}
                  </div>
                  <span
                    className={`text-xs font-bold px-2.5 py-0.5 rounded-full uppercase ${
                      mySub.status === 'correct'
                        ? 'bg-[#D9F933] text-[#090B10]'
                        : mySub.status === 'rejected'
                        ? 'bg-rose-500/20 text-rose-300'
                        : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {mySub.status === 'correct' ? 'Correct ✓' : mySub.status === 'rejected' ? 'Not correct' : 'Teacher is checking'}
                  </span>
                </div>
                {sentPhoto || mySub.photoDataUrl ? (
                  <img
                    src={sentPhoto || mySub.photoDataUrl}
                    alt="Your answer"
                    className="w-full max-h-64 object-contain rounded-lg bg-black/40 border border-white/10"
                  />
                ) : (
                  <p className="text-xs text-emerald-200/80">Your photo reached your teacher.</p>
                )}
              </div>
            ) : isOpen ? (
              <div className="space-y-4">
                <div>
                  <label className="block text-[11px] font-bold tracking-widest uppercase text-slate-400 mb-1.5">Your name</label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => onNameChange(e.target.value)}
                    placeholder="Type it now. Shown on the leaderboard"
                    maxLength={60}
                    autoComplete="name"
                    className="w-full rounded-xl bg-[#090B10] border border-white/15 px-4 py-3 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#D9F933]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold tracking-widest uppercase text-slate-400 mb-1.5">Mentor name</label>
                  <input
                    type="text"
                    value={mentor}
                    onChange={(e) => setMentor(e.target.value)}
                    placeholder="Your mentor's name"
                    maxLength={60}
                    className="w-full rounded-xl bg-[#090B10] border border-white/15 px-4 py-3 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#D9F933]"
                  />
                </div>

                {!cameraOnly && (
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#090B10] border border-white/10">
                    {[
                      ['camera', 'Live camera'],
                      ['upload', 'Phone photo'],
                    ].map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setMode(key)}
                        className={`rounded-lg py-2.5 text-xs font-bold transition ${
                          mode === key ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}

                {!preview && (
                  <button
                    type="button"
                    disabled={processing}
                    onClick={() => {
                      if (!requireName()) return;
                      setErrorMsg('');
                      if (effectiveMode === 'camera') {
                        setCameraOpen(true);
                      } else {
                        pickerOpenRef.current = true;
                        fileInputRef.current?.click();
                      }
                    }}
                    className="w-full flex flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-white/15 hover:border-[#D9F933]/60 bg-white/[0.02] py-7 transition disabled:opacity-50"
                  >
                    {effectiveMode === 'camera' ? (
                      <Camera className="w-7 h-7 text-[#D9F933]" />
                    ) : (
                      <Upload className="w-7 h-7 text-[#D9F933]" />
                    )}
                    <span className="text-sm font-bold">
                      {processing ? 'Checking photo…' : effectiveMode === 'camera' ? 'Open camera / webcam' : 'Take photo'}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {effectiveMode === 'camera'
                        ? 'Phone: back camera · Laptop: hold your notebook up to the webcam'
                        : 'Opens your phone camera'}
                    </span>
                  </button>
                )}
                <input ref={fileInputRef} type="file" accept="image/*" capture="environment" onChange={onFile} className="hidden" />

                {cameraOnly && (
                  <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5" /> Your teacher has turned on live camera only for this question.
                  </p>
                )}

                {preview && (
                  <div className="rounded-xl border border-[#D9F933]/40 bg-black/40 p-3 space-y-3">
                    <img src={preview.dataUrl} alt="Preview" className="w-full max-h-72 object-contain rounded-lg" />
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setPreview(null)}
                        className="text-xs font-semibold text-slate-400 hover:text-white px-3 py-1.5"
                      >
                        Retake
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={handleSubmit}
                        className="flex-1 sm:flex-none rounded-full bg-[#D9F933] hover:bg-[#c8e829] disabled:opacity-50 text-[#090B10] font-black text-sm px-6 py-3 transition"
                      >
                        {submitting ? 'Submitting…' : 'Submit solution now'}
                      </button>
                    </div>
                  </div>
                )}

                <ErrorNote>{errorMsg}</ErrorNote>

                <div className="rounded-lg bg-white/[0.03] border border-white/10 px-3 py-2.5 text-[11px] text-slate-400 space-y-1">
                  <p>✍️ Write your name on the page. Only your own handwritten work counts.</p>
                  <p className="flex items-center gap-1.5">
                    <EyeOff className="w-3.5 h-3.5 shrink-0" />
                    Stay on this page until you submit. Your teacher can see if you leave it
                    {leftCount > 0 ? ` (you've left ${leftCount}×).` : '.'}
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-sm text-slate-400">Submissions are closed for this question.</p>
            )}
          </Card>
        )}

        {/* 03 SOLUTION */}
        {solution && (solution.text || solution.photo) && (
          <Card className="border-[#D9F933]/30">
            <SectionLabel num="03">
              <span className="inline-flex items-center gap-1.5 text-[#D9F933]">
                <Sparkles className="w-3.5 h-3.5" /> Solution
              </span>
            </SectionLabel>
            {solution.text && <p className="text-sm text-slate-200 whitespace-pre-wrap">{solution.text}</p>}
            {solution.photo && (
              <img
                src={solution.photo}
                alt="Solution"
                className="w-full max-h-[460px] object-contain rounded-xl bg-black/40 border border-white/10"
              />
            )}
          </Card>
        )}

        {/* 04 LEADERBOARD */}
        {question && (
          <section className="space-y-3">
            <SectionLabel num={solution ? '04' : '03'}>Top 10 fastest correct answers</SectionLabel>
            {showBoard ? (
              <Top10Leaderboard top10={top10} />
            ) : (
              <div className="rounded-2xl bg-[#111520] border border-white/10 p-6 text-center text-sm text-slate-400">
                <Lock className="w-6 h-6 mx-auto mb-2 text-slate-500" />
                The Top 10 will be revealed when it's complete.
                <br />
                Your teacher is checking answers right now.
              </div>
            )}
          </section>
        )}
      </main>

      {cameraOpen && <CameraModal note={errorMsg} onClose={() => setCameraOpen(false)} onCapture={onCameraCapture} />}

      <footer className="border-t border-white/10 py-5 text-center text-xs text-slate-500">
        FASTEST FINGER · Solve it. Snap it. Make the Top 10.
      </footer>
    </div>
  );
}
