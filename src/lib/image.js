// Everything here runs on the student's own phone/laptop (free, no server).

const MAX_DIM = 1000;

function scaledCanvas(source, width, height, maxDim = MAX_DIM) {
  let w = width;
  let h = height;
  if (w > maxDim || h > maxDim) {
    if (w >= h) {
      h = Math.round((h / w) * maxDim);
      w = maxDim;
    } else {
      w = Math.round((w / h) * maxDim);
      h = maxDim;
    }
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0, w, h);
  return c;
}

// File (gallery / phone camera) -> canvas. Browsers apply the EXIF rotation automatically.
export function fileToCanvas(file) {
  return new Promise((resolve, reject) => {
    if (!file.type?.startsWith('image/')) {
      reject(new Error('Please choose a photo (JPG or PNG).'));
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const c = scaledCanvas(img, img.naturalWidth, img.naturalHeight);
      URL.revokeObjectURL(url);
      resolve(c);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read this photo. Try taking it again.'));
    };
    img.src = url;
  });
}

// Live <video> frame -> canvas
export function videoToCanvas(video) {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) throw new Error('Camera is still starting. Wait a second and try again.');
  return scaledCanvas(video, w, h);
}

// Small copy of the photo as "brightness" values. Uses max(R,G,B), so printed
// blue/red notebook lines almost disappear while pencil and pen ink stay dark.
function valuePixels(canvas, w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const v = new Float32Array(w * h);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) v[j] = Math.max(d[i], d[i + 1], d[i + 2]);
  return v;
}

// Finds thin dark strokes (writing). A step edge — like the paper's border against
// the desk — is not a stroke, so it doesn't count.
function inkMask(canvas, w) {
  const h = Math.max(1, Math.round((canvas.height / canvas.width) * w));
  const v = valuePixels(canvas, w, h);
  const o = w >= 500 ? 3 : 2;
  const T = 26;
  const mask = new Uint8Array(w * h);
  let ink = 0;
  let sum = 0;
  for (let i = 0; i < v.length; i++) sum += v[i];
  for (let y = o; y < h - o; y++) {
    for (let x = o; x < w - o; x++) {
      const i = y * w + x;
      const p = v[i];
      if ((p < v[i - o] - T && p < v[i + o] - T) || (p < v[i - o * w] - T && p < v[i + o * w] - T)) {
        mask[i] = 1;
        ink++;
      }
    }
  }
  return { mask, w, h, inkRatio: ink / ((w - 2 * o) * (h - 2 * o)), avg: sum / v.length };
}

// Rejects photos that are too dark or have nothing written on them.
export function checkPhotoQuality(canvas) {
  const { inkRatio, avg } = inkMask(canvas, 600);
  if (avg < 45) throw new Error('Photo is too dark. Turn on a light and try again.');
  if (inkRatio < 0.0002) {
    throw new Error('Photo looks blank. Show your written solution clearly, close to the camera.');
  }
}

// Photo fingerprint: where the writing is, on a 40x40 grid.
// Two copies of the same photo (even re-sent through WhatsApp) give almost the same grid;
// two different students' pages don't.
const FP = 40;
export function photoHash(canvas) {
  const { mask, w, h } = inkMask(canvas, 400);
  const counts = new Float32Array(FP * FP);
  for (let y = 0; y < h; y++) {
    const gy = Math.min(FP - 1, Math.floor((y / h) * FP));
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x]) counts[gy * FP + Math.min(FP - 1, Math.floor((x / w) * FP))]++;
    }
  }
  let max = 0;
  for (let i = 0; i < counts.length; i++) if (counts[i] > max) max = counts[i];
  let out = '';
  for (let i = 0; i < counts.length; i++) {
    // square-root scale keeps light strokes visible; one base-36 char per cell
    const q = max > 0 ? Math.round(Math.sqrt(counts[i] / max) * 35) : 0;
    out += q.toString(36);
  }
  return out;
}

// Burn name, question and time into the bottom of the photo
export function stampPhoto(canvas, { name, questionLabel, sourceLabel }) {
  const out = document.createElement('canvas');
  const barH = Math.max(34, Math.round(canvas.width * 0.05));
  out.width = canvas.width;
  out.height = canvas.height + barH;
  const ctx = out.getContext('2d');
  ctx.drawImage(canvas, 0, 0);
  ctx.fillStyle = '#090B10';
  ctx.fillRect(0, canvas.height, out.width, barH);
  ctx.fillStyle = '#D9F933';
  ctx.fillRect(0, canvas.height, Math.round(barH * 0.18), barH);
  const fontPx = Math.round(barH * 0.42);
  ctx.font = `bold ${fontPx}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
  ctx.textBaseline = 'middle';
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const text = `${name} · ${questionLabel} · ${time} · ${sourceLabel}`;
  ctx.fillStyle = '#FFFFFF';
  let t = text;
  const maxW = out.width - barH * 0.6;
  while (ctx.measureText(t).width > maxW && t.length > 8) t = t.slice(0, -2);
  if (t !== text) t = t.slice(0, -1) + '…';
  ctx.fillText(t, Math.round(barH * 0.4), canvas.height + barH / 2);
  return out;
}

// Adaptive JPEG compression, aiming for about 40–60 KB (still sharp enough for handwriting)
export function compressCanvas(canvas) {
  const tries = [0.55, 0.45, 0.36];
  let url = '';
  for (const q of tries) {
    url = canvas.toDataURL('image/jpeg', q);
    if (url.length < 80000) return url;
  }
  // Still large: shrink and try again
  const small = scaledCanvas(canvas, canvas.width, canvas.height, 820);
  for (const q of [0.45, 0.35]) {
    url = small.toDataURL('image/jpeg', q);
    if (url.length < 80000) return url;
  }
  return url;
}

// For teacher photos (question / solution): no checks, no stamp
export async function fileToDataUrl(file) {
  const c = await fileToCanvas(file);
  return compressCanvas(c);
}
