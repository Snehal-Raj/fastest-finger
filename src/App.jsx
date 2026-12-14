import React, { useState, lazy, Suspense } from 'react';
import { ChevronRight } from 'lucide-react';
import { isFirebaseConfigured } from './firebase';
import { BrandLogo } from './components/ui';
import StudentPortal from './StudentPortal';
// Teacher code only downloads for the teacher — keeps the student page light
const TeacherPortal = lazy(() => import('./TeacherPortal'));

// ?admin=1 -> Teacher, ?b=CODE -> Student, otherwise a small "enter code" page
export default function App() {
  const params = new URLSearchParams(window.location.search);
  const batchParam = params.get('b');
  const isAdmin = params.get('admin') === '1' || window.location.pathname === '/admin';
  const [codeInput, setCodeInput] = useState('');

  if (!isFirebaseConfigured) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="max-w-lg rounded-2xl bg-[#111520] border border-amber-500/30 p-6 space-y-4">
          <BrandLogo />
          <h2 className="text-xl font-black text-amber-300">Firebase setup required</h2>
          <p className="text-sm text-slate-300">
            Add your <code className="text-[#D9F933]">VITE_FIREBASE_*</code> values in <code>.env</code> (on your computer) or in
            Cloudflare Pages → Settings → Environment variables, then redeploy.
          </p>
          <p className="text-xs text-slate-400">See SETUP_CHECKLIST.md in the project folder.</p>
        </div>
      </div>
    );
  }

  if (isAdmin) {
    return (
      <Suspense fallback={<div className="min-h-screen flex items-center justify-center text-slate-400 text-sm">Loading…</div>}>
        <TeacherPortal />
      </Suspense>
    );
  }
  if (batchParam) return <StudentPortal batchId={batchParam.trim().toLowerCase()} />;

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-6">
      <BrandLogo large />
      <div className="mt-8 w-full max-w-md rounded-2xl bg-[#111520] border border-white/10 p-6 sm:p-8 text-center space-y-5">
        <h1 className="text-2xl font-black">
          Solve it. Snap it. <span className="text-[#D9F933]">Make the Top 10.</span>
        </h1>
        <p className="text-sm text-slate-400">Open the link your teacher shared in class, or type your class code below.</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const c = codeInput.trim().toLowerCase();
            if (c) window.location.href = `${import.meta.env.BASE_URL}?b=${encodeURIComponent(c)}`;
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={codeInput}
            onChange={(e) => setCodeInput(e.target.value)}
            placeholder="e.g. e6xe9hn"
            className="flex-1 min-w-0 rounded-xl bg-[#090B10] border border-white/15 px-4 py-3 text-sm text-white focus:outline-none focus:border-[#D9F933]"
          />
          <button type="submit" className="rounded-full bg-[#D9F933] text-[#090B10] font-black text-sm px-5 py-3 flex items-center gap-1">
            Join <ChevronRight className="w-4 h-4" />
          </button>
        </form>
      </div>
      <a href={`${import.meta.env.BASE_URL}?admin=1`} className="mt-8 text-xs text-slate-600 hover:text-slate-400 transition">
        Teacher sign in
      </a>
    </div>
  );
}
