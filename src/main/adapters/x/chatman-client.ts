import WebSocket from 'ws';
import type { ChatBadge, RawPlatformMessage } from '../../../shared/types';

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  url?: string;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

export type FetchLike = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    redirect?: 'follow' | 'manual' | 'error';
  },
) => Promise<FetchResponseLike>;

export type RawWsData = string | Buffer | ArrayBuffer | Buffer[];

export interface ChatmanWebSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: 'open', listener: () => void): unknown;
  on(event: 'message', listener: (data: RawWsData) => void): unknown;
  on(event: 'close', listener: (code: number, reason: Buffer | string) => void): unknown;
  on(event: 'error', listener: (err: Error) => void): unknown;
}

export type WebSocketFactory = (url: string) => ChatmanWebSocket;

export interface ChatAccessInfo {
  accessToken: string;
  endpoint: string;
  roomId: string;
}

export interface ResolveChatAccessOptions {
  broadcastId: string;
  chatToken?: string;
  accessToken?: string;
  endpoint?: string;
  roomId?: string;
  fetchFn?: FetchLike;
}

export interface ChatmanClientOptions {
  broadcastId: string;
  access?: {
    chatToken?: string;
    accessToken?: string;
    endpoint?: string;
    roomId?: string;
  };
  fetchFn?: FetchLike;
  wsFactory?: WebSocketFactory;
  baseReconnectMs?: number;
  maxReconnectMs?: number;
  onMessage: (message: RawPlatformMessage) => void;
  onConnected?: () => void;
  onDisconnected?: (info: { code: number; willReconnect: boolean }) => void;
  onError?: (error: Error) => void;
}

export const DEFAULT_CHATMAN_ENDPOINT = 'wss://prod-chatman-ancillary-us-east-1.pscp.tv';
const ACCESS_VIDEO_PUBLIC_URL = 'https://proxsee.pscp.tv/api/v2/accessVideoPublic';
const ACCESS_CHAT_PUBLIC_URL = 'https://proxsee.pscp.tv/api/v2/accessChatPublic';
const CHATMAN_PATH = '/chatapi/v1/chatnow';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return undefined;
}

export function buildChatmanWsUrl(endpoint: string): string {
  const trimmed = endpoint.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return `${DEFAULT_CHATMAN_ENDPOINT}${CHATMAN_PATH}`;
  }
  let normalized = trimmed;
  if (normalized.startsWith('https://')) {
    normalized = `wss://${normalized.slice('https://'.length)}`;
  } else if (normalized.startsWith('http://')) {
    normalized = `ws://${normalized.slice('http://'.length)}`;
  } else if (!normalized.startsWith('wss://') && !normalized.startsWith('ws://')) {
    normalized = `wss://${normalized}`;
  }
  return normalized.endsWith(CHATMAN_PATH) ? normalized : `${normalized}${CHATMAN_PATH}`;
}

export function normalizePeriscopeTimestamp(raw: unknown, fallbackMs: number): number {
  const num = asFiniteNumber(raw);
  if (num === undefined || num <= 0) {
    return fallbackMs;
  }
  if (num >= 1e16) {
    return Math.floor(num / 1e6);
  }
  if (num >= 1e13) {
    return Math.floor(num / 1e3);
  }
  if (num < 1e11) {
    return Math.floor(num * 1000);
  }
  return Math.floor(num);
}

function parseJsonSafe(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function createChatmanAuthFrame(accessToken: string): string {
  return JSON.stringify({
    kind: 3,
    payload: JSON.stringify({ access_token: accessToken }),
  });
}

export function createChatmanJoinFrame(room: string): string {
  return JSON.stringify({
    kind: 2,
    payload: JSON.stringify({
      body: JSON.stringify({ room }),
      kind: 1,
    }),
  });
}

let fallbackMessageSeq = 0;

export function parseChatmanFrame(rawFrame: string, nowMs = Date.now()): RawPlatformMessage | null {
  const outer = parseJsonSafe(rawFrame);
  if (!isRecord(outer)) {
    return null;
  }

  // Only kind === 1 carries chat frames (kind 2 = control/join, kind 3 = auth).
  if (outer.kind !== 1) {
    return null;
  }

  const payloadValue =
    typeof outer.payload === 'string' ? parseJsonSafe(outer.payload) : outer.payload;
  if (!isRecord(payloadValue)) {
    return null;
  }

  const sender = isRecord(payloadValue.sender) ? payloadValue.sender : {};
  let bodyObj: Record<string, unknown> | null = null;
  let text: string | undefined;

  if (typeof payloadValue.body === 'string') {
    const parsedBody = parseJsonSafe(payloadValue.body);
    if (isRecord(parsedBody)) {
      bodyObj = parsedBody;
      const bodyType = asFiniteNumber(parsedBody.type);
      // In Periscope chatman, type === 1 is a chat message; 2 = heart, 3 = join, etc.
      if (bodyType !== undefined && bodyType !== 1) {
        return null;
      }
      text = asNonEmptyString(parsedBody.body);
    } else {
      const payloadType = asFiniteNumber(payloadValue.type);
      if (payloadType !== undefined && payloadType !== 1) {
        return null;
      }
      text = asNonEmptyString(payloadValue.body);
    }
  } else if (isRecord(payloadValue.body)) {
    bodyObj = payloadValue.body;
    const bodyType = asFiniteNumber(bodyObj.type);
    if (bodyType !== undefined && bodyType !== 1) {
      return null;
    }
    text = asNonEmptyString(bodyObj.body);
  }

  if (!text) {
    return null;
  }

  const rawUsername =
    asNonEmptyString(sender.username) ??
    asNonEmptyString(bodyObj?.username) ??
    asNonEmptyString(sender.twitter_handle) ??
    asNonEmptyString(sender.user_id) ??
    'x_user';
  const authorName = rawUsername.replace(/^@+/, '');

  const authorDisplayName =
    asNonEmptyString(sender.display_name) ??
    asNonEmptyString(bodyObj?.displayName) ??
    asNonEmptyString(bodyObj?.display_name) ??
    authorName;

  const profileImageUrl =
    asNonEmptyString(sender.profile_image_url) ?? asNonEmptyString(bodyObj?.profileImageURL);

  const badges: ChatBadge[] = [];
  if (sender.verified === true || bodyObj?.verified === true) {
    badges.push({
      id: 'x-verified',
      label: 'Verified',
      color: '#1d9bf0',
    });
  }
  if (sender.is_moderator === true || bodyObj?.is_moderator === true) {
    badges.push({
      id: 'x-moderator',
      label: 'Moderator',
      color: '#00ba7c',
    });
  }

  const timestamp = normalizePeriscopeTimestamp(
    bodyObj?.timestamp ?? payloadValue.timestamp,
    nowMs,
  );

  const rawId =
    asNonEmptyString(bodyObj?.uuid) ??
    asNonEmptyString(payloadValue.uuid) ??
    asNonEmptyString(payloadValue.ntpForLiveFrame);
  fallbackMessageSeq += 1;
  const id = rawId ?? `x-${timestamp}-${fallbackMessageSeq}`;

  // Touch profileImageUrl only when valid so callers/protocol fields stay validated without polluting badges.
  void profileImageUrl;

  return {
    id,
    platform: 'x',
    authorName,
    authorDisplayName,
    badges,
    text,
    timestamp,
  };
}

function defaultFetch(): FetchLike {
  return (input, init) => fetch(input, init);
}

function defaultWsFactory(url: string): ChatmanWebSocket {
  return new WebSocket(url) as unknown as ChatmanWebSocket;
}

function rawWsDataToString(data: RawWsData): string {
  if (typeof data === 'string') {
    return data;
  }
  if (Buffer.isBuffer(data)) {
    return data.toString('utf8');
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString('utf8');
  }
  return Buffer.from(data).toString('utf8');
}

export async function resolveBroadcastChatAccess(
  options: ResolveChatAccessOptions,
): Promise<ChatAccessInfo> {
  const { broadcastId } = options;

  if (options.accessToken) {
    return {
      accessToken: options.accessToken,
      endpoint: buildChatmanWsUrl(options.endpoint ?? DEFAULT_CHATMAN_ENDPOINT),
      roomId: options.roomId ?? broadcastId,
    };
  }

  const fetchFn = options.fetchFn ?? defaultFetch();
  let chatToken = options.chatToken;
  let videoEndpoint = options.endpoint;
  let videoRoomId = options.roomId;

  if (!chatToken) {
    const videoRes = await fetchFn(
      `${ACCESS_VIDEO_PUBLIC_URL}?broadcast_id=${encodeURIComponent(broadcastId)}`,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
        },
      },
    );

    if (!videoRes.ok) {
      throw new Error(`X broadcast metadata lookup failed (HTTP ${videoRes.status})`);
    }

    const videoJson = await videoRes.json();
    if (!isRecord(videoJson)) {
      throw new Error('Invalid response from X broadcast metadata endpoint');
    }

    const directAccessToken = asNonEmptyString(videoJson.access_token);
    if (directAccessToken) {
      return {
        accessToken: directAccessToken,
        endpoint: buildChatmanWsUrl(
          asNonEmptyString(videoJson.endpoint) ?? videoEndpoint ?? DEFAULT_CHATMAN_ENDPOINT,
        ),
        roomId: asNonEmptyString(videoJson.room_id) ?? videoRoomId ?? broadcastId,
      };
    }

    const broadcastRecord = isRecord(videoJson.broadcast) ? videoJson.broadcast : undefined;
    chatToken =
      asNonEmptyString(videoJson.chat_token) ?? asNonEmptyString(broadcastRecord?.chat_token);
    videoEndpoint =
      asNonEmptyString(videoJson.endpoint) ??
      asNonEmptyString(videoJson.chat_man_endpoint) ??
      videoEndpoint;
    videoRoomId =
      asNonEmptyString(videoJson.room_id) ??
      asNonEmptyString(broadcastRecord?.id) ??
      videoRoomId;

    if (!chatToken) {
      throw new Error('X broadcast did not expose a public chat token');
    }
  }

  const chatRes = await fetchFn(ACCESS_CHAT_PUBLIC_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ chat_token: chatToken }),
  });

  if (!chatRes.ok) {
    throw new Error(`X chat access token request failed (HTTP ${chatRes.status})`);
  }

  const chatJson = await chatRes.json();
  if (!isRecord(chatJson)) {
    throw new Error('Invalid response from X chat access endpoint');
  }

  const accessToken = asNonEmptyString(chatJson.access_token);
  if (!accessToken) {
    throw new Error('X chat access response missing access_token');
  }

  const endpoint = buildChatmanWsUrl(
    asNonEmptyString(chatJson.endpoint) ?? videoEndpoint ?? DEFAULT_CHATMAN_ENDPOINT,
  );
  const roomId = asNonEmptyString(chatJson.room_id) ?? videoRoomId ?? broadcastId;

  return {
    accessToken,
    endpoint,
    roomId,
  };
}

export class ChatmanClient {
  private readonly options: ChatmanClientOptions;
  private readonly fetchFn: FetchLike;
  private readonly wsFactory: WebSocketFactory;
  private readonly baseReconnectMs: number;
  private readonly maxReconnectMs: number;

  private ws: ChatmanWebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private closed = false;
  private lastAccess: ChatAccessInfo | null = null;

  constructor(options: ChatmanClientOptions) {
    this.options = options;
    this.fetchFn = options.fetchFn ?? defaultFetch();
    this.wsFactory = options.wsFactory ?? defaultWsFactory;
    this.baseReconnectMs = options.baseReconnectMs ?? 1000;
    this.maxReconnectMs = options.maxReconnectMs ?? 30_000;
  }

  async connect(): Promise<void> {
    if (this.closed) {
      return;
    }

    const access = await resolveBroadcastChatAccess({
      broadcastId: this.options.broadcastId,
      chatToken: this.options.access?.chatToken,
      accessToken: this.options.access?.accessToken,
      endpoint: this.options.access?.endpoint,
      roomId: this.options.access?.roomId,
      fetchFn: this.fetchFn,
    });

    if (this.closed) {
      return;
    }

    this.lastAccess = access;
    this.openSocket(access);
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;

    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const activeWs = this.ws;
    this.ws = null;
    if (activeWs) {
      try {
        activeWs.close(1000, 'Client closed');
      } catch {
        // Ignore close errors on already-closing sockets.
      }
    }
  }

  private openSocket(access: ChatAccessInfo): void {
    if (this.closed) {
      return;
    }

    const ws = this.wsFactory(access.endpoint);
    this.ws = ws;

    ws.on('open', () => {
      if (this.closed || this.ws !== ws) {
        return;
      }
      this.reconnectAttempts = 0;
      ws.send(createChatmanAuthFrame(access.accessToken));
      ws.send(createChatmanJoinFrame(access.roomId));
      this.options.onConnected?.();
    });

    ws.on('message', (data: RawWsData) => {
      if (this.closed || this.ws !== ws) {
        return;
      }
      const rawText = rawWsDataToString(data);
      const parsed = parseChatmanFrame(rawText);
      if (parsed) {
        this.options.onMessage(parsed);
      }
    });

    ws.on('error', (error: Error) => {
      if (this.closed || this.ws !== ws) {
        return;
      }
      this.options.onError?.(error);
    });

    ws.on('close', (code: number) => {
      if (this.ws === ws) {
        this.ws = null;
      }
      if (this.closed) {
        this.options.onDisconnected?.({ code, willReconnect: false });
        return;
      }
      this.options.onDisconnected?.({ code, willReconnect: true });
      this.scheduleReconnect();
    });
  }

  private scheduleReconnect(): void {
    if (this.closed || this.reconnectTimer !== null) {
      return;
    }

    const delayMs = Math.min(
      this.maxReconnectMs,
      this.baseReconnectMs * Math.pow(2, this.reconnectAttempts),
    );
    this.reconnectAttempts += 1;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.closed) {
        return;
      }
      void this.reconnect();
    }, delayMs);
  }

  private async reconnect(): Promise<void> {
    if (this.closed) {
      return;
    }

    try {
      const access = await resolveBroadcastChatAccess({
        broadcastId: this.options.broadcastId,
        chatToken: this.options.access?.chatToken,
        accessToken: this.options.access?.accessToken,
        endpoint: this.options.access?.endpoint,
        roomId: this.options.access?.roomId,
        fetchFn: this.fetchFn,
      });
      if (this.closed) {
        return;
      }
      this.lastAccess = access;
      this.openSocket(access);
    } catch (error) {
      if (this.closed) {
        return;
      }
      if (this.lastAccess) {
        this.openSocket(this.lastAccess);
        return;
      }
      this.options.onError?.(error instanceof Error ? error : new Error(String(error)));
      this.scheduleReconnect();
    }
  }
}
