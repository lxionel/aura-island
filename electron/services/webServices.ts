import fs from 'node:fs';
import path from 'node:path';
import type { LyricLine, LyricsResult } from '../../src/shared/types';

const lyricsCache = new Map<string, LyricsResult>();
const inFlightLyrics = new Map<string, Promise<LyricsResult>>();
const MAX_LYRICS_CACHE = 150;

let cacheFilePath = '';
let persistTimer: NodeJS.Timeout | null = null;

/** Load persistent on-disk lyrics cache so frequently played songs appear in 0ms even after reboot. */
export function initLyricsCache(userDataDir: string) {
  try {
    cacheFilePath = path.join(userDataDir, 'aura-lyrics-cache-v1.json');
    if (!fs.existsSync(cacheFilePath)) return;
    const raw = JSON.parse(fs.readFileSync(cacheFilePath, 'utf8')) as Array<[string, LyricsResult]>;
    if (!Array.isArray(raw)) return;
    for (const entry of raw.slice(-MAX_LYRICS_CACHE)) {
      if (Array.isArray(entry) && typeof entry[0] === 'string' && entry[1]?.lines?.length > 0) {
        lyricsCache.set(entry[0], entry[1]);
      }
    }
  } catch {
    // ignore corrupted cache
  }
}

function scheduleCachePersist() {
  if (!cacheFilePath) return;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      fs.mkdirSync(path.dirname(cacheFilePath), { recursive: true });
      const payload = JSON.stringify(Array.from(lyricsCache.entries()));
      fs.writeFileSync(cacheFilePath, payload, 'utf8');
    } catch {
      // ignore disk write errors
    }
  }, 1500);
}

function cacheLyrics(key: string, val: LyricsResult) {
  if (lyricsCache.has(key)) {
    lyricsCache.delete(key);
  } else if (lyricsCache.size >= MAX_LYRICS_CACHE) {
    const oldest = lyricsCache.keys().next().value;
    if (oldest) lyricsCache.delete(oldest);
  }
  lyricsCache.set(key, val);
  scheduleCachePersist();
}

export function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = [];
  const regex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
  for (const rawLine of lrc.split(/\r?\n/)) {
    const matches = [...rawLine.matchAll(regex)];
    if (matches.length === 0) continue;
    const text = rawLine.replace(regex, '').trim();
    if (!text) continue;
    for (const m of matches) {
      const min = parseInt(m[1], 10);
      const sec = parseInt(m[2], 10);
      const fracStr = m[3] || '0';
      const frac =
        fracStr.length === 3
          ? parseInt(fracStr, 10) / 1000
          : fracStr.length === 2
            ? parseInt(fracStr, 10) / 100
            : parseInt(fracStr, 10) / 10;
      lines.push({ timeSec: min * 60 + sec + frac, text });
    }
  }
  return lines.sort((a, b) => a.timeSec - b.timeSec);
}

function buildTimedFallbackFromPlain(plain: string, durationSec: number): LyricLine[] {
  const rawLines = plain
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('['));
  if (rawLines.length === 0) return [];
  const span = Math.max(30, (durationSec > 15 ? durationSec : 180) - 12);
  const step = span / rawLines.length;
  return rawLines.map((text, idx) => ({
    timeSec: 5 + idx * step,
    text,
  }));
}

function cleanTrackMeta(rawTitle: string, rawArtist: string): {
  title: string;
  artist: string;
  primaryArtist: string;
} {
  let title = rawTitle
    .replace(/\s*[\(\[]\s*(?:official|video|audio|lyric|lyrics|letra|hd|4k|visualizer|live|en vivo|remaster|explicit|feat\.?[^)\]]*|ft\.?[^)\]]*)[^)\]]*[\)\]]/gi, '')
    .replace(/\s+-\s+YouTube$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  let artist = rawArtist
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/\s*VEVO$/i, '')
    .trim();

  // If browser/YouTube put "Artist - Song" inside title with generic artist
  const genericArtists = new Set(['', 'brave', 'chrome', 'chromium', 'firefox', 'edge', 'msedge', 'youtube', 'youtube music', 'vlc']);
  if (genericArtists.has(artist.toLowerCase()) && title.includes(' - ')) {
    const [left, ...rest] = title.split(' - ');
    if (left.trim() && rest.join(' - ').trim()) {
      artist = left.trim();
      title = rest.join(' - ').trim();
    }
  }

  // Strip trailing "feat. ..." from title
  title = title.replace(/\s+(?:feat\.?|ft\.?)\s+.*$/i, '').trim();
  const primaryArtist = artist.split(/,|&|\sx\s|\sfeat\.?\s|\sft\.?\s/i)[0]?.trim() || artist;

  return { title: title || rawTitle.trim(), artist, primaryArtist };
}

interface LrcLibItem {
  trackName?: string;
  artistName?: string;
  duration?: number;
  syncedLyrics?: string;
  plainLyrics?: string;
}

function pickBestCandidate(items: LrcLibItem[], durationSec: number): LrcLibItem | null {
  if (!Array.isArray(items) || items.length === 0) return null;
  const synced = items.filter((i) => i.syncedLyrics && i.syncedLyrics.trim().length > 20);
  const pool = synced.length > 0 ? synced : items.filter((i) => i.plainLyrics && i.plainLyrics.trim().length > 20);
  if (pool.length === 0) return null;

  if (durationSec > 10) {
    pool.sort((a, b) => {
      const da = Math.abs((a.duration || durationSec) - durationSec);
      const db = Math.abs((b.duration || durationSec) - durationSec);
      return da - db;
    });
  }
  return pool[0];
}

function toResult(
  trackKey: string,
  item: LrcLibItem,
  durationSec: number,
): { result: LyricsResult; isTrueSynced: boolean } | null {
  if (item.syncedLyrics) {
    const lines = parseLrc(item.syncedLyrics);
    if (lines.length > 0) {
      return {
        isTrueSynced: true,
        result: {
          trackKey,
          synced: true,
          lines,
          plain: item.plainLyrics || '',
          source: 'lrclib',
        },
      };
    }
  }
  if (item.plainLyrics) {
    const lines = buildTimedFallbackFromPlain(item.plainLyrics, durationSec);
    if (lines.length > 0) {
      return {
        isTrueSynced: false,
        result: {
          trackKey,
          synced: true,
          lines,
          plain: item.plainLyrics,
          source: 'lrclib',
        },
      };
    }
  }
  return null;
}

async function fetchJson<T>(
  url: string,
  timeoutMs = 3800,
  externalSignal?: AbortSignal,
): Promise<T | null> {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) return null;
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const t = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'AuraIsland/2.0 (https://github.com/lxionel/aura-island)' },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

async function resolveLyricsUncached(
  trackKey: string,
  rawTitle: string,
  rawArtist: string,
  album: string,
  durationSec: number,
): Promise<LyricsResult> {
  const empty: LyricsResult = {
    trackKey,
    synced: false,
    lines: [],
    plain: '',
    source: 'none',
  };

  const { title, artist, primaryArtist } = cleanTrackMeta(rawTitle, rawArtist);
  if (!title) return empty;

  // Stage 1 + Stage 2 IN PARALLEL:
  // If /api/get returns true synced lyrics first (~450ms), abort /api/search immediately!
  // If /api/get misses (404), /api/search is already ~70% done -> saves ~600-900ms!
  if (primaryArtist) {
    const abortStage2 = new AbortController();
    // Omit strict duration on /api/get so stale/off-by-2s player duration never causes a 404!
    const p1 = new URLSearchParams({ track_name: title, artist_name: primaryArtist });
    if (album && album.toLowerCase() !== title.toLowerCase()) {
      p1.set('album_name', album);
    }

    const p2 = new URLSearchParams({ track_name: title, artist_name: primaryArtist });

    const stage1Promise = artist
      ? fetchJson<LrcLibItem>(`https://lrclib.net/api/get?${p1.toString()}`, 3200).then((item) =>
          item ? toResult(trackKey, item, durationSec) : null,
        )
      : Promise.resolve(null);

    const stage2Promise = fetchJson<LrcLibItem[]>(
      `https://lrclib.net/api/search?${p2.toString()}`,
      3800,
      abortStage2.signal,
    ).then((list) => {
      const best = list ? pickBestCandidate(list, durationSec) : null;
      return best ? toResult(trackKey, best, durationSec) : null;
    });

    // Wait for Stage 1 first (fastest endpoint); if it has true synced lyrics, win immediately!
    const s1 = await stage1Promise;
    if (s1?.isTrueSynced) {
      abortStage2.abort();
      cacheLyrics(trackKey, s1.result);
      return s1.result;
    }

    const s2 = await stage2Promise;
    if (s2?.isTrueSynced) {
      cacheLyrics(trackKey, s2.result);
      return s2.result;
    }
    if (s1) {
      cacheLyrics(trackKey, s1.result);
      return s1.result;
    }
    if (s2) {
      cacheLyrics(trackKey, s2.result);
      return s2.result;
    }
  }

  // Stage 3 + Stage 4 fallback (only when both exact & structured search miss)
  const queries: string[] = [];
  const q3 = `${title} ${primaryArtist}`.trim();
  if (q3) queries.push(q3);
  if (rawTitle.trim() !== title) {
    const q4 = `${rawTitle.trim()} ${primaryArtist}`.trim();
    if (q4 && q4 !== q3) queries.push(q4);
  }

  if (queries.length > 0) {
    const results = await Promise.all(
      queries.map((q) =>
        fetchJson<LrcLibItem[]>(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`, 3800),
      ),
    );
    const merged = results.flatMap((r) => (Array.isArray(r) ? r : []));
    const best = pickBestCandidate(merged, durationSec);
    if (best) {
      const parsed = toResult(trackKey, best, durationSec);
      if (parsed) {
        cacheLyrics(trackKey, parsed.result);
        return parsed.result;
      }
    }
  }

  // Never cache failures so retrying always gets a fresh chance
  return empty;
}

export async function fetchLyrics(
  rawTitle: string,
  rawArtist: string,
  album: string,
  durationSec: number,
): Promise<LyricsResult> {
  const trackKey = `${rawTitle}::${rawArtist}`.toLowerCase();
  const cached = lyricsCache.get(trackKey);
  if (cached) return cached;

  const existing = inFlightLyrics.get(trackKey);
  if (existing) return existing;

  const promise = resolveLyricsUncached(trackKey, rawTitle, rawArtist, album, durationSec).finally(
    () => {
      inFlightLyrics.delete(trackKey);
    },
  );
  inFlightLyrics.set(trackKey, promise);
  return promise;
}

/** Fire-and-forget prefetch triggered at t=0ms in main process as soon as a new song starts. */
export function prefetchLyrics(
  rawTitle: string,
  rawArtist: string,
  album: string,
  durationSec: number,
) {
  if (!rawTitle || rawTitle === 'Sin título') return;
  void fetchLyrics(rawTitle, rawArtist, album, durationSec);
}
