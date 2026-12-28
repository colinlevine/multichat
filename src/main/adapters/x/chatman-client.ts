import WebSocket from 'ws';
import type { ChatBadge, RawPlatformMessage } from '../../../shared/types';

export interface ReadableStreamReaderLike {
  read(): Promise<{ value?: Uint8Array; done: boolean }>;
  cancel?(): Promise<unknown>;
}

export interface ReadableBodyLike {
  getReader(): ReadableStreamReaderLike;
}

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  url?: string;
  body?: ReadableBodyLike | null;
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
    signal?: AbortSignal;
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

export interface XNdjsonStreamAccess {
  mode: 'ndjson';
  broadcastId: string;
  sessionId: string;
  guestToken: string;
  broadcastState?: string;
}

export interface XWsStreamAccess {
  mode: 'ws';
  access: ChatAccessInfo;
}

export type ResolvedXChatAccess = XNdjsonStreamAccess | XWsStreamAccess;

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
  includeBackfill?: boolean;
  onMessage: (message: RawPlatformMessage) => void;
  onConnected?: () => void;
  onDisconnected?: (info: { code: number; willReconnect: boolean }) => void;
  onError?: (error: Error) => void;
}

export const X_WEB_BEARER_TOKEN =
  'AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';
export const X_DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
export const X_GUEST_ACTIVATE_URL = 'https://api.x.com/1.1/guest/activate.json';
export const X_BROADCAST_SHOW_URL = 'https://api.x.com/1.1/broadcasts/show.json';
export const X_LIVE_STREAM_STATUS_URL = 'https://api.x.com/1.1/live_video_stream/status/';
export const X_LIVE_CHAT_STREAM_URL = 'https://api.x.com/live-chat';

export const DEFAULT_CHATMAN_ENDPOINT = 'wss://prod-chatman-ancillary-us-east-1.pscp.tv';
const ACCESS_VIDEO_PUBLIC_URL = 'https://proxsee.pscp.tv/api/v2/accessVideoPublic';
const ACCESS_CHAT_PUBLIC_URLS = [
  'https://proxsee-cf.pscp.tv/api/v2/accessChatPublic',
  'https://proxsee.pscp.tv/api/v2/accessChatPublic',
];
const CHATMAN_PATH = '/chatapi/v1/chatnow';

export class BroadcastEndedError extends Error {
  readonly broadcastId: string;

  constructor(broadcastId: string) {
    super(`X broadcast ${broadcastId} has ended`);
    this.name = 'BroadcastEndedError';
    this.broadcastId = broadcastId;
  }
}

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

export interface ParsedXLiveChatLine {
  message: RawPlatformMessage | null;
  isBackfill: boolean;
}

export function parseXLiveChatLine(rawLine: string, nowMs = Date.now()): ParsedXLiveChatLine {
  const trimmed = rawLine.trim();
  if (!trimmed) {
    return { message: null, isBackfill: false };
  }

  const parsed = parseJsonSafe(trimmed);
  if (!isRecord(parsed)) {
    return { message: null, isBackfill: false };
  }

  const isBackfill = parsed.isBackfill === true;
  const chatType = asFiniteNumber(parsed.chatType);
  if (chatType !== undefined && chatType !== 1) {
    return { message: null, isBackfill };
  }

  const text = asNonEmptyString(parsed.message);
  if (!text) {
    return { message: null, isBackfill };
  }

  const userInfo = isRecord(parsed.userInfo) ? parsed.userInfo : {};
  const rawUsername =
    asNonEmptyString(userInfo.username) ??
    asNonEmptyString(parsed.username) ??
    asNonEmptyString(parsed.userId) ??
    'x_user';
  const authorName = rawUsername.replace(/^@+/, '');
  const authorDisplayName = asNonEmptyString(userInfo.displayName) ?? authorName;

  const badges: ChatBadge[] = [];
  if (userInfo.isBlueVerified === true || userInfo.verified === true) {
    badges.push({
      id: 'x-verified',
      label: 'Verified',
      color: '#1d9bf0',
    });
  }
  if (parsed.isModerator === true || userInfo.isModerator === true) {
    badges.push({
      id: 'x-moderator',
      label: 'Moderator',
      color: '#00ba7c',
    });
  }

  const timestamp = normalizePeriscopeTimestamp(parsed.ts ?? parsed.timestamp, nowMs);
  fallbackMessageSeq += 1;
  const id =
    asNonEmptyString(parsed.id) ??
    asNonEmptyString(parsed.uuid) ??
    `x-${timestamp}-${asNonEmptyString(parsed.userId) ?? authorName}-${fallbackMessageSeq}`;

  return {
    isBackfill,
    message: {
      id,
      platform: 'x',
      authorName,
      authorDisplayName,
      badges,
      text,
      timestamp,
    },
  };
}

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
  return (input, init) => fetch(input, init) as Promise<FetchResponseLike>;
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

function xApiHeaders(guestToken?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${X_WEB_BEARER_TOKEN}`,
    'User-Agent': X_DEFAULT_USER_AGENT,
    Origin: 'https://x.com',
    Referer: 'https://x.com/',
    Accept: 'application/json',
  };
  if (guestToken) {
    headers['x-guest-token'] = guestToken;
  }
  return headers;
}

export async function activateXGuestToken(fetchFn: FetchLike = defaultFetch()): Promise<string> {
  const res = await fetchFn(X_GUEST_ACTIVATE_URL, {
    method: 'POST',
    headers: {
      ...xApiHeaders(),
      'Content-Type': 'application/json',
    },
    body: '{}',
  });

  if (!res.ok) {
    throw new Error(`X guest token activation failed (HTTP ${res.status})`);
  }

  const json = await res.json();
  const guestToken = isRecord(json) ? asNonEmptyString(json.guest_token) : undefined;
  if (!guestToken) {
    throw new Error('X guest token response missing guest_token');
  }
  return guestToken;
}

export async function exchangePeriscopeChatToken(
  broadcastId: string,
  chatToken: string,
  fetchFn: FetchLike = defaultFetch(),
  fallbackEndpoint?: string,
  fallbackRoomId?: string,
): Promise<ChatAccessInfo> {
  let lastError: Error | null = null;

  for (const url of ACCESS_CHAT_PUBLIC_URLS) {
    try {
      const chatRes = await fetchFn(url, {
        method: 'POST',
        headers: {
          Accept: '*/*',
          Origin: 'https://x.com',
          Referer: 'https://x.com/',
          'Content-Type': 'application/json',
          'User-Agent': X_DEFAULT_USER_AGENT,
          'x-periscope-user-agent': 'Twitter/m5',
          'x-attempt': '1',
          'x-idempotence': `${Date.now()}`,
        },
        body: JSON.stringify({ chat_token: chatToken }),
      });

      if (!chatRes.ok) {
        lastError = new Error(`X chat access token request failed (HTTP ${chatRes.status})`);
        continue;
      }

      const chatJson = await chatRes.json();
      if (!isRecord(chatJson)) {
        lastError = new Error('Invalid response from X chat access endpoint');
        continue;
      }

      const accessToken =
        asNonEmptyString(chatJson.access_token) ?? asNonEmptyString(chatJson.replay_access_token);
      if (!accessToken) {
        lastError = new Error('X chat access response missing access_token');
        continue;
      }

      const endpoint = buildChatmanWsUrl(
        asNonEmptyString(chatJson.endpoint) ??
          asNonEmptyString(chatJson.replay_endpoint) ??
          fallbackEndpoint ??
          DEFAULT_CHATMAN_ENDPOINT,
      );
      const roomId = asNonEmptyString(chatJson.room_id) ?? fallbackRoomId ?? broadcastId;

      return { accessToken, endpoint, roomId };
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
    }
  }

  throw lastError ?? new Error('X chat access token request failed');
}

export async function resolveXStreamAccess(
  options: ResolveChatAccessOptions,
): Promise<ResolvedXChatAccess> {
  const { broadcastId } = options;

  if (options.accessToken) {
    return {
      mode: 'ws',
      access: {
        accessToken: options.accessToken,
        endpoint: buildChatmanWsUrl(options.endpoint ?? DEFAULT_CHATMAN_ENDPOINT),
        roomId: options.roomId ?? broadcastId,
      },
    };
  }

  const fetchFn = options.fetchFn ?? defaultFetch();

  if (options.chatToken) {
    const access = await exchangePeriscopeChatToken(
      broadcastId,
      options.chatToken,
      fetchFn,
      options.endpoint,
      options.roomId,
    );
    return { mode: 'ws', access };
  }

  // Primary 2026 X live-chat flow: guest token -> broadcasts/show.json -> live_video_stream/status -> /live-chat NDJSON
  let primaryError: Error | null = null;
  try {
    const guestToken = await activateXGuestToken(fetchFn);
    const showRes = await fetchFn(
      `${X_BROADCAST_SHOW_URL}?ids=${encodeURIComponent(broadcastId)}`,
      {
        method: 'GET',
        headers: xApiHeaders(guestToken),
      },
    );

    if (!showRes.ok) {
      throw new Error(`X broadcast show lookup failed (HTTP ${showRes.status})`);
    }

    const showJson = await showRes.json();
    const broadcastsMap =
      isRecord(showJson) && isRecord(showJson.broadcasts) ? showJson.broadcasts : undefined;
    const broadcast = broadcastsMap && isRecord(broadcastsMap[broadcastId])
      ? broadcastsMap[broadcastId]
      : undefined;

    if (!broadcast) {
      throw new Error(`X broadcast ${broadcastId} not found`);
    }

    const state = asNonEmptyString(broadcast.state)?.toUpperCase();
    if (state === 'ENDED' || state === 'TIMED_OUT') {
      throw new BroadcastEndedError(broadcastId);
    }

    const mediaKey = asNonEmptyString(broadcast.media_key);
    if (!mediaKey) {
      throw new Error('X broadcast metadata missing media_key');
    }

    const statusRes = await fetchFn(
      `${X_LIVE_STREAM_STATUS_URL}${encodeURIComponent(mediaKey)}`,
      {
        method: 'GET',
        headers: xApiHeaders(guestToken),
      },
    );

    if (!statusRes.ok) {
      throw new Error(`X live stream status lookup failed (HTTP ${statusRes.status})`);
    }

    const statusJson = await statusRes.json();
    if (!isRecord(statusJson)) {
      throw new Error('Invalid X live stream status response');
    }

    const sessionId = asNonEmptyString(statusJson.sessionId);
    if (sessionId) {
      return {
        mode: 'ndjson',
        broadcastId,
        sessionId,
        guestToken,
        broadcastState: state,
      };
    }

    const chatToken = asNonEmptyString(statusJson.chatToken);
    if (chatToken) {
      const access = await exchangePeriscopeChatToken(
        broadcastId,
        chatToken,
        fetchFn,
        options.endpoint,
        options.roomId,
      );
      return { mode: 'ws', access };
    }

    throw new Error('X live stream status missing sessionId and chatToken');
  } catch (error) {
    if (error instanceof BroadcastEndedError) {
      throw error;
    }
    primaryError = error instanceof Error ? error : new Error(String(error));
  }

  // Fallback: legacy Periscope accessVideoPublic -> accessChatPublic
  try {
    const access = await resolveLegacyPeriscopeAccess(options, fetchFn);
    return { mode: 'ws', access };
  } catch {
    throw primaryError ?? new Error('X broadcast metadata lookup failed');
  }
}

async function resolveLegacyPeriscopeAccess(
  options: ResolveChatAccessOptions,
  fetchFn: FetchLike,
): Promise<ChatAccessInfo> {
  const { broadcastId } = options;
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
        asNonEmptyString(videoJson.endpoint) ?? options.endpoint ?? DEFAULT_CHATMAN_ENDPOINT,
      ),
      roomId: asNonEmptyString(videoJson.room_id) ?? options.roomId ?? broadcastId,
    };
  }

  const broadcastRecord = isRecord(videoJson.broadcast) ? videoJson.broadcast : undefined;
  const chatToken =
    asNonEmptyString(videoJson.chat_token) ?? asNonEmptyString(broadcastRecord?.chat_token);
  const videoEndpoint =
    asNonEmptyString(videoJson.endpoint) ??
    asNonEmptyString(videoJson.chat_man_endpoint) ??
    options.endpoint;
  const videoRoomId =
    asNonEmptyString(videoJson.room_id) ??
    asNonEmptyString(broadcastRecord?.id) ??
    options.roomId;

  if (!chatToken) {
    throw new Error('X broadcast did not expose a public chat token');
  }

  return exchangePeriscopeChatToken(broadcastId, chatToken, fetchFn, videoEndpoint, videoRoomId);
}

export async function resolveBroadcastChatAccess(
  options: ResolveChatAccessOptions,
): Promise<ChatAccessInfo> {
  if (options.accessToken) {
    return {
      accessToken: options.accessToken,
      endpoint: buildChatmanWsUrl(options.endpoint ?? DEFAULT_CHATMAN_ENDPOINT),
      roomId: options.roomId ?? options.broadcastId,
    };
  }
  const fetchFn = options.fetchFn ?? defaultFetch();
  if (options.chatToken) {
    return exchangePeriscopeChatToken(
      options.broadcastId,
      options.chatToken,
      fetchFn,
      options.endpoint,
      options.roomId,
    );
  }
  return resolveLegacyPeriscopeAccess(options, fetchFn);
}

export class ChatmanClient {
  private readonly options: ChatmanClientOptions;
  private readonly fetchFn: FetchLike;
  private readonly wsFactory: WebSocketFactory;
  private readonly baseReconnectMs: number;
  private readonly maxReconnectMs: number;
  private readonly includeBackfill: boolean;

  private ws: ChatmanWebSocket | null = null;
  private streamAbort: AbortController | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private closed = false;
  private lastWsAccess: ChatAccessInfo | null = null;

  constructor(options: ChatmanClientOptions) {
    this.options = options;
    this.fetchFn = options.fetchFn ?? defaultFetch();
    this.wsFactory = options.wsFactory ?? defaultWsFactory;
    this.baseReconnectMs = options.baseReconnectMs ?? 1000;
    this.maxReconnectMs = options.maxReconnectMs ?? 30_000;
    this.includeBackfill = options.includeBackfill ?? false;
  }

  async connect(): Promise<void> {
    if (this.closed) {
      return;
    }

    const resolved = await resolveXStreamAccess({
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

    if (resolved.mode === 'ndjson') {
      await this.openNdjsonStream(resolved);
      return;
    }

    this.lastWsAccess = resolved.access;
    this.openSocket(resolved.access);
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

    if (this.streamAbort) {
      this.streamAbort.abort();
      this.streamAbort = null;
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

  private async openNdjsonStream(access: XNdjsonStreamAccess): Promise<void> {
    if (this.closed) {
      return;
    }

    const controller = new AbortController();
    this.streamAbort = controller;

    const url =
      `${X_LIVE_CHAT_STREAM_URL}?broadcastId=${encodeURIComponent(access.broadcastId)}` +
      `&sessionId=${encodeURIComponent(access.sessionId)}`;

    const res = await this.fetchFn(url, {
      method: 'GET',
      headers: {
        ...xApiHeaders(access.guestToken),
        Accept: 'application/x-ndjson, text/event-stream, */*',
      },
      signal: controller.signal,
    });

    if (this.closed) {
      return;
    }

    if (!res.ok) {
      throw new Error(`X live chat stream failed (HTTP ${res.status})`);
    }

    this.reconnectAttempts = 0;
    this.options.onConnected?.();

    const body = res.body;
    if (!body) {
      const text = await res.text();
      this.processNdjsonBuffer(text, true);
      if (!this.closed) {
        this.options.onDisconnected?.({ code: 1000, willReconnect: true });
        this.scheduleReconnect();
      }
      return;
    }

    void this.consumeNdjsonStream(body, controller);
  }

  private async consumeNdjsonStream(
    body: ReadableBodyLike,
    controller: AbortController,
  ): Promise<void> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    try {
      while (!this.closed && !controller.signal.aborted) {
        const { value, done } = await reader.read();
        if (done) {
          break;
        }
        if (value) {
          buffer += decoder.decode(value, { stream: true });
          buffer = this.processNdjsonBuffer(buffer, false);
        }
      }
      buffer += decoder.decode();
      this.processNdjsonBuffer(buffer, true);
    } catch (error) {
      if (!this.closed && !controller.signal.aborted) {
        this.options.onError?.(error instanceof Error ? error : new Error(String(error)));
      }
    } finally {
      if (this.streamAbort === controller) {
        this.streamAbort = null;
      }
      try {
        await reader.cancel?.();
      } catch {
        // Ignore reader cancel failures.
      }
    }

    if (this.closed) {
      this.options.onDisconnected?.({ code: 1000, willReconnect: false });
      return;
    }

    this.options.onDisconnected?.({ code: 1006, willReconnect: true });
    this.scheduleReconnect();
  }

  private processNdjsonBuffer(buffer: string, flushRemaining: boolean): string {
    const lines = buffer.split(/\r?\n/);
    const remainder = flushRemaining ? '' : (lines.pop() ?? '');

    for (const line of lines) {
      if (this.closed) {
        break;
      }
      const parsed = parseXLiveChatLine(line);
      if (parsed.message && (this.includeBackfill || !parsed.isBackfill)) {
        this.options.onMessage(parsed.message);
      }
    }

    return remainder;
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
      const resolved = await resolveXStreamAccess({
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
      if (resolved.mode === 'ndjson') {
        await this.openNdjsonStream(resolved);
        return;
      }
      this.lastWsAccess = resolved.access;
      this.openSocket(resolved.access);
    } catch (error) {
      if (this.closed) {
        return;
      }
      if (error instanceof BroadcastEndedError) {
        this.options.onError?.(error);
        this.options.onDisconnected?.({ code: 1000, willReconnect: false });
        return;
      }
      if (this.lastWsAccess) {
        this.openSocket(this.lastWsAccess);
        return;
      }
      this.options.onError?.(error instanceof Error ? error : new Error(String(error)));
      this.scheduleReconnect();
    }
  }
}
