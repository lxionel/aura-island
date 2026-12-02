export interface AccentPalette {
  primary: [number, number, number];
  secondary: [number, number, number];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) h = ((bn - rn) / d + 2) / 6;
  else h = ((rn - gn) / d + 4) / 6;
  return [h * 360, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = (((h % 360) + 360) % 360) / 360;
  if (s <= 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [
    Math.min(255, Math.max(0, Math.round(hue2rgb(hn + 1 / 3) * 255))),
    Math.min(255, Math.max(0, Math.round(hue2rgb(hn) * 255))),
    Math.min(255, Math.max(0, Math.round(hue2rgb(hn - 1 / 3) * 255))),
  ];
}

/** Refines a hue into a rich, pure OLED jewel tone (vivid & clean on #000, never muddy nor garish neon). */
function refineForOledAura(h: number, s: number, l: number): [number, number, number] {
  const cleanS = Math.min(0.86, Math.max(0.62, s * 1.15 + 0.08));
  const cleanL = Math.min(0.54, Math.max(0.42, l * 0.45 + 0.24));
  return hslToRgb(h, cleanS, cleanL);
}

/**
 * Extracts a vivid bi-chromatic Apple Music-style palette using 18-bucket HSL hue clustering
 * so contrasting album colors never average out into dull muddy brown/gray.
 */
export function extractAccentPalette(imageUrl: string): Promise<AccentPalette> {
  const fallback: AccentPalette = {
    primary: [56, 152, 255],
    secondary: [139, 92, 246],
  };
  if (!imageUrl) return Promise.resolve(fallback);

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const size = 32;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(fallback);
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

        const BUCKETS = 18; // 20 deg per bucket
        const score = new Float64Array(BUCKETS);
        const sinSum = new Float64Array(BUCKETS);
        const cosSum = new Float64Array(BUCKETS);
        const sSum = new Float64Array(BUCKETS);
        const lSum = new Float64Array(BUCKETS);

        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 120) continue;
          const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
          if (s < 0.15 || l < 0.08 || l > 0.92) continue;

          const b = Math.min(BUCKETS - 1, Math.floor(h / (360 / BUCKETS)));
          const lumScore = 1 - Math.abs(l - 0.52) * 1.15;
          const w = s * s * Math.max(0.15, lumScore);
          const rad = (h * Math.PI) / 180;
          score[b] += w;
          sinSum[b] += Math.sin(rad) * w;
          cosSum[b] += Math.cos(rad) * w;
          sSum[b] += s * w;
          lSum[b] += l * w;
        }

        let bestIdx = -1;
        let bestScore = 0;
        for (let i = 0; i < BUCKETS; i++) {
          if (score[i] > bestScore) {
            bestScore = score[i];
            bestIdx = i;
          }
        }

        if (bestIdx < 0 || bestScore < 0.35) {
          return resolve(fallback);
        }

        const bucketHsl = (idx: number): [number, number, number] => {
          const w = score[idx];
          const avgH = (Math.atan2(sinSum[idx], cosSum[idx]) * 180) / Math.PI;
          return [(avgH + 360) % 360, sSum[idx] / w, lSum[idx] / w];
        };

        const [h1, s1, l1] = bucketHsl(bestIdx);
        const primary = refineForOledAura(h1, s1, l1);

        // Prefer a cohesive analogous secondary hue (24–75 deg away) for sleek Apple Music harmony
        // instead of clashing opposite rainbow hues
        let secIdx = -1;
        let secScore = 0;
        for (let i = 0; i < BUCKETS; i++) {
          if (score[i] < bestScore * 0.28) continue;
          const [hi] = bucketHsl(i);
          const diff = Math.min(Math.abs(hi - h1), 360 - Math.abs(hi - h1));
          if (diff >= 24 && diff <= 75 && score[i] > secScore) {
            secScore = score[i];
            secIdx = i;
          }
        }

        const secondary =
          secIdx >= 0
            ? refineForOledAura(...bucketHsl(secIdx))
            : refineForOledAura(h1 + 22, Math.min(0.84, s1 + 0.04), Math.max(0.38, l1 - 0.04));

        resolve({ primary, secondary });
      } catch {
        resolve(fallback);
      }
    };
    img.onerror = () => resolve(fallback);
    img.src = imageUrl;
  });
}

export function extractAccentColor(imageUrl: string): Promise<[number, number, number]> {
  return extractAccentPalette(imageUrl).then((p) => p.primary);
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}
