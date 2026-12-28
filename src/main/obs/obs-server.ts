import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type {
  ChatDeleteEvent,
  ChatMessage,
  ObsOverlaySettings,
  ObsServerStatus,
} from '../../shared/types';
import { DEFAULT_OBS_SETTINGS } from '../../shared/validation';
import { OVERLAY_VERSION, renderOverlayHtml } from './overlay-html';

const LOOPBACK_HOST = '127.0.0.1';
const DEFAULT_KEEPALIVE_MS = 15_000;
const DEFAULT_MAX_RECENT_MESSAGES = 200;

export interface ObsOverlayServerOptions {
  keepaliveIntervalMs?: number;
  maxRecentMessages?: number;
}

function formatSseEvent(eventName: string, data: unknown): string {
  return `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
}

function isAddrInUseError(err: unknown): boolean {
  return (
    err instanceof Error &&
    'code' in err &&
    (err as NodeJS.ErrnoException).code === 'EADDRINUSE'
  );
}

export class ObsOverlayServer {
  private readonly keepaliveIntervalMs: number;
  private readonly maxRecentMessages: number;
  private server: Server | null = null;
  private readonly clients: Set<ServerResponse> = new Set();
  private keepaliveTimer: ReturnType<typeof setInterval> | null = null;
  private settings: ObsOverlaySettings = { ...DEFAULT_OBS_SETTINGS };
  private recentMessages: ChatMessage[] = [];
  private status: ObsServerStatus = { running: false, url: null, port: null };
  private lifecycleChain: Promise<void> = Promise.resolve();

  constructor(options: ObsOverlayServerOptions = {}) {
    this.keepaliveIntervalMs = Math.max(
      100,
      options.keepaliveIntervalMs ?? DEFAULT_KEEPALIVE_MS,
    );
    this.maxRecentMessages = Math.max(
      1,
      options.maxRecentMessages ?? DEFAULT_MAX_RECENT_MESSAGES,
    );
  }

  getStatus(): ObsServerStatus {
    return { ...this.status };
  }

  start(
    settings: ObsOverlaySettings,
    recentMessages?: ChatMessage[],
  ): Promise<ObsServerStatus> {
    return this.enqueueLifecycle(() => this.startInternal(settings, recentMessages));
  }

  stop(): Promise<ObsServerStatus> {
    return this.enqueueLifecycle(() => this.stopInternal());
  }

  applySettings(
    settings: ObsOverlaySettings,
    recentMessages?: ChatMessage[],
  ): Promise<ObsServerStatus> {
    return this.enqueueLifecycle(() => this.applySettingsInternal(settings, recentMessages));
  }

  broadcastMessage(msg: ChatMessage): void {
    this.recentMessages.push(msg);
    if (this.recentMessages.length > this.maxRecentMessages) {
      this.recentMessages.splice(0, this.recentMessages.length - this.maxRecentMessages);
    }
    if (!this.status.running || this.clients.size === 0) {
      return;
    }
    this.broadcastRaw(formatSseEvent('message', msg));
  }

  broadcastDelete(ev: ChatDeleteEvent): void {
    const targetAuthor = ev.authorName?.toLowerCase();
    this.recentMessages = this.recentMessages.filter((msg) => {
      if (msg.platform !== ev.platform) {
        return true;
      }
      if (ev.messageId) {
        return msg.id !== ev.messageId;
      }
      if (targetAuthor) {
        return msg.authorName.toLowerCase() !== targetAuthor;
      }
      return false;
    });

    if (!this.status.running || this.clients.size === 0) {
      return;
    }
    this.broadcastRaw(formatSseEvent('delete', ev));
  }

  private enqueueLifecycle<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lifecycleChain.then(fn, fn);
    this.lifecycleChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private setRecentMessages(recentMessages?: ChatMessage[]): void {
    if (recentMessages !== undefined) {
      this.recentMessages = recentMessages.slice(-this.maxRecentMessages);
    }
  }

  private async startInternal(
    settings: ObsOverlaySettings,
    recentMessages?: ChatMessage[],
  ): Promise<ObsServerStatus> {
    this.setRecentMessages(recentMessages);
    const nextSettings: ObsOverlaySettings = { ...settings };

    if (this.server && this.status.running) {
      const samePort =
        nextSettings.port !== 0 && this.status.port === nextSettings.port;
      if (samePort) {
        this.settings = nextSettings;
        this.broadcastRaw(formatSseEvent('settings', this.settings));
        return this.getStatus();
      }
      await this.stopInternal();
    }

    this.settings = nextSettings;
    const requestedPort =
      Number.isInteger(nextSettings.port) && nextSettings.port >= 0 && nextSettings.port <= 65535
        ? nextSettings.port
        : DEFAULT_OBS_SETTINGS.port;

    try {
      const { server, actualPort } = await this.bindLoopbackServer(requestedPort);
      this.server = server;
      this.status = {
        running: true,
        url: `http://${LOOPBACK_HOST}:${actualPort}/overlay`,
        port: actualPort,
      };
      this.startKeepalive();
      return this.getStatus();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.status = {
        running: false,
        url: null,
        port: null,
        error: message,
      };
      return this.getStatus();
    }
  }

  private async stopInternal(): Promise<ObsServerStatus> {
    this.stopKeepalive();

    const srv = this.server;
    this.server = null;
    const closePromise = srv
      ? new Promise<void>((resolve) => {
          let settled = false;
          const finish = (): void => {
            if (!settled) {
              settled = true;
              clearTimeout(forceTimer);
              resolve();
            }
          };
          const forceTimer = setTimeout(() => {
            srv.closeAllConnections?.();
            finish();
          }, 250);
          forceTimer.unref?.();
          srv.close(finish);
        })
      : Promise.resolve();

    for (const client of this.clients) {
      try {
        if (!client.writableEnded && !client.destroyed) {
          client.end();
        }
      } catch {
        // Ignore teardown errors on already-closing sockets.
      }
    }
    this.clients.clear();

    if (srv) {
      srv.closeIdleConnections?.();
      await closePromise;
    }

    this.status = { running: false, url: null, port: null };
    return this.getStatus();
  }

  private async applySettingsInternal(
    settings: ObsOverlaySettings,
    recentMessages?: ChatMessage[],
  ): Promise<ObsServerStatus> {
    const prevSettings = this.settings;
    this.setRecentMessages(recentMessages);

    if (!settings.enabled) {
      this.settings = { ...settings };
      if (this.status.running) {
        return this.stopInternal();
      }
      this.status = { running: false, url: null, port: null };
      return this.getStatus();
    }

    if (!this.status.running) {
      return this.startInternal(settings);
    }

    if (settings.port !== prevSettings.port) {
      await this.stopInternal();
      return this.startInternal(settings);
    }

    this.settings = { ...settings };
    this.broadcastRaw(formatSseEvent('settings', this.settings));
    return this.getStatus();
  }

  private async bindLoopbackServer(
    requestedPort: number,
  ): Promise<{ server: Server; actualPort: number }> {
    try {
      return await this.tryListen(requestedPort);
    } catch (err) {
      if (requestedPort !== 0 && isAddrInUseError(err)) {
        return this.tryListen(0);
      }
      throw err;
    }
  }

  private tryListen(port: number): Promise<{ server: Server; actualPort: number }> {
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => this.handleRequest(req, res));
      const onError = (err: Error): void => {
        server.off('listening', onListening);
        reject(err);
      };
      const onListening = (): void => {
        server.off('error', onError);
        const addr = server.address();
        if (!addr || typeof addr === 'string') {
          server.close(() => {
            reject(new Error('Failed to determine bound loopback address'));
          });
          return;
        }
        resolve({ server, actualPort: (addr as AddressInfo).port });
      };

      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, LOOPBACK_HOST);
    });
  }

  private handleRequest(req: IncomingMessage, res: ServerResponse): void {
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, {
        'Content-Type': 'text/plain; charset=utf-8',
        Allow: 'GET, HEAD',
      });
      res.end('Method Not Allowed');
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(req.url ?? '/', `http://${LOOPBACK_HOST}`);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(method === 'HEAD' ? undefined : 'Bad Request');
      return;
    }
    const pathname = parsed.pathname;

    if (pathname === '/' || pathname === '/overlay') {
      const html = renderOverlayHtml(this.settings);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(method === 'HEAD' ? undefined : html);
      return;
    }

    if (pathname === '/events') {
      if (method === 'HEAD') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
        });
        res.end();
        return;
      }
      this.handleSseConnection(req, res);
      return;
    }

    if (pathname === '/health') {
      const body = JSON.stringify({ ok: true, clients: this.clients.size });
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(method === 'HEAD' ? undefined : body);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(method === 'HEAD' ? undefined : 'Not Found');
  }

  private handleSseConnection(req: IncomingMessage, res: ServerResponse): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();

    this.clients.add(res);
    const cleanup = (): void => {
      this.clients.delete(res);
    };
    req.once('close', cleanup);
    res.once('close', cleanup);
    res.once('error', cleanup);

    const initMessages = this.recentMessages.slice(-this.settings.maxMessages);
    this.writeToClient(
      res,
      `retry: 2000\n\n${formatSseEvent('init', {
        overlayVersion: OVERLAY_VERSION,
        settings: this.settings,
        messages: initMessages,
      })}`,
    );
  }

  private startKeepalive(): void {
    this.stopKeepalive();
    this.keepaliveTimer = setInterval(() => {
      if (this.clients.size === 0) {
        return;
      }
      this.broadcastRaw(': keepalive\n\n');
    }, this.keepaliveIntervalMs);
    this.keepaliveTimer.unref?.();
  }

  private stopKeepalive(): void {
    if (this.keepaliveTimer !== null) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
  }

  private broadcastRaw(payload: string): void {
    for (const client of this.clients) {
      this.writeToClient(client, payload);
    }
  }

  private writeToClient(client: ServerResponse, payload: string): void {
    if (client.writableEnded || client.destroyed) {
      this.clients.delete(client);
      return;
    }
    try {
      client.write(payload);
    } catch {
      this.clients.delete(client);
      try {
        client.destroy();
      } catch {
        // Ignore socket destroy failures.
      }
    }
  }
}
