import { app, shell } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { UpdateInstallMode, UpdateState } from '../../src/shared/types';

const GITHUB_REPO = 'lxionel/aura-island';
const RELEASES_API = `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=8`;

interface GhAsset {
  name: string;
  size: number;
  browser_download_url: string;
}

interface GhRelease {
  tag_name: string;
  name: string;
  body: string;
  html_url: string;
  draft: boolean;
  prerelease: boolean;
  assets: GhAsset[];
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  pre: string;
}

function parseSemver(raw: string): ParsedSemver {
  const clean = (raw || '').trim().replace(/^v/i, '');
  const [core, ...preParts] = clean.split('-');
  const [maj = '0', min = '0', pat = '0'] = core.split('.');
  return {
    major: Number.parseInt(maj, 10) || 0,
    minor: Number.parseInt(min, 10) || 0,
    patch: Number.parseInt(pat, 10) || 0,
    pre: preParts.join('-').toLowerCase(),
  };
}

/** Returns > 0 if `a` is newer than `b`, 0 if equal, < 0 if older. */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  // Same core version: stable > prerelease; e.g. 2.0.3 > 2.0.3-beta
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && !pb.pre) return -1;
  if (pa.pre === pb.pre) return 0;
  return pa.pre.localeCompare(pb.pre, undefined, { numeric: true });
}

function detectInstallTarget(): { mode: UpdateInstallMode; linuxPkg: 'rpm' | 'deb' | 'appimage' } {
  if (process.platform === 'win32') {
    if (process.env.PORTABLE_EXECUTABLE_FILE) {
      return { mode: 'portable', linuxPkg: 'appimage' };
    }
    return { mode: 'nsis', linuxPkg: 'appimage' };
  }
  if (process.platform === 'linux') {
    if (process.env.APPIMAGE) {
      return { mode: 'appimage', linuxPkg: 'appimage' };
    }
    if (
      fs.existsSync('/etc/fedora-release') ||
      fs.existsSync('/etc/redhat-release') ||
      fs.existsSync('/etc/SuSE-release') ||
      fs.existsSync('/usr/bin/dnf')
    ) {
      return { mode: 'package', linuxPkg: 'rpm' };
    }
    if (fs.existsSync('/etc/debian_version') || fs.existsSync('/usr/bin/dpkg')) {
      return { mode: 'package', linuxPkg: 'deb' };
    }
    return { mode: 'package', linuxPkg: 'appimage' };
  }
  return { mode: 'manual', linuxPkg: 'appimage' };
}

function pickAsset(
  assets: GhAsset[],
  mode: UpdateInstallMode,
  linuxPkg: 'rpm' | 'deb' | 'appimage',
): GhAsset | null {
  if (!Array.isArray(assets) || assets.length === 0) return null;
  const lower = (a: GhAsset) => a.name.toLowerCase();

  if (mode === 'nsis') {
    return (
      assets.find((a) => lower(a).endsWith('.exe') && lower(a).includes('setup')) ||
      assets.find((a) => lower(a).endsWith('.exe')) ||
      null
    );
  }
  if (mode === 'portable') {
    return (
      assets.find((a) => lower(a).endsWith('.exe') && !lower(a).includes('setup')) ||
      assets.find((a) => lower(a).endsWith('.exe')) ||
      null
    );
  }
  if (mode === 'appimage') {
    return assets.find((a) => lower(a).endsWith('.appimage')) || null;
  }
  if (mode === 'package') {
    if (linuxPkg === 'rpm') {
      return (
        assets.find((a) => lower(a).endsWith('.rpm')) ||
        assets.find((a) => lower(a).endsWith('.appimage')) ||
        null
      );
    }
    if (linuxPkg === 'deb') {
      return (
        assets.find((a) => lower(a).endsWith('.deb')) ||
        assets.find((a) => lower(a).endsWith('.appimage')) ||
        null
      );
    }
    return assets.find((a) => lower(a).endsWith('.appimage')) || null;
  }
  return null;
}

export class AppUpdater {
  private state: UpdateState;
  private downloadUrl = '';
  private targetInfo = detectInstallTarget();
  private checkBusy = false;
  private downloadBusy = false;
  private notifiedTag = '';
  private startupTimer: NodeJS.Timeout | null = null;
  private periodicTimer: NodeJS.Timeout | null = null;
  private onChange: (state: UpdateState) => void;
  private onNotifyAvailable: (state: UpdateState) => void;
  private onBeforeQuitForInstall: () => void;

  constructor(opts: {
    onChange: (state: UpdateState) => void;
    onNotifyAvailable: (state: UpdateState) => void;
    onBeforeQuitForInstall: () => void;
  }) {
    this.onChange = opts.onChange;
    this.onNotifyAvailable = opts.onNotifyAvailable;
    this.onBeforeQuitForInstall = opts.onBeforeQuitForInstall;
    this.state = {
      currentVersion: app.getVersion(),
      phase: 'idle',
      latestVersion: '',
      releaseName: '',
      releaseUrl: `https://github.com/${GITHUB_REPO}/releases`,
      notes: '',
      assetName: '',
      assetSizeBytes: 0,
      progressPct: 0,
      downloadedPath: '',
      installMode: this.targetInfo.mode,
      error: '',
      checkedAt: 0,
    };
  }

  getState(): UpdateState {
    return { ...this.state };
  }

  private emit(patch: Partial<UpdateState>) {
    this.state = { ...this.state, ...patch };
    this.onChange(this.getState());
  }

  startAutoSchedule() {
    // Check gently 18s after startup (never delays boot) and every 6 hours
    this.startupTimer = setTimeout(() => {
      void this.check(true);
    }, 18_000);
    this.periodicTimer = setInterval(() => {
      void this.check(true);
    }, 6 * 60 * 60 * 1000);
  }

  stop() {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }
    if (this.periodicTimer) {
      clearInterval(this.periodicTimer);
      this.periodicTimer = null;
    }
  }

  openReleasePage() {
    void shell.openExternal(this.state.releaseUrl || `https://github.com/${GITHUB_REPO}/releases`);
  }

  async check(silent = false): Promise<UpdateState> {
    if (this.downloadBusy) return this.getState();
    if (this.checkBusy) return this.getState();
    this.checkBusy = true;

    if (!silent) {
      this.emit({ phase: 'checking', error: '' });
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(RELEASES_API, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `Aura-Island/${this.state.currentVersion}`,
        },
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (!res.ok) {
        throw new Error(`GitHub respondió ${res.status}`);
      }

      const releases = (await res.json()) as GhRelease[];
      const candidates = releases.filter((r) => !r.draft && Array.isArray(r.assets) && r.assets.length > 0);
      if (candidates.length === 0) {
        this.emit({ phase: 'up-to-date', checkedAt: Date.now(), error: '' });
        return this.getState();
      }

      // Pick highest semver release that has a matching asset for this platform
      candidates.sort((a, b) => compareSemver(b.tag_name, a.tag_name));
      const best = candidates.find(
        (r) => pickAsset(r.assets, this.targetInfo.mode, this.targetInfo.linuxPkg) !== null,
      ) || candidates[0];

      const bestVer = best.tag_name.replace(/^v/i, '');
      const cmp = compareSemver(bestVer, this.state.currentVersion);

      if (cmp <= 0) {
        this.emit({
          phase: 'up-to-date',
          latestVersion: bestVer,
          releaseName: best.name || best.tag_name,
          releaseUrl: best.html_url,
          checkedAt: Date.now(),
          error: '',
        });
        return this.getState();
      }

      const asset = pickAsset(best.assets, this.targetInfo.mode, this.targetInfo.linuxPkg);
      this.downloadUrl = asset?.browser_download_url || '';

      // If we already downloaded this exact version earlier in this session, keep downloaded state
      const alreadyDownloaded =
        this.state.phase === 'downloaded' &&
        this.state.latestVersion === bestVer &&
        this.state.downloadedPath &&
        fs.existsSync(this.state.downloadedPath);

      this.emit({
        phase: alreadyDownloaded ? 'downloaded' : 'available',
        latestVersion: bestVer,
        releaseName: best.name || `Aura Island v${bestVer}`,
        releaseUrl: best.html_url,
        notes: (best.body || '').slice(0, 600),
        assetName: asset?.name || '',
        assetSizeBytes: asset?.size || 0,
        installMode: asset ? this.targetInfo.mode : 'manual',
        progressPct: alreadyDownloaded ? 100 : 0,
        checkedAt: Date.now(),
        error: '',
      });

      if (this.notifiedTag !== best.tag_name) {
        this.notifiedTag = best.tag_name;
        this.onNotifyAvailable(this.getState());
      }
      return this.getState();
    } catch (err) {
      if (!silent) {
        this.emit({
          phase: 'error',
          error: err instanceof Error ? err.message : 'No se pudo comprobar actualizaciones',
          checkedAt: Date.now(),
        });
      }
      return this.getState();
    } finally {
      this.checkBusy = false;
    }
  }

  async download(): Promise<UpdateState> {
    if (this.downloadBusy) return this.getState();
    if (!this.downloadUrl || !this.state.assetName) {
      await this.check(false);
    }
    if (!this.downloadUrl || !this.state.assetName) {
      this.openReleasePage();
      return this.getState();
    }

    this.downloadBusy = true;
    this.emit({ phase: 'downloading', progressPct: 0, error: '' });

    let partPath = '';
    try {
      const targetDir =
        this.targetInfo.mode === 'nsis'
          ? path.join(os.tmpdir(), 'aura-island-updates')
          : this.targetInfo.mode === 'appimage' && process.env.APPIMAGE
            ? path.dirname(process.env.APPIMAGE)
            : app.getPath('downloads');

      fs.mkdirSync(targetDir, { recursive: true });
      const finalPath =
        this.targetInfo.mode === 'appimage' && process.env.APPIMAGE
          ? `${process.env.APPIMAGE}.new`
          : path.join(targetDir, this.state.assetName);
      partPath = `${finalPath}.part`;

      const res = await fetch(this.downloadUrl, {
        headers: { 'User-Agent': `Aura-Island/${this.state.currentVersion}` },
      });
      if (!res.ok || !res.body) {
        throw new Error(`Descarga fallida (${res.status})`);
      }

      const totalBytes =
        Number(res.headers.get('content-length')) || this.state.assetSizeBytes || 0;
      const writer = fs.createWriteStream(partPath);
      const reader = res.body.getReader();
      let received = 0;
      let lastEmitTs = 0;
      let lastEmitPct = -1;

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            received += value.byteLength;
            if (!writer.write(Buffer.from(value))) {
              await new Promise<void>((resolve) => writer.once('drain', resolve));
            }
            if (totalBytes > 0) {
              const pct = Math.min(99, Math.floor((received / totalBytes) * 100));
              const now = Date.now();
              if (pct !== lastEmitPct && (pct - lastEmitPct >= 2 || now - lastEmitTs >= 180)) {
                lastEmitPct = pct;
                lastEmitTs = now;
                this.emit({ progressPct: pct });
              }
            }
          }
        }
      } finally {
        await new Promise<void>((resolve, reject) => {
          writer.on('finish', resolve);
          writer.on('error', reject);
          writer.end();
        });
      }

      if (received === 0 || (this.state.assetSizeBytes > 0 && received < this.state.assetSizeBytes * 0.9)) {
        throw new Error('La descarga quedó incompleta');
      }

      if (fs.existsSync(finalPath)) {
        try {
          fs.unlinkSync(finalPath);
        } catch {
          // ignore
        }
      }
      fs.renameSync(partPath, finalPath);
      partPath = '';

      if (this.targetInfo.mode === 'appimage' || finalPath.toLowerCase().endsWith('.appimage')) {
        try {
          fs.chmodSync(finalPath, 0o755);
        } catch {
          // ignore
        }
      }

      this.emit({
        phase: 'downloaded',
        progressPct: 100,
        downloadedPath: finalPath,
        error: '',
      });
      return this.getState();
    } catch (err) {
      if (partPath && fs.existsSync(partPath)) {
        try {
          fs.unlinkSync(partPath);
        } catch {
          // ignore
        }
      }
      this.emit({
        phase: 'error',
        progressPct: 0,
        error: err instanceof Error ? err.message : 'Error al descargar actualización',
      });
      return this.getState();
    } finally {
      this.downloadBusy = false;
    }
  }

  async install(): Promise<boolean> {
    const file = this.state.downloadedPath;
    if (!file || !fs.existsSync(file)) {
      this.openReleasePage();
      return false;
    }

    this.emit({ phase: 'installing', error: '' });

    try {
      if (this.targetInfo.mode === 'nsis' && process.platform === 'win32') {
        // Silent NSIS update + auto-relaunch of Aura Island!
        const child = spawn(file, ['--updated', '--force-run', '/S'], {
          detached: true,
          stdio: 'ignore',
        });
        child.unref();
        this.onBeforeQuitForInstall();
        setTimeout(() => app.quit(), 250);
        return true;
      }

      if (this.targetInfo.mode === 'appimage' && process.env.APPIMAGE) {
        const liveAppImage = process.env.APPIMAGE;
        fs.chmodSync(file, 0o755);
        fs.renameSync(file, liveAppImage);
        this.onBeforeQuitForInstall();
        app.relaunch({ execPath: liveAppImage, args: ['--ozone-platform=x11'] });
        setTimeout(() => app.exit(0), 200);
        return true;
      }

      if (this.targetInfo.mode === 'portable') {
        shell.showItemInFolder(file);
        this.emit({ phase: 'downloaded' });
        return true;
      }

      // Linux .rpm / .deb -> open directly in Discover / GNOME Software and quit cleanly
      // so the package manager replaces app.asar without leaving a stale deleted process!
      const errMsg = await shell.openPath(file);
      if (errMsg) {
        shell.showItemInFolder(file);
        this.emit({ phase: 'downloaded' });
        return true;
      }
      this.onBeforeQuitForInstall();
      setTimeout(() => app.quit(), 750);
      return true;
    } catch (err) {
      this.emit({
        phase: 'error',
        error: err instanceof Error ? err.message : 'No se pudo iniciar la instalación',
      });
      return false;
    }
  }
}
