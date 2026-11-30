import type { LyricLine, LyricsResult } from '../../src/shared/types';

const lyricsCache = new Map<string, LyricsResult>();
const MAX_LYRICS_CACHE = 60;

function cacheLyrics(key: string, val: LyricsResult) {
  if (lyricsCache.size >= MAX_LYRICS_CACHE) {
    const oldest = lyricsCache.keys().next().value;
    if (oldest) lyricsCache.delete(oldest);
  }
  lyricsCache.set(key, val);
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
  const genericArtists = new Set(['', 'brave', 'chrome', 'chromium', 'firefox', 'youtube', 'youtube music', 'vlc']);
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

function toResult(trackKey: string, item: LrcLibItem, durationSec: number): LyricsResult | null {
  if (item.syncedLyrics) {
    const lines = parseLrc(item.syncedLyrics);
    if (lines.length > 0) {
      return {
        trackKey,
        synced: true,
        lines,
        plain: item.plainLyrics || '',
        source: 'lrclib',
      };
    }
  }
  if (item.plainLyrics) {
    const lines = buildTimedFallbackFromPlain(item.plainLyrics, durationSec);
    if (lines.length > 0) {
      return {
        trackKey,
        synced: true,
        lines,
        plain: item.plainLyrics,
        source: 'lrclib',
      };
    }
  }
  return null;
}

async function fetchJson<T>(url: string, timeoutMs = 4500): Promise<T | null> {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'AuraIsland/2.0 (https://github.com/aura-island)' },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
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

  const empty: LyricsResult = {
    trackKey,
    synced: false,
    lines: [],
    plain: '',
    source: 'none',
  };

  const { title, artist, primaryArtist } = cleanTrackMeta(rawTitle, rawArtist);
  if (!title) return empty;

  // Stage 1: Exact /api/get
  if (artist) {
    const p1 = new URLSearchParams({ track_name: title, artist_name: primaryArtist });
    if (album) p1.set('album_name', album);
    if (durationSec > 10) p1.set('duration', String(Math.round(durationSec)));
    const exact = await fetchJson<LrcLibItem>(`https://lrclib.net/api/get?${p1.toString()}`);
    if (exact) {
      const parsed = toResult(trackKey, exact, durationSec);
      if (parsed) {
        cacheLyrics(trackKey, parsed);
        return parsed;
      }
    }
  }

  // Stage 2: Structured /api/search with track_name + artist_name
  if (primaryArtist) {
    const p2 = new URLSearchParams({ track_name: title, artist_name: primaryArtist });
    const list2 = await fetchJson<LrcLibItem[]>(`https://lrclib.net/api/search?${p2.toString()}`);
    const best2 = list2 ? pickBestCandidate(list2, durationSec) : null;
    if (best2) {
      const parsed = toResult(trackKey, best2, durationSec);
      if (parsed) {
        cacheLyrics(trackKey, parsed);
        return parsed;
      }
    }
  }

  // Stage 3: Broad /api/search?q=<title> <primaryArtist>
  const q3 = `${title} ${primaryArtist}`.trim();
  const list3 = await fetchJson<LrcLibItem[]>(
    `https://lrclib.net/api/search?q=${encodeURIComponent(q3)}`,
  );
  const best3 = list3 ? pickBestCandidate(list3, durationSec) : null;
  if (best3) {
    const parsed = toResult(trackKey, best3, durationSec);
    if (parsed) {
      cacheLyrics(trackKey, parsed);
      return parsed;
    }
  }

  // Stage 4: Raw title fallback (catches stylized titles like "L a k e n o s h i")
  if (rawTitle.trim() !== title) {
    const q4 = `${rawTitle.trim()} ${primaryArtist}`.trim();
    const list4 = await fetchJson<LrcLibItem[]>(
      `https://lrclib.net/api/search?q=${encodeURIComponent(q4)}`,
    );
    const best4 = list4 ? pickBestCandidate(list4, durationSec) : null;
    if (best4) {
      const parsed = toResult(trackKey, best4, durationSec);
      if (parsed) {
        cacheLyrics(trackKey, parsed);
        return parsed;
      }
    }
  }

  // Never cache failures so retrying or toggling lyrics always gets a fresh chance!
  return empty;
}
