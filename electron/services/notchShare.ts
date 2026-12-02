import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import QRCode from 'qrcode';
import type { ShareSessionState } from '../../src/shared/types';

const SHARE_TTL_MS = 5 * 60 * 1000; // 5 minutes auto-expiry

const MIME_MAP: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.zip': 'application/zip',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.apk': 'application/vnd.android.package-archive',
};

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif']);

/** Generates a modern iOS-style rounded-dot vector QR SVG with smooth rounded finder eyes (100% ISO/IEC 18004 compliant). */
function generateRoundedDotQrSvg(content: string): string {
  const qr = QRCode.create(content, { errorCorrectionLevel: 'M' });
  const size = qr.modules.size;
  const data = qr.modules.data;
  const margin = 2;
  const viewSize = size + margin * 2;

  const isFinder = (r: number, c: number) =>
    (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7);

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}" shape-rendering="geometricPrecision">`,
    `<rect width="${viewSize}" height="${viewSize}" fill="#f8fafc"/>`,
  ];

  // 3 smooth rounded finder eyes (exact 7x7 module outer ring + 3x3 inner eye geometry)
  const finders: Array<[number, number]> = [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ];
  for (const [fr, fc] of finders) {
    parts.push(
      `<rect x="${fc + margin + 0.5}" y="${fr + margin + 0.5}" width="6" height="6" rx="1.65" fill="none" stroke="#09090b" stroke-width="1"/>`,
    );
    parts.push(
      `<rect x="${fc + margin + 2}" y="${fr + margin + 2}" width="3" height="3" rx="0.85" fill="#09090b"/>`,
    );
  }

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!isFinder(r, c) && data[r * size + c]) {
        parts.push(`<circle cx="${c + margin + 0.5}" cy="${r + margin + 0.5}" r="0.43" fill="#09090b"/>`);
      }
    }
  }

  parts.push('</svg>');
  return parts.join('');
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function isVirtualAdapter(name: string): boolean {
  const n = name.toLowerCase();
  return (
    n.startsWith('docker') ||
    n.startsWith('br-') ||
    n.startsWith('virbr') ||
    n.startsWith('veth') ||
    n.startsWith('tun') ||
    n.startsWith('tap') ||
    n.startsWith('wg') ||
    n.startsWith('tailscale') ||
    n.startsWith('zt') ||
    n.startsWith('vbox') ||
    n.startsWith('vmnet') ||
    n.startsWith('utun') ||
    n.includes('vethernet') ||
    n.includes('wsl') ||
    n.includes('hyper-v') ||
    n.includes('virtual') ||
    n.includes('loopback')
  );
}

function isPrivateLan(ip: string): boolean {
  if (ip.startsWith('192.168.')) return true;
  if (ip.startsWith('10.')) return true;
  if (ip.startsWith('172.')) {
    const second = Number(ip.split('.')[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

/** Finds the highest-priority local Wi-Fi / LAN IPv4 address so phones on the same Wi-Fi connect immediately. */
export function getBestLanIp(): string | null {
  const ifaces = os.networkInterfaces();
  const candidates: Array<{ ip: string; score: number }> = [];

  for (const [name, addrs] of Object.entries(ifaces)) {
    if (!addrs) continue;
    const lower = name.toLowerCase();
    const virt = isVirtualAdapter(lower);

    for (const addr of addrs) {
      if (addr.internal || addr.family !== 'IPv4') continue;
      if (addr.address.startsWith('169.254.')) continue; // link-local APIPA

      let score = 0;
      if (!virt) score += 100;
      if (isPrivateLan(addr.address)) score += 50;
      if (addr.address.startsWith('192.168.')) score += 20;
      if (
        lower.startsWith('wl') ||
        lower.includes('wi-fi') ||
        lower.includes('wifi') ||
        lower.includes('wireless')
      ) {
        score += 30;
      } else if (lower.startsWith('en') || lower.startsWith('eth') || lower.includes('ethernet')) {
        score += 20;
      }
      candidates.push({ ip: addr.address, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.ip ?? null;
}

function buildMobileHtml(fileName: string, fileSize: number, downloadPath: string, isImage: boolean): string {
  const safeName = escapeHtml(fileName);
  const ext = (path.extname(fileName).replace('.', '') || 'ARCHIVO').toUpperCase().slice(0, 8);
  const sizeLabel = escapeHtml(formatBytes(fileSize));
  const previewBlock = isImage
    ? `<div class="preview"><img src="${downloadPath}?inline=1" alt="${safeName}" /></div>`
    : `<div class="icon-wrap"><svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/></svg></div>`;

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>${safeName} · Aura Island</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    min-height: 100svh;
    background: #000000;
    color: #ffffff;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
    -webkit-font-smoothing: antialiased;
  }
  .card {
    width: 100%;
    max-width: 390px;
    background: linear-gradient(180deg, #121216 0%, #09090b 100%);
    border: 1px solid rgba(255,255,255,0.1);
    border-radius: 28px;
    padding: 24px 22px;
    box-shadow: 0 24px 60px rgba(0,0,0,0.85);
    text-align: center;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 5px 12px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid rgba(255, 255, 255, 0.12);
    color: rgba(255, 255, 255, 0.78);
    font-size: 11.5px;
    font-weight: 600;
    margin-bottom: 18px;
  }
  .preview {
    width: 100%;
    max-height: 240px;
    border-radius: 18px;
    overflow: hidden;
    background: rgba(255,255,255,0.04);
    border: 1px solid rgba(255,255,255,0.08);
    margin-bottom: 18px;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .preview img {
    width: 100%;
    max-height: 240px;
    object-fit: contain;
    display: block;
  }
  .icon-wrap {
    width: 82px;
    height: 82px;
    margin: 4px auto 18px;
    border-radius: 22px;
    background: rgba(255,255,255,0.06);
    border: 1px solid rgba(255,255,255,0.1);
    color: #e4e4e7;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .name {
    font-size: 17px;
    font-weight: 700;
    line-height: 1.3;
    word-break: break-word;
    margin-bottom: 8px;
  }
  .meta {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: rgba(255,255,255,0.55);
    font-size: 13px;
    margin-bottom: 22px;
  }
  .ext {
    padding: 2px 8px;
    border-radius: 999px;
    background: rgba(255,255,255,0.08);
    color: rgba(255,255,255,0.85);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.04em;
  }
  .btn {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    width: 100%;
    padding: 15px 18px;
    border-radius: 16px;
    background: #ffffff;
    color: #09090b;
    font-size: 15px;
    font-weight: 700;
    text-decoration: none;
    transition: transform 0.12s ease, opacity 0.12s ease;
  }
  .btn:active { transform: scale(0.98); opacity: 0.9; }
  .foot {
    margin-top: 16px;
    font-size: 11.5px;
    color: rgba(255,255,255,0.38);
  }
</style>
</head>
<body>
  <main class="card">
    <div class="badge"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13a10 10 0 0 1 14 0"/><path d="M8.5 16.5a5 5 0 0 1 7 0"/><path d="M2 8.82a15 15 0 0 1 20 0"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg>Aura Island · Wi-Fi local</div>
    ${previewBlock}
    <h1 class="name">${safeName}</h1>
    <div class="meta"><span class="ext">${escapeHtml(ext)}</span><span>${sizeLabel}</span></div>
    <a class="btn" href="${downloadPath}" download="${safeName}">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
      Descargar archivo
    </a>
    <p class="foot">Transferencia directa en tu red local · Sin nube ni compresión</p>
  </main>
</body>
</html>`;
}

export class NotchShareService {
  private server: http.Server | null = null;
  private sockets = new Set<Socket>();
  private expiryTimer: NodeJS.Timeout | null = null;
  private state: ShareSessionState | null = null;
  private onChange: (state: ShareSessionState | null) => void;
  private makeImagePreview?: (filePath: string) => string;

  constructor(
    onChange: (state: ShareSessionState | null) => void,
    makeImagePreview?: (filePath: string) => string,
  ) {
    this.onChange = onChange;
    this.makeImagePreview = makeImagePreview;
  }

  getState(): ShareSessionState | null {
    return this.state ? { ...this.state } : null;
  }

  private emit() {
    this.onChange(this.getState());
  }

  private armExpiry() {
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    if (!this.state) return;
    this.state.expiresAt = Date.now() + SHARE_TTL_MS;
    this.expiryTimer = setTimeout(() => {
      this.stop();
    }, SHARE_TTL_MS);
  }

  async start(filePath: string): Promise<ShareSessionState> {
    this.stop();

    if (!filePath || !fs.existsSync(filePath)) {
      return {
        active: false,
        fileName: '',
        filePath: filePath || '',
        fileSize: 0,
        fileExt: '',
        previewDataUrl: '',
        url: '',
        ip: '',
        port: 0,
        qrDataUrl: '',
        expiresAt: 0,
        ttlMs: SHARE_TTL_MS,
        visits: 0,
        downloads: 0,
        error: 'El archivo ya no existe en el disco.',
      };
    }

    let st: fs.Stats;
    try {
      st = fs.statSync(filePath);
      if (!st.isFile()) {
        throw new Error('Solo se pueden compartir archivos (no carpetas).');
      }
    } catch (err) {
      return {
        active: false,
        fileName: path.basename(filePath),
        filePath,
        fileSize: 0,
        fileExt: path.extname(filePath).replace('.', '').toUpperCase().slice(0, 6),
        previewDataUrl: '',
        url: '',
        ip: '',
        port: 0,
        qrDataUrl: '',
        expiresAt: 0,
        ttlMs: SHARE_TTL_MS,
        visits: 0,
        downloads: 0,
        error: err instanceof Error ? err.message : 'No se pudo leer el archivo.',
      };
    }

    const lanIp = getBestLanIp();
    if (!lanIp) {
      return {
        active: false,
        fileName: path.basename(filePath),
        filePath,
        fileSize: st.size,
        fileExt: path.extname(filePath).replace('.', '').toUpperCase().slice(0, 6),
        previewDataUrl: '',
        url: '',
        ip: '',
        port: 0,
        qrDataUrl: '',
        expiresAt: 0,
        ttlMs: SHARE_TTL_MS,
        visits: 0,
        downloads: 0,
        error: 'Conéctate a una red Wi-Fi o LAN para compartir por QR.',
      };
    }

    const token = crypto.randomBytes(16).toString('hex');
    const fileName = path.basename(filePath);
    const ext = path.extname(fileName).toLowerCase();
    const mime = MIME_MAP[ext] || 'application/octet-stream';
    const isImage = IMAGE_EXTS.has(ext);
    const pageRoute = `/s/${token}`;
    const dlRoute = `/d/${token}`;
    const mobileHtml = buildMobileHtml(fileName, st.size, dlRoute, isImage);

    const server = http.createServer((req, res) => {
      try {
        if (!this.state || !this.state.active || !req.url) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Enlace expirado');
          return;
        }

        const parsed = new URL(req.url, 'http://localhost');
        const pathname = parsed.pathname;

        if (pathname === pageRoute && (req.method === 'GET' || req.method === 'HEAD')) {
          this.state.visits += 1;
          this.armExpiry();
          this.emit();
          const body = Buffer.from(mobileHtml, 'utf8');
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Length': body.byteLength,
            'Cache-Control': 'no-store',
          });
          if (req.method === 'HEAD') res.end();
          else res.end(body);
          return;
        }

        if (pathname === dlRoute && (req.method === 'GET' || req.method === 'HEAD')) {
          if (!fs.existsSync(filePath)) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Archivo no encontrado');
            return;
          }
          const curStat = fs.statSync(filePath);
          const total = curStat.size;
          const inline = parsed.searchParams.get('inline') === '1';
          const asciiFallback = fileName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
          const disposition = inline
            ? 'inline'
            : `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;

          const rangeHeader = req.headers.range;
          let start = 0;
          let end = total > 0 ? total - 1 : 0;
          let statusCode = 200;

          if (rangeHeader && total > 0) {
            const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
            if (match) {
              const s = match[1] ? parseInt(match[1], 10) : 0;
              const e = match[2] ? parseInt(match[2], 10) : total - 1;
              if (!Number.isNaN(s) && !Number.isNaN(e) && s >= 0 && e >= s && e < total) {
                start = s;
                end = e;
                statusCode = 206;
              }
            }
          }

          if (!inline && req.method === 'GET' && start === 0) {
            this.state.downloads += 1;
            this.armExpiry();
            this.emit();
          }

          const headers: http.OutgoingHttpHeaders = {
            'Content-Type': mime,
            'Content-Disposition': disposition,
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'no-store',
          };

          if (total === 0) {
            headers['Content-Length'] = 0;
            res.writeHead(200, headers);
            res.end();
            return;
          }

          headers['Content-Length'] = end - start + 1;
          if (statusCode === 206) {
            headers['Content-Range'] = `bytes ${start}-${end}/${total}`;
          }

          res.writeHead(statusCode, headers);
          if (req.method === 'HEAD') {
            res.end();
            return;
          }

          const stream = fs.createReadStream(filePath, { start, end });
          stream.on('error', () => {
            try {
              res.end();
            } catch {
              // ignore
            }
          });
          stream.pipe(res);
          return;
        }

        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
      } catch {
        try {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Internal Error');
        } catch {
          // ignore
        }
      }
    });

    server.on('connection', (sock: Socket) => {
      this.sockets.add(sock);
      sock.on('close', () => this.sockets.delete(sock));
    });

    const port = await new Promise<number>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '0.0.0.0', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') resolve(addr.port);
        else reject(new Error('No se pudo abrir puerto local'));
      });
    });

    this.server = server;
    const url = `http://${lanIp}:${port}${pageRoute}`;
    const svg = generateRoundedDotQrSvg(url);
    const qrDataUrl = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
    const fileExt = (ext.replace('.', '') || 'FILE').toUpperCase().slice(0, 6);
    let previewDataUrl = '';
    if (isImage && this.makeImagePreview) {
      try {
        previewDataUrl = this.makeImagePreview(filePath) || '';
      } catch {
        previewDataUrl = '';
      }
    }

    this.state = {
      active: true,
      fileName,
      filePath,
      fileSize: st.size,
      fileExt,
      previewDataUrl,
      url,
      ip: lanIp,
      port,
      qrDataUrl,
      expiresAt: Date.now() + SHARE_TTL_MS,
      ttlMs: SHARE_TTL_MS,
      visits: 0,
      downloads: 0,
    };
    this.armExpiry();
    this.emit();
    return this.getState()!;
  }

  stop() {
    if (this.expiryTimer) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }
    if (this.server) {
      const srv = this.server;
      this.server = null;
      for (const sock of this.sockets) {
        try {
          sock.destroy();
        } catch {
          // ignore
        }
      }
      this.sockets.clear();
      try {
        srv.close();
      } catch {
        // ignore
      }
    }
    const wasActive = this.state !== null;
    this.state = null;
    if (wasActive) this.emit();
  }
}
