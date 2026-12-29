import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UpdateInfo } from '../../src/shared/types';
import {
  DEFAULT_REPO_SLUG,
  UpdateChecker,
  compareSemver,
  getCanonicalReleasesUrl,
  isAllowedReleaseUrl,
  parseSemver,
} from '../../src/main/updates';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('parseSemver', () => {
  it('parses standard semver strings with optional v/V prefix and whitespace', () => {
    expect(parseSemver('0.1.0')).toEqual([0, 1, 0]);
    expect(parseSemver('v0.2.0')).toEqual([0, 2, 0]);
    expect(parseSemver('V1.2.3')).toEqual([1, 2, 3]);
    expect(parseSemver('  v0.10.25  ')).toEqual([0, 10, 25]);
    expect(parseSemver('0.0.0')).toEqual([0, 0, 0]);
  });

  it('rejects prereleases, build metadata, and malformed strings', () => {
    expect(parseSemver('0.2.0-beta.1')).toBeNull();
    expect(parseSemver('v0.2.0-rc.1')).toBeNull();
    expect(parseSemver('0.2.0+build.123')).toBeNull();
    expect(parseSemver('0.2')).toBeNull();
    expect(parseSemver('0.2.0.1')).toBeNull();
    expect(parseSemver('vv0.2.0')).toBeNull();
    expect(parseSemver('-0.2.0')).toBeNull();
    expect(parseSemver('latest')).toBeNull();
    expect(parseSemver('')).toBeNull();
  });
});

describe('compareSemver', () => {
  it('compares major, minor, and patch bumps numerically', () => {
    expect(compareSemver('1.0.0', '0.99.99')).toBe(1);
    expect(compareSemver('0.2.0', '0.1.0')).toBe(1);
    expect(compareSemver('0.1.1', '0.1.0')).toBe(1);
    expect(compareSemver('0.10.0', '0.2.0')).toBe(1);
    expect(compareSemver('0.1.10', '0.1.2')).toBe(1);
  });

  it('handles equal and older versions including leading v prefix', () => {
    expect(compareSemver('0.1.0', '0.1.0')).toBe(0);
    expect(compareSemver('v0.1.0', '0.1.0')).toBe(0);
    expect(compareSemver('0.1.0', '0.2.0')).toBe(-1);
    expect(compareSemver('0.2.0', '0.10.0')).toBe(-1);
  });

  it('returns null if either version is invalid or a prerelease', () => {
    expect(compareSemver('0.2.0-beta.1', '0.1.0')).toBeNull();
    expect(compareSemver('0.2.0', 'not-a-version')).toBeNull();
    expect(compareSemver('', '0.1.0')).toBeNull();
  });
});

describe('isAllowedReleaseUrl and getCanonicalReleasesUrl', () => {
  it('returns the README download & install URL for default and custom repo slugs', () => {
    expect(getCanonicalReleasesUrl()).toBe(
      `https://github.com/${DEFAULT_REPO_SLUG}#download--install`,
    );
    expect(getCanonicalReleasesUrl('acme/app')).toBe(
      'https://github.com/acme/app#download--install',
    );
  });

  it('allows the README install anchor and release URLs under the expected GitHub repository', () => {
    expect(isAllowedReleaseUrl('https://github.com/colinlevine/multichat#download--install')).toBe(
      true,
    );
    expect(
      isAllowedReleaseUrl('https://github.com/colinlevine/multichat/releases/tag/v0.2.0'),
    ).toBe(true);
    expect(
      isAllowedReleaseUrl('https://github.com/colinlevine/multichat/releases/latest'),
    ).toBe(true);
    expect(isAllowedReleaseUrl('https://github.com/acme/app#download--install', 'acme/app')).toBe(
      true,
    );
    expect(
      isAllowedReleaseUrl('https://github.com/acme/app/releases/tag/v1.0.0', 'acme/app'),
    ).toBe(true);
  });

  it('rejects non-HTTPS, other repos, spoofing, path traversal, and dangerous schemes', () => {
    expect(
      isAllowedReleaseUrl('http://github.com/colinlevine/multichat/releases/tag/v0.2.0'),
    ).toBe(false);
    expect(
      isAllowedReleaseUrl('https://github.com/someoneelse/multichat/releases/tag/v0.2.0'),
    ).toBe(false);
    expect(
      isAllowedReleaseUrl('https://github.com/colinlevine/other/releases/tag/v0.2.0'),
    ).toBe(false);
    expect(
      isAllowedReleaseUrl('https://evil.github.com/colinlevine/multichat/releases/tag/v0.2.0'),
    ).toBe(false);
    expect(
      isAllowedReleaseUrl('https://github.com.evil.com/colinlevine/multichat/releases/tag/v0.2.0'),
    ).toBe(false);
    expect(
      isAllowedReleaseUrl(
        'https://github.com/colinlevine/multichat/releases/../../other/repo/releases/tag/v1.0.0',
      ),
    ).toBe(false);
    expect(
      isAllowedReleaseUrl('https://user:pass@github.com/colinlevine/multichat/releases/latest'),
    ).toBe(false);
    expect(
      isAllowedReleaseUrl('https://github.com:8443/colinlevine/multichat/releases/latest'),
    ).toBe(false);
    expect(isAllowedReleaseUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedReleaseUrl('file:///etc/passwd')).toBe(false);
    expect(isAllowedReleaseUrl('not a url')).toBe(false);
    expect(isAllowedReleaseUrl('')).toBe(false);
  });
});

describe('UpdateChecker', () => {
  it('detects a newer release, sends expected headers, normalizes versions, and dedupes notifications', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () =>
      makeJsonResponse({
        tag_name: 'v0.2.0',
        html_url: 'https://github.com/colinlevine/multichat/releases/tag/v0.2.0',
        name: '  multichat v0.2.0  ',
        draft: false,
        prerelease: false,
      }),
    );

    const checker = new UpdateChecker({
      currentVersion: 'v0.1.0',
      fetchImpl: fetchMock,
    });

    expect(checker.getLatestUpdate()).toBeNull();
    expect(checker.getReleaseUrl()).toBe(getCanonicalReleasesUrl());

    const received: UpdateInfo[] = [];
    const unsubscribe = checker.onUpdateAvailable((info) => {
      received.push(info);
    });

    const first = await checker.checkNow();
    expect(first).toEqual({
      currentVersion: '0.1.0',
      latestVersion: '0.2.0',
      releaseUrl: 'https://github.com/colinlevine/multichat#download--install',
      releaseName: 'multichat v0.2.0',
    });
    expect(checker.getLatestUpdate()).toEqual(first);
    expect(checker.getReleaseUrl()).toBe(
      'https://github.com/colinlevine/multichat#download--install',
    );
    expect(received).toHaveLength(1);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [requestUrl, requestInit] = fetchMock.mock.calls[0];
    expect(requestUrl).toBe('https://api.github.com/repos/colinlevine/multichat/releases/latest');
    expect(requestInit?.headers).toEqual({
      Accept: 'application/vnd.github+json',
      'User-Agent': 'multichat/0.1.0',
    });
    expect(requestInit?.signal).toBeInstanceOf(AbortSignal);

    // Repeated check returning the same version should not emit again.
    const second = await checker.checkNow();
    expect(second).toEqual(first);
    expect(received).toHaveLength(1);

    // Newer version later should emit again.
    fetchMock.mockImplementationOnce(async () =>
      makeJsonResponse({
        tag_name: 'v0.3.0',
        html_url: 'https://github.com/colinlevine/multichat/releases/tag/v0.3.0',
        name: '',
        draft: false,
        prerelease: false,
      }),
    );

    const third = await checker.checkNow();
    expect(third).toEqual({
      currentVersion: '0.1.0',
      latestVersion: '0.3.0',
      releaseUrl: 'https://github.com/colinlevine/multichat#download--install',
    });
    expect(received).toHaveLength(2);
    expect(received[1]?.latestVersion).toBe('0.3.0');

    // Unsubscribed listener receives no more notifications.
    unsubscribe();
    fetchMock.mockImplementationOnce(async () =>
      makeJsonResponse({
        tag_name: 'v0.4.0',
        html_url: 'https://github.com/colinlevine/multichat/releases/tag/v0.4.0',
        draft: false,
        prerelease: false,
      }),
    );
    await checker.checkNow();
    expect(received).toHaveLength(2);
  });

  it('ignores equal, older, draft, prerelease, and non-semver releases', async () => {
    const payloads = [
      { tag_name: 'v0.2.0', draft: false, prerelease: false },
      { tag_name: 'v0.1.9', draft: false, prerelease: false },
      { tag_name: 'v0.3.0', draft: true, prerelease: false },
      { tag_name: 'v0.3.0', draft: false, prerelease: true },
      { tag_name: 'v0.3.0-beta.1', draft: false, prerelease: false },
      { tag_name: 'nightly', draft: false, prerelease: false },
      { draft: false, prerelease: false },
    ];

    for (const payload of payloads) {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(makeJsonResponse(payload));
      const checker = new UpdateChecker({
        currentVersion: '0.2.0',
        fetchImpl: fetchMock,
      });
      const listener = vi.fn();
      checker.onUpdateAvailable(listener);

      expect(await checker.checkNow()).toBeNull();
      expect(checker.getLatestUpdate()).toBeNull();
      expect(listener).not.toHaveBeenCalled();
    }
  });

  it('always points to the canonical README install section regardless of html_url', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      makeJsonResponse({
        tag_name: 'v0.2.0',
        html_url: 'https://evil.example.com/phishing',
        draft: false,
        prerelease: false,
      }),
    );

    const checker = new UpdateChecker({
      currentVersion: '0.1.0',
      fetchImpl: fetchMock,
    });

    const info = await checker.checkNow();
    expect(info).toEqual({
      currentVersion: '0.1.0',
      latestVersion: '0.2.0',
      releaseUrl: 'https://github.com/colinlevine/multichat#download--install',
    });
    expect(checker.getReleaseUrl()).toBe(
      'https://github.com/colinlevine/multichat#download--install',
    );
  });

  it('silently returns null on HTTP errors, network errors, invalid JSON, and timeouts', async () => {
    const errorFetches: Array<typeof fetch> = [
      vi.fn<typeof fetch>().mockResolvedValue(makeJsonResponse({ message: 'Not Found' }, 404)),
      vi.fn<typeof fetch>().mockResolvedValue(makeJsonResponse({ message: 'Rate limited' }, 403)),
      vi.fn<typeof fetch>().mockResolvedValue(makeJsonResponse({ message: 'Server error' }, 500)),
      vi.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed')),
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response('not-valid-json', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
      vi.fn<typeof fetch>().mockResolvedValue(makeJsonResponse(null, 200)),
    ];

    for (const fetchImpl of errorFetches) {
      const checker = new UpdateChecker({
        currentVersion: '0.1.0',
        fetchImpl,
      });
      const listener = vi.fn();
      checker.onUpdateAvailable(listener);

      await expect(checker.checkNow()).resolves.toBeNull();
      expect(checker.getLatestUpdate()).toBeNull();
      expect(listener).not.toHaveBeenCalled();
    }
  });

  it('aborts hung requests after timeoutMs and returns null', async () => {
    vi.useFakeTimers();

    const fetchMock = vi.fn<typeof fetch>().mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
        }),
    );

    const checker = new UpdateChecker({
      currentVersion: '0.1.0',
      fetchImpl: fetchMock,
      timeoutMs: 1_000,
    });

    const pending = checker.checkNow();
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(pending).resolves.toBeNull();
  });

  it('runs immediate check on start(), polls on interval, and cleans up on stop()', async () => {
    vi.useFakeTimers();

    let callCount = 0;
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => {
      callCount += 1;
      return makeJsonResponse({
        tag_name: callCount === 1 ? 'v0.1.0' : 'v0.2.0',
        html_url: 'https://github.com/colinlevine/multichat/releases/tag/v0.2.0',
        draft: false,
        prerelease: false,
      });
    });

    const checker = new UpdateChecker({
      currentVersion: '0.1.0',
      fetchImpl: fetchMock,
      pollIntervalMs: 60_000,
    });

    const received: UpdateInfo[] = [];
    checker.onUpdateAvailable((info) => received.push(info));

    checker.start();
    // Second start() call while running should be a no-op.
    checker.start();

    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(received).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(received).toHaveLength(1);
    expect(received[0]?.latestVersion).toBe('0.2.0');

    checker.stop();

    await vi.advanceTimersByTimeAsync(180_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(received).toHaveLength(1);
  });

  it('prevents emission when stop() is called while an in-flight check is pending', async () => {
    const deferred: { resolve?: (res: Response) => void } = {};
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          deferred.resolve = resolve;
        }),
    );

    const checker = new UpdateChecker({
      currentVersion: '0.1.0',
      fetchImpl: fetchMock,
      pollIntervalMs: 0,
    });

    const listener = vi.fn();
    checker.onUpdateAvailable(listener);

    checker.start();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    checker.stop();

    deferred.resolve?.(
      makeJsonResponse({
        tag_name: 'v0.2.0',
        html_url: 'https://github.com/colinlevine/multichat/releases/tag/v0.2.0',
        draft: false,
        prerelease: false,
      }),
    );

    await Promise.resolve();
    await Promise.resolve();

    expect(listener).not.toHaveBeenCalled();
    expect(checker.getLatestUpdate()).toBeNull();
  });
});
