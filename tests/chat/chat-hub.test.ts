import { randomBytes } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BADGE_ENDPOINTS,
  BadgeEngine,
  TWITCH_GQL_CHANNEL_BADGES_QUERY,
  TWITCH_GQL_GLOBAL_BADGES_QUERY,
  type FetchLike as BadgeFetchLike,
} from '../../src/main/badges';
import { ChatHub } from '../../src/main/chat';
import { SettingsStore } from '../../src/main/config';
import {
  EMOTE_ENDPOINTS,
  EmoteEngine,
  type FetchLike,
  type FetchResponseLike,
} from '../../src/main/emotes';
import { ObsOverlayServer } from '../../src/main/obs';
import type {
  AppSettings,
  ChatDeleteEvent,
  ChatMessage,
  ObsServerStatus,
  PlatformAdapter,
  PlatformId,
  PlatformStatus,
  RawPlatformMessage,
} from '../../src/shared/types';
import { DEFAULT_SETTINGS } from '../../src/shared/validation';

const TEST_TMP_ROOT = '/tmp/multichat-chat-hub';

interface MockAdapterControls extends PlatformAdapter {
  readonly connectCalls: string[];
  readonly disconnectCount: number;
  emitMessage(raw: RawPlatformMessage): void;
  emitDelete(ev: ChatDeleteEvent): void;
  emitStatus(status: PlatformStatus): void;
  listenerCounts(): { message: number; delete: number; status: number };
}

class MockPlatformAdapter implements MockAdapterControls {
  readonly platform: PlatformId;
  readonly connectCalls: string[] = [];
  disconnectCount = 0;

  private readonly messageListeners = new Set<(msg: RawPlatformMessage) => void>();
  private readonly deleteListeners = new Set<(ev: ChatDeleteEvent) => void>();
  private readonly statusListeners = new Set<(status: PlatformStatus) => void>();

  constructor(
    platform: PlatformId,
    private readonly options: {
      emitIdleOnDisconnect?: boolean;
      connectHandler?: (target: string, adapter: MockPlatformAdapter) => Promise<void>;
    } = {},
  ) {
    this.platform = platform;
  }

  async connect(target: string): Promise<void> {
    this.connectCalls.push(target);
    if (this.options.connectHandler) {
      await this.options.connectHandler(target, this);
      return;
    }
    this.emitStatus({ platform: this.platform, state: 'connecting', target });
    this.emitStatus({ platform: this.platform, state: 'connected', target });
  }

  async disconnect(): Promise<void> {
    this.disconnectCount += 1;
    if (this.options.emitIdleOnDisconnect) {
      this.emitStatus({ platform: this.platform, state: 'idle', target: '' });
    }
  }

  onMessage(cb: (msg: RawPlatformMessage) => void): () => void {
    this.messageListeners.add(cb);
    return () => {
      this.messageListeners.delete(cb);
    };
  }

  onDelete(cb: (ev: ChatDeleteEvent) => void): () => void {
    this.deleteListeners.add(cb);
    return () => {
      this.deleteListeners.delete(cb);
    };
  }

  onStatus(cb: (status: PlatformStatus) => void): () => void {
    this.statusListeners.add(cb);
    return () => {
      this.statusListeners.delete(cb);
    };
  }

  emitMessage(raw: RawPlatformMessage): void {
    for (const listener of [...this.messageListeners]) {
      listener(raw);
    }
  }

  emitDelete(ev: ChatDeleteEvent): void {
    for (const listener of [...this.deleteListeners]) {
      listener(ev);
    }
  }

  emitStatus(status: PlatformStatus): void {
    for (const listener of [...this.statusListeners]) {
      listener(status);
    }
  }

  listenerCounts(): { message: number; delete: number; status: number } {
    return {
      message: this.messageListeners.size,
      delete: this.deleteListeners.size,
      status: this.statusListeners.size,
    };
  }
}

interface ParsedSseEvent {
  event: string;
  data: unknown;
}

interface SseTestClient {
  nextEvent: (timeoutMs?: number) => Promise<ParsedSseEvent>;
  closed: Promise<void>;
  close: () => void;
}

function connectSse(port: number): Promise<SseTestClient> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        path: '/events',
        method: 'GET',
        headers: { Accept: 'text/event-stream' },
      },
      (res) => {
        if (res.statusCode !== 200) {
          reject(new Error(`Unexpected SSE status: ${res.statusCode}`));
          return;
        }
        res.setEncoding('utf8');

        let buffer = '';
        const eventQueue: ParsedSseEvent[] = [];
        const eventWaiters: Array<(ev: ParsedSseEvent) => void> = [];

        let resolveClosed!: () => void;
        const closed = new Promise<void>((resClose) => {
          resolveClosed = resClose;
        });

        const dispatchBlock = (block: string): void => {
          const lines = block.split('\n');
          let eventName = 'message';
          const dataLines: string[] = [];

          for (const line of lines) {
            if (!line || line.startsWith(':')) continue;
            if (line.startsWith('event:')) {
              eventName = line.slice('event:'.length).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice('data:'.length).trim());
            }
          }

          if (dataLines.length === 0) return;

          const rawData = dataLines.join('\n');
          let parsed: unknown = rawData;
          try {
            parsed = JSON.parse(rawData);
          } catch {
            // Keep raw text when payload is not JSON.
          }

          const ev: ParsedSseEvent = { event: eventName, data: parsed };
          const waiter = eventWaiters.shift();
          if (waiter) {
            waiter(ev);
          } else {
            eventQueue.push(ev);
          }
        };

        res.on('data', (chunk: string) => {
          buffer += chunk.replace(/\r\n/g, '\n');
          let idx = buffer.indexOf('\n\n');
          while (idx !== -1) {
            const block = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            dispatchBlock(block);
            idx = buffer.indexOf('\n\n');
          }
        });

        res.on('end', () => resolveClosed());
        res.on('close', () => resolveClosed());

        resolve({
          nextEvent(timeoutMs = 3000): Promise<ParsedSseEvent> {
            const queued = eventQueue.shift();
            if (queued) {
              return Promise.resolve(queued);
            }
            return new Promise<ParsedSseEvent>((resEv, rejEv) => {
              const timer = setTimeout(() => {
                const pos = eventWaiters.indexOf(onEvent);
                if (pos !== -1) eventWaiters.splice(pos, 1);
                rejEv(new Error(`Timed out waiting for SSE event after ${timeoutMs}ms`));
              }, timeoutMs);
              const onEvent = (ev: ParsedSseEvent): void => {
                clearTimeout(timer);
                resEv(ev);
              };
              eventWaiters.push(onEvent);
            });
          },
          closed,
          close: () => {
            req.destroy();
          },
        });
      },
    );

    req.on('error', reject);
    req.end();
  });
}

function okJson(payload: unknown): FetchResponseLike {
  return {
    ok: true,
    status: 200,
    json: async () => payload,
  };
}

function notFoundJson(): FetchResponseLike {
  return {
    ok: false,
    status: 404,
    json: async () => ({ error: 'not found' }),
  };
}

function createMockEmoteFetch(routes: Record<string, () => FetchResponseLike | Promise<FetchResponseLike>>): {
  fetchImpl: FetchLike;
  calls: string[];
} {
  const calls: string[] = [];
  const fetchImpl: FetchLike = async (url: string) => {
    calls.push(url);
    const handler = routes[url];
    if (!handler) {
      return notFoundJson();
    }
    return handler();
  };
  return { fetchImpl, calls };
}

function makeRaw(overrides: Partial<RawPlatformMessage> = {}): RawPlatformMessage {
  return {
    id: 'msg-1',
    platform: 'twitch',
    authorName: 'alice',
    authorDisplayName: 'Alice',
    badges: [],
    text: 'hello chat',
    timestamp: 1_700_000_000_000,
    ...overrides,
  };
}

const SEVEN_TV_GLOBAL = {
  id: 'global',
  emotes: [
    {
      id: '7tv-global-catjam',
      name: 'catJAM',
      flags: 0,
      data: {
        flags: 0,
        host: {
          url: '//cdn.7tv.app/emote/7tv-global-catjam',
          files: [{ name: '2x.webp', format: 'WEBP', width: 64, height: 64 }],
        },
      },
    },
  ],
};

const SEVEN_TV_CHANNEL_42 = {
  emote_set: {
    emotes: [
      {
        id: '7tv-chan-42-kekw',
        name: 'KEKW',
        flags: 0,
        data: {
          flags: 0,
          host: {
            url: '//cdn.7tv.app/emote/7tv-chan-42-kekw',
            files: [{ name: '2x.webp', format: 'WEBP', width: 64, height: 64 }],
          },
        },
      },
    ],
  },
};

const BTTV_CHANNEL_42 = {
  sharedEmotes: [{ id: 'bttv-chan-42-pog', code: 'BttvPog', width: 56, height: 56 }],
  channelEmotes: [],
};

const FFZ_CHANNEL_42 = {
  room: { set: 901 },
  sets: {
    '901': {
      emoticons: [
        {
          id: 9011,
          name: 'FfzHype',
          urls: { '2': '//cdn.frankerfacez.com/emote/9011/2' },
          width: 64,
          height: 64,
        },
      ],
    },
  },
};

const NASA_ARTEMIS_BADGE_URL =
  'https://static-cdn.jtvnw.net/badges/v1/52f0ea34-b35a-4bab-97a0-c7d354a27268/2';
const CHANNEL_42_SUB_2036_URL =
  'https://static-cdn.jtvnw.net/badges/v1/channel-42-sub-2036/2';

const TWITCH_GQL_GLOBAL_BADGES = {
  data: {
    badges: [
      {
        setID: 'nasa-artemis-ii',
        version: '1',
        title: 'NASA Artemis II',
        imageURL: NASA_ARTEMIS_BADGE_URL,
      },
    ],
  },
};

const TWITCH_GQL_CHANNEL_42_BADGES = {
  data: {
    user: {
      broadcastBadges: [
        {
          setID: 'subscriber',
          version: '2036',
          title: '3-Year Subscriber',
          imageURL: CHANNEL_42_SUB_2036_URL,
        },
      ],
    },
  },
};

function createMockBadgeFetch(options: {
  globalPayload?: unknown;
  channelPayloads?: Record<string, unknown>;
} = {}): {
  fetchImpl: BadgeFetchLike;
  globalCalls: number[];
  channelCalls: string[];
} {
  const globalCalls: number[] = [];
  const channelCalls: string[] = [];

  const fetchImpl: BadgeFetchLike = async (url, init) => {
    if (url !== BADGE_ENDPOINTS.twitchGql) {
      return notFoundJson();
    }
    const rawBody = typeof init?.body === 'string' ? init.body : '';
    const parsed = JSON.parse(rawBody) as {
      query?: string;
      variables?: { id?: string };
    };

    if (parsed.query === TWITCH_GQL_GLOBAL_BADGES_QUERY) {
      globalCalls.push(Date.now());
      return okJson(options.globalPayload ?? TWITCH_GQL_GLOBAL_BADGES);
    }

    if (parsed.query === TWITCH_GQL_CHANNEL_BADGES_QUERY) {
      const roomId = parsed.variables?.id ?? '';
      channelCalls.push(roomId);
      const payload = options.channelPayloads?.[roomId];
      if (!payload) {
        return notFoundJson();
      }
      return okJson(payload);
    }

    return notFoundJson();
  };

  return { fetchImpl, globalCalls, channelCalls };
}

const activeHubs: ChatHub[] = [];
const activeSseClients: SseTestClient[] = [];
const tempDirs: string[] = [];

async function createTempSettingsPath(): Promise<string> {
  await mkdir(TEST_TMP_ROOT, { recursive: true });
  const dir = join(TEST_TMP_ROOT, `run-${Date.now()}-${randomBytes(4).toString('hex')}`);
  await mkdir(dir, { recursive: true });
  tempDirs.push(dir);
  return join(dir, 'settings.json');
}

function createTestHarness(opts: {
  settingsFilePath: string;
  fetchImpl?: FetchLike;
  badgeFetchImpl?: BadgeFetchLike;
  emitIdleOnDisconnect?: boolean;
  globalEmoteStartTimeoutMs?: number;
}) {
  const settingsStore = new SettingsStore({ filePath: opts.settingsFilePath });
  const emoteEngine = new EmoteEngine({
    fetchImpl:
      opts.fetchImpl ??
      createMockEmoteFetch({
        [EMOTE_ENDPOINTS.sevenTvGlobal]: () => okJson(SEVEN_TV_GLOBAL),
      }).fetchImpl,
  });
  const badgeEngine = new BadgeEngine({
    fetchImpl: opts.badgeFetchImpl ?? createMockBadgeFetch().fetchImpl,
  });
  const adapters = {
    twitch: new MockPlatformAdapter('twitch', { emitIdleOnDisconnect: opts.emitIdleOnDisconnect }),
    youtube: new MockPlatformAdapter('youtube', {
      emitIdleOnDisconnect: opts.emitIdleOnDisconnect,
    }),
    x: new MockPlatformAdapter('x', { emitIdleOnDisconnect: opts.emitIdleOnDisconnect }),
  };
  const obsServer = new ObsOverlayServer({ keepaliveIntervalMs: 60_000 });
  const hub = new ChatHub({
    settingsStore,
    emoteEngine,
    badgeEngine,
    adapters,
    obsServer,
    obsPortOverride: 0,
    ...(opts.globalEmoteStartTimeoutMs !== undefined
      ? { globalEmoteStartTimeoutMs: opts.globalEmoteStartTimeoutMs }
      : {}),
  });
  activeHubs.push(hub);

  return { hub, settingsStore, emoteEngine, badgeEngine, adapters, obsServer };
}

afterEach(async () => {
  while (activeSseClients.length > 0) {
    activeSseClients.pop()?.close();
  }
  while (activeHubs.length > 0) {
    await activeHubs.pop()?.stop();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('ChatHub integration', () => {
  it('loads persisted settings, global emotes, initial platforms, and keeps OBS off by default on startup', async () => {
    const filePath = await createTempSettingsPath();
    const seedStore = new SettingsStore({ filePath });
    await seedStore.save({
      ...DEFAULT_SETTINGS,
      platforms: {
        twitch: 'https://twitch.tv/Shroud',
        youtube: 'mkbhd',
        x: '',
      },
    });

    const emoteFetch = createMockEmoteFetch({
      [EMOTE_ENDPOINTS.sevenTvGlobal]: () => okJson(SEVEN_TV_GLOBAL),
    });

    const { hub, adapters } = createTestHarness({
      settingsFilePath: filePath,
      fetchImpl: emoteFetch.fetchImpl,
    });

    const initialState = await hub.start();

    expect(initialState.settings.platforms).toEqual({
      twitch: 'shroud',
      youtube: '@mkbhd',
      x: '',
    });
    expect(initialState.obsStatus).toEqual({ running: false, url: null, port: null });
    expect(initialState.messages).toEqual([]);

    expect(adapters.twitch.connectCalls).toEqual(['shroud']);
    expect(adapters.youtube.connectCalls).toEqual(['@mkbhd']);
    expect(adapters.x.connectCalls).toEqual([]);

    expect(initialState.statuses.twitch).toEqual({
      platform: 'twitch',
      state: 'connected',
      target: 'shroud',
    });
    expect(initialState.statuses.youtube).toEqual({
      platform: 'youtube',
      state: 'connected',
      target: '@mkbhd',
    });
    expect(initialState.statuses.x).toEqual({
      platform: 'x',
      state: 'idle',
      target: '',
    });

    // Global emotes loaded during start tokenize messages immediately.
    const received: ChatMessage[] = [];
    hub.onChatMessage((msg) => received.push(msg));
    adapters.youtube.emitMessage(makeRaw({ id: 'yt-1', platform: 'youtube', text: 'vibes catJAM' }));

    expect(received).toHaveLength(1);
    expect(received[0].segments).toEqual([
      { type: 'text', text: 'vibes ' },
      {
        type: 'emote',
        emote: expect.objectContaining({
          id: '7tv-global-catjam',
          name: 'catJAM',
          provider: '7tv',
        }),
      },
    ]);
  });

  it('starts cleanly offline even when global emote and badge fetches fail or hang', async () => {
    const filePath = await createTempSettingsPath();
    const offlineFetch: FetchLike = async () => {
      throw new Error('ENOTFOUND');
    };
    const offlineBadgeFetch: BadgeFetchLike = async () => {
      throw new Error('ENOTFOUND');
    };

    const { hub, adapters } = createTestHarness({
      settingsFilePath: filePath,
      fetchImpl: offlineFetch,
      badgeFetchImpl: offlineBadgeFetch,
    });

    const state = await hub.start();
    expect(state.settings).toEqual(DEFAULT_SETTINGS);
    expect(state.obsStatus).toEqual({ running: false, url: null, port: null });
    expect(adapters.twitch.connectCalls).toEqual([]);

    // Also verify a stalled badge fetch cannot hang start() past the bounded startup timeout.
    const slowFilePath = await createTempSettingsPath();
    const stalledBadgeFetch: BadgeFetchLike = () => new Promise(() => undefined);
    const { hub: slowHub } = createTestHarness({
      settingsFilePath: slowFilePath,
      badgeFetchImpl: stalledBadgeFetch,
      globalEmoteStartTimeoutMs: 25,
    });

    const startedAt = Date.now();
    await slowHub.start();
    expect(Date.now() - startedAt).toBeLessThan(1_000);
  });

  it('performs live platform add/edit/remove diffing without disconnecting untouched platforms', async () => {
    const filePath = await createTempSettingsPath();
    const seedStore = new SettingsStore({ filePath });
    await seedStore.save({
      ...DEFAULT_SETTINGS,
      platforms: { twitch: 'shroud', youtube: '@mkbhd', x: '' },
    });

    const { hub, adapters, emoteEngine, badgeEngine } = createTestHarness({
      settingsFilePath: filePath,
      fetchImpl: createMockEmoteFetch({
        [EMOTE_ENDPOINTS.sevenTvGlobal]: () => okJson(SEVEN_TV_GLOBAL),
        [EMOTE_ENDPOINTS.sevenTvChannel('42')]: () => okJson(SEVEN_TV_CHANNEL_42),
      }).fetchImpl,
      badgeFetchImpl: createMockBadgeFetch({
        channelPayloads: { '42': TWITCH_GQL_CHANNEL_42_BADGES },
      }).fetchImpl,
    });

    const statusEvents: PlatformStatus[] = [];
    const settingsEvents: AppSettings[] = [];
    hub.onPlatformStatus((s) => statusEvents.push(s));
    hub.onSettingsChanged((s) => settingsEvents.push(s));

    await hub.start();
    expect(adapters.twitch.connectCalls).toEqual(['shroud']);
    expect(adapters.youtube.connectCalls).toEqual(['@mkbhd']);
    expect(adapters.x.connectCalls).toEqual([]);

    // 1. Add X -> Twitch & YouTube stay untouched (no disconnect/reconnect).
    const afterAddX = await hub.updatePlatforms({
      twitch: 'shroud',
      youtube: '@mkbhd',
      x: '@streamerx',
    });
    expect(afterAddX.platforms).toEqual({
      twitch: 'shroud',
      youtube: '@mkbhd',
      x: 'streamerx',
    });
    expect(adapters.twitch.connectCalls).toEqual(['shroud']);
    expect(adapters.twitch.disconnectCount).toBe(0);
    expect(adapters.youtube.connectCalls).toEqual(['@mkbhd']);
    expect(adapters.youtube.disconnectCount).toBe(0);
    expect(adapters.x.connectCalls).toEqual(['streamerx']);
    expect(adapters.x.disconnectCount).toBe(0);

    // 2. Remove YouTube -> YouTube disconnects and resets to idle target '', Twitch & X untouched!
    await hub.updatePlatforms({
      twitch: 'shroud',
      youtube: '',
      x: 'streamerx',
    });
    expect(adapters.youtube.disconnectCount).toBe(1);
    expect(hub.getInitialState().statuses.youtube).toEqual({
      platform: 'youtube',
      state: 'idle',
      target: '',
    });
    expect(adapters.twitch.connectCalls).toEqual(['shroud']);
    expect(adapters.twitch.disconnectCount).toBe(0);
    expect(adapters.x.connectCalls).toEqual(['streamerx']);
    expect(adapters.x.disconnectCount).toBe(0);

    // Load Twitch channel emotes & badges for shroud, then edit Twitch via updateSettings({ platforms }) -> clears channel assets & reconnects.
    adapters.twitch.emitStatus({
      platform: 'twitch',
      state: 'connected',
      target: 'shroud',
      twitchRoomId: '42',
    });
    await vi.waitFor(() => {
      expect(emoteEngine.getEmote('KEKW')).toBeDefined();
      expect(badgeEngine.getBadgeAsset('subscriber', '2036')).toBeDefined();
    });

    await hub.updateSettings({
      platforms: { twitch: 'summit1g' },
    });
    expect(adapters.twitch.disconnectCount).toBe(1);
    expect(adapters.twitch.connectCalls).toEqual(['shroud', 'summit1g']);
    expect(emoteEngine.getActiveRoomId()).toBeNull();
    expect(emoteEngine.getEmote('KEKW')).toBeUndefined();
    expect(badgeEngine.getActiveRoomId()).toBeNull();
    expect(badgeEngine.getBadgeAsset('subscriber', '2036')).toBeUndefined();
    // X stayed untouched through updateSettings({ platforms: { twitch: ... } })
    expect(adapters.x.disconnectCount).toBe(0);
    expect(adapters.x.connectCalls).toEqual(['streamerx']);

    // 3. Remove Twitch -> clears channel emotes, disconnects, resets to idle.
    await hub.updatePlatforms({ twitch: '', youtube: '', x: 'streamerx' });
    expect(adapters.twitch.disconnectCount).toBe(2);
    expect(hub.getInitialState().statuses.twitch).toEqual({
      platform: 'twitch',
      state: 'idle',
      target: '',
    });
    expect(settingsEvents.length).toBeGreaterThanOrEqual(4);
    expect(
      statusEvents.some((s) => s.platform === 'youtube' && s.state === 'idle' && s.target === ''),
    ).toBe(true);
  });

  it('loads Twitch channel 7TV/BTTV/FFZ emotes on ROOMSTATE twitchRoomId and tokenizes Twitch, YouTube, and X messages once', async () => {
    const filePath = await createTempSettingsPath();
    const emoteFetch = createMockEmoteFetch({
      [EMOTE_ENDPOINTS.sevenTvGlobal]: () => okJson(SEVEN_TV_GLOBAL),
      [EMOTE_ENDPOINTS.sevenTvChannel('42')]: () => okJson(SEVEN_TV_CHANNEL_42),
      [EMOTE_ENDPOINTS.bttvChannel('42')]: () => okJson(BTTV_CHANNEL_42),
      [EMOTE_ENDPOINTS.ffzChannel('42')]: () => okJson(FFZ_CHANNEL_42),
    });

    const { hub, adapters, emoteEngine } = createTestHarness({
      settingsFilePath: filePath,
      fetchImpl: emoteFetch.fetchImpl,
    });

    await hub.start();
    await hub.updatePlatforms({ twitch: 'shroud', youtube: '@mkbhd', x: 'streamerx' });

    const tokenizeSpy = vi.spyOn(emoteEngine, 'tokenize');

    adapters.twitch.emitStatus({
      platform: 'twitch',
      state: 'connected',
      target: 'shroud',
      twitchRoomId: '42',
    });

    // Re-emitting the same twitchRoomId should not refetch channel emotes.
    adapters.twitch.emitStatus({
      platform: 'twitch',
      state: 'connected',
      target: 'shroud',
      twitchRoomId: '42',
    });

    await vi.waitFor(() => {
      expect(emoteEngine.getEmote('KEKW')?.provider).toBe('7tv');
      expect(emoteEngine.getEmote('BttvPog')?.provider).toBe('bttv');
      expect(emoteEngine.getEmote('FfzHype')?.provider).toBe('ffz');
    });

    const channel7tvFetches = emoteFetch.calls.filter(
      (url) => url === EMOTE_ENDPOINTS.sevenTvChannel('42'),
    );
    expect(channel7tvFetches).toHaveLength(1);

    const subscriberA: ChatMessage[] = [];
    const subscriberB: ChatMessage[] = [];
    hub.onChatMessage((m) => subscriberA.push(m));
    hub.onChatMessage((m) => subscriberB.push(m));

    adapters.twitch.emitMessage(
      makeRaw({ id: 'tw-1', platform: 'twitch', text: 'nice KEKW catJAM' }),
    );
    adapters.youtube.emitMessage(
      makeRaw({ id: 'yt-1', platform: 'youtube', text: 'wow BttvPog' }),
    );
    adapters.x.emitMessage(makeRaw({ id: 'x-1', platform: 'x', text: 'lets go FfzHype' }));

    // Each incoming message was tokenized exactly once before fan-out to both subscribers.
    expect(tokenizeSpy).toHaveBeenCalledTimes(3);
    expect(subscriberA).toHaveLength(3);
    expect(subscriberB).toHaveLength(3);

    expect(subscriberA[0].rawText).toBe('nice KEKW catJAM');
    expect(subscriberA[0].segments).toEqual([
      { type: 'text', text: 'nice ' },
      { type: 'emote', emote: expect.objectContaining({ name: 'KEKW', provider: '7tv' }) },
      { type: 'text', text: ' ' },
      { type: 'emote', emote: expect.objectContaining({ name: 'catJAM', provider: '7tv' }) },
    ]);

    expect(subscriberA[1].segments).toEqual([
      { type: 'text', text: 'wow ' },
      { type: 'emote', emote: expect.objectContaining({ name: 'BttvPog', provider: 'bttv' }) },
    ]);

    expect(subscriberA[2].segments).toEqual([
      { type: 'text', text: 'lets go ' },
      { type: 'emote', emote: expect.objectContaining({ name: 'FfzHype', provider: 'ffz' }) },
    ]);
  });

  it('evicts oldest messages from the bounded ring buffer and prunes messages on delete events', async () => {
    const filePath = await createTempSettingsPath();
    const { hub, adapters } = createTestHarness({ settingsFilePath: filePath });

    await hub.start();
    // Minimum sanitized maxBufferMessages is 50; test eviction at 55 -> 50, then delete pruning.
    await hub.updateSettings({ appearance: { maxBufferMessages: 50 } });

    for (let i = 1; i <= 55; i += 1) {
      adapters.twitch.emitMessage(
        makeRaw({
          id: `tw-${i}`,
          platform: 'twitch',
          authorName: i % 2 === 0 ? 'bob' : 'alice',
          authorDisplayName: i % 2 === 0 ? 'Bob' : 'Alice',
          text: `msg ${i}`,
          timestamp: 1_700_000_000_000 + i,
        }),
      );
    }

    const afterEvict = hub.getInitialState().messages;
    expect(afterEvict).toHaveLength(50);
    expect(afterEvict[0].id).toBe('tw-6');
    expect(afterEvict[49].id).toBe('tw-55');

    // Add a YouTube message so we verify platform isolation on deletes.
    adapters.youtube.emitMessage(
      makeRaw({
        id: 'yt-keep',
        platform: 'youtube',
        authorName: 'bob',
        authorDisplayName: 'Bob',
        text: 'youtube bob stays',
      }),
    );

    const deleteEvents: ChatDeleteEvent[] = [];
    hub.onChatDelete((ev) => deleteEvents.push(ev));

    // 1. Delete by messageId.
    adapters.twitch.emitDelete({ platform: 'twitch', messageId: 'tw-55' });
    expect(hub.getInitialState().messages.some((m) => m.id === 'tw-55')).toBe(false);
    expect(hub.getInitialState().messages.some((m) => m.id === 'tw-54')).toBe(true);

    // 2. Delete by authorName (case-insensitive, scoped to platform).
    adapters.twitch.emitDelete({ platform: 'twitch', authorName: 'BOB' });
    const afterAuthorDelete = hub.getInitialState().messages;
    expect(
      afterAuthorDelete.some((m) => m.platform === 'twitch' && m.authorName === 'bob'),
    ).toBe(false);
    expect(afterAuthorDelete.some((m) => m.id === 'yt-keep')).toBe(true);

    // 3. Full platform clear (no messageId or authorName) removes remaining twitch messages only.
    adapters.twitch.emitDelete({ platform: 'twitch' });
    const afterPlatformClear = hub.getInitialState().messages;
    expect(afterPlatformClear).toHaveLength(1);
    expect(afterPlatformClear[0].id).toBe('yt-keep');
    expect(deleteEvents).toHaveLength(3);

    // 4. Shrinking maxBufferMessages via updateSettings trims existing buffer immediately.
    await hub.updateSettings({ appearance: { maxBufferMessages: 80 } });
    for (let i = 1; i <= 70; i += 1) {
      adapters.x.emitMessage(makeRaw({ id: `x-${i}`, platform: 'x', text: `x ${i}` }));
    }
    expect(hub.getInitialState().messages).toHaveLength(71);

    await hub.updateSettings({ appearance: { maxBufferMessages: 50 } });
    const trimmed = hub.getInitialState().messages;
    expect(trimmed).toHaveLength(50);
    expect(trimmed[0].id).toBe('x-21');
    expect(trimmed[49].id).toBe('x-70');
  });

  it('toggles OBS overlay ON, streams tokenized messages & deletes over SSE, and cleanly stops when toggled OFF', async () => {
    const filePath = await createTempSettingsPath();
    const { hub, adapters } = createTestHarness({ settingsFilePath: filePath });

    const obsStatuses: ObsServerStatus[] = [];
    hub.onObsStatus((status) => obsStatuses.push(status));

    await hub.start();
    expect(hub.getInitialState().obsStatus).toEqual({ running: false, url: null, port: null });

    // Seed one message before enabling OBS so SSE init carries it.
    adapters.twitch.emitMessage(
      makeRaw({ id: 'pre-1', platform: 'twitch', text: 'early catJAM' }),
    );

    const enabledResult = await hub.updateSettings({
      obsOverlay: { enabled: true, fontSize: 18 },
    });
    expect(enabledResult.obsStatus.running).toBe(true);
    expect(enabledResult.obsStatus.port).toBeTypeOf('number');
    expect(enabledResult.obsStatus.url).toBe(
      `http://127.0.0.1:${enabledResult.obsStatus.port}/overlay`,
    );
    expect(obsStatuses).toHaveLength(1);
    expect(obsStatuses[0]).toEqual(enabledResult.obsStatus);

    const port = enabledResult.obsStatus.port as number;
    const sse = await connectSse(port);
    activeSseClients.push(sse);

    const initEvent = await sse.nextEvent();
    expect(initEvent.event).toBe('init');
    const initPayload = initEvent.data as { messages: ChatMessage[] };
    expect(initPayload.messages).toHaveLength(1);
    expect(initPayload.messages[0].id).toBe('pre-1');
    expect(initPayload.messages[0].segments[1]).toEqual({
      type: 'emote',
      emote: expect.objectContaining({ name: 'catJAM', provider: '7tv' }),
    });

    // Live message arrives pre-tokenized on OBS SSE stream.
    adapters.x.emitMessage(makeRaw({ id: 'live-1', platform: 'x', text: 'live catJAM' }));
    const msgEvent = await sse.nextEvent();
    expect(msgEvent.event).toBe('message');
    const liveMsg = msgEvent.data as ChatMessage;
    expect(liveMsg.id).toBe('live-1');
    expect(liveMsg.rawText).toBe('live catJAM');
    expect(liveMsg.segments).toEqual([
      { type: 'text', text: 'live ' },
      { type: 'emote', emote: expect.objectContaining({ name: 'catJAM', provider: '7tv' }) },
    ]);

    // Live delete forwarded to OBS SSE stream.
    adapters.x.emitDelete({ platform: 'x', messageId: 'live-1' });
    const delEvent = await sse.nextEvent();
    expect(delEvent.event).toBe('delete');
    expect(delEvent.data).toEqual({ platform: 'x', messageId: 'live-1' });

    // Toggle OBS OFF -> server stops cleanly, SSE closes, onObsStatus notified.
    const disabledResult = await hub.updateSettings({
      obsOverlay: { enabled: false },
    });
    expect(disabledResult.obsStatus).toEqual({ running: false, url: null, port: null });
    await sse.closed;
    expect(obsStatuses).toHaveLength(2);
    expect(obsStatuses[1]).toEqual({ running: false, url: null, port: null });
  });

  it('clears buffered messages when all channels are cleared and cleanly shuts down on stop()', async () => {
    const filePath = await createTempSettingsPath();
    const { hub, adapters } = createTestHarness({ settingsFilePath: filePath });

    await hub.start();
    await hub.updatePlatforms({ twitch: 'shroud', youtube: '@mkbhd', x: 'streamerx' });
    await hub.updateSettings({ obsOverlay: { enabled: true } });

    adapters.twitch.emitMessage(makeRaw({ id: 'before-clear', text: 'hello' }));
    expect(hub.getInitialState().messages).toHaveLength(1);

    await hub.updatePlatforms({ twitch: '', youtube: '', x: '' });
    expect(hub.getInitialState().messages).toEqual([]);

    expect(hub.getInitialState().obsStatus.running).toBe(true);
    expect(adapters.twitch.listenerCounts()).toEqual({ message: 1, delete: 1, status: 1 });
    expect(adapters.youtube.listenerCounts()).toEqual({ message: 1, delete: 1, status: 1 });
    expect(adapters.x.listenerCounts()).toEqual({ message: 1, delete: 1, status: 1 });

    const messagesAfterStop: ChatMessage[] = [];
    const obsAfterStop: ObsServerStatus[] = [];
    const unsubMsg = hub.onChatMessage((m) => messagesAfterStop.push(m));
    const unsubObs = hub.onObsStatus((s) => obsAfterStop.push(s));

    await hub.stop();

    expect(adapters.twitch.disconnectCount).toBe(2);
    expect(adapters.youtube.disconnectCount).toBe(2);
    expect(adapters.x.disconnectCount).toBe(2);
    expect(adapters.twitch.listenerCounts()).toEqual({ message: 0, delete: 0, status: 0 });
    expect(adapters.youtube.listenerCounts()).toEqual({ message: 0, delete: 0, status: 0 });
    expect(adapters.x.listenerCounts()).toEqual({ message: 0, delete: 0, status: 0 });
    expect(hub.getInitialState().obsStatus).toEqual({ running: false, url: null, port: null });
    expect(obsAfterStop).toEqual([{ running: false, url: null, port: null }]);

    // Events emitted by adapters after stop() must not reach hub listeners.
    adapters.twitch.emitMessage(makeRaw({ id: 'after-stop', text: 'ignored' }));
    expect(messagesAfterStop).toEqual([]);

    unsubMsg();
    unsubObs();
  });

  it('enriches Twitch global and ROOMSTATE channel badges once for both renderer subscribers and OBS SSE while preserving YouTube/X badges', async () => {
    const filePath = await createTempSettingsPath();
    const badgeFetch = createMockBadgeFetch({
      channelPayloads: { '42': TWITCH_GQL_CHANNEL_42_BADGES },
    });

    const { hub, adapters, badgeEngine } = createTestHarness({
      settingsFilePath: filePath,
      badgeFetchImpl: badgeFetch.fetchImpl,
    });

    await hub.start();
    expect(badgeFetch.globalCalls).toHaveLength(1);
    expect(badgeEngine.getBadgeAsset('nasa-artemis-ii', '1')).toEqual({
      setId: 'nasa-artemis-ii',
      version: '1',
      title: 'NASA Artemis II',
      imageUrl: NASA_ARTEMIS_BADGE_URL,
    });

    await hub.updatePlatforms({ twitch: 'shroud', youtube: '@mkbhd', x: 'streamerx' });

    const obsEnabled = await hub.updateSettings({
      obsOverlay: { enabled: true },
    });
    expect(obsEnabled.obsStatus.running).toBe(true);
    const sse = await connectSse(obsEnabled.obsStatus.port as number);
    activeSseClients.push(sse);
    const initEvent = await sse.nextEvent();
    expect(initEvent.event).toBe('init');

    adapters.twitch.emitStatus({
      platform: 'twitch',
      state: 'connected',
      target: 'shroud',
      twitchRoomId: '42',
    });
    // Re-emitting the same twitchRoomId must not duplicate channel badge fetches.
    adapters.twitch.emitStatus({
      platform: 'twitch',
      state: 'connected',
      target: 'shroud',
      twitchRoomId: '42',
    });

    await vi.waitFor(() => {
      expect(badgeEngine.getBadgeAsset('subscriber', '2036')).toEqual({
        setId: 'subscriber',
        version: '2036',
        title: '3-Year Subscriber',
        imageUrl: CHANNEL_42_SUB_2036_URL,
      });
    });
    expect(badgeFetch.channelCalls).toEqual(['42']);

    const resolveSpy = vi.spyOn(badgeEngine, 'resolveBadges');
    const rendererA: ChatMessage[] = [];
    const rendererB: ChatMessage[] = [];
    hub.onChatMessage((msg) => rendererA.push(msg));
    hub.onChatMessage((msg) => rendererB.push(msg));

    // 1. Twitch message with global badge (nasa-artemis-ii/1) and channel badge (subscriber/2036).
    adapters.twitch.emitMessage(
      makeRaw({
        id: 'tw-badge-1',
        platform: 'twitch',
        text: 'launch day!',
        badges: [
          { id: 'nasa-artemis-ii', version: '1', label: 'nasa-artemis-ii' },
          { id: 'subscriber', version: '2036', label: 'Subscriber' },
        ],
      }),
    );

    const expectedTwitchBadges = [
      {
        id: 'nasa-artemis-ii',
        version: '1',
        label: 'NASA Artemis II',
        iconUrl: NASA_ARTEMIS_BADGE_URL,
      },
      {
        id: 'subscriber',
        version: '2036',
        label: '3-Year Subscriber',
        iconUrl: CHANNEL_42_SUB_2036_URL,
      },
    ];

    const sseTwitchEv = await sse.nextEvent();
    expect(sseTwitchEv.event).toBe('message');
    const sseTwitchMsg = sseTwitchEv.data as ChatMessage;
    expect(sseTwitchMsg.id).toBe('tw-badge-1');
    expect(sseTwitchMsg.badges).toEqual(expectedTwitchBadges);
    expect(rendererA[0].badges).toEqual(expectedTwitchBadges);
    expect(rendererB[0].badges).toEqual(expectedTwitchBadges);

    // 2. YouTube message with member iconUrl + moderator role badge passes through intact.
    const ytBadges = [
      {
        id: 'member',
        label: 'Member (2 years)',
        iconUrl: 'https://yt3.ggpht.com/yt-member-badge=s32-c-k',
      },
      { id: 'moderator', label: 'Moderator', color: '#5e84f1' },
    ];
    adapters.youtube.emitMessage(
      makeRaw({
        id: 'yt-badge-1',
        platform: 'youtube',
        text: 'yt hello',
        badges: ytBadges,
      }),
    );

    const sseYtEv = await sse.nextEvent();
    expect(sseYtEv.event).toBe('message');
    const sseYtMsg = sseYtEv.data as ChatMessage;
    expect(sseYtMsg.id).toBe('yt-badge-1');
    expect(sseYtMsg.badges).toEqual(ytBadges);
    expect(rendererA[1].badges).toEqual(ytBadges);
    expect(rendererB[1].badges).toEqual(ytBadges);

    // 3. X message with verified + moderator badges passes through intact.
    const xBadges = [
      { id: 'verified', label: 'Verified' },
      { id: 'moderator', label: 'Mod' },
    ];
    adapters.x.emitMessage(
      makeRaw({
        id: 'x-badge-1',
        platform: 'x',
        text: 'x hello',
        badges: xBadges,
      }),
    );

    const sseXEv = await sse.nextEvent();
    expect(sseXEv.event).toBe('message');
    const sseXMsg = sseXEv.data as ChatMessage;
    expect(sseXMsg.id).toBe('x-badge-1');
    expect(sseXMsg.badges).toEqual(xBadges);
    expect(rendererA[2].badges).toEqual(xBadges);
    expect(rendererB[2].badges).toEqual(xBadges);

    // Each incoming message was enriched once before ring buffer, renderer IPC, and OBS SSE fan-out.
    expect(resolveSpy).toHaveBeenCalledTimes(3);
    expect(hub.getInitialState().messages.map((m) => m.badges)).toEqual([
      expectedTwitchBadges,
      ytBadges,
      xBadges,
    ]);

    // Removing Twitch clears channel badges while keeping global badges available.
    await hub.updatePlatforms({ twitch: '', youtube: '@mkbhd', x: 'streamerx' });
    expect(badgeEngine.getActiveRoomId()).toBeNull();
    expect(badgeEngine.getBadgeAsset('subscriber', '2036')).toBeUndefined();
    expect(badgeEngine.getBadgeAsset('nasa-artemis-ii', '1')?.title).toBe('NASA Artemis II');
  });
});

interface Deferred<T = void> {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T = void>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('ChatHub non-blocking background startup', () => {
  it('returns pre-seeded initialSettings before start() and resolves start({ background: true }) immediately despite hanging fetches and connects', async () => {
    const filePath = await createTempSettingsPath();
    const initialSettings: AppSettings = {
      ...DEFAULT_SETTINGS,
      platforms: {
        twitch: 'https://twitch.tv/Shroud',
        youtube: 'mkbhd',
        x: '@streamerx',
      },
    };

    const hangingEmoteFetch: FetchLike = () => new Promise(() => undefined);
    const hangingBadgeFetch: BadgeFetchLike = () => new Promise(() => undefined);
    const ytConnect = createDeferred<void>();
    const xConnect = createDeferred<void>();

    const adapters = {
      twitch: new MockPlatformAdapter('twitch'),
      youtube: new MockPlatformAdapter('youtube', {
        connectHandler: async (target, adapter) => {
          adapter.emitStatus({ platform: 'youtube', state: 'connecting', target });
          await ytConnect.promise;
          adapter.emitStatus({ platform: 'youtube', state: 'connected', target });
        },
      }),
      x: new MockPlatformAdapter('x', {
        connectHandler: async (target, adapter) => {
          adapter.emitStatus({ platform: 'x', state: 'connecting', target });
          await xConnect.promise;
        },
      }),
    };

    // 1. Passing initialSettings directly via ChatHubOptions immediately seeds getInitialState() before start().
    const directHub = new ChatHub({
      settingsFilePath: filePath,
      initialSettings,
      emoteEngine: new EmoteEngine({ fetchImpl: hangingEmoteFetch }),
      badgeEngine: new BadgeEngine({ fetchImpl: hangingBadgeFetch }),
      adapters,
      obsServer: new ObsOverlayServer({ keepaliveIntervalMs: 60_000 }),
      obsPortOverride: 0,
    });
    activeHubs.push(directHub);

    const beforeStart = directHub.getInitialState();
    expect(beforeStart.settings.platforms).toEqual({
      twitch: 'shroud',
      youtube: '@mkbhd',
      x: 'streamerx',
    });

    // 2. Also verify via explicit pre-seeded SettingsStore that start({ background: true }) skips disk load().
    const preseededStore = new SettingsStore({ filePath, initialSettings });
    const loadSpy = vi.spyOn(preseededStore, 'load');
    const bgAdapters = {
      twitch: new MockPlatformAdapter('twitch'),
      youtube: new MockPlatformAdapter('youtube', {
        connectHandler: async (target, adapter) => {
          adapter.emitStatus({ platform: 'youtube', state: 'connecting', target });
          await ytConnect.promise;
          adapter.emitStatus({ platform: 'youtube', state: 'connected', target });
        },
      }),
      x: new MockPlatformAdapter('x', {
        connectHandler: async (target, adapter) => {
          adapter.emitStatus({ platform: 'x', state: 'connecting', target });
          await xConnect.promise;
        },
      }),
    };
    const hub = new ChatHub({
      settingsStore: preseededStore,
      emoteEngine: new EmoteEngine({ fetchImpl: hangingEmoteFetch }),
      badgeEngine: new BadgeEngine({ fetchImpl: hangingBadgeFetch }),
      adapters: bgAdapters,
      obsServer: new ObsOverlayServer({ keepaliveIntervalMs: 60_000 }),
      obsPortOverride: 0,
    });
    activeHubs.push(hub);

    const statusEvents: PlatformStatus[] = [];
    hub.onPlatformStatus((s) => statusEvents.push(s));

    const startedAt = Date.now();
    const initialState = await hub.start({ background: true });
    const elapsedMs = Date.now() - startedAt;

    expect(elapsedMs).toBeLessThan(100);
    expect(loadSpy).not.toHaveBeenCalled();
    expect(initialState.settings.platforms).toEqual({
      twitch: 'shroud',
      youtube: '@mkbhd',
      x: 'streamerx',
    });
    expect(initialState.statuses.twitch).toEqual({
      platform: 'twitch',
      state: 'connecting',
      target: 'shroud',
    });
    expect(initialState.statuses.youtube).toEqual({
      platform: 'youtube',
      state: 'connecting',
      target: '@mkbhd',
    });
    expect(initialState.statuses.x).toEqual({
      platform: 'x',
      state: 'connecting',
      target: 'streamerx',
    });

    // Twitch finishes connecting in the background while YouTube and X remain hanging.
    await vi.waitFor(() => {
      expect(hub.getInitialState().statuses.twitch).toEqual({
        platform: 'twitch',
        state: 'connected',
        target: 'shroud',
      });
    });
    expect(bgAdapters.youtube.connectCalls).toEqual(['@mkbhd']);
    expect(bgAdapters.x.connectCalls).toEqual(['streamerx']);
    expect(hub.getInitialState().statuses.youtube.state).toBe('connecting');
    expect(hub.getInitialState().statuses.x.state).toBe('connecting');

    // Completing YouTube and failing X updates statuses cleanly in the background.
    ytConnect.resolve();
    xConnect.reject(new Error('X discovery failed'));

    await vi.waitFor(() => {
      expect(hub.getInitialState().statuses.youtube).toEqual({
        platform: 'youtube',
        state: 'connected',
        target: '@mkbhd',
      });
      expect(hub.getInitialState().statuses.x).toEqual({
        platform: 'x',
        state: 'error',
        target: 'streamerx',
        detail: 'X discovery failed',
      });
    });
    expect(statusEvents.some((s) => s.platform === 'x' && s.state === 'error')).toBe(true);
  });

  it('does not block updateSettings, updatePlatforms, or stop behind hanging background connects and ignores preempted failures/completions', async () => {
    const filePath = await createTempSettingsPath();
    const initialSettings: AppSettings = {
      ...DEFAULT_SETTINGS,
      platforms: {
        twitch: '',
        youtube: '@mkbhd',
        x: 'streamerx',
      },
    };

    const ytFirstConnect = createDeferred<void>();
    const xFirstConnect = createDeferred<void>();
    let ytCallIndex = 0;

    const adapters = {
      twitch: new MockPlatformAdapter('twitch'),
      youtube: new MockPlatformAdapter('youtube', {
        connectHandler: async (target, adapter) => {
          ytCallIndex += 1;
          if (ytCallIndex === 1) {
            await ytFirstConnect.promise;
            // Even if a stale connect emits a late completion after preemption, it must be ignored.
            adapter.emitStatus({ platform: 'youtube', state: 'connected', target });
            return;
          }
          adapter.emitStatus({ platform: 'youtube', state: 'connecting', target });
          adapter.emitStatus({ platform: 'youtube', state: 'connected', target });
        },
      }),
      x: new MockPlatformAdapter('x', {
        connectHandler: async () => {
          await xFirstConnect.promise;
        },
      }),
    };

    const hub = new ChatHub({
      settingsFilePath: filePath,
      initialSettings,
      emoteEngine: new EmoteEngine({ fetchImpl: () => new Promise(() => undefined) }),
      badgeEngine: new BadgeEngine({ fetchImpl: () => new Promise(() => undefined) }),
      adapters,
      obsServer: new ObsOverlayServer({ keepaliveIntervalMs: 60_000 }),
      obsPortOverride: 0,
    });
    activeHubs.push(hub);

    await hub.start({ background: true });
    await vi.waitFor(() => {
      expect(adapters.youtube.connectCalls).toEqual(['@mkbhd']);
      expect(adapters.x.connectCalls).toEqual(['streamerx']);
    });

    // 1. updateSettings({ appearance }) executes immediately while YouTube & X connects are hanging.
    const settingsStartedAt = Date.now();
    const updated = await hub.updateSettings({ appearance: { fontSize: 18 } });
    expect(Date.now() - settingsStartedAt).toBeLessThan(100);
    expect(updated.settings.appearance.fontSize).toBe(18);

    // 2. updatePlatforms(...) preempts hanging YouTube (@mkbhd -> @other) and removes hanging X immediately.
    const platformsStartedAt = Date.now();
    await hub.updatePlatforms({
      twitch: '',
      youtube: '@other',
      x: '',
    });
    expect(Date.now() - platformsStartedAt).toBeLessThan(100);
    expect(adapters.youtube.disconnectCount).toBe(1);
    expect(adapters.youtube.connectCalls).toEqual(['@mkbhd', '@other']);
    expect(adapters.x.disconnectCount).toBe(1);
    expect(hub.getInitialState().statuses.youtube).toEqual({
      platform: 'youtube',
      state: 'connected',
      target: '@other',
    });
    expect(hub.getInitialState().statuses.x).toEqual({
      platform: 'x',
      state: 'idle',
      target: '',
    });

    const lateStatusEvents: PlatformStatus[] = [];
    hub.onPlatformStatus((s) => lateStatusEvents.push(s));

    // Late completion on preempted YouTube and late rejection on preempted X must both be ignored.
    ytFirstConnect.resolve();
    xFirstConnect.reject(new Error('stale X timeout'));
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(lateStatusEvents).toEqual([]);
    expect(hub.getInitialState().statuses.youtube).toEqual({
      platform: 'youtube',
      state: 'connected',
      target: '@other',
    });
    expect(hub.getInitialState().statuses.x).toEqual({
      platform: 'x',
      state: 'idle',
      target: '',
    });

    // 3. Verify stop() also executes immediately during a hanging background connect and ignores late rejections.
    const stopFilePath = await createTempSettingsPath();
    const hangingYt = createDeferred<void>();
    const stopAdapters = {
      twitch: new MockPlatformAdapter('twitch'),
      youtube: new MockPlatformAdapter('youtube', {
        connectHandler: async () => {
          await hangingYt.promise;
        },
      }),
      x: new MockPlatformAdapter('x'),
    };
    const stopHub = new ChatHub({
      settingsFilePath: stopFilePath,
      initialSettings: {
        ...DEFAULT_SETTINGS,
        platforms: { twitch: '', youtube: '@mkbhd', x: '' },
      },
      emoteEngine: new EmoteEngine({ fetchImpl: () => new Promise(() => undefined) }),
      badgeEngine: new BadgeEngine({ fetchImpl: () => new Promise(() => undefined) }),
      adapters: stopAdapters,
      obsServer: new ObsOverlayServer({ keepaliveIntervalMs: 60_000 }),
      obsPortOverride: 0,
    });
    activeHubs.push(stopHub);

    await stopHub.start({ background: true });
    await vi.waitFor(() => {
      expect(stopAdapters.youtube.connectCalls).toEqual(['@mkbhd']);
    });

    const statusesAfterStop: PlatformStatus[] = [];
    stopHub.onPlatformStatus((s) => statusesAfterStop.push(s));

    const stopStartedAt = Date.now();
    await stopHub.stop();
    expect(Date.now() - stopStartedAt).toBeLessThan(100);
    expect(stopAdapters.youtube.disconnectCount).toBe(1);

    hangingYt.reject(new Error('late error after stop'));
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(statusesAfterStop).toEqual([]);
    expect(stopHub.getInitialState().statuses.youtube).toEqual({
      platform: 'youtube',
      state: 'idle',
      target: '',
    });
  });

  it('starts the OBS overlay server asynchronously and emits onObsStatus when enabled in pre-seeded initialSettings', async () => {
    const filePath = await createTempSettingsPath();
    const initialSettings: AppSettings = {
      ...DEFAULT_SETTINGS,
      platforms: { twitch: '', youtube: '@mkbhd', x: '' },
      obsOverlay: {
        ...DEFAULT_SETTINGS.obsOverlay,
        enabled: true,
      },
    };

    const adapters = {
      twitch: new MockPlatformAdapter('twitch'),
      youtube: new MockPlatformAdapter('youtube', {
        connectHandler: () => new Promise(() => undefined),
      }),
      x: new MockPlatformAdapter('x'),
    };

    const hub = new ChatHub({
      settingsFilePath: filePath,
      initialSettings,
      emoteEngine: new EmoteEngine({ fetchImpl: () => new Promise(() => undefined) }),
      badgeEngine: new BadgeEngine({ fetchImpl: () => new Promise(() => undefined) }),
      adapters,
      obsServer: new ObsOverlayServer({ keepaliveIntervalMs: 60_000 }),
      obsPortOverride: 0,
    });
    activeHubs.push(hub);

    const obsStatuses: ObsServerStatus[] = [];
    hub.onObsStatus((status) => obsStatuses.push(status));

    const startedAt = Date.now();
    const initialState = await hub.start({ background: true });
    expect(Date.now() - startedAt).toBeLessThan(100);
    expect(initialState.settings.obsOverlay.enabled).toBe(true);

    await vi.waitFor(() => {
      expect(obsStatuses).toHaveLength(1);
      expect(obsStatuses[0].running).toBe(true);
    });

    expect(obsStatuses[0].port).toBeTypeOf('number');
    expect(obsStatuses[0].url).toBe(`http://127.0.0.1:${obsStatuses[0].port}/overlay`);
    expect(hub.getInitialState().obsStatus).toEqual(obsStatuses[0]);
  });
});
