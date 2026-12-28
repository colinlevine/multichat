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

  it('renders Twitch iconUrl badges, YouTube/X inline SVG role icons, and skips unknown raw slugs', () => {
    const es = mountOverlay(makeSettings());

    // Twitch message with resolved iconUrl badges + an unresolved unknown slug + unsafe javascript: iconUrl
    es.emit(
      'message',
      makeMessage({
        id: 'tw-badges-1',
        platform: 'twitch',
        authorName: 'astronaut',
        authorDisplayName: 'Astronaut',
        badges: [
          {
            id: 'nasa-artemis-ii',
            version: '1',
            label: 'NASA Artemis II',
            iconUrl: 'https://static-cdn.jtvnw.net/badges/v1/52f0ea34-b35a-4bab-97a0-c7d354a27268/2',
          },
          {
            id: 'subscriber',
            version: '2036',
            label: '3-Year Subscriber',
            iconUrl: 'https://static-cdn.jtvnw.net/badges/v1/custom-sub-2036/2',
          },
          {
            id: 'unknown-raw-slug',
            label: 'unknown-raw-slug',
          },
          {
            id: 'evil-badge',
            label: 'Evil',
            iconUrl: 'javascript:alert(1)',
          },
        ],
        rawText: 'liftoff!',
        segments: [{ type: 'text', text: 'liftoff!' }],
      }),
    );

    const twRow = document.querySelector('[data-msg-id="tw-badges-1"]') as HTMLElement;
    expect(twRow).not.toBeNull();
    const twImgs = twRow.querySelectorAll<HTMLImageElement>('img.author-badge');
    expect(twImgs.length).toBe(2);
    expect(twImgs[0].src).toBe(
      'https://static-cdn.jtvnw.net/badges/v1/52f0ea34-b35a-4bab-97a0-c7d354a27268/2',
    );
    expect(twImgs[0].alt).toBe('NASA Artemis II');
    expect(twImgs[0].title).toBe('NASA Artemis II');
    expect(twImgs[1].src).toBe('https://static-cdn.jtvnw.net/badges/v1/custom-sub-2036/2');
    expect(twImgs[1].alt).toBe('3-Year Subscriber');
    expect(twImgs[1].title).toBe('3-Year Subscriber');
    expect(twRow.textContent).not.toContain('unknown-raw-slug');
    expect(twRow.textContent).not.toContain('Evil');

    // YouTube message with all 4 built-in role badges (no iconUrl -> inline SVGs)
    es.emit(
      'message',
      makeMessage({
        id: 'yt-badges-1',
        platform: 'youtube',
        authorName: 'creator',
        authorDisplayName: 'Creator',
        badges: [
          { id: 'owner', label: 'Owner', color: '#ffd600' },
          { id: 'moderator', label: 'Moderator', color: '#5e84f1' },
          { id: 'member', label: 'Member', color: '#2ba640' },
          { id: 'verified', label: 'Verified' },
        ],
        rawText: 'welcome stream!',
        segments: [{ type: 'text', text: 'welcome stream!' }],
      }),
    );

    const ytRow = document.querySelector('[data-msg-id="yt-badges-1"]') as HTMLElement;
    expect(ytRow).not.toBeNull();
    const ytSvgBadges = ytRow.querySelectorAll<HTMLElement>('span.author-badge.author-badge-svg');
    expect(ytSvgBadges.length).toBe(4);
    expect(ytSvgBadges[0].getAttribute('data-badge-id')).toBe('owner');
    expect(ytSvgBadges[0].getAttribute('aria-label')).toBe('Owner');
    expect(ytSvgBadges[0].querySelector('svg path')?.getAttribute('fill')).toBe('#ffd600');
    expect(ytSvgBadges[1].getAttribute('data-badge-id')).toBe('moderator');
    expect(ytSvgBadges[1].getAttribute('aria-label')).toBe('Moderator');
    expect(ytSvgBadges[1].querySelector('svg path')?.getAttribute('fill')).toBe('#5e84f1');
    expect(ytSvgBadges[2].getAttribute('data-badge-id')).toBe('member');
    expect(ytSvgBadges[2].getAttribute('aria-label')).toBe('Member');
    expect(ytSvgBadges[2].querySelector('svg path')?.getAttribute('fill')).toBe('#2ba640');
    expect(ytSvgBadges[3].getAttribute('data-badge-id')).toBe('verified');
    expect(ytSvgBadges[3].getAttribute('aria-label')).toBe('Verified');
    expect(ytSvgBadges[3].querySelector('svg circle')?.getAttribute('fill')).toBe('#d4d4d8');

    // X message with x-verified and x-moderator inline SVG badges
    es.emit(
      'message',
      makeMessage({
        id: 'x-badges-1',
        platform: 'x',
        authorName: 'xmod',
        authorDisplayName: 'XMod',
        badges: [
          { id: 'x-verified', label: 'Verified', color: '#1d9bf0' },
          { id: 'x-moderator', label: 'Moderator', color: '#00ba7c' },
        ],
        rawText: 'hello from X',
        segments: [{ type: 'text', text: 'hello from X' }],
      }),
    );

    const xRow = document.querySelector('[data-msg-id="x-badges-1"]') as HTMLElement;
    expect(xRow).not.toBeNull();
    const xSvgBadges = xRow.querySelectorAll<HTMLElement>('span.author-badge.author-badge-svg');
    expect(xSvgBadges.length).toBe(2);
    expect(xSvgBadges[0].getAttribute('data-badge-id')).toBe('x-verified');
    expect(xSvgBadges[0].getAttribute('aria-label')).toBe('Verified');
    expect(xSvgBadges[0].querySelector('svg path')?.getAttribute('fill')).toBe('#1d9bf0');
    expect(xSvgBadges[1].getAttribute('data-badge-id')).toBe('x-moderator');
    expect(xSvgBadges[1].getAttribute('aria-label')).toBe('Moderator');
    expect(xSvgBadges[1].querySelector('svg path')?.getAttribute('fill')).toBe('#00ba7c');
  });

  it('toggles master showChatBadges and per-platform chatBadges live via SSE independently of showPlatformBadges', () => {
    // SSR body classes for disabled master + per-platform badges
    const ssrHtml = renderOverlayHtml(
      makeSettings({
        showPlatformBadges: true,
        showChatBadges: false,
        chatBadges: { twitch: false, youtube: true, x: false },
      }),
    );
    expect(ssrHtml).toContain(
      '<body class="hide-timestamps hide-chat-badges hide-chat-badges-twitch hide-chat-badges-x">',
    );
    expect(ssrHtml).toContain('body.hide-chat-badges .author-badge');
    expect(ssrHtml).toContain(
      'body.hide-chat-badges-twitch .msg-row[data-platform="twitch"] .author-badge',
    );
    expect(ssrHtml).toContain(
      'body.hide-chat-badges-youtube .msg-row[data-platform="youtube"] .author-badge',
    );
    expect(ssrHtml).toContain(
      'body.hide-chat-badges-x .msg-row[data-platform="x"] .author-badge',
    );
    expect(ssrHtml).toContain(
      'position: fixed;\n    top: 0;\n    left: 0;\n    right: 0;\n    bottom: 0;',
    );
    expect(ssrHtml).toContain('margin-top: auto;');

    const es = mountOverlay(makeSettings());
    expect(document.body.classList.contains('hide-badges')).toBe(false);
    expect(document.body.classList.contains('hide-chat-badges')).toBe(false);
    expect(document.body.classList.contains('hide-chat-badges-twitch')).toBe(false);
    expect(document.body.classList.contains('hide-chat-badges-youtube')).toBe(false);
    expect(document.body.classList.contains('hide-chat-badges-x')).toBe(false);

    // Master chat badge toggle OFF while platform badges stay ON
    es.emit(
      'settings',
      makeSettings({
        showPlatformBadges: true,
        showChatBadges: false,
        chatBadges: { twitch: true, youtube: true, x: true },
      }),
    );
    expect(document.body.classList.contains('hide-badges')).toBe(false);
    expect(document.body.classList.contains('hide-chat-badges')).toBe(true);
    expect(document.body.classList.contains('hide-chat-badges-twitch')).toBe(false);
    expect(document.body.classList.contains('hide-chat-badges-youtube')).toBe(false);
    expect(document.body.classList.contains('hide-chat-badges-x')).toBe(false);

    // Master chat badge toggle back ON, hide only Twitch and X badges, hide platform badges independently
    es.emit(
      'settings',
      makeSettings({
        showPlatformBadges: false,
        showChatBadges: true,
        chatBadges: { twitch: false, youtube: true, x: false },
      }),
    );
    expect(document.body.classList.contains('hide-badges')).toBe(true);
    expect(document.body.classList.contains('hide-chat-badges')).toBe(false);
    expect(document.body.classList.contains('hide-chat-badges-twitch')).toBe(true);
    expect(document.body.classList.contains('hide-chat-badges-youtube')).toBe(false);
    expect(document.body.classList.contains('hide-chat-badges-x')).toBe(true);

    // Switch per-platform toggles via init event (hide YouTube only, show Twitch & X)
    es.emit('init', {
      settings: makeSettings({
        showPlatformBadges: true,
        showChatBadges: true,
        chatBadges: { twitch: true, youtube: false, x: true },
      }),
      messages: [],
    });
    expect(document.body.classList.contains('hide-badges')).toBe(false);
    expect(document.body.classList.contains('hide-chat-badges')).toBe(false);
    expect(document.body.classList.contains('hide-chat-badges-twitch')).toBe(false);
    expect(document.body.classList.contains('hide-chat-badges-youtube')).toBe(true);
    expect(document.body.classList.contains('hide-chat-badges-x')).toBe(false);
  });

  it('defaults fontSize to 20px and supports uncapped large font sizes (e.g. 72px) in SSR and live SSE', () => {
    const defaultHtml = renderOverlayHtml();
    expect(defaultHtml).toContain('--font-size: 20px;');

    const largeHtml = renderOverlayHtml(makeSettings({ fontSize: 72 }));
    expect(largeHtml).toContain('--font-size: 72px;');

    const minHtml = renderOverlayHtml(makeSettings({ fontSize: 4 }));
    expect(minHtml).toContain('--font-size: 8px;');

    const es = mountOverlay(makeSettings());
    expect(document.documentElement.style.getPropertyValue('--font-size')).toBe('20px');

    es.emit('settings', makeSettings({ fontSize: 72 }));
    expect(document.documentElement.style.getPropertyValue('--font-size')).toBe('72px');

    es.emit('settings', makeSettings({ fontSize: 120 }));
    expect(document.documentElement.style.getPropertyValue('--font-size')).toBe('120px');

    es.emit('settings', makeSettings({ fontSize: 5 }));
    expect(document.documentElement.style.getPropertyValue('--font-size')).toBe('8px');
  });
});
