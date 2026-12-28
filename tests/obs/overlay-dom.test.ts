// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderOverlayHtml } from '../../src/main/obs';
import type { ChatMessage, ObsOverlaySettings } from '../../src/shared/types';
import { DEFAULT_OBS_SETTINGS } from '../../src/shared/validation';

type SseListener = (ev: { data: string }) => void;

interface MockEsHandle {
  url: string;
  emit: (event: string, data: unknown) => void;
  close: () => void;
}

function makeSettings(overrides: Partial<ObsOverlaySettings> = {}): ObsOverlaySettings {
  return {
    ...DEFAULT_OBS_SETTINGS,
    enabled: true,
    port: 0,
    ...overrides,
  };
}

function makeMessage(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: 'msg-1',
    platform: 'twitch',
    authorName: 'alice',
    authorDisplayName: 'Alice',
    authorColor: '#9146ff',
    badges: [],
    segments: [{ type: 'text', text: 'hello chat!' }],
    rawText: 'hello chat!',
    timestamp: Date.UTC(2026, 0, 1, 14, 30, 0),
    ...overrides,
  };
}

function mountOverlay(initialSettings: ObsOverlaySettings): MockEsHandle {
  let handle: MockEsHandle | null = null;

  class MockEventSource {
    readyState = 1;
    onopen: (() => void) | null = null;
    onerror: (() => void) | null = null;
    private readonly listeners = new Map<string, SseListener[]>();

    constructor(public readonly url: string) {
      handle = {
        url,
        emit: (event: string, data: unknown) => {
          const handlers = this.listeners.get(event) ?? [];
          const payload = { data: JSON.stringify(data) };
          for (const fn of handlers) {
            fn(payload);
          }
        },
        close: () => {
          this.readyState = 2;
        },
      };
    }

    addEventListener(type: string, cb: SseListener): void {
      const list = this.listeners.get(type) ?? [];
      list.push(cb);
      this.listeners.set(type, list);
    }

    close(): void {
      this.readyState = 2;
    }
  }

  Object.defineProperty(globalThis, 'EventSource', {
    value: MockEventSource,
    configurable: true,
    writable: true,
  });

  const html = renderOverlayHtml(initialSettings);
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  expect(scriptMatch).not.toBeNull();

  document.body.innerHTML = '<div id="chat" aria-live="polite"></div>';
  const runOverlayScript = new Function(scriptMatch![1]);
  runOverlayScript();

  expect(handle).not.toBeNull();
  return handle!;
}

describe('overlay-html client DOM rendering & XSS safety', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
    document.body.className = '';
    document.documentElement.removeAttribute('style');
    delete (window as unknown as { __xss?: number }).__xss;
  });

  it('blocks XSS payloads, renders zero-width emote stacking, platform SVGs, Super Chat, live settings, and deletes', () => {
    const es = mountOverlay(makeSettings({ fontSize: 16, maxMessages: 3 }));
    expect(es.url).toBe('/events');

    // 1. Init with an XSS-attempt message and unsafe emote URL
    const xssMsg = makeMessage({
      id: 'xss-1',
      platform: 'twitch',
      authorName: 'mallory',
      authorDisplayName: '<img src=x onerror="window.__xss=1">',
      authorColor: 'red; background:url(javascript:alert(1))',
      segments: [
        { type: 'text', text: '<script>window.__xss=2</script> hello ' },
        {
          type: 'emote',
          emote: {
            id: 'bad',
            name: 'BadEmote',
            url: 'javascript:alert(1)',
            provider: '7tv',
          },
        },
      ],
      rawText: '<script>window.__xss=2</script> hello BadEmote',
    });

    es.emit('init', {
      settings: makeSettings({
        fontSize: 16,
        maxMessages: 3,
        showTimestamps: false,
        showPlatformBadges: true,
      }),
      messages: [xssMsg],
    });

    expect((window as unknown as { __xss?: number }).__xss).toBeUndefined();
    const rows1 = document.querySelectorAll('.msg-row');
    expect(rows1.length).toBe(1);
    expect(rows1[0].querySelector('.msg-author')?.textContent).toBe(
      '<img src=x onerror="window.__xss=1">',
    );
    expect(rows1[0].querySelector('.msg-body')?.textContent).toBe(
      '<script>window.__xss=2</script> hello BadEmote',
    );
    expect(rows1[0].querySelectorAll('img').length).toBe(0);
    expect(rows1[0].querySelector('.platform-badge.platform-twitch svg')).not.toBeNull();

    // 2. Zero-width emote stacking (with whitespace between base and overlay + second overlay)
    const zwMsg = makeMessage({
      id: 'zw-1',
      platform: 'youtube',
      authorName: 'carol',
      authorDisplayName: 'Carol',
      highlight: { kind: 'superchat', amount: '$20.00', color: '#f59e0b' },
      segments: [
        {
          type: 'emote',
          emote: {
            id: 'base1',
            name: 'catJAM',
            url: 'https://cdn.example.invalid/base1.webp',
            provider: '7tv',
          },
        },
        { type: 'text', text: ' ' },
        {
          type: 'emote',
          emote: {
            id: 'zw1',
            name: 'cvHazmat',
            url: 'https://cdn.example.invalid/zw1.webp',
            provider: '7tv',
            zeroWidth: true,
          },
        },
        {
          type: 'emote',
          emote: {
            id: 'zw2',
            name: 'RainTime',
            url: 'https://cdn.example.invalid/zw2.webp',
            provider: '7tv',
            zeroWidth: true,
          },
        },
        { type: 'text', text: ' hype!' },
      ],
      rawText: 'catJAM cvHazmat RainTime hype!',
    });

    es.emit('message', zwMsg);
    const zwRow = document.querySelector('[data-msg-id="zw-1"]') as HTMLElement;
    expect(zwRow).not.toBeNull();
    expect(zwRow.classList.contains('highlight-superchat')).toBe(true);
    expect(zwRow.querySelector('.highlight-amount')?.textContent).toBe('$20.00');
    expect(zwRow.querySelector('.platform-badge.platform-youtube svg')).not.toBeNull();

    const stack = zwRow.querySelector('.emote-stack');
    expect(stack).not.toBeNull();
    const baseImgs = stack!.querySelectorAll('img.emote-base');
    const zwImgs = stack!.querySelectorAll('img.emote-zw');
    expect(baseImgs.length).toBe(1);
    expect(zwImgs.length).toBe(2);
    expect((baseImgs[0] as HTMLImageElement).src).toBe('https://cdn.example.invalid/base1.webp');
    expect((zwImgs[0] as HTMLImageElement).src).toBe('https://cdn.example.invalid/zw1.webp');
    expect((zwImgs[1] as HTMLImageElement).src).toBe('https://cdn.example.invalid/zw2.webp');

    // 3. X message + maxMessages trimming + live settings update
    es.emit('message', makeMessage({ id: 'x-1', platform: 'x', authorName: 'dave' }));
    es.emit('message', makeMessage({ id: 'x-2', platform: 'x', authorName: 'eve' }));
    expect(document.querySelectorAll('.msg-row').length).toBe(3);
    expect(document.querySelector('[data-msg-id="xss-1"]')).toBeNull();
    expect(document.querySelector('.platform-badge.platform-x svg')).not.toBeNull();

    es.emit(
      'settings',
      makeSettings({
        fontSize: 22,
        maxMessages: 2,
        showTimestamps: true,
        showPlatformBadges: false,
      }),
    );
    expect(document.documentElement.style.getPropertyValue('--font-size')).toBe('22px');
    expect(document.body.classList.contains('hide-timestamps')).toBe(false);
    expect(document.body.classList.contains('hide-badges')).toBe(true);
    expect(document.querySelectorAll('.msg-row').length).toBe(2);

    // 4. Delete event removes specific message
    es.emit('delete', { platform: 'x', messageId: 'x-1' });
    expect(document.querySelector('[data-msg-id="x-1"]')).toBeNull();
    expect(document.querySelectorAll('.msg-row').length).toBe(1);
  });

  it('fades out and removes messages after fadeAfterSeconds elapses', () => {
    vi.useFakeTimers();
    const es = mountOverlay(makeSettings({ fadeAfterSeconds: 5 }));

    es.emit('message', makeMessage({ id: 'fade-1', rawText: 'temporary message' }));
    const row = document.querySelector('[data-msg-id="fade-1"]');
    expect(row).not.toBeNull();
    expect(row!.classList.contains('fading')).toBe(false);

    vi.advanceTimersByTime(5000);
    expect(row!.classList.contains('fading')).toBe(true);

    vi.advanceTimersByTime(450);
    expect(document.querySelector('[data-msg-id="fade-1"]')).toBeNull();
  });
});
