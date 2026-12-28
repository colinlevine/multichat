import { request as httpRequest } from 'node:http';
import { createServer as createNetServer, type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { ObsOverlayServer } from '../../src/main/obs';
import type { ChatDeleteEvent, ChatMessage, ObsOverlaySettings } from '../../src/shared/types';
import { DEFAULT_OBS_SETTINGS } from '../../src/shared/validation';

interface ParsedSseEvent {
  event: string;
  data: unknown;
}

interface SseTestClient {
  nextEvent: (timeoutMs?: number) => Promise<ParsedSseEvent>;
  waitForComment: (expected: string, timeoutMs?: number) => Promise<void>;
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
        const comments: string[] = [];
        const commentWaiters: Array<{ expected: string; resolve: () => void }> = [];

        let resolveClosed!: () => void;
        const closed = new Promise<void>((resClose) => {
          resolveClosed = resClose;
        });

        const dispatchBlock = (block: string): void => {
          const lines = block.split('\n');
          let eventName = 'message';
          const dataLines: string[] = [];

          for (const line of lines) {
            if (!line) continue;
            if (line.startsWith(':')) {
              const comment = line.trim();
              comments.push(comment);
              for (let i = commentWaiters.length - 1; i >= 0; i -= 1) {
                if (comment.includes(commentWaiters[i].expected)) {
                  commentWaiters[i].resolve();
                  commentWaiters.splice(i, 1);
                }
              }
              continue;
            }
            if (line.startsWith('event:')) {
              eventName = line.slice('event:'.length).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice('data:'.length).trim());
            }
          }

          if (dataLines.length === 0) {
            return;
          }
          const rawData = dataLines.join('\n');
          let parsed: unknown = rawData;
          try {
            parsed = JSON.parse(rawData);
          } catch {
            // Leave raw string if not JSON.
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
          waitForComment(expected: string, timeoutMs = 3000): Promise<void> {
            if (comments.some((c) => c.includes(expected))) {
              return Promise.resolve();
            }
            return new Promise<void>((resC, rejC) => {
              const timer = setTimeout(() => {
                rejC(new Error(`Timed out waiting for SSE comment "${expected}"`));
              }, timeoutMs);
              commentWaiters.push({
                expected,
                resolve: () => {
                  clearTimeout(timer);
                  resC();
                },
              });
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

describe('ObsOverlayServer', () => {
  const servers: ObsOverlayServer[] = [];
  const sseClients: SseTestClient[] = [];

  afterEach(async () => {
    for (const client of sseClients) {
      client.close();
    }
    sseClients.length = 0;

    for (const srv of servers) {
      await srv.stop();
    }
    servers.length = 0;
  });

  function createTrackedServer(keepaliveIntervalMs?: number): ObsOverlayServer {
    const srv = new ObsOverlayServer(
      keepaliveIntervalMs !== undefined ? { keepaliveIntervalMs } : undefined,
    );
    servers.push(srv);
    return srv;
  }

  it('starts on 127.0.0.1 ephemeral port 0, serves /overlay and /, and stops cleanly', async () => {
    const srv = createTrackedServer();
    expect(srv.getStatus()).toEqual({ running: false, url: null, port: null });

    const started = await srv.start(makeSettings({ port: 0 }));
    expect(started.running).toBe(true);
    expect(started.port).toBeGreaterThan(0);
    expect(started.url).toBe(`http://127.0.0.1:${started.port}/overlay`);
    expect(srv.getStatus()).toEqual(started);

    const overlayRes = await fetch(started.url!);
    expect(overlayRes.status).toBe(200);
    expect(overlayRes.headers.get('content-type')).toContain('text/html');
    const html = await overlayRes.text();

    // Transparent OBS CSS & EventSource checks
    expect(html).toContain('background: transparent !important');
    expect(html).toContain('overflow: hidden');
    expect(html).toContain("new EventSource('/events')");

    // Security & architectural invariants: zero innerHTML and zero emote/badge API URLs
    expect(html).not.toMatch(/\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b|\bdocument\.write\b/);
    expect(html).not.toMatch(
      /7tv\.io|7tv\.app|betterttv\.net|frankerfacez\.com|gql\.twitch\.tv|api\.ivr\.fi/i,
    );
    expect(html).toContain('--font-size: 20px;');

    // Root path serves the same overlay
    const rootRes = await fetch(`http://127.0.0.1:${started.port}/`);
    expect(rootRes.status).toBe(200);
    expect(await rootRes.text()).toContain('multichat OBS Overlay');

    // Health, 404, and 405 checks
    const healthRes = await fetch(`http://127.0.0.1:${started.port}/health`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ ok: true, clients: 0 });

    const missingRes = await fetch(`http://127.0.0.1:${started.port}/unknown`);
    expect(missingRes.status).toBe(404);

    const methodRes = await fetch(started.url!, { method: 'POST' });
    expect(methodRes.status).toBe(405);

    const stopped = await srv.stop();
    expect(stopped).toEqual({ running: false, url: null, port: null });
    expect(srv.getStatus()).toEqual(stopped);
  });

  it('falls back to an ephemeral 127.0.0.1 port when the requested port is busy', async () => {
    const blocker = createNetServer();
    await new Promise<void>((resolve, reject) => {
      blocker.once('error', reject);
      blocker.listen(0, '127.0.0.1', () => resolve());
    });

    try {
      const busyPort = (blocker.address() as AddressInfo).port;
      const srv = createTrackedServer();

      const status = await srv.start(makeSettings({ port: busyPort }));
      expect(status.running).toBe(true);
      expect(status.port).toBeGreaterThan(0);
      expect(status.port).not.toBe(busyPort);
      expect(status.url).toBe(`http://127.0.0.1:${status.port}/overlay`);

      const res = await fetch(status.url!);
      expect(res.status).toBe(200);
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });

  it('streams init, message, delete, live settings, and keepalive comments over SSE and closes clients on stop', async () => {
    const srv = createTrackedServer(120);
    const initialMsg = makeMessage({ id: 'init-1', rawText: 'first!' });
    const status = await srv.start(makeSettings({ fontSize: 18, maxMessages: 25 }), [initialMsg]);

    const client = await connectSse(status.port!);
    sseClients.push(client);

    // 1. Initial init event
    const initEv = await client.nextEvent();
    expect(initEv.event).toBe('init');
    expect(initEv.data).toEqual({
      overlayVersion: expect.any(Number),
      settings: expect.objectContaining({ fontSize: 18, maxMessages: 25 }),
      messages: [initialMsg],
    });

    // 2. Broadcast chat message with pre-tokenized emote + zero-width emote
    const liveMsg = makeMessage({
      id: 'live-2',
      platform: 'youtube',
      authorName: 'bob',
      authorDisplayName: 'Bob',
      segments: [
        { type: 'text', text: 'nice ' },
        {
          type: 'emote',
          emote: {
            id: 'e1',
            name: 'CatJam',
            url: 'https://cdn.example.invalid/emotes/e1.webp',
            provider: '7tv',
          },
        },
        {
          type: 'emote',
          emote: {
            id: 'e2',
            name: 'SantaHat',
            url: 'https://cdn.example.invalid/emotes/e2.webp',
            provider: '7tv',
            zeroWidth: true,
          },
        },
      ],
      rawText: 'nice CatJam SantaHat',
    });
    srv.broadcastMessage(liveMsg);

    const msgEv = await client.nextEvent();
    expect(msgEv.event).toBe('message');
    expect(msgEv.data).toEqual(liveMsg);

    // 3. Broadcast delete event
    const delEvPayload: ChatDeleteEvent = { platform: 'twitch', messageId: 'init-1' };
    srv.broadcastDelete(delEvPayload);

    const delEv = await client.nextEvent();
    expect(delEv.event).toBe('delete');
    expect(delEv.data).toEqual(delEvPayload);

    // Verify deleted message is also pruned from init state for newly connected clients
    const secondClient = await connectSse(status.port!);
    sseClients.push(secondClient);
    const secondInit = await secondClient.nextEvent();
    expect(secondInit.event).toBe('init');
    expect((secondInit.data as { messages: ChatMessage[] }).messages).toEqual([liveMsg]);

    // 4. Live settings update without restarting server (including uncapped fontSize & chat badge toggles)
    const updatedStatus = await srv.applySettings(
      makeSettings({
        port: 0,
        fontSize: 72,
        showTimestamps: true,
        fadeAfterSeconds: 12,
        showChatBadges: false,
        chatBadges: { twitch: false, youtube: true, x: true },
      }),
    );
    expect(updatedStatus.running).toBe(true);
    expect(updatedStatus.port).toBe(status.port);

    const settingsEv = await client.nextEvent();
    expect(settingsEv.event).toBe('settings');
    expect(settingsEv.data).toEqual(
      expect.objectContaining({
        fontSize: 72,
        showTimestamps: true,
        fadeAfterSeconds: 12,
        showChatBadges: false,
        chatBadges: { twitch: false, youtube: true, x: true },
      }),
    );

    // 5. Keepalive heartbeat comment arrives
    await client.waitForComment(': keepalive', 1500);

    // 6. Clean stop() closes active SSE streams cleanly
    const stopStatus = await srv.stop();
    expect(stopStatus).toEqual({ running: false, url: null, port: null });
    await Promise.all([client.closed, secondClient.closed]);
  });

  it('handles applySettings toggle ON/OFF and port change restarts cleanly', async () => {
    const srv = createTrackedServer();

    // Staying OFF does not start server
    const offStatus = await srv.applySettings(makeSettings({ enabled: false, port: 0 }));
    expect(offStatus).toEqual({ running: false, url: null, port: null });

    // Toggle ON starts server
    const onStatus = await srv.applySettings(makeSettings({ enabled: true, port: 0 }));
    expect(onStatus.running).toBe(true);
    expect(onStatus.port).toBeGreaterThan(0);

    const client = await connectSse(onStatus.port!);
    sseClients.push(client);
    await client.nextEvent(); // consume init

    // Changing port restarts on new port and closes old SSE client
    const probe = createNetServer();
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', () => resolve()));
    const nextPort = (probe.address() as AddressInfo).port;
    await new Promise<void>((resolve) => probe.close(() => resolve()));

    const restarted = await srv.applySettings(makeSettings({ enabled: true, port: nextPort }));
    expect(restarted.running).toBe(true);
    expect(restarted.port).toBe(nextPort);
    expect(restarted.url).toBe(`http://127.0.0.1:${nextPort}/overlay`);
    await client.closed;

    // Toggle OFF stops server
    const disabled = await srv.applySettings(makeSettings({ enabled: false, port: nextPort }));
    expect(disabled).toEqual({ running: false, url: null, port: null });
  });

  it('prunes author-level and platform-level deletes from recent message buffer', async () => {
    const srv = createTrackedServer();
    const m1 = makeMessage({ id: 'a1', platform: 'twitch', authorName: 'spammer' });
    const m2 = makeMessage({ id: 'a2', platform: 'twitch', authorName: 'keeper' });
    const m3 = makeMessage({ id: 'b1', platform: 'x', authorName: 'spammer' });
    const status = await srv.start(makeSettings({ port: 0 }), [m1, m2, m3]);

    srv.broadcastDelete({ platform: 'twitch', authorName: 'SPAMMER' });
    srv.broadcastDelete({ platform: 'x' });

    const client = await connectSse(status.port!);
    sseClients.push(client);
    const initEv = await client.nextEvent();
    expect((initEv.data as { messages: ChatMessage[] }).messages).toEqual([m2]);
  });
});
