import React, { useEffect, useMemo, useState, useCallback } from 'react';
import {
  onSnapshot,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  serverTimestamp,
  writeBatch,
  runTransaction,
  collection,
  deleteField,
  arrayUnion,
  arrayRemove,
  documentId,
  startAt,
  endAt,
} from 'firebase/firestore';
import { onAuthStateChanged, signInWithEmailAndPassword, signInWithPopup, GoogleAuthProvider, signOut } from 'firebase/auth';
import {
  Check,
  X,
  Copy,
  Download,
  Eye,
  Lock,
  LogOut,
  ShieldCheck,
  AlertTriangle,
  Image as ImageIcon,
  EyeOff,
  Camera,
  Upload,
  Copy as CopyIcon,
  ZoomIn,
  Trash2,
  Search,
} from 'lucide-react';
import { db, auth } from './firebase';
import {
  batchRef,
  questionsCol,
  questionRef,
  submissionsCol,
  submissionRef,
  boardRef,
  solutionRef,
  draftRef,
  photoRef,
  nameRef,
  namesCol,
  nameKey,
  cleanupRef,
  KEEP_DAYS,
  questionStartMs,
  submissionMs,
  elapsedFor,
  formatElapsed,
  randomSlug,
  downloadCsv,
  photoSimilarity,
  SAME_PHOTO_THRESHOLD,
} from './lib/utils';
import { fileToDataUrl } from './lib/image';
import { BrandLogo, Card, SectionLabel, StatusPill, ErrorNote, Top10Leaderboard } from './components/ui';

const PAGE = 20;

// Pull the "create index" link out of a Firestore error
function indexLinkFrom(err) {
  const m = String(err?.message || '').match(/https:\/\/console\.firebase\.google\.com\S+/);
  return m ? m[0] : '';
}

// Remember photo fingerprints per question (so copy-detection survives a page refresh)
function loadHashes(qid) {
  try {
    return JSON.parse(localStorage.getItem(`ff_hashes_${qid}`) || '{}');
  } catch {
    return {};
  }
}
function saveHashes(qid, map) {
  try {
    localStorage.setItem(`ff_hashes_${qid}`, JSON.stringify(map));
  } catch {
    /* storage full — fine */
  }
}

// Answer photos are fetched one by one, only when shown, and kept for this session
const photoCache = new Map();
function useAnswerPhoto(batchId, qid, sub) {
  const key = sub ? `${batchId}/${qid}/${sub.id}` : '';
  const [url, setUrl] = useState(() => sub?.photoDataUrl || photoCache.get(key) || null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (!sub) return;
    if (sub.photoDataUrl) return setUrl(sub.photoDataUrl);
    if (photoCache.has(key)) return setUrl(photoCache.get(key));
    let cancelled = false;
    setUrl(null);
    setMissing(false);
    getDoc(photoRef(batchId, qid, sub.id))
      .then((d) => {
        if (cancelled) return;
        if (d.exists()) {
          photoCache.set(key, d.data().photoDataUrl);
          setUrl(d.data().photoDataUrl);
        } else setMissing(true);
      })
      .catch(() => !cancelled && setMissing(true));
    return () => {
      cancelled = true;
    };
  }, [key, sub?.photoDataUrl]); // eslint-disable-line react-hooks/exhaustive-deps
  return { url, missing };
}

function AnswerPhoto({ batchId, qid, sub, className, onClick }) {
  const { url, missing } = useAnswerPhoto(batchId, qid, sub);
  if (url) return <img src={url} alt={sub.studentName} onClick={onClick} className={className} />;
  return (
    <div className="w-full h-full min-h-[8rem] flex items-center justify-center text-[11px] text-slate-500">
      {missing ? 'Photo deleted' : 'Loading photo…'}
    </div>
  );
}

function SubFlags({ sub, dupes }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {sub.source && (
        <span
          className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${
            sub.source === 'upload' ? 'bg-sky-500/15 text-sky-300' : 'bg-white/10 text-slate-300'
          }`}
        >
          {sub.source === 'upload' ? <Upload className="w-3 h-3" /> : <Camera className="w-3 h-3" />}
          {sub.source === 'upload' ? 'Phone photo' : 'Live camera'}
        </span>
      )}
      {typeof sub.left === 'number' && sub.left > 0 && (
        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300">
          <EyeOff className="w-3 h-3" />
          Left page {sub.left}× ({formatElapsed(sub.leftMs || 0).replace(/\.\ds$/, 's')})
        </span>
      )}
      {dupes?.length > 0 && (
        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-500/25 text-rose-200">
          <CopyIcon className="w-3 h-3" />
          Same photo as {dupes.slice(0, 2).join(', ')}
          {dupes.length > 2 ? ` +${dupes.length - 2}` : ''}
        </span>
      )}
    </div>
  );
}

export default function TeacherPortal() {
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);
  const [notTeacher, setNotTeacher] = useState(false);

  const [batches, setBatches] = useState(null);
  const [selectedBatchId, setSelectedBatchId] = useState(() => localStorage.getItem('ff_teacher_batch') || '');
  const [newBatchName, setNewBatchName] = useState('');
  const [copied, setCopied] = useState(false);

  const [questions, setQuestions] = useState([]);
  const [board, setBoard] = useState(null);

  // New-question form + defaults
  const [newQText, setNewQText] = useState('');
  const [newQPhoto, setNewQPhoto] = useState(null);
  const [defaults, setDefaults] = useState(() => {
    try {
      return { top10Mode: 'closed', checkPhotos: false, cameraOnly: false, ...JSON.parse(localStorage.getItem('ff_defaults') || '{}') };
    } catch {
      return { top10Mode: 'closed', checkPhotos: false, cameraOnly: false };
    }
  });

  // Solution draft
  const [solText, setSolText] = useState('');
  const [solPhoto, setSolPhoto] = useState(null);
  const [solSaved, setSolSaved] = useState('');

  // Review queue (live) + all answers (paged)
  const [queue, setQueue] = useState([]);
  const [queueError, setQueueError] = useState(null);
  const [allSubs, setAllSubs] = useState([]);
  const [allCursor, setAllCursor] = useState(null);
  const [allHasMore, setAllHasMore] = useState(false);
  const [allLoading, setAllLoading] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [reviewing, setReviewing] = useState(null);
  const [zoom, setZoom] = useState(false);
  const [grading, setGrading] = useState(false);
  const [hashes, setHashes] = useState({});

  const [cleanupList, setCleanupList] = useState([]);
  // Find a student
  const [search, setSearch] = useState('');
  const [searchScope, setSearchScope] = useState('all');
  const [searchResults, setSearchResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [busyMsg, setBusyMsg] = useState('');
  const [actionError, setActionError] = useState('');
  const [now, setNow] = useState(Date.now());

  // Teacher signs in with Google (or email/password). Firebase rules decide who is really the teacher.
  const isPasswordUser = Boolean(user && !user.isAnonymous && user.email);

  useEffect(
    () =>
      onAuthStateChanged(auth, (u) => {
        setUser(u);
        setNotTeacher(false);
        setAuthReady(true);
      }),
    []
  );

  useEffect(() => {
    localStorage.setItem('ff_defaults', JSON.stringify(defaults));
  }, [defaults]);

  useEffect(() => {
    if (selectedBatchId) localStorage.setItem('ff_teacher_batch', selectedBatchId);
  }, [selectedBatchId]);

  // --- Batches ---
  useEffect(() => {
    if (!isPasswordUser) return;
    return onSnapshot(
      collection(db, 'batches'),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        list.sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { numeric: true }));
        setBatches(list);
        setSelectedBatchId((prev) => (prev && list.some((x) => x.id === prev) ? prev : list[0]?.id || ''));
      },
      (err) => {
        if (err?.code === 'permission-denied') setNotTeacher(true);
      }
    );
  }, [isPasswordUser]);

  // --- Questions whose answers are waiting to be deleted ---
  useEffect(() => {
    if (!isPasswordUser) return;
    return onSnapshot(
      cleanupRef(),
      (snap) => setCleanupList(snap.exists() ? snap.data().pending || [] : []),
      () => setCleanupList([])
    );
  }, [isPasswordUser]);

  const currentBatch = useMemo(() => (batches || []).find((b) => b.id === selectedBatchId) || null, [batches, selectedBatchId]);
  const activeQId = currentBatch?.activeQuestionId || '';

  // --- Questions in this batch (sorted on the device so old questions still show) ---
  useEffect(() => {
    setQuestions([]);
    if (!isPasswordUser || !selectedBatchId) return;
    return onSnapshot(questionsCol(selectedBatchId), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) }));
      list.sort((a, b) => (questionStartMs(b) || 0) - (questionStartMs(a) || 0));
      setQuestions(list);
    });
  }, [isPasswordUser, selectedBatchId]);

  const activeQuestion = useMemo(() => questions.find((q) => q.id === activeQId) || null, [questions, activeQId]);

  // --- Board for the active question ---
  useEffect(() => {
    setBoard(null);
    if (!isPasswordUser || !selectedBatchId || !activeQId) return;
    return onSnapshot(boardRef(selectedBatchId, activeQId), (snap) => setBoard(snap.exists() ? snap.data() : null));
  }, [isPasswordUser, selectedBatchId, activeQId]);

  const top10 = board?.top10 || activeQuestion?.top10 || [];

  // --- Solution draft for the active question ---
  useEffect(() => {
    setSolText('');
    setSolPhoto(null);
    setSolSaved('');
    if (!isPasswordUser || !selectedBatchId || !activeQId) return;
    let cancelled = false;
    (async () => {
      try {
        const d = await getDoc(draftRef(selectedBatchId, activeQId));
        if (cancelled) return;
        if (d.exists()) {
          setSolText(d.data().text || '');
          setSolPhoto(d.data().photo || null);
        } else {
          // Older questions kept the solution on the question doc
          const q = questions.find((x) => x.id === activeQId);
          setSolText(q?.solutionText || '');
          setSolPhoto(q?.solutionPhoto || null);
        }
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPasswordUser, selectedBatchId, activeQId]);

  // --- Live review queue: the 20 earliest answers still waiting ---
  useEffect(() => {
    setQueue([]);
    setQueueError(null);
    setReviewing(null);
    setAllSubs([]);
    setAllCursor(null);
    setAllHasMore(false);
    setShowAll(false);
    setHashes(activeQId ? loadHashes(activeQId) : {});
    if (!isPasswordUser || !selectedBatchId || !activeQId) return;
    const qy = query(
      submissionsCol(selectedBatchId, activeQId),
      where('status', '==', 'pending'),
      orderBy('createdAt', 'asc'),
      limit(PAGE)
    );
    return onSnapshot(
      qy,
      (snap) => {
        setQueueError(null);
        setQueue(snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) })));
      },
      (err) => setQueueError(err)
    );
  }, [isPasswordUser, selectedBatchId, activeQId]);

  // Record fingerprints of every answer we've seen
  useEffect(() => {
    if (!activeQId) return;
    const seen = [...queue, ...allSubs].filter((s) => s.hash);
    if (!seen.length) return;
    setHashes((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const s of seen) {
        if (!next[s.id]) {
          next[s.id] = { n: s.studentName, h: s.hash };
          changed = true;
        }
      }
      if (!changed) return prev;
      saveHashes(activeQId, next);
      return next;
    });
  }, [queue, allSubs, activeQId]);

  const dupesFor = useCallback(
    (sub) => {
      if (!sub?.hash) return [];
      const out = [];
      for (const [id, v] of Object.entries(hashes)) {
        if (id !== sub.id && photoSimilarity(sub.hash, v.h) >= SAME_PHOTO_THRESHOLD) out.push(v.n);
      }
      return out;
    },
    [hashes]
  );

  // Timer
  useEffect(() => {
    if (activeQuestion?.status !== 'open') return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [activeQuestion?.status]);

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------
  const run = async (fn) => {
    setActionError('');
    try {
      await fn();
    } catch (err) {
      console.error(err);
      setActionError(
        err?.code === 'permission-denied'
          ? 'Firebase refused this change. Check that firestore.rules has your teacher email and is published.'
          : `Something went wrong: ${err?.message || err}`
      );
    }
  };

  const handleGoogle = async () => {
    setLoggingIn(true);
    setLoginError('');
    try {
      await signInWithPopup(auth, new GoogleAuthProvider());
    } catch (err) {
      if (err?.code !== 'auth/popup-closed-by-user') setLoginError('Google sign-in did not complete. Try again.');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoggingIn(true);
    setLoginError('');
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch {
      setLoginError('Wrong email or password.');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleCreateBatch = () =>
    run(async () => {
      const name = newBatchName.trim();
      if (!name) return;
      const id = randomSlug(7);
      await setDoc(batchRef(id), { name, activeQuestionId: null, createdAt: serverTimestamp() });
      setNewBatchName('');
      setSelectedBatchId(id);
    });

  const handleStartNewQuestion = () =>
    run(async () => {
      if (!selectedBatchId) return;
      const qId = `q_${Date.now()}`;
      const nextNumber = (questions.reduce((m, q) => Math.max(m, q.number || 0), 0) || 0) + 1;
      await setDoc(questionRef(selectedBatchId, qId), {
        number: nextNumber,
        text: newQText.trim() || `Question ${nextNumber}`,
        questionPhoto: newQPhoto || null,
        status: 'open',
        startedAt: serverTimestamp(),
        top10Mode: defaults.top10Mode,
        checkPhotos: defaults.checkPhotos,
        cameraOnly: defaults.cameraOnly,
        solutionPublished: false,
      });
      await setDoc(boardRef(selectedBatchId, qId), { top10: [], updatedAt: serverTimestamp() });
      await updateDoc(batchRef(selectedBatchId), { activeQuestionId: qId });
      await setDoc(cleanupRef(), { pending: arrayUnion({ b: selectedBatchId, q: qId, t: Date.now() }) }, { merge: true });
      setNewQText('');
      setNewQPhoto(null);
    });

  // Copy the draft to the public solution doc
  const publishSolution = async (text, photo) => {
    await setDoc(solutionRef(selectedBatchId, activeQuestion.id), { text: text || '', photo: photo || null });
    await updateDoc(questionRef(selectedBatchId, activeQuestion.id), {
      solutionPublished: true,
      // Older versions stored the solution on the question doc where students could read it early
      solutionText: deleteField(),
      solutionPhoto: deleteField(),
    });
  };

  const saveDraft = async () => {
    await setDoc(draftRef(selectedBatchId, activeQuestion.id), { text: solText, photo: solPhoto || null });
  };

  const toggleQuestionStatus = () =>
    run(async () => {
      if (!activeQuestion) return;
      const closing = activeQuestion.status === 'open';
      await updateDoc(questionRef(selectedBatchId, activeQuestion.id), { status: closing ? 'closed' : 'open' });
      if (closing && !activeQuestion.solutionPublished && (solText.trim() || solPhoto)) {
        await saveDraft();
        await publishSolution(solText, solPhoto);
      }
    });

  const updateSetting = (field, value) => {
    setDefaults((d) => ({ ...d, [field]: value }));
    if (activeQuestion) run(() => updateDoc(questionRef(selectedBatchId, activeQuestion.id), { [field]: value }));
  };

  const handleSelectQuestion = (qId) =>
    run(async () => {
      if (qId === activeQId) return;
      await updateDoc(batchRef(selectedBatchId), { activeQuestionId: qId });
    });

  const handleSaveSolution = (publishNow) =>
    run(async () => {
      if (!activeQuestion) return;
      await saveDraft();
      if (publishNow) await publishSolution(solText, solPhoto);
      setSolSaved(publishNow ? 'Published.' : 'Draft saved. Students cannot see it yet.');
      setTimeout(() => setSolSaved(''), 3000);
    });

  const handleUnpublish = () =>
    run(async () => {
      await deleteDoc(solutionRef(selectedBatchId, activeQuestion.id));
      await updateDoc(questionRef(selectedBatchId, activeQuestion.id), { solutionPublished: false });
    });

  // Find a student's answer by name (start of the name is enough; capitals, spaces and dots don't matter).
  // Uses the one-answer-per-name list, so each search costs only a few reads.
  const runSearch = () =>
    run(async () => {
      const key = nameKey(search);
      if (!key) {
        setSearchResults(null);
        return;
      }
      setSearching(true);
      try {
        // Which (batch, question) pairs to look in
        let targets = [];
        if (searchScope === 'this') {
          if (activeQuestion) targets = [{ b: selectedBatchId, bName: currentBatch?.name, q: activeQuestion }];
        } else if (searchScope === 'batch') {
          targets = questions.map((q) => ({ b: selectedBatchId, bName: currentBatch?.name, q }));
        } else {
          for (const bt of batches || []) {
            const qs = bt.id === selectedBatchId ? questions : (await getDocs(questionsCol(bt.id))).docs.map((d) => ({ id: d.id, ...d.data() }));
            qs.forEach((q) => targets.push({ b: bt.id, bName: bt.name, q }));
          }
        }
        const out = [];
        await Promise.all(
          targets.map(async ({ b, bName, q }) => {
            const snap = await getDocs(query(namesCol(b, q.id), orderBy(documentId()), startAt(key), endAt(key + '\uf8ff'), limit(10)));
            const subs = await Promise.all(snap.docs.map((d) => getDoc(submissionRef(b, q.id, d.data().uid))));
            subs.forEach((sd) => sd.exists() && out.push({ id: sd.id, ...sd.data(), _q: q, _b: b, _bName: bName }));
          })
        );
        // newest first
        out.sort((x, y) => (submissionMs(y) || 0) - (submissionMs(x) || 0));
        setSearchResults(out.slice(0, 60));
      } finally {
        setSearching(false);
      }
    });

  // Remove one answer so that student can send again (e.g. they sent the wrong photo)
  const allowRetry = (sub) =>
    run(async () => {
      if (!activeQuestion) return;
      if (!window.confirm(`Delete ${sub.studentName}'s answer so they can send it again?`)) return;
      const b = selectedBatchId;
      const qid = activeQuestion.id;
      const bSnap = await getDoc(boardRef(b, qid));
      const wb = writeBatch(db);
      wb.delete(submissionRef(b, qid, sub.id));
      wb.delete(photoRef(b, qid, sub.id));
      const k = nameKey(sub.studentName);
      if (k) wb.delete(nameRef(b, qid, k));
      const top = bSnap.exists() ? bSnap.data().top10 || [] : [];
      if (top.some((e) => e.id === sub.id)) {
        wb.set(boardRef(b, qid), { top10: top.filter((e) => e.id !== sub.id), updatedAt: serverTimestamp() });
      }
      await wb.commit();
      setAllSubs((prev) => prev.filter((x) => x.id !== sub.id));
      setSearchResults((prev) => prev && prev.filter((x) => !(x.id === sub.id && x._q?.id === qid && x._b === b)));
      if (reviewing?.id === sub.id) setReviewing(null);
    });

  // Grade one answer. Runs as a transaction so fast clicks never overwrite each other.
  const gradeSubmission = async (sub, verdict) => {
    if (!activeQuestion || grading) return;
    setGrading(true);
    setActionError('');
    const b = selectedBatchId;
    const qid = activeQuestion.id;
    let closedNow = false;
    try {
      await runTransaction(db, async (tx) => {
        const qSnap = await tx.get(questionRef(b, qid));
        const bSnap = await tx.get(boardRef(b, qid));
        const sSnap = await tx.get(submissionRef(b, qid, sub.id));
        if (!qSnap.exists() || !sSnap.exists()) throw new Error('This answer no longer exists.');
        const q = qSnap.data();
        const s = { id: sSnap.id, ...sSnap.data() };
        const elapsedMs = elapsedFor(s, q);
        const atMs = submissionMs(s) ?? Date.now();

        const before = bSnap.exists() ? bSnap.data().top10 || [] : q.top10 || [];
        let next = before.filter((e) => e.id !== s.id);
        if (verdict === 'correct') {
          next.push({ id: s.id, studentName: s.studentName, mentorName: s.mentorName || '', elapsedMs, at: atMs, hash: s.hash || null });
          next.sort((x, y) => (x.at ?? x.submittedAtMs ?? 0) - (y.at ?? y.submittedAtMs ?? 0));
          next = next.slice(0, 10);
        }

        tx.update(submissionRef(b, qid, s.id), { status: verdict, elapsedMs });

        // Only touch the board if it actually changed (each change = one read per watching student)
        const changed = JSON.stringify(before.map((e) => e.id)) !== JSON.stringify(next.map((e) => e.id)) || !bSnap.exists();
        if (changed) tx.set(boardRef(b, qid), { top10: next, updatedAt: serverTimestamp() });

        if (next.length >= 10 && q.status === 'open') {
          tx.update(questionRef(b, qid), { status: 'closed' });
          closedNow = !q.solutionPublished;
        }
      });

      // Reflect immediately in the "all answers" list
      setAllSubs((prev) => prev.map((x) => (x.id === sub.id ? { ...x, status: verdict } : x)));
      setSearchResults((prev) => prev && prev.map((x) => (x.id === sub.id && x._q?.id === qid && x._b === b ? { ...x, status: verdict } : x)));

      if (closedNow && (solText.trim() || solPhoto)) {
        await saveDraft();
        await publishSolution(solText, solPhoto);
      }

      // Move the review window to the next waiting answer
      if (reviewing?.id === sub.id) {
        const nextPending = queue.find((s) => s.id !== sub.id && s.status === 'pending');
        setReviewing(nextPending || null);
        setZoom(false);
      }
    } catch (err) {
      console.error(err);
      setActionError(
        err?.code === 'permission-denied'
          ? 'Firebase refused the grade. Check your teacher email in firestore.rules.'
          : `Could not save the grade: ${err?.message || err}`
      );
    } finally {
      setGrading(false);
    }
  };

  // Keyboard shortcuts in the review window: C = correct, R = reject, Esc = close
  useEffect(() => {
    if (!reviewing) return;
    const onKey = (e) => {
      if (e.target?.tagName === 'INPUT' || e.target?.tagName === 'TEXTAREA') return;
      if (e.key === 'Escape') setReviewing(null);
      if (reviewing._q && (reviewing._q.id !== activeQuestion?.id || (reviewing._b || selectedBatchId) !== selectedBatchId)) return;
      if (e.key === 'c' || e.key === 'C') gradeSubmission(reviewing, 'correct');
      if (e.key === 'r' || e.key === 'R') gradeSubmission(reviewing, 'rejected');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const loadAll = async (reset = false) => {
    if (allLoading || !activeQId) return;
    setAllLoading(true);
    try {
      const parts = [submissionsCol(selectedBatchId, activeQId), orderBy('createdAt', 'asc')];
      if (!reset && allCursor) parts.push(startAfter(allCursor));
      parts.push(limit(PAGE));
      const snap = await getDocs(query(...parts));
      const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      setAllSubs((prev) => {
        const base = reset ? [] : prev;
        const seen = new Set(base.map((x) => x.id));
        return [...base, ...rows.filter((x) => !seen.has(x.id))];
      });
      setAllCursor(snap.docs[snap.docs.length - 1] || (reset ? null : allCursor));
      setAllHasMore(snap.docs.length === PAGE);
      setShowAll(true);
    } catch (err) {
      setActionError(`Could not load answers: ${err?.message || err}`);
    } finally {
      setAllLoading(false);
    }
  };

  const exportTop10Csv = () => {
    if (!top10.length) return;
    downloadCsv(`${currentBatch?.name || 'batch'}_Q${activeQuestion?.number || ''}_Top10.csv`, [
      ['Rank', 'Student name', 'Mentor', 'Time'],
      ...top10.map((e, i) => [i + 1, e.studentName, e.mentorName || '', formatElapsed(e.elapsedMs)]),
    ]);
  };

  // Deletes every answer (and its photo) of one question, 100 at a time.
  // Photos are deleted by id, so they never have to be downloaded first.
  const deleteAnswers = async (batchId, qid, onProgress) => {
    let n = 0;
    for (;;) {
      const page = await getDocs(query(submissionsCol(batchId, qid), limit(100)));
      if (page.empty) break;
      const wb = writeBatch(db);
      page.docs.forEach((d) => {
        wb.delete(d.ref);
        wb.delete(photoRef(batchId, qid, d.id));
        const k = nameKey(d.data().studentName);
        if (k) wb.delete(nameRef(batchId, qid, k));
      });
      await wb.commit();
      n += page.size;
      onProgress?.(n);
    }
    try {
      localStorage.removeItem(`ff_hashes_${qid}`);
    } catch {
      /* ignore */
    }
    return n;
  };

  const cutoffMs = Date.now() - KEEP_DAYS * 24 * 3600 * 1000;
  const staleList = cleanupList.filter((e) => (e.t || 0) < cutoffMs);

  // Delete answers + photos of every question older than 3 days, in all batches.
  // Questions, Top 10s and solutions stay.
  const handleDeleteOld = () =>
    run(async () => {
      if (!staleList.length) return;
      if (!window.confirm(`Delete all student answers and photos older than ${KEEP_DAYS} days (${staleList.length} question${staleList.length > 1 ? 's' : ''}, all batches)? Top 10s are kept. This cannot be undone.`)) return;
      let total = 0;
      setBusyMsg('Deleting old answers…');
      try {
        for (const e of staleList) {
          total += await deleteAnswers(e.b, e.q, (k) => setBusyMsg(`Deleting old answers… ${total + k} removed`));
          try {
            await updateDoc(questionRef(e.b, e.q), { answersDeleted: true });
          } catch {
            /* question already gone */
          }
          await updateDoc(cleanupRef(), { pending: arrayRemove(e) });
        }
        setBusyMsg(`Done — ${total} old answers deleted.`);
        setTimeout(() => setBusyMsg(''), 4000);
      } catch (err) {
        setBusyMsg('');
        throw err;
      }
    });

  // Delete in small pages so the browser never has to hold 1,500 photos at once
  const clearBatchData = async (batchId) => {
    const qSnap = await getDocs(questionsCol(batchId));
    let n = 0;
    for (const qDoc of qSnap.docs) {
      n += await deleteAnswers(batchId, qDoc.id, (k) => setBusyMsg(`Deleting… ${n + k} answers removed`));
      const wb = writeBatch(db);
      wb.delete(boardRef(batchId, qDoc.id));
      wb.delete(solutionRef(batchId, qDoc.id));
      wb.delete(draftRef(batchId, qDoc.id));
      wb.delete(qDoc.ref);
      await wb.commit();
    }
    const left = cleanupList.filter((e) => e.b === batchId);
    if (left.length) await updateDoc(cleanupRef(), { pending: arrayRemove(...left) });
  };

  const handleClearBatchData = () =>
    run(async () => {
      if (!selectedBatchId) return;
      if (!window.confirm(`Clear EVERY question and answer in "${currentBatch?.name}"? The link keeps working. This cannot be undone.`)) return;
      setBusyMsg('Deleting…');
      try {
        await clearBatchData(selectedBatchId);
        await updateDoc(batchRef(selectedBatchId), { activeQuestionId: null });
      } finally {
        setBusyMsg('');
      }
    });

  const handleDeleteBatch = () =>
    run(async () => {
      if (!selectedBatchId) return;
      if (!window.confirm(`DELETE "${currentBatch?.name}" completely? Its link will stop working. This cannot be undone.`)) return;
      setBusyMsg('Deleting…');
      try {
        const id = selectedBatchId;
        await clearBatchData(id);
        await deleteDoc(batchRef(id));
      } finally {
        setBusyMsg('');
      }
    });

  // ---------------------------------------------------------------------------
  // Screens
  // ---------------------------------------------------------------------------
  if (!authReady) {
    return <div className="min-h-screen flex items-center justify-center text-slate-400 text-sm">Loading teacher portal…</div>;
  }

  if (!isPasswordUser) {
    return (
      <div className="min-h-screen bg-[#090B10] text-white flex flex-col items-center justify-center p-4">
        <div className="mb-8">
          <BrandLogo large />
        </div>
        <form onSubmit={(e) => e.preventDefault()} className="w-full max-w-md rounded-2xl bg-[#111520] border border-white/10 p-6 sm:p-8 space-y-5 shadow-2xl">
          <div className="flex items-center gap-2 text-[#D9F933] text-xs font-bold tracking-widest uppercase">
            <Lock className="w-4 h-4" /> Teacher sign in
          </div>
          <h1 className="text-2xl font-black">Run the race. Find the first 10.</h1>
          <button
            type="button"
            onClick={handleGoogle}
            disabled={loggingIn}
            className="w-full flex items-center justify-center gap-2 rounded-full bg-white text-[#090B10] font-black text-sm py-3 disabled:opacity-50"
          >
            <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.3 0-9.7-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
            {loggingIn ? 'Signing in…' : 'Sign in with Google'}
          </button>
          <ErrorNote>{loginError}</ErrorNote>
          <p className="text-[11px] text-slate-500 text-center">Only the teacher's Google account can open the dashboard.</p>
        </form>
      </div>
    );
  }

  if (notTeacher) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center">
        <BrandLogo large />
        <div className="mt-8 max-w-md rounded-2xl bg-[#111520] border border-white/10 p-6 space-y-3">
          <AlertTriangle className="w-10 h-10 text-amber-400 mx-auto" />
          <h2 className="text-lg font-bold">This account isn't a teacher</h2>
          <p className="text-sm text-slate-400">
            Signed in as <span className="text-white">{user.email}</span>. Only the email(s) listed in <code>firestore.rules</code> can
            open the dashboard.
          </p>
          <button onClick={() => signOut(auth)} className="rounded-full bg-white/10 px-5 py-2 text-sm font-bold">
            Sign out
          </button>
        </div>
      </div>
    );
  }

  const studentLink = selectedBatchId ? `${window.location.origin}${import.meta.env.BASE_URL}?b=${selectedBatchId}` : '';
  const startMs = questionStartMs(activeQuestion);
  const indexLink = indexLinkFrom(queueError);
  const qOpen = activeQuestion?.status === 'open';

  return (
    <div className="min-h-screen bg-[#090B10] text-white">
      <header className="border-b border-white/10 bg-[#0D1018]/90 backdrop-blur sticky top-0 z-30">
        <div className="max-w-4xl mx-auto px-4 py-3.5 flex items-center justify-between gap-2">
          <BrandLogo />
          <div className="flex items-center gap-2">
            {currentBatch && (
              <span className="hidden sm:inline text-xs font-bold px-3 py-1 rounded-full bg-white/10 border border-white/10">
                {currentBatch.name}
              </span>
            )}
            <span className="text-xs font-bold px-3 py-1 rounded-full bg-blue-600 text-white">Teacher</span>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-8 space-y-6">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-[#D9F933]/30 bg-[#D9F933]/10 text-[#D9F933] text-[11px] font-bold tracking-widest uppercase">
            • Teacher · {currentBatch?.name || 'Select batch'}
          </div>
          <h1 className="mt-3 text-3xl sm:text-4xl font-black tracking-tight">
            Run the race. <span className="text-slate-400">Find the first 10.</span>
          </h1>
        </div>

        <ErrorNote>{actionError}</ErrorNote>
        {busyMsg && (
          <p className="text-xs font-semibold text-amber-200 bg-amber-500/10 border border-amber-500/25 rounded-lg px-3 py-2">{busyMsg}</p>
        )}

        {staleList.length > 0 && !busyMsg && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-semibold text-amber-200">
              🧹 {staleList.length} question{staleList.length > 1 ? 's have' : ' has'} answers older than {KEEP_DAYS} days. Delete them to keep
              free storage from filling up.
            </span>
            <button type="button" onClick={handleDeleteOld} className="rounded-full bg-amber-400 text-[#090B10] px-4 py-2 text-xs font-black">
              Delete old answers
            </button>
          </div>
        )}

        {/* 01 BATCH & LINK */}
        <Card>
          <SectionLabel num="01">Batch & link</SectionLabel>
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Choose a batch</label>
            <select
              value={selectedBatchId}
              onChange={(e) => setSelectedBatchId(e.target.value)}
              className="w-full rounded-xl bg-[#090B10] border border-[#D9F933]/50 px-4 py-3 text-sm font-semibold text-white focus:outline-none"
            >
              {batches === null && <option>Loading…</option>}
              {batches?.length === 0 && <option value="">No batches yet — create one below</option>}
              {(batches || []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
            <div>
              <label className="block text-[11px] font-bold tracking-widest uppercase text-slate-400 mb-1.5">Create a new batch link</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newBatchName}
                  onChange={(e) => setNewBatchName(e.target.value)}
                  placeholder="Batch name, e.g. 8MP01_26-27"
                  className="flex-1 min-w-0 rounded-xl bg-[#090B10] border border-white/15 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#D9F933]"
                />
                <button type="button" onClick={handleCreateBatch} className="rounded-full bg-blue-600 hover:bg-blue-500 px-4 py-2.5 text-xs font-bold">
                  Create link
                </button>
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-bold tracking-widest uppercase text-slate-400 mb-1.5">Student link — share it in class</label>
              <div className="flex gap-2">
                <input
                  readOnly
                  value={studentLink}
                  className="flex-1 min-w-0 rounded-xl bg-[#090B10] border border-white/15 px-3.5 py-2.5 text-xs font-mono text-slate-300"
                />
                <button
                  type="button"
                  disabled={!studentLink}
                  onClick={() => {
                    navigator.clipboard?.writeText(studentLink);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  }}
                  className="rounded-full bg-blue-600 hover:bg-blue-500 px-4 py-2.5 text-xs font-bold flex items-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {copied ? 'Copied!' : 'Copy'}
                </button>
              </div>
            </div>
          </div>
        </Card>

        {/* FIND A STUDENT */}
        {currentBatch && (
          <Card>
            <SectionLabel num="🔍">Find a student</SectionLabel>
            <div className="space-y-3">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  runSearch();
                }}
                className="flex flex-wrap gap-2"
              >
                <div className="flex-1 min-w-[12rem] relative">
                  <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      if (!e.target.value.trim()) setSearchResults(null);
                    }}
                    placeholder="Find a student by name, e.g. Riya"
                    className="w-full rounded-xl bg-[#111520] border border-white/15 pl-9 pr-3 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#D9F933]"
                  />
                </div>
                <select
                  value={searchScope}
                  onChange={(e) => setSearchScope(e.target.value)}
                  className="rounded-xl bg-[#111520] border border-white/15 px-3 py-2.5 text-xs text-white"
                >
                  <option value="all">All batches</option>
                  <option value="batch">All questions in {currentBatch?.name}</option>
                  {activeQuestion && <option value="this">Question showing now in {currentBatch?.name}</option>}
                </select>
                <button type="submit" disabled={searching} className="rounded-full bg-blue-600 hover:bg-blue-500 disabled:opacity-50 px-5 py-2.5 text-xs font-bold">
                  {searching ? 'Searching…' : 'Search'}
                </button>
              </form>
              {searchResults && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-xs text-slate-400">
                      {searchResults.length === 0
                        ? `No answer found for "${search.trim()}". Try just the first name.`
                        : `${searchResults.length} answer${searchResults.length > 1 ? 's' : ''} found for "${search.trim()}"`}
                    </p>
                    <button type="button" onClick={() => { setSearch(''); setSearchResults(null); }} className="text-xs text-slate-400 hover:text-white">
                      Clear
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {searchResults.map((sub) => {
                      const isActive = sub._b === selectedBatchId && sub._q?.id === activeQuestion?.id;
                      return (
                        <SubCard
                          key={`${sub._b}/${sub._q?.id}/${sub.id}`}
                          batchId={sub._b}
                          sub={sub}
                          question={sub._q}
                          questionLabel={`${sub._bName || ''} · Q${sub._q?.number || ''} · ${sub._q?.text || ''}`}
                          readOnly={!isActive}
                          dupes={isActive ? dupesFor(sub) : []}
                          onOpen={() => {
                            setZoom(false);
                            setReviewing(sub);
                          }}
                          onGrade={gradeSubmission}
                          onRetry={allowRetry}
                          disabled={grading}
                        />
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </Card>
        )}

        {/* 02 QUESTION */}
        {activeQuestion && (
          <Card>
            <SectionLabel num="02">Question on students' screens</SectionLabel>
            <div className="flex items-center justify-between flex-wrap gap-2">
              <StatusPill open={qOpen} />
              <span className="text-lg font-black font-mono">
                {qOpen && startMs ? formatElapsed(Math.max(0, now - startMs)).replace(/\.\ds$/, 's') : `Q${activeQuestion.number || 1}`}
              </span>
            </div>
            <h2 className="text-xl font-black whitespace-pre-wrap">{activeQuestion.text}</h2>
            {activeQuestion.questionPhoto && (
              <img src={activeQuestion.questionPhoto} alt="Question" className="max-h-60 rounded-xl border border-white/10 bg-black/40" />
            )}
          </Card>
        )}

        {/* 03 CONTROLS */}
        {currentBatch && (
          <Card>
            <SectionLabel num="03">Controls</SectionLabel>
            <div>
              <h3 className="text-lg font-bold">New question</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Starts the clock for a new question. Earlier questions keep their own answers and Top 10.
              </p>
            </div>
            <textarea
              rows={3}
              value={newQText}
              onChange={(e) => setNewQText(e.target.value)}
              placeholder="Type the question (optional — you can also just say it in class or attach a photo)"
              className="w-full rounded-xl bg-[#090B10] border border-white/15 px-4 py-3 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#D9F933]"
            />
            <div className="flex flex-wrap items-center gap-3">
              <label className="cursor-pointer inline-flex items-center gap-2 rounded-full bg-white/10 hover:bg-white/15 px-4 py-2 text-xs font-bold">
                <ImageIcon className="w-4 h-4" />
                {newQPhoto ? 'Change question photo' : 'Attach question photo'}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) run(async () => setNewQPhoto(await fileToDataUrl(f)));
                  }}
                />
              </label>
              {newQPhoto && (
                <button type="button" onClick={() => setNewQPhoto(null)} className="text-xs text-rose-400 font-semibold">
                  Remove photo
                </button>
              )}
            </div>
            {newQPhoto && <img src={newQPhoto} alt="New question" className="max-h-40 rounded-xl border border-white/10" />}

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={handleStartNewQuestion}
                className="rounded-full bg-[#D9F933] hover:bg-[#c8e829] text-[#090B10] font-black text-sm px-6 py-2.5"
              >
                Start new question
              </button>
              {activeQuestion && (
                <button
                  type="button"
                  onClick={toggleQuestionStatus}
                  className="rounded-full bg-white/10 hover:bg-white/15 font-bold text-sm px-5 py-2.5"
                >
                  {qOpen ? 'Close submissions' : 'Reopen submissions'}
                </button>
              )}
            </div>

            <div className="pt-3 border-t border-white/10 space-y-3">
              <p className="text-[11px] text-slate-500">
                {activeQuestion ? 'These settings apply to the question showing now and to new questions.' : 'Settings for new questions.'}
              </p>
              <div>
                <label className="block text-[11px] font-bold tracking-widest uppercase text-slate-400 mb-1.5">Students see the Top 10</label>
                <select
                  value={activeQuestion ? activeQuestion.top10Mode || 'closed' : defaults.top10Mode}
                  onChange={(e) => updateSetting('top10Mode', e.target.value)}
                  className="w-full rounded-xl bg-[#090B10] border border-white/15 px-4 py-2.5 text-sm text-white"
                >
                  <option value="closed">All at once when it's complete or you close submissions (uses the least data)</option>
                  <option value="live">Live as you approve answers</option>
                </select>
              </div>
              <label className="flex items-start gap-3 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={activeQuestion ? Boolean(activeQuestion.cameraOnly) : defaults.cameraOnly}
                  onChange={(e) => updateSetting('cameraOnly', e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#D9F933]"
                />
                <span>
                  <strong className="text-white">Live camera only</strong> — students must hold their notebook up to the phone camera or
                  laptop webcam. Blocks gallery uploads and forwarded WhatsApp photos.
                </span>
              </label>
              <label className="flex items-start gap-3 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={activeQuestion ? Boolean(activeQuestion.checkPhotos) : defaults.checkPhotos}
                  onChange={(e) => updateSetting('checkPhotos', e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#D9F933]"
                />
                <span>
                  <strong className="text-white">Check photos before they're sent</strong> — stops blank pages and very dark photos (runs on
                  the student's phone, free).
                </span>
              </label>
            </div>
          </Card>
        )}

        {/* 04 QUESTIONS IN THIS CLASS */}
        {currentBatch && (
          <Card>
            <SectionLabel num="04">Questions in this class</SectionLabel>
            <p className="text-xs text-slate-400">
              Tap an earlier question to check it or download its Top 10. Students then see that question too.
            </p>
            {questions.length === 0 ? (
              <p className="text-xs text-slate-500">No questions started in this batch yet.</p>
            ) : (
              <div className="space-y-2 max-h-80 overflow-auto pr-1">
                {questions.map((q) => {
                  const showing = q.id === activeQId;
                  const s = questionStartMs(q);
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => handleSelectQuestion(q.id)}
                      className={`w-full text-left flex items-center justify-between gap-3 rounded-xl px-4 py-3 border transition ${
                        showing ? 'border-[#D9F933] bg-[#D9F933]/5' : 'border-white/10 bg-[#090B10] hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-9 h-9 rounded-lg bg-[#D9F933] text-[#090B10] font-black text-xs flex items-center justify-center shrink-0">
                          Q{q.number || 1}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-bold truncate">{q.text}</p>
                          <p className="text-[11px] text-slate-400">
                            {s ? new Date(s).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''} ·{' '}
                            {q.status === 'open' ? 'open' : 'closed'}
                            {q.answersDeleted ? ' · answers deleted' : ''}
                          </p>
                        </div>
                      </div>
                      {showing && <span className="text-xs font-bold text-[#D9F933] shrink-0">Showing now</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </Card>
        )}

        {/* 05 SOLUTION */}
        {activeQuestion && (
          <Card>
            <SectionLabel num="05">Solution</SectionLabel>
            <div>
              <h3 className="text-lg font-bold">Share the solution</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Saved as a private draft — students can't see it, even with tricks. It's published automatically when submissions close
                (or when the Top 10 fills). Once published, a student sees it right after submitting.
              </p>
            </div>
            <textarea
              rows={3}
              value={solText}
              onChange={(e) => setSolText(e.target.value)}
              placeholder="Type the worked solution (optional)"
              className="w-full rounded-xl bg-[#090B10] border border-white/15 px-4 py-3 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#D9F933]"
            />
            <div className="flex flex-wrap items-center gap-3">
              <label className="cursor-pointer inline-flex items-center gap-2 rounded-full bg-white/10 hover:bg-white/15 px-4 py-2 text-xs font-bold">
                <ImageIcon className="w-4 h-4" />
                {solPhoto ? 'Change solution photo' : 'Add solution photo'}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) run(async () => setSolPhoto(await fileToDataUrl(f)));
                  }}
                />
              </label>
              {solPhoto && (
                <button type="button" onClick={() => setSolPhoto(null)} className="rounded-full bg-white/10 hover:bg-white/15 px-4 py-2 text-xs font-bold">
                  Remove photo
                </button>
              )}
              <button type="button" onClick={() => handleSaveSolution(false)} className="rounded-full bg-white/10 hover:bg-white/15 px-4 py-2 text-xs font-bold">
                Save draft
              </button>
              <button
                type="button"
                onClick={() => handleSaveSolution(true)}
                className="rounded-full bg-[#D9F933] hover:bg-[#c8e829] text-[#090B10] font-black text-xs px-5 py-2"
              >
                Publish now
              </button>
              {activeQuestion.solutionPublished && (
                <button type="button" onClick={handleUnpublish} className="text-xs font-semibold text-rose-300">
                  Hide again
                </button>
              )}
            </div>
            {solSaved && <p className="text-xs text-emerald-400 font-semibold">{solSaved}</p>}
            <p className={`text-xs font-semibold ${activeQuestion.solutionPublished ? 'text-emerald-400' : 'text-slate-500'}`}>
              {activeQuestion.solutionPublished
                ? '✓ Published. Each student sees it right after submitting, and everyone once submissions close.'
                : 'Not published yet.'}
            </p>
            {solPhoto && <img src={solPhoto} alt="Solution preview" className="max-h-60 rounded-xl border border-white/10 bg-black/40" />}
          </Card>
        )}

        {/* 06 REVIEW */}
        {activeQuestion && (
          <Card>
            <SectionLabel num="06">Review</SectionLabel>

            <div className="rounded-xl bg-[#1B1710] border border-amber-500/25 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm font-bold text-amber-300">
                ✓ {top10.length} of 10 correct · {qOpen ? 'submissions open' : 'submissions closed'} ·{' '}
                {queue.length > 0 ? `${queue.length >= PAGE ? `${PAGE}+` : queue.length} waiting` : 'all answers checked'}
              </span>
              <button
                type="button"
                disabled={queue.length === 0}
                onClick={() => {
                  setZoom(false);
                  setReviewing(queue[0]);
                }}
                className="rounded-full bg-blue-600 hover:bg-blue-500 disabled:opacity-40 px-4 py-2 text-xs font-bold"
              >
                Review next
              </button>
            </div>

            {queueError && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200 space-y-2">
                <p className="font-bold">One-time setup needed: Firebase needs an index for the review queue.</p>
                {indexLink ? (
                  <p>
                    <a href={indexLink} target="_blank" rel="noreferrer" className="underline font-bold text-white">
                      Click here to create it
                    </a>{' '}
                    → press <b>Create index</b> → wait 2–5 minutes → refresh this page.
                  </p>
                ) : (
                  <p>{String(queueError.message || queueError)}</p>
                )}
              </div>
            )}

            {queue.length === 0 && !queueError ? (
              <p className="text-xs text-slate-400">No answers waiting. New ones appear here by themselves, fastest first.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {queue.map((sub) => (
                  <SubCard key={sub.id} batchId={selectedBatchId} sub={sub} question={activeQuestion} dupes={dupesFor(sub)} onOpen={() => { setZoom(false); setReviewing(sub); }} onGrade={gradeSubmission} onRetry={allowRetry} disabled={grading} />
                ))}
              </div>
            )}

            <div className="pt-3 border-t border-white/10 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-slate-400">Already checked an answer by mistake? Open all answers to change it.</p>
                <button
                  type="button"
                  onClick={() => (showAll ? setShowAll(false) : loadAll(true))}
                  className="rounded-full bg-white/10 hover:bg-white/15 px-4 py-2 text-xs font-bold shrink-0"
                >
                  {showAll ? 'Hide' : allLoading ? 'Loading…' : 'All answers'}
                </button>
              </div>
              {showAll && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {allSubs.map((sub) => (
                      <SubCard key={sub.id} batchId={selectedBatchId} sub={sub} question={activeQuestion} dupes={dupesFor(sub)} onOpen={() => { setZoom(false); setReviewing(sub); }} onGrade={gradeSubmission} onRetry={allowRetry} disabled={grading} />
                    ))}
                  </div>
                  {allSubs.length === 0 && <p className="text-xs text-slate-500">No answers yet.</p>}
                  {allHasMore && (
                    <div className="text-center">
                      <button
                        type="button"
                        disabled={allLoading}
                        onClick={() => loadAll(false)}
                        className="rounded-full bg-white/10 hover:bg-white/15 px-5 py-2 text-xs font-bold"
                      >
                        {allLoading ? 'Loading…' : `Load next ${PAGE}`}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </Card>
        )}

        {/* 07 LEADERBOARD */}
        {activeQuestion && (
          <Card>
            <SectionLabel
              num="07"
              right={
                <button
                  type="button"
                  disabled={!top10.length}
                  onClick={exportTop10Csv}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/10 hover:bg-white/15 disabled:opacity-40 px-4 py-1.5 text-xs font-bold"
                >
                  <Download className="w-3.5 h-3.5" /> Export CSV
                </button>
              }
            >
              Leaderboard
            </SectionLabel>
            <Top10Leaderboard top10={top10} />
          </Card>
        )}

        {/* 08 CLEAN UP */}
        {currentBatch && (
          <Card>
            <SectionLabel num="08">Clean up</SectionLabel>
            <div>
              <h3 className="text-lg font-bold">Clean up this batch</h3>
              <p className="text-xs text-slate-400 mt-1">
                <strong className="text-white">Clear data</strong> removes every question and answer but keeps the link working.{' '}
                <strong className="text-white">Delete batch</strong> removes everything and the link stops working. Neither can be undone.
                Use the 3-day button above regularly — photos fill the free 1 GB storage.
              </p>
            </div>
            <div className="rounded-xl bg-[#090B10] border border-white/10 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-300">
                <p className="font-bold text-white">Delete answers older than {KEEP_DAYS} days — all batches</p>
                <p className="text-slate-400 mt-0.5">
                  {staleList.length
                    ? `${staleList.length} question${staleList.length > 1 ? 's' : ''} ready to clean. Questions and Top 10s are kept.`
                    : 'Nothing older than 3 days right now.'}
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(busyMsg) || !staleList.length}
                onClick={handleDeleteOld}
                className="inline-flex items-center gap-1.5 rounded-full bg-amber-400 disabled:opacity-30 text-[#090B10] px-4 py-2 text-xs font-black"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete old answers
              </button>
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                disabled={Boolean(busyMsg)}
                onClick={handleClearBatchData}
                className="rounded-full border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-200 px-5 py-2.5 text-xs font-bold disabled:opacity-40"
              >
                Clear data
              </button>
              <button
                type="button"
                disabled={Boolean(busyMsg)}
                onClick={handleDeleteBatch}
                className="rounded-full border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-200 px-5 py-2.5 text-xs font-bold disabled:opacity-40"
              >
                Delete batch
              </button>
            </div>
          </Card>
        )}

        <div className="text-center py-4 space-y-2">
          <p className="text-[11px] text-slate-500 flex items-center justify-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5" /> Signed in as {user.email}
          </p>
          <button
            type="button"
            onClick={() => signOut(auth)}
            className="inline-flex items-center gap-2 rounded-full bg-white/10 hover:bg-white/15 px-6 py-2.5 text-sm font-bold"
          >
            <LogOut className="w-4 h-4" /> Sign out
          </button>
        </div>
      </main>

      {/* Review window */}
      {reviewing && (
        <div className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-2 sm:p-4">
          <div className="w-full max-w-3xl max-h-full flex flex-col rounded-2xl bg-[#111520] border border-white/15 overflow-hidden">
            <div className="flex items-start justify-between gap-3 px-4 sm:px-5 py-3 border-b border-white/10">
              <div className="min-w-0 space-y-1.5">
                <p className="font-bold truncate">
                  {reviewing.studentName}
                  {reviewing.mentorName && <span className="font-normal text-slate-400 text-sm"> · Mentor: {reviewing.mentorName}</span>}
                </p>
                <p className="text-xs text-slate-400 font-mono">
                  {reviewing._q ? `${reviewing._bName ? reviewing._bName + ' · ' : ''}Q${reviewing._q.number || ''} · ` : ''}
                  Submitted in {formatElapsed(elapsedFor(reviewing, reviewing._q || activeQuestion))}
                </p>
                <SubFlags sub={reviewing} dupes={dupesFor(reviewing)} />
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button onClick={() => setZoom((z) => !z)} className="p-1.5 text-slate-400 hover:text-white" aria-label="Zoom">
                  <ZoomIn className="w-5 h-5" />
                </button>
                <button onClick={() => setReviewing(null)} className="p-1.5 text-slate-400 hover:text-white" aria-label="Close">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className={`bg-black p-2 flex-1 overflow-auto ${zoom ? '' : 'flex justify-center items-center'}`}>
              <AnswerPhoto
                batchId={reviewing._b || selectedBatchId}
                qid={reviewing._q?.id || activeQuestion?.id}
                sub={reviewing}
                onClick={() => setZoom((z) => !z)}
                className={zoom ? 'max-w-none w-[180%] sm:w-[150%] cursor-zoom-out' : 'max-h-[62vh] object-contain rounded-lg cursor-zoom-in'}
              />
            </div>
            {(!reviewing._q || (reviewing._q.id === activeQuestion?.id && (reviewing._b || selectedBatchId) === selectedBatchId)) && (
            <div className="p-3 sm:p-4 grid grid-cols-2 gap-3 border-t border-white/10">
              <button
                type="button"
                disabled={grading}
                onClick={() => gradeSubmission(reviewing, 'rejected')}
                className="rounded-full bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 font-bold text-sm py-3 flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <X className="w-4 h-4" /> Reject <span className="hidden sm:inline text-[10px] opacity-60">(R)</span>
              </button>
              <button
                type="button"
                disabled={grading}
                onClick={() => gradeSubmission(reviewing, 'correct')}
                className="rounded-full bg-[#D9F933] hover:bg-[#c8e829] text-[#090B10] font-black text-sm py-3 flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Check className="w-4 h-4" /> Correct <span className="hidden sm:inline text-[10px] opacity-60">(C)</span>
              </button>
            </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function SubCard({ batchId, sub, question, questionLabel, readOnly, dupes, onOpen, onGrade, onRetry, disabled }) {
  return (
    <div className="rounded-xl bg-[#090B10] border border-white/10 p-3 flex flex-col gap-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          {questionLabel && <p className="text-[10px] font-bold text-[#D9F933] truncate">{questionLabel}</p>}
          <p className="text-sm font-bold truncate">{sub.studentName}</p>
          {sub.mentorName && <p className="text-[11px] text-slate-300 truncate">Mentor: {sub.mentorName}</p>}
          <p className="text-[11px] text-slate-400 font-mono">{formatElapsed(elapsedFor(sub, question))}</p>
        </div>
        <span
          className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full shrink-0 ${
            sub.status === 'correct'
              ? 'bg-[#D9F933] text-[#090B10]'
              : sub.status === 'rejected'
              ? 'bg-rose-500/20 text-rose-300'
              : 'bg-amber-500/20 text-amber-300'
          }`}
        >
          {sub.status}
        </span>
      </div>
      <SubFlags sub={sub} dupes={dupes} />
      <button type="button" onClick={onOpen} className="relative group rounded-lg overflow-hidden bg-black/50 border border-white/10 h-40">
        <AnswerPhoto batchId={batchId} qid={question?.id} sub={sub} className="w-full h-full object-contain" />
        <span className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center text-xs font-bold transition">
          <Eye className="w-4 h-4 mr-1" /> Open
        </span>
      </button>
      {!readOnly && (
      <>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => onGrade(sub, 'correct')}
          className="rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-xs font-bold py-2 flex items-center justify-center gap-1 disabled:opacity-50"
        >
          <Check className="w-3.5 h-3.5" /> Correct
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onGrade(sub, 'rejected')}
          className="rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-300 text-xs font-bold py-2 flex items-center justify-center gap-1 disabled:opacity-50"
        >
          <X className="w-3.5 h-3.5" /> Reject
        </button>
      </div>
      <button type="button" onClick={() => onRetry(sub)} className="text-[11px] font-semibold text-slate-500 hover:text-white">
        Let them retry
      </button>
      </>
      )}
      {readOnly && <p className="text-[10px] text-slate-500">To change the grade, open this batch and question first (sections 01 and 04).</p>}
    </div>
  );
}
