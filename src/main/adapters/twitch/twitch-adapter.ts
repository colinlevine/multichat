import WebSocket, { type RawData } from 'ws';
import type {
  ChatDeleteEvent,
  PlatformAdapter,
  PlatformStatus,
  RawPlatformMessage,
} from '../../../shared/types';
import { normalizeTwitchInput } from '../../../shared/validation';
import { formatPong, parseTwitchIrcLine } from './irc-parser';

export const TWITCH_IRC_WS_URL = 'wss://irc-ws.chat.twitch.tv:443';

const DEFAULT_BASE_RECONNECT_DELAY_MS = 1000;
const DEFAULT_MAX_RECONNECT_DELAY_MS = 30_000;
const WS_OPEN_READY_STATE = 1;

export interface TwitchWebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: 'open', listener: () => void): unknown;
  on(event: 'message', listener: (data: RawData | string) => void): unknown;
  on(event: 'close', listener: (code: number, reason: Buffer) => void): unknown;
  on(event: 'error', listener: (err: Error) => void): unknown;
  removeAllListeners?(): unknown;
}

export type TwitchWebSocketFactory = (url: string) => TwitchWebSocketLike;

export interface TwitchAdapterOptions {
  wsUrl?: string;
  webSocketFactory?: TwitchWebSocketFactory;
  randomFn?: () => number;
  nowFn?: () => number;
  baseReconnectDelayMs?: number;
  maxReconnectDelayMs?: number;
}

function rawDataToString(data: RawData | string): string {
  if (typeof data === 'string') return data;
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  return String(data);
}

export class TwitchAdapter implements PlatformAdapter {
  readonly platform = 'twitch' as const;

  private readonly wsUrl: string;
  private readonly wsFactory: TwitchWebSocketFactory;
  private readonly randomFn: () => number;
  private readonly nowFn: () => number;
  private readonly baseReconnectDelayMs: number;
  private readonly maxReconnectDelayMs: number;

  private readonly messageListeners = new Set<(msg: RawPlatformMessage) => void>();
  private readonly deleteListeners = new Set<(ev: ChatDeleteEvent) => void>();
  private readonly statusListeners = new Set<(status: PlatformStatus) => void>();

  private socket: TwitchWebSocketLike | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private target = '';
  private roomId: string | undefined;
  private reconnectAttempt = 0;
  private connectionToken = 0;
  private disposed = true;
  private lastSocketHadError = false;
  private currentStatus: PlatformStatus = {
    platform: 'twitch',
    state: 'idle',
    target: '',
  };

  constructor(options: TwitchAdapterOptions = {}) {
    this.wsUrl = options.wsUrl ?? TWITCH_IRC_WS_URL;
    this.wsFactory = options.webSocketFactory ?? ((url) => new WebSocket(url));
    this.randomFn = options.randomFn ?? Math.random;
    this.nowFn = options.nowFn ?? Date.now;
    this.baseReconnectDelayMs = options.baseReconnectDelayMs ?? DEFAULT_BASE_RECONNECT_DELAY_MS;
    this.maxReconnectDelayMs = options.maxReconnectDelayMs ?? DEFAULT_MAX_RECONNECT_DELAY_MS;
  }

  async connect(target: string): Promise<void> {
    const channel = normalizeTwitchInput(target);
    this.teardownActiveConnection();

    if (!channel) {
      this.disposed = true;
      this.target = '';
      this.roomId = undefined;
      this.reconnectAttempt = 0;
      this.emitStatus({ platform: 'twitch', state: 'idle', target: '' });
      return;
    }

    this.disposed = false;
    this.target = channel;
    this.roomId = undefined;
    this.reconnectAttempt = 0;
    const token = ++this.connectionToken;

    this.emitStatus({ platform: 'twitch', state: 'connecting', target: channel });
    this.openSocket(token);
  }

  async disconnect(): Promise<void> {
    this.disposed = true;
    this.connectionToken += 1;
    this.teardownActiveConnection();
    this.target = '';
    this.roomId = undefined;
    this.reconnectAttempt = 0;

    if (this.currentStatus.state !== 'idle' || this.currentStatus.target !== '') {
      this.emitStatus({ platform: 'twitch', state: 'idle', target: '' });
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

  private openSocket(token: number): void {
    if (this.disposed || token !== this.connectionToken) return;

    this.clearReconnectTimer();
    this.lastSocketHadError = false;

    let ws: TwitchWebSocketLike;
    try {
      ws = this.wsFactory(this.wsUrl);
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Failed to create WebSocket';
      this.emitStatus({
        platform: 'twitch',
        state: 'error',
        target: this.target,
        detail,
      });
      this.scheduleReconnect(token, true);
      return;
    }

    this.socket = ws;

    ws.on('open', () => {
      if (this.disposed || token !== this.connectionToken || this.socket !== ws) return;
      this.reconnectAttempt = 0;
      this.lastSocketHadError = false;

      const nick = this.generateAnonymousNick();
      ws.send('CAP REQ :twitch.tv/tags twitch.tv/commands');
      ws.send('PASS SCHMOOPIIE');
      ws.send(`NICK ${nick}`);
      ws.send(`JOIN #${this.target}`);

      this.emitStatus({
        platform: 'twitch',
        state: 'connected',
        target: this.target,
        ...(this.roomId ? { twitchRoomId: this.roomId } : {}),
      });
    });

    ws.on('message', (rawData) => {
      if (this.disposed || token !== this.connectionToken || this.socket !== ws) return;
      const payload = rawDataToString(rawData);
      for (const line of payload.split(/\r?\n/)) {
        if (!line) continue;
        this.handleIrcLine(line, token, ws);
        if (this.disposed || token !== this.connectionToken || this.socket !== ws) {
          return;
        }
      }
    });

    ws.on('error', (err) => {
      if (this.disposed || token !== this.connectionToken || this.socket !== ws) return;
      this.lastSocketHadError = true;
      const detail = err.message || 'Twitch WebSocket error';
      this.emitStatus({
        platform: 'twitch',
        state: 'error',
        target: this.target,
        detail,
      });
    });

    ws.on('close', () => {
      if (this.disposed || token !== this.connectionToken || this.socket !== ws) return;
      this.socket = null;
      this.scheduleReconnect(token, this.lastSocketHadError);
    });
  }

  private handleIrcLine(line: string, token: number, ws: TwitchWebSocketLike): void {
    const event = parseTwitchIrcLine(line, this.nowFn);
    if (!event) return;

    switch (event.type) {
      case 'ping':
        if (ws.readyState === WS_OPEN_READY_STATE) {
          ws.send(formatPong(event.payload));
        }
        break;

      case 'reconnect':
        this.detachAndCloseSocket(ws);
        this.emitStatus({
          platform: 'twitch',
          state: 'connecting',
          target: this.target,
          detail: 'Twitch requested reconnect',
        });
        this.scheduleReconnect(token, true);
        break;

      case 'roomstate':
        if (event.channel === this.target && event.roomId && event.roomId !== this.roomId) {
          this.roomId = event.roomId;
          this.emitStatus({
            platform: 'twitch',
            state: 'connected',
            target: this.target,
            twitchRoomId: this.roomId,
          });
        }
        break;

      case 'privmsg':
        if (!event.channel || event.channel === this.target) {
          for (const listener of [...this.messageListeners]) {
            listener(event.message);
          }
        }
        break;

      case 'delete':
        if (!event.channel || event.channel === this.target) {
          for (const listener of [...this.deleteListeners]) {
            listener(event.event);
          }
        }
        break;

      case 'notice':
        if (event.msgId === 'msg_channel_suspended') {
          this.emitStatus({
            platform: 'twitch',
            state: 'error',
            target: this.target,
            detail: event.text || 'Channel is suspended',
          });
        }
        break;
    }
  }

  private scheduleReconnect(token: number, preserveStatus: boolean): void {
    if (this.disposed || token !== this.connectionToken) return;
    if (this.reconnectTimer !== null) return;

    const delayMs = Math.min(
      this.maxReconnectDelayMs,
      this.baseReconnectDelayMs * 2 ** this.reconnectAttempt,
    );
    this.reconnectAttempt += 1;

    if (!preserveStatus) {
      this.emitStatus({
        platform: 'twitch',
        state: 'connecting',
        target: this.target,
        detail: `Connection lost, reconnecting in ${Math.max(1, Math.round(delayMs / 1000))}s`,
      });
    }

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.disposed || token !== this.connectionToken) return;
      if (this.currentStatus.state !== 'connecting') {
        this.emitStatus({
          platform: 'twitch',
          state: 'connecting',
          target: this.target,
          detail: 'Reconnecting to Twitch',
        });
      }
      this.openSocket(token);
    }, delayMs);
  }

  private generateAnonymousNick(): string {
    const raw = this.randomFn();
    const clamped = Number.isFinite(raw) ? Math.min(0.999999, Math.max(0, raw)) : 0;
    const suffix = Math.floor(10_000 + clamped * 90_000);
    return `justinfan${suffix}`;
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private detachAndCloseSocket(ws: TwitchWebSocketLike): void {
    if (this.socket === ws) {
      this.socket = null;
    }
    ws.removeAllListeners?.();
    try {
      ws.close(1000, 'Client disconnect');
    } catch {
      // Ignore close errors on already-closed sockets
    }
  }

  private teardownActiveConnection(): void {
    this.clearReconnectTimer();
    if (this.socket) {
      this.detachAndCloseSocket(this.socket);
    }
  }

  private emitStatus(status: PlatformStatus): void {
    this.currentStatus = status;
    for (const listener of [...this.statusListeners]) {
      listener(status);
    }
  }
}
