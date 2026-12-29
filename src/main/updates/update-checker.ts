import type { UpdateInfo } from '../../shared/types';

export const DEFAULT_REPO_SLUG = 'colinlevine/multichat';
export const DEFAULT_TIMEOUT_MS = 8_000;
export const DEFAULT_POLL_INTERVAL_MS = 6 * 60 * 60 * 1000;

const SEMVER_PATTERN = /^[vV]?(\d+)\.(\d+)\.(\d+)$/;

interface GitHubLatestReleaseResponse {
  tag_name?: unknown;
  html_url?: unknown;
  name?: unknown;
  draft?: unknown;
  prerelease?: unknown;
}

export interface UpdateCheckerOptions {
  currentVersion: string;
  repoSlug?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  pollIntervalMs?: number;
}

export function getCanonicalReleasesUrl(repoSlug: string = DEFAULT_REPO_SLUG): string {
  return `https://github.com/${repoSlug}/releases/latest`;
}

export function parseSemver(raw: string): [number, number, number] | null {
  const match = SEMVER_PATTERN.exec(raw.trim());
  if (!match) {
    return null;
  }

  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);

  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }

  return [major, minor, patch];
}

export function compareSemver(a: string, b: string): number | null {
  const parsedA = parseSemver(a);
  const parsedB = parseSemver(b);
  if (!parsedA || !parsedB) {
    return null;
  }

  for (let i = 0; i < 3; i += 1) {
    if (parsedA[i] > parsedB[i]) return 1;
    if (parsedA[i] < parsedB[i]) return -1;
  }

  return 0;
}

export function isAllowedReleaseUrl(url: string, repoSlug: string = DEFAULT_REPO_SLUG): boolean {
  if (!url || !repoSlug) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname !== 'github.com' ||
    parsed.port !== '' ||
    parsed.username !== '' ||
    parsed.password !== ''
  ) {
    return false;
  }

  return parsed.pathname.startsWith(`/${repoSlug}/releases/`);
}

function formatSemver(parts: [number, number, number]): string {
  return `${parts[0]}.${parts[1]}.${parts[2]}`;
}

export class UpdateChecker {
  private readonly currentVersion: string;
  private readonly repoSlug: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly pollIntervalMs: number;

  private latestUpdate: UpdateInfo | null = null;
  private lastEmittedVersion: string | null = null;
  private readonly listeners = new Set<(info: UpdateInfo) => void>();
  private readonly activeControllers = new Set<AbortController>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private started = false;
  private stopped = false;

  constructor(options: UpdateCheckerOptions) {
    this.currentVersion = options.currentVersion;
    this.repoSlug = options.repoSlug ?? DEFAULT_REPO_SLUG;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  }

  getLatestUpdate(): UpdateInfo | null {
    return this.latestUpdate;
  }

  getReleaseUrl(): string {
    const candidate = this.latestUpdate?.releaseUrl;
    if (candidate && isAllowedReleaseUrl(candidate, this.repoSlug)) {
      return candidate;
    }
    return getCanonicalReleasesUrl(this.repoSlug);
  }

  onUpdateAvailable(cb: (info: UpdateInfo) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  start(): void {
    if (this.started) {
      return;
    }

    this.started = true;
    this.stopped = false;
    void this.checkNow();

    if (this.pollIntervalMs > 0) {
      this.pollTimer = setInterval(() => {
        void this.checkNow();
      }, this.pollIntervalMs);
      this.pollTimer.unref?.();
    }
  }

  stop(): void {
    this.stopped = true;
    this.started = false;

    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }

    for (const controller of this.activeControllers) {
      controller.abort();
    }
    this.activeControllers.clear();
  }

  async checkNow(): Promise<UpdateInfo | null> {
    if (this.stopped || typeof this.fetchImpl !== 'function') {
      return null;
    }

    const currentParsed = parseSemver(this.currentVersion);
    if (!currentParsed) {
      return null;
    }
    const normalizedCurrent = formatSemver(currentParsed);

    const controller = new AbortController();
    this.activeControllers.add(controller);

    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    if (this.timeoutMs > 0) {
      timeoutHandle = setTimeout(() => {
        controller.abort();
      }, this.timeoutMs);
      timeoutHandle.unref?.();
    }

    try {
      const response = await this.fetchImpl(
        `https://api.github.com/repos/${this.repoSlug}/releases/latest`,
        {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': `multichat/${normalizedCurrent}`,
          },
          signal: controller.signal,
        },
      );

      if (this.stopped || !response || !response.ok) {
        return null;
      }

      const rawData: unknown = await response.json();
      if (this.stopped || !rawData || typeof rawData !== 'object') {
        return null;
      }

      const payload = rawData as GitHubLatestReleaseResponse;
      if (payload.draft === true || payload.prerelease === true) {
        return null;
      }

      if (typeof payload.tag_name !== 'string') {
        return null;
      }

      const latestParsed = parseSemver(payload.tag_name);
      if (!latestParsed) {
        return null;
      }

      const normalizedLatest = formatSemver(latestParsed);
      const cmp = compareSemver(normalizedLatest, normalizedCurrent);
      if (cmp === null || cmp <= 0) {
        return null;
      }

      const candidateUrl = typeof payload.html_url === 'string' ? payload.html_url : '';
      const releaseUrl = isAllowedReleaseUrl(candidateUrl, this.repoSlug)
        ? candidateUrl
        : getCanonicalReleasesUrl(this.repoSlug);

      const trimmedName = typeof payload.name === 'string' ? payload.name.trim() : '';
      const info: UpdateInfo = {
        currentVersion: normalizedCurrent,
        latestVersion: normalizedLatest,
        releaseUrl,
        ...(trimmedName ? { releaseName: trimmedName } : {}),
      };

      if (this.stopped) {
        return null;
      }

      this.latestUpdate = info;
      if (this.lastEmittedVersion !== info.latestVersion) {
        this.lastEmittedVersion = info.latestVersion;
        for (const listener of [...this.listeners]) {
          try {
            listener(info);
          } catch {
            // Listener failures must never crash the background update check.
          }
        }
      }

      return info;
    } catch {
      return null;
    } finally {
      if (timeoutHandle !== null) {
        clearTimeout(timeoutHandle);
      }
      this.activeControllers.delete(controller);
    }
  }
}
