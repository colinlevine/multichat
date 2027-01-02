import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlatformStatus, RawPlatformMessage } from '../../../src/shared/types';
import {
  ChatmanClient,
  ElectronXSessionBridge,
  XAdapter,
  X_AUTH_REQUIRED_DETAIL,
  X_SESSION_PARTITION,
  buildChatmanWsUrl,
  discoverBroadcastPublicly,
  extractBroadcastIdsFromText,
  isXLoginUrl,
  parseChatmanFrame,
  parseXLiveChatLine,
  type ChatmanWebSocket,
  type FetchLike,
  type FetchResponseLike,
  type RawWsData,
  type XSessionBridge,
  type XSessionDiscoveryResult,
} from '../../../src/main/adapters/x';

class MockWebSocket extends EventEmitter implements ChatmanWebSocket {
  readyState = 0;
  readonly url: string;
  readonly sent: string[] = [];
  closeCalls: Array<{ code?: number; reason?: string }> = [];

  constructor(url: string) {
    super();
    this.url = url;
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.closeCalls.push({ code, reason });
  }

  emitOpen(): void {
    this.readyState = 1;
    this.emit('open');
  }

  emitMessage(data: RawWsData): void {
    this.emit('message', data);
  }

  emitClose(code = 1006, reason = ''): void {
    this.readyState = 3;
    this.emit('close', code, reason);
  }

  emitError(err: Error): void {
    this.emit('error', err);
  }
}

function makeResponse(options: {
  ok?: boolean;
  status?: number;
  url?: string;
  body?: unknown;
  text?: string;
}): FetchResponseLike {
  const status = options.status ?? 200;
  const ok = options.ok ?? (status >= 200 && status < 300);
  const textValue =
    options.text ?? (typeof options.body === 'string' ? options.body : JSON.stringify(options.body ?? {}));
  return {
    ok,
    status,
    url: options.url,
    text: async () => textValue,
    json: async () => (options.body !== undefined ? options.body : JSON.parse(textValue)),
  };
}

function createChatmanAccessFetch(overrides?: {
  chatToken?: string;
  accessToken?: string;
  endpoint?: string;
  roomId?: string;
  syndicationResponse?: FetchResponseLike;
  profileResponse?: FetchResponseLike;
}): { fetchFn: FetchLike; calls: string[] } {
  const calls: string[] = [];
  const fetchFn: FetchLike = async (url) => {
    calls.push(url);
    if (url.includes('accessVideoPublic')) {
      return makeResponse({
        body: {
          chat_token: overrides?.chatToken ?? 'chat-tok-123',
        },
      });
    }
    if (url.includes('accessChatPublic')) {
      return makeResponse({
        body: {
          access_token: overrides?.accessToken ?? 'access-tok-456',
          endpoint: overrides?.endpoint ?? 'https://prod-chatman.pscp.tv',
          room_id: overrides?.roomId ?? '1lPKqBvkLZeGb',
        },
      });
    }
    if (url.includes('syndication.twitter.com')) {
      return overrides?.syndicationResponse ?? makeResponse({ status: 404, ok: false, text: '' });
    }
    if (url.startsWith('https://x.com/')) {
      return overrides?.profileResponse ?? makeResponse({ status: 200, text: '<html></html>' });
    }
    return makeResponse({ status: 404, ok: false, text: '' });
  };
  return { fetchFn, calls };
}

function createMockSessionBridge(
  discoverImpl?: (handle: string) => Promise<XSessionDiscoveryResult>,
): {
  bridge: XSessionBridge;
  discoverSpy: ReturnType<typeof vi.fn<(handle: string) => Promise<XSessionDiscoveryResult>>>;
} {
  const discoverSpy = vi.fn<(handle: string) => Promise<XSessionDiscoveryResult>>(
    discoverImpl ?? (async () => ({ status: 'offline' })),
  );

  return {
    bridge: {
      discoverLiveBroadcast: discoverSpy,
    },
    discoverSpy,
  };
}

function makeChatFrame(opts: {
  body?: string;
  type?: number;
  uuid?: string;
  username?: string;
  displayName?: string;
  profileImageUrl?: string;
  verified?: boolean;
  timestamp?: number;
}): string {
  return JSON.stringify({
    kind: 1,
    payload: JSON.stringify({
      room: '1lPKqBvkLZeGb',
      body: JSON.stringify({
        body: opts.body ?? 'Hello from X!',
        type: opts.type ?? 1,
        uuid: opts.uuid ?? 'msg-uuid-1',
        timestamp: opts.timestamp ?? 1_735_000_000_000,
      }),
      sender: {
        username: opts.username ?? 'alice_x',
        display_name: opts.displayName ?? 'Alice',
        profile_image_url: opts.profileImageUrl ?? 'https://pbs.twimg.com/profile_images/1/a.jpg',
        verified: opts.verified ?? false,
      },
      timestamp: (opts.timestamp ?? 1_735_000_000_000) * 1_000_000,
    }),
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe('chatman-client protocol helpers', () => {
  it('normalizes chatman endpoints to wss /chatapi/v1/chatnow', () => {
    expect(buildChatmanWsUrl('https://prod-chatman.pscp.tv')).toBe(
      'wss://prod-chatman.pscp.tv/chatapi/v1/chatnow',
    );
    expect(buildChatmanWsUrl('http://localhost:8080/')).toBe(
      'ws://localhost:8080/chatapi/v1/chatnow',
    );
    expect(buildChatmanWsUrl('wss://chat.pscp.tv/chatapi/v1/chatnow')).toBe(
      'wss://chat.pscp.tv/chatapi/v1/chatnow',
    );
  });

  it('parses kind === 1 chat frames into RawPlatformMessage and filters non-chat frames', () => {
    const parsed = parseChatmanFrame(
      makeChatFrame({
        body: 'Live stream looks great!',
        uuid: 'uuid-42',
        username: 'stream_fan',
        displayName: 'Stream Fan',
        profileImageUrl: 'https://pbs.twimg.com/profile_images/42/avatar.png',
        verified: true,
        timestamp: 1_735_000_123_000,
      }),
    );

    expect(parsed).toEqual({
      id: 'uuid-42',
      platform: 'x',
      authorName: 'stream_fan',
      authorDisplayName: 'Stream Fan',
      badges: [{ id: 'x-verified', label: 'Verified', color: '#1d9bf0' }],
      text: 'Live stream looks great!',
      timestamp: 1_735_000_123_000,
    });

    // Control frames (kind !== 1) are ignored
    expect(parseChatmanFrame(JSON.stringify({ kind: 2, payload: '{}' }))).toBeNull();
    expect(parseChatmanFrame(JSON.stringify({ kind: 3, payload: '{}' }))).toBeNull();

    // Heart (type === 2) and Join (type === 3) noise frames are ignored
    expect(parseChatmanFrame(makeChatFrame({ type: 2, body: '' }))).toBeNull();
    expect(parseChatmanFrame(makeChatFrame({ type: 3, body: 'joined' }))).toBeNull();

    // Malformed / empty payloads are ignored safely
    expect(parseChatmanFrame('not-json')).toBeNull();
    expect(parseChatmanFrame(makeChatFrame({ body: '   ' }))).toBeNull();
  });

  it('reconnects with exponential backoff and stops cleanly on close()', async () => {
    vi.useFakeTimers();
    const sockets: MockWebSocket[] = [];
    const { fetchFn } = createChatmanAccessFetch();
    const disconnectedEvents: Array<{ code: number; willReconnect: boolean }> = [];
    let connectedCount = 0;

    const client = new ChatmanClient({
      broadcastId: '1lPKqBvkLZeGb',
      fetchFn,
      wsFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
      baseReconnectMs: 500,
      maxReconnectMs: 4000,
      onMessage: () => undefined,
      onConnected: () => {
        connectedCount += 1;
      },
      onDisconnected: (info) => {
        disconnectedEvents.push(info);
      },
    });

    await client.connect();
    expect(sockets).toHaveLength(1);
    sockets[0].emitOpen();
    expect(connectedCount).toBe(1);

    // First drop -> waits 500ms
    sockets[0].emitClose(1006);
    expect(disconnectedEvents).toEqual([{ code: 1006, willReconnect: true }]);
    await vi.advanceTimersByTimeAsync(499);
    expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sockets).toHaveLength(2);

    // Second drop before open -> waits 1000ms (2^1 * 500)
    sockets[1].emitClose(1006);
    await vi.advanceTimersByTimeAsync(999);
    expect(sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(sockets).toHaveLength(3);

    // Close cancels future reconnects
    client.close();
    expect(sockets[2].closeCalls).toHaveLength(1);
    sockets[2].emitClose(1000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sockets).toHaveLength(3);
  });
});

describe('x-discovery helpers', () => {
  it('extracts broadcast IDs from HTML, escaped JSON, and broadcast_id fields', () => {
    const sample = `
      <a href="https://x.com/i/broadcasts/1lPKqBvkLZeGb">Watch</a>
      {"url":"https:\\/\\/x.com\\/i\\/broadcasts\\/1vAxRvQXYZkKl","broadcast_id":"1nAKErABCDEFG"}
    `;
    expect(extractBroadcastIdsFromText(sample)).toEqual([
      '1lPKqBvkLZeGb',
      '1vAxRvQXYZkKl',
      '1nAKErABCDEFG',
    ]);
  });

  it('detects X login wall URLs', () => {
    expect(isXLoginUrl('https://x.com/i/flow/login?redirect_after_login=%2Fhandle')).toBe(true);
    expect(isXLoginUrl('https://twitter.com/login')).toBe(true);
    expect(isXLoginUrl('https://x.com/someuser')).toBe(false);
  });

  it('discovers public broadcasts via syndication endpoint', async () => {
    const { fetchFn } = createChatmanAccessFetch({
      syndicationResponse: makeResponse({
        status: 200,
        text: '<div>https://x.com/i/broadcasts/1lPKqBvkLZeGb</div>',
      }),
    });

    const result = await discoverBroadcastPublicly('@streamer', fetchFn);
    expect(result).toEqual({
      status: 'found',
      broadcastId: '1lPKqBvkLZeGb',
    });
  });
});

describe('XAdapter orchestration', () => {
  it('connects immediately on direct broadcast URL, sends auth/join frames, and streams kind === 1 messages', async () => {
    const sockets: MockWebSocket[] = [];
    const { fetchFn } = createChatmanAccessFetch({
      accessToken: 'tok-direct-99',
      endpoint: 'https://prod-chatman.pscp.tv',
      roomId: '1lPKqBvkLZeGb',
    });
    const { bridge, discoverSpy } = createMockSessionBridge();

    const adapter = new XAdapter({
      fetchFn,
      wsFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
      sessionBridge: bridge,
    });

    const statuses: PlatformStatus[] = [];
    const messages: RawPlatformMessage[] = [];
    adapter.onStatus((s) => statuses.push(s));
    adapter.onMessage((m) => messages.push(m));

    await adapter.connect('https://x.com/i/broadcasts/1lPKqBvkLZeGb');

    expect(discoverSpy).not.toHaveBeenCalled();
    expect(sockets).toHaveLength(1);
    expect(sockets[0].url).toBe('wss://prod-chatman.pscp.tv/chatapi/v1/chatnow');

    sockets[0].emitOpen();

    // Verify exact Periscope chatman auth (kind 3) and join (kind 2) frames
    expect(sockets[0].sent).toHaveLength(2);
    expect(JSON.parse(sockets[0].sent[0])).toEqual({
      kind: 3,
      payload: JSON.stringify({ access_token: 'tok-direct-99' }),
    });
    expect(JSON.parse(sockets[0].sent[1])).toEqual({
      kind: 2,
      payload: JSON.stringify({
        body: JSON.stringify({ room: '1lPKqBvkLZeGb' }),
        kind: 1,
      }),
    });

    // Emit valid chat frame + non-chat frames
    sockets[0].emitMessage(JSON.stringify({ kind: 2, payload: '{"ok":true}' }));
    sockets[0].emitMessage(makeChatFrame({ type: 2, body: '' }));
    sockets[0].emitMessage(makeChatFrame({ type: 3, body: 'joined' }));
    sockets[0].emitMessage(
      makeChatFrame({
        uuid: 'x-msg-1',
        body: 'First chat message!',
        username: 'viewer1',
        displayName: 'Viewer One',
        timestamp: 1_735_000_500_000,
      }),
    );

    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      id: 'x-msg-1',
      platform: 'x',
      authorName: 'viewer1',
      authorDisplayName: 'Viewer One',
      text: 'First chat message!',
      timestamp: 1_735_000_500_000,
    });

    expect(statuses.map((s) => s.state)).toEqual(['connecting', 'connected']);
    await adapter.disconnect();
  });

  it('connects via public discovery hit without invoking session bridge', async () => {
    const sockets: MockWebSocket[] = [];
    const { fetchFn } = createChatmanAccessFetch({
      syndicationResponse: makeResponse({
        status: 200,
        text: '{"entities":{"urls":[{"expanded_url":"https://x.com/i/broadcasts/1PublicHit123"}]}}',
      }),
      roomId: '1PublicHit123',
    });
    const { bridge, discoverSpy } = createMockSessionBridge();

    const adapter = new XAdapter({
      fetchFn,
      wsFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
      sessionBridge: bridge,
    });

    const statuses: PlatformStatus[] = [];
    adapter.onStatus((s) => statuses.push(s));

    await adapter.connect('@publicstreamer');
    expect(discoverSpy).not.toHaveBeenCalled();
    expect(sockets).toHaveLength(1);

    sockets[0].emitOpen();
    expect(statuses.map((s) => s.state)).toEqual(['connecting', 'connected']);
    await adapter.disconnect();
  });

  it('falls back to XSessionBridge when public discovery finds no broadcast', async () => {
    const sockets: MockWebSocket[] = [];
    const { fetchFn } = createChatmanAccessFetch();
    const { bridge, discoverSpy } = createMockSessionBridge(async () => ({
      status: 'found',
      broadcastId: '1BridgeHit999',
      accessToken: 'pre-captured-token',
      endpoint: 'https://chatman-bridge.pscp.tv',
      roomId: '1BridgeHit999',
    }));

    const adapter = new XAdapter({
      fetchFn,
      wsFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
      sessionBridge: bridge,
    });

    const statuses: PlatformStatus[] = [];
    adapter.onStatus((s) => statuses.push(s));

    await adapter.connect('@bridgestreamer');
    expect(discoverSpy).toHaveBeenCalledWith('bridgestreamer');
    expect(sockets).toHaveLength(1);
    expect(sockets[0].url).toBe('wss://chatman-bridge.pscp.tv/chatapi/v1/chatnow');

    sockets[0].emitOpen();
    expect(JSON.parse(sockets[0].sent[0])).toEqual({
      kind: 3,
      payload: JSON.stringify({ access_token: 'pre-captured-token' }),
    });
    expect(statuses.map((s) => s.state)).toEqual(['connecting', 'connected']);
    await adapter.disconnect();
  });

  it('emits auth_required when both public and hidden-window discovery hit a login wall', async () => {
    const sockets: MockWebSocket[] = [];
    const { fetchFn } = createChatmanAccessFetch({
      profileResponse: makeResponse({
        status: 200,
        url: 'https://x.com/i/flow/login',
        text: '',
      }),
      roomId: '1AfterLogin123',
    });

    const { bridge, discoverSpy } = createMockSessionBridge(async () => ({
      status: 'auth_required',
      detail: 'Login wall',
    }));

    const adapter = new XAdapter({
      fetchFn,
      wsFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
      sessionBridge: bridge,
    });

    const statuses: PlatformStatus[] = [];
    adapter.onStatus((s) => statuses.push(s));

    await adapter.connect('@gatedstreamer');
    expect(discoverSpy).toHaveBeenCalledTimes(1);
    expect(statuses.at(-1)).toEqual({
      platform: 'x',
      state: 'auth_required',
      target: 'gatedstreamer',
      detail: X_AUTH_REQUIRED_DETAIL,
    });
    expect(sockets).toHaveLength(0);

    await adapter.disconnect();
  });

  it('emits waiting_for_live when offline and connects on subsequent poll when live', async () => {
    vi.useFakeTimers();
    const sockets: MockWebSocket[] = [];
    const { fetchFn } = createChatmanAccessFetch({ roomId: '1WentLive777' });

    let isLive = false;
    const { bridge, discoverSpy } = createMockSessionBridge(async () => {
      if (!isLive) {
        return { status: 'offline' };
      }
      return { status: 'found', broadcastId: '1WentLive777' };
    });

    const adapter = new XAdapter({
      fetchFn,
      wsFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
      sessionBridge: bridge,
      pollIntervalMs: 5000,
    });

    const statuses: PlatformStatus[] = [];
    adapter.onStatus((s) => statuses.push(s));

    await adapter.connect('@offlinestreamer');
    expect(statuses.map((s) => s.state)).toEqual(['connecting', 'waiting_for_live']);
    expect(discoverSpy).toHaveBeenCalledTimes(1);

    // Still offline on poll 1
    await vi.advanceTimersByTimeAsync(5000);
    expect(discoverSpy).toHaveBeenCalledTimes(2);
    expect(sockets).toHaveLength(0);

    // Goes live before poll 2
    isLive = true;
    await vi.advanceTimersByTimeAsync(5000);
    expect(discoverSpy).toHaveBeenCalledTimes(3);
    expect(sockets).toHaveLength(1);

    sockets[0].emitOpen();
    expect(statuses.map((s) => s.state)).toEqual([
      'connecting',
      'waiting_for_live',
      'connecting',
      'connected',
    ]);
    await adapter.disconnect();
  });

  it('disconnects cleanly, cancels polling, and ignores late messages', async () => {
    vi.useFakeTimers();
    const sockets: MockWebSocket[] = [];
    const { fetchFn } = createChatmanAccessFetch({ roomId: '1CleanStop111' });
    const { bridge, discoverSpy } = createMockSessionBridge(async () => ({ status: 'offline' }));

    const adapter = new XAdapter({
      fetchFn,
      wsFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
      sessionBridge: bridge,
      pollIntervalMs: 2000,
    });

    const statuses: PlatformStatus[] = [];
    const messages: RawPlatformMessage[] = [];
    adapter.onStatus((s) => statuses.push(s));
    adapter.onMessage((m) => messages.push(m));

    // Start polling, then disconnect -> poll must be cancelled
    await adapter.connect('@pollinghandle');
    expect(discoverSpy).toHaveBeenCalledTimes(1);
    await adapter.disconnect();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(discoverSpy).toHaveBeenCalledTimes(1);
    expect(statuses.at(-1)).toEqual({ platform: 'x', state: 'idle', target: '' });

    // Connect directly, receive one message, disconnect, then verify late frame is ignored
    await adapter.connect('https://x.com/i/broadcasts/1CleanStop111');
    expect(sockets).toHaveLength(1);
    sockets[0].emitOpen();
    sockets[0].emitMessage(makeChatFrame({ uuid: 'before-dc', body: 'hi' }));
    expect(messages).toHaveLength(1);

    await adapter.disconnect();
    expect(sockets[0].closeCalls).toHaveLength(1);
    sockets[0].emitMessage(makeChatFrame({ uuid: 'after-dc', body: 'should be ignored' }));
    expect(messages).toHaveLength(1);
  });

  it('disposes the session bridge on disconnect while discovery is in flight and resets status to idle', async () => {
    const sockets: MockWebSocket[] = [];
    const { fetchFn } = createChatmanAccessFetch({ roomId: '1PendingDisc999' });

    let resolveDiscovery: (result: XSessionDiscoveryResult) => void = () => undefined;
    let markDiscoveryStarted: () => void = () => undefined;
    const onDiscoveryStarted = new Promise<void>((resolve) => {
      markDiscoveryStarted = resolve;
    });

    const disposeSpy = vi.fn<() => Promise<void>>(async () => undefined);
    const bridge: XSessionBridge = {
      discoverLiveBroadcast: vi.fn(
        () =>
          new Promise<XSessionDiscoveryResult>((resolve) => {
            resolveDiscovery = resolve;
            markDiscoveryStarted();
          }),
      ),
      dispose: disposeSpy,
    };

    const adapter = new XAdapter({
      fetchFn,
      wsFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
      sessionBridge: bridge,
    });

    const statuses: PlatformStatus[] = [];
    adapter.onStatus((s) => statuses.push(s));

    const connectPromise = adapter.connect('@slowhandle');
    await onDiscoveryStarted;

    expect(disposeSpy).not.toHaveBeenCalled();

    await adapter.disconnect();

    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(statuses.at(-1)).toEqual({ platform: 'x', state: 'idle', target: '' });

    // Resolving the stale discovery after disconnect must not reconnect or change status
    resolveDiscovery({ status: 'found', broadcastId: '1PendingDisc999' });
    await connectPromise;

    expect(sockets).toHaveLength(0);
    expect(statuses.at(-1)).toEqual({ platform: 'x', state: 'idle', target: '' });
  });

  it('swallows sessionBridge.dispose() errors during disconnect and disposes stale discovery on target switch', async () => {
    const sockets: MockWebSocket[] = [];
    const { fetchFn } = createChatmanAccessFetch({ roomId: '1SwitchedTarget' });

    let markDiscoveryStarted: () => void = () => undefined;
    const onDiscoveryStarted = new Promise<void>((resolve) => {
      markDiscoveryStarted = resolve;
    });
    let resolveDiscovery: (result: XSessionDiscoveryResult) => void = () => undefined;

    const disposeSpy = vi.fn<() => Promise<void>>(async () => {
      throw new Error('window already destroyed');
    });
    const bridge: XSessionBridge = {
      discoverLiveBroadcast: vi.fn(
        () =>
          new Promise<XSessionDiscoveryResult>((resolve) => {
            resolveDiscovery = resolve;
            markDiscoveryStarted();
          }),
      ),
      dispose: disposeSpy,
    };

    const adapter = new XAdapter({
      fetchFn,
      wsFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
      sessionBridge: bridge,
    });

    const statuses: PlatformStatus[] = [];
    adapter.onStatus((s) => statuses.push(s));

    const firstConnect = adapter.connect('@firsthandle');
    await onDiscoveryStarted;

    // Switching targets while discovery is pending tears down the previous bridge window
    await adapter.connect('https://x.com/i/broadcasts/1SwitchedTarget');
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(sockets).toHaveLength(1);
    sockets[0].emitOpen();
    expect(statuses.at(-1)).toMatchObject({ state: 'connected' });

    // Disconnect still succeeds and resets to idle even if dispose() rejects
    await expect(adapter.disconnect()).resolves.toBeUndefined();
    expect(disposeSpy).toHaveBeenCalledTimes(2);
    expect(statuses.at(-1)).toEqual({ platform: 'x', state: 'idle', target: '' });

    resolveDiscovery({ status: 'offline' });
    await firstConnect;
    expect(statuses.at(-1)).toEqual({ platform: 'x', state: 'idle', target: '' });
  });
});

describe('ElectronXSessionBridge with mocked Electron runtime', () => {
  it('uses persist:x-session, enforces isolation flags, detects login wall, and discovers broadcasts', async () => {
    const createdOptions: Array<Record<string, unknown>> = [];
    const loadedUrls: string[] = [];
    let currentUrl = 'https://x.com/i/flow/login';
    let capturedBeforeRequest:
      | ((details: { url: string }, cb: (resp: Record<string, unknown>) => void) => void)
      | null = null;

    class FakeBrowserWindow extends EventEmitter {
      destroyed = false;
      readonly webContents = Object.assign(new EventEmitter(), {
        getURL: () => currentUrl,
        executeJavaScript: async () => ({
          href: currentUrl,
          broadcastId: null,
          hasLoginWall: currentUrl.includes('/login'),
        }),
      });

      constructor(opts: Record<string, unknown>) {
        super();
        createdOptions.push(opts);
      }

      async loadURL(url: string): Promise<void> {
        loadedUrls.push(url);
      }

      isDestroyed(): boolean {
        return this.destroyed;
      }

      destroy(): void {
        this.destroyed = true;
      }
    }

    const fakeSession = {
      webRequest: {
        onBeforeRequest: (
          filterOrNull: unknown,
          listener?: (details: { url: string }, cb: (resp: Record<string, unknown>) => void) => void,
        ) => {
          capturedBeforeRequest = filterOrNull === null ? null : (listener ?? null);
        },
      },
    };

    const fromPartitionSpy = vi.fn(() => fakeSession);

    const bridge = new ElectronXSessionBridge({
      hydrationDelayMs: 0,
      loadElectron: async () => ({
        BrowserWindow: FakeBrowserWindow as unknown as typeof import('electron').BrowserWindow,
        session: {
          fromPartition: fromPartitionSpy,
        } as unknown as typeof import('electron').session,
      }),
    });

    // 1. Login wall detection
    const authWallResult = await bridge.discoverLiveBroadcast('someone');
    expect(authWallResult.status).toBe('auth_required');
    expect(fromPartitionSpy).toHaveBeenCalledWith(X_SESSION_PARTITION);
    expect(createdOptions[0]).toMatchObject({
      show: false,
      backgroundColor: '#111114',
      paintWhenInitiallyHidden: false,
      webPreferences: {
        partition: X_SESSION_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    expect(capturedBeforeRequest).toBeNull();

    // 2. Broadcast URL detection
    currentUrl = 'https://x.com/i/broadcasts/1ElectronFound99';
    const foundResult = await bridge.discoverLiveBroadcast('someone');
    expect(foundResult).toEqual({
      status: 'found',
      broadcastId: '1ElectronFound99',
    });
    expect(loadedUrls).toContain('https://x.com/someone');
  });
});

describe('X 2026 api.x.com/live-chat NDJSON streaming', () => {
  it('parses NDJSON live-chat lines with badges, nanosecond timestamps, and backfill flags', () => {
    const backfill = parseXLiveChatLine(
      JSON.stringify({
        ts: '1798473034998000000',
        chatType: 1,
        userId: '834983396782698496',
        message: 'Old backfill line',
        isModerator: true,
        userInfo: {
          displayName: 'Blerp',
          username: 'blerp',
          isBlueVerified: true,
        },
        isBackfill: true,
      }),
    );

    expect(backfill.isBackfill).toBe(true);
    expect(backfill.message).toMatchObject({
      platform: 'x',
      authorName: 'blerp',
      authorDisplayName: 'Blerp',
      text: 'Old backfill line',
      timestamp: 1798473034998,
    });
    expect(backfill.message?.badges.map((b) => b.id)).toEqual(['x-verified', 'x-moderator']);

    const nonChat = parseXLiveChatLine(JSON.stringify({ chatType: 2, message: 'heart' }));
    expect(nonChat.message).toBeNull();
  });

  it('connects via guest token -> broadcasts/show -> live_video_stream/status -> /live-chat NDJSON and skips backfill', async () => {
    const encoder = new TextEncoder();
    const chunks = [
      encoder.encode(
        `${JSON.stringify({
          ts: '1798473034000000000',
          chatType: 1,
          userId: '1',
          message: 'Backfill message',
          userInfo: { displayName: 'Old', username: 'olduser' },
          isBackfill: true,
        })}\n`,
      ),
      encoder.encode(
        `${JSON.stringify({
          ts: '1798473099000000000',
          chatType: 1,
          userId: '2',
          message: 'Live hello X!',
          userInfo: { displayName: 'Live User', username: 'liveuser', isBlueVerified: true },
        })}\n`,
      ),
    ];

    let readIndex = 0;
    let releaseStream = (): void => {};
    const streamBody = {
      getReader: () => ({
        read: async () => {
          if (readIndex < chunks.length) {
            return { value: chunks[readIndex++], done: false };
          }
          await new Promise<void>((resolve) => {
            releaseStream = resolve;
          });
          return { value: undefined, done: true };
        },
        cancel: async () => {
          releaseStream();
        },
      }),
    };

    const fetchFn: FetchLike = async (url) => {
      if (url.includes('guest/activate.json')) {
        return makeResponse({ body: { guest_token: 'gt-999' } });
      }
      if (url.includes('broadcasts/show.json')) {
        return makeResponse({
          body: {
            broadcasts: {
              '2NgddNAyrolOmz': {
                id: '2NgddNAyrolOmz',
                state: 'RUNNING',
                media_key: '28_123456',
              },
            },
          },
        });
      }
      if (url.includes('live_video_stream/status/28_123456')) {
        return makeResponse({
          body: {
            sessionId: '987654321',
            chatToken: 'unused-chat-tok',
          },
        });
      }
      if (url.includes('/live-chat?broadcastId=2NgddNAyrolOmz&sessionId=987654321')) {
        return {
          ok: true,
          status: 200,
          body: streamBody,
          text: async () => '',
          json: async () => ({}),
        };
      }
      return makeResponse({ status: 404, ok: false });
    };

    const adapter = new XAdapter({ fetchFn });
    const statuses: PlatformStatus[] = [];
    const messages: RawPlatformMessage[] = [];
    adapter.onStatus((s) => statuses.push(s));
    adapter.onMessage((m) => messages.push(m));

    await adapter.connect('https://x.com/i/broadcasts/2NgddNAyrolOmz');
    await new Promise((resolve) => setTimeout(resolve, 25));

    expect(statuses.some((s) => s.state === 'connected')).toBe(true);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      platform: 'x',
      authorName: 'liveuser',
      authorDisplayName: 'Live User',
      text: 'Live hello X!',
    });

    await adapter.disconnect();
    releaseStream();
  });

  it('transitions to waiting_for_live when handle discovery finds an ENDED broadcast', async () => {
    const fetchFn: FetchLike = async (url) => {
      if (url.includes('syndication.twitter.com')) {
        return makeResponse({ text: 'https://x.com/i/broadcasts/1OldEnded123' });
      }
      if (url.includes('guest/activate.json')) {
        return makeResponse({ body: { guest_token: 'gt-111' } });
      }
      if (url.includes('broadcasts/show.json')) {
        return makeResponse({
          body: {
            broadcasts: {
              '1OldEnded123': {
                id: '1OldEnded123',
                state: 'ENDED',
                media_key: '28_999',
              },
            },
          },
        });
      }
      return makeResponse({ status: 404, ok: false });
    };

    const adapter = new XAdapter({ fetchFn, pollIntervalMs: 60_000 });
    const statuses: PlatformStatus[] = [];
    adapter.onStatus((s) => statuses.push(s));

    await adapter.connect('@SomeStreamer');
    expect(statuses[statuses.length - 1]).toMatchObject({
      platform: 'x',
      state: 'waiting_for_live',
      target: 'SomeStreamer',
    });

    await adapter.disconnect();
  });
});
