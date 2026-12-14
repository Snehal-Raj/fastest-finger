import React, { useEffect, useRef, useState } from 'react';
import { X, SwitchCamera, Camera } from 'lucide-react';

// Live camera for phones (back camera) and laptops (webcam).
// Students must hold their notebook up to it — no gallery, no forwarded photos.
export default function CameraModal({ onClose, onCapture, note }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [facingMode, setFacingMode] = useState('environment');
  const [canFlip, setCanFlip] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function start() {
      setReady(false);
      setError('');
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('This browser cannot open the camera. Open the link in Chrome or Safari.');
        return;
      }
      try {
        streamRef.current?.getTracks().forEach((t) => t.stop());
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facingMode }, width: { ideal: 1920 }, height: { ideal: 1440 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
        if (!cancelled) setCanFlip(devices.filter((d) => d.kind === 'videoinput').length > 1);
      } catch (err) {
        if (cancelled) return;
        if (err?.name === 'NotAllowedError') {
          setError('Camera permission was blocked. Tap the lock/camera icon in the address bar, allow the camera, then try again.');
        } else if (err?.name === 'NotFoundError') {
          setError('No camera found on this device.');
        } else {
          setError('Could not open the camera. Close other apps using it and try again.');
        }
      }
    }

    start();
    return () => {
      cancelled = true;
    };
  }, [facingMode]);

  // Stop the camera when the modal closes
  useEffect(() => {
    return () => streamRef.current?.getTracks().forEach((t) => t.stop());
  }, []);

  const capture = async () => {
    if (!videoRef.current || busy) return;
    setBusy(true);
    try {
      await onCapture(videoRef.current);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/90 flex flex-col items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-lg rounded-2xl bg-[#111520] border border-white/15 overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
          <span className="text-sm font-bold">Hold your notebook inside the frame</span>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-white" aria-label="Close camera">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="relative bg-black aspect-[3/4] sm:aspect-[4/3]">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            onLoadedData={() => setReady(true)}
            className="w-full h-full object-contain"
          />
          <div className="absolute inset-4 border-2 border-dashed border-[#D9F933]/60 rounded-xl pointer-events-none" />
          {!ready && !error && (
            <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-300">Starting camera…</div>
          )}
          {error && (
            <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-rose-200">{error}</div>
          )}
        </div>
        {note && (
          <p className="mx-4 mt-4 text-xs font-semibold text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2">
            {note}
          </p>
        )}
        <div className="p-4 flex items-center justify-between gap-3">
          {canFlip && (
            <button
              type="button"
              onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 text-xs font-bold"
            >
              <SwitchCamera className="w-4 h-4" />
              Flip
            </button>
          )}
          <button
            type="button"
            disabled={!ready || busy}
            onClick={capture}
            className="flex-1 flex items-center justify-center gap-2 rounded-full bg-[#D9F933] disabled:opacity-40 text-[#090B10] font-black text-sm py-3"
          >
            <Camera className="w-4 h-4" />
            {busy ? 'Checking…' : 'Capture photo'}
          </button>
        </div>
      </div>
    </div>
  );
}
