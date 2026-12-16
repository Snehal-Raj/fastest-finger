import { doc, collection } from 'firebase/firestore';
import { db } from '../firebase';

// ---------------------------------------------------------------------------
// Firestore paths
// ---------------------------------------------------------------------------
export const batchRef = (b) => doc(db, 'batches', b);
export const questionsCol = (b) => collection(db, 'batches', b, 'questions');
export const questionRef = (b, q) => doc(db, 'batches', b, 'questions', q);
export const submissionsCol = (b, q) => collection(db, 'batches', b, 'questions', q, 'submissions');
export const submissionRef = (b, q, uid) => doc(db, 'batches', b, 'questions', q, 'submissions', uid);
// Top 10 lives in its own doc so grading doesn't ping every student's phone
export const boardRef = (b, q) => doc(db, 'batches', b, 'questions', q, 'public', 'board');
// Published solution (only readable once you've submitted, or after close — enforced in rules)
export const solutionRef = (b, q) => doc(db, 'batches', b, 'questions', q, 'public', 'solution');
// Teacher-only draft (students can never read this)
export const draftRef = (b, q) => doc(db, 'batches', b, 'questions', q, 'private', 'solutionDraft');
// Answer photo, stored apart from the answer so the student's phone never downloads it again
export const photoRef = (b, q, uid) => doc(db, 'batches', b, 'questions', q, 'photos', uid);
// Teacher-only list of questions whose answers still need deleting after 3 days
export const cleanupRef = () => doc(db, 'meta', 'cleanup');
export const KEEP_DAYS = 3;
// One answer per name per question: "Riya Sharma", "riya sharma" and "Riya.Sharma" are the same name.
// MUST match the rule in firestore.rules: studentName.lower().replace('[ /.]+', '')
export const nameKey = (name) => String(name || '').trim().toLowerCase().replace(/[ /.]+/g, '');
export const nameRef = (b, q, key) => doc(db, 'batches', b, 'questions', q, 'names', key);
export const namesCol = (b, q) => collection(db, 'batches', b, 'questions', q, 'names');

// ---------------------------------------------------------------------------
// Time helpers
// ---------------------------------------------------------------------------
export function tsToMs(ts) {
  if (!ts) return null;
  if (typeof ts === 'number') return ts;
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (typeof ts.seconds === 'number') return ts.seconds * 1000 + Math.floor((ts.nanoseconds || 0) / 1e6);
  return null;
}

// Works for both new (server timestamp) and old (startedAtMs) questions
export const questionStartMs = (q) => tsToMs(q?.startedAt) ?? q?.startedAtMs ?? null;
export const submissionMs = (s) => tsToMs(s?.createdAt) ?? s?.submittedAtMs ?? null;

export function elapsedFor(sub, question) {
  if (typeof sub?.elapsedMs === 'number' && !sub?.createdAt) return sub.elapsedMs;
  const a = submissionMs(sub);
  const b = questionStartMs(question);
  if (a == null || b == null) return sub?.elapsedMs ?? null;
  return Math.max(0, a - b);
}

export function formatElapsed(ms) {
  if (typeof ms !== 'number' || ms < 0 || Number.isNaN(ms)) return '—';
  const totalSec = ms / 1000;
  if (totalSec < 60) return `${totalSec.toFixed(1)}s`;
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = Math.floor(totalSec % 60);
  return h > 0 ? `${h}h ${m}m ${s}s` : `${m}m ${s}s`;
}

export function formatClock(ms) {
  if (typeof ms !== 'number') return '';
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

// ---------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------
export function randomSlug(len = 7) {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  const arr = new Uint32Array(len);
  crypto.getRandomValues(arr);
  for (let i = 0; i < len; i++) out += chars[arr[i] % chars.length];
  return out;
}

// Retry network hiccups during the 1,500-student burst — but never retry a "permission denied"
export async function withRetry(fn, retries = 3) {
  let delay = 500;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const code = err?.code || '';
      if (attempt === retries || code === 'permission-denied' || code === 'already-exists') throw err;
      await new Promise((r) => setTimeout(r, delay + Math.random() * 400));
      delay *= 2;
    }
  }
}

export function downloadCsv(filename, rows) {
  const csv = rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.replace(/[^\w.\- ]+/g, '_');
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// How alike two photo fingerprints are: 1 = identical, around 0 = unrelated
export function photoSimilarity(a, b) {
  if (!a || !b || a.length !== b.length || a.length < 100) return 0;
  const n = a.length;
  let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let i = 0; i < n; i++) {
    const x = parseInt(a[i], 36);
    const y = parseInt(b[i], 36);
    sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y;
  }
  const cov = sab - (sa * sb) / n;
  const va = saa - (sa * sa) / n;
  const vb = sbb - (sb * sb) / n;
  if (va < 1e-6 || vb < 1e-6) return 0; // blank photos never "match"
  return cov / Math.sqrt(va * vb);
}

// Photos this alike are flagged as "the same photo"
export const SAME_PHOTO_THRESHOLD = 0.93;
