import type { Innertube } from 'youtubei.js';
import type {
  ChatDeleteEvent,
  PlatformAdapter,
  PlatformStatus,
  RawPlatformMessage,
} from '../../../shared/types';
import { extractYouTubeVideoId, normalizeYouTubeInput } from '../../../shared/validation';
import { parseYouTubeChatAction, type YouTubeChatActionLike } from './youtube-parser';

export interface YouTubeLiveChatStream {
  onStart(cb: () => void): void;
  onChatUpdate(cb: (action: YouTubeChatActionLike) => void): void;
  onError(cb: (error: Error) => void): void;
  onEnd(cb: () => void): void;
  start(): void;
  stop(): void;
  applyFilter?(filter: 'TOP_CHAT' | 'LIVE_CHAT'): void;
}

export interface YouTubeResolvedUrl {
  browseId?: string;
  videoId?: string;
  url?: string;
}

export interface YouTubeChannelLiveCandidate {
  videoId: string;
  isLive: boolean;
  isUpcoming?: boolean;
  title?: string;
}

export interface YouTubeVideoInfoResult {
  videoId: string;
  title?: string;
  isLive: boolean;
  isUpcoming?: boolean;
  hasLiveChat: boolean;
  createLiveChat(): YouTubeLiveChatStream;
}

export interface YouTubeClient {
  resolveURL(url: string): Promise<YouTubeResolvedUrl | null>;
  getChannelLiveVideos(channelId: string): Promise<YouTubeChannelLiveCandidate[]>;
  getVideoInfo(videoId: string): Promise<YouTubeVideoInfoResult>;
}

export interface YouTubeAdapterOptions {
  client?: YouTubeClient;
  pollIntervalMs?: number;
  reconnectDelayMs?: number;
  maxReconnectDelayMs?: number;
}

const DEFAULT_POLL_INTERVAL_MS = 20_000;
const DEFAULT_RECONNECT_DELAY_MS = 5_000;
const DEFAULT_MAX_RECONNECT_DELAY_MS = 30_000;
const MAX_AUTHOR_CHANNEL_CACHE_SIZE = 2_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readTitleText(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (isRecord(value)) {
    if (typeof value.text === 'string' && value.text.trim().length > 0) {
      return value.text.trim();
    }
    if (typeof value.toString === 'function') {
      const rendered = String(value.toString()).trim();
      if (rendered.length > 0 && rendered !== '[object Object]' && rendered !== 'N/A') {
        return rendered;
      }
    }
  }
  return undefined;
}

function nodeIndicatesLive(record: Record<string, unknown>): boolean {
  if (record.is_live === true) {
    return true;
  }

  const badges = record.badges;
  if (Array.isArray(badges)) {
    for (const badge of badges) {
      if (!isRecord(badge)) {
        continue;
      }
      if (badge.style === 'BADGE_STYLE_TYPE_LIVE_NOW' || badge.label === 'LIVE') {
        return true;
      }
    }
  }

  const overlays = record.thumbnail_overlays;
  if (Array.isArray(overlays)) {
    for (const overlay of overlays) {
      if (!isRecord(overlay)) {
        continue;
      }
      if (overlay.style === 'LIVE') {
        return true;
      }
    }
  }

  return false;
}

function extractLiveCandidateFromNode(node: unknown): YouTubeChannelLiveCandidate | null {
  if (!isRecord(node)) {
    return null;
  }
  const rawVideoId =
    typeof node.video_id === 'string'
      ? node.video_id
      : typeof node.id === 'string'
        ? node.id
        : undefined;
  if (!rawVideoId || rawVideoId.length === 0) {
    return null;
  }

  return {
    videoId: rawVideoId,
    isLive: nodeIndicatesLive(node),
    isUpcoming: Boolean(node.is_upcoming),
    title: readTitleText(node.title),
  };
}

export function createInnertubeClient(): YouTubeClient {
  let innertubePromise: Promise<Innertube> | null = null;

  const getInnertube = async (): Promise<Innertube> => {
    if (!innertubePromise) {
      innertubePromise = (async () => {
        const { Innertube } = await import('youtubei.js');
        return Innertube.create();
      })().catch((err) => {
        innertubePromise = null;
        throw err;
      });
    }
    return innertubePromise;
  };

  return {
    async resolveURL(url: string): Promise<YouTubeResolvedUrl | null> {
      const yt = await getInnertube();
      const endpoint = await yt.resolveURL(url);
      if (!endpoint) {
        return null;
      }
      const payload = isRecord(endpoint.payload) ? endpoint.payload : {};
      const browseId = typeof payload.browseId === 'string' ? payload.browseId : undefined;
      const resolvedUrl = endpoint.toURL() ?? endpoint.metadata?.url;
      const videoId =
        typeof payload.videoId === 'string'
          ? payload.videoId
          : resolvedUrl
            ? (extractYouTubeVideoId(resolvedUrl) ?? undefined)
            : undefined;

      if (!browseId && !videoId && !resolvedUrl) {
        return null;
      }
      return { browseId, videoId, url: resolvedUrl };
    },

    async getChannelLiveVideos(channelId: string): Promise<YouTubeChannelLiveCandidate[]> {
      const yt = await getInnertube();
      const channel = await yt.getChannel(channelId);
      const candidates: YouTubeChannelLiveCandidate[] = [];
      const seen = new Set<string>();

      const collectFromVideos = (videos: Iterable<unknown>): void => {
        for (const video of videos) {
          const candidate = extractLiveCandidateFromNode(video);
          if (candidate && !seen.has(candidate.videoId)) {
            seen.add(candidate.videoId);
            candidates.push(candidate);
          }
        }
      };

      if (channel.has_live_streams) {
        try {
          const liveTab = await channel.getLiveStreams();
          collectFromVideos(liveTab.videos);
        } catch {
          // Fall back to channel home/default tab videos below.
        }
      }

      if (candidates.every((c) => !c.isLive)) {
        collectFromVideos(channel.videos);
      }

      return candidates;
    },

    async getVideoInfo(videoId: string): Promise<YouTubeVideoInfoResult> {
      const yt = await getInnertube();
      const info = await yt.getInfo(videoId);
      const resolvedVideoId = info.basic_info.id ?? videoId;
      return {
        videoId: resolvedVideoId,
        title: info.basic_info.title,
        isLive: Boolean(info.basic_info.is_live),
        isUpcoming: Boolean(info.basic_info.is_upcoming),
        hasLiveChat: Boolean(info.livechat),
        createLiveChat(): YouTubeLiveChatStream {
          const liveChat = info.getLiveChat();
          return {
            onStart(cb: () => void): void {
              liveChat.on('start', () => cb());
            },
            onChatUpdate(cb: (action: YouTubeChatActionLike) => void): void {
              liveChat.on('chat-update', (action) => {
                cb(action as YouTubeChatActionLike);
              });
            },
            onError(cb: (error: Error) => void): void {
              liveChat.on('error', (err) => {
                cb(err instanceof Error ? err : new Error(String(err)));
              });
            },
            onEnd(cb: () => void): void {
              liveChat.on('end', () => cb());
            },
            start(): void {
              liveChat.start();
            },
            stop(): void {
              liveChat.stop();
            },
            applyFilter(filter: 'TOP_CHAT' | 'LIVE_CHAT'): void {
              liveChat.applyFilter(filter);
            },
          };
        },
      };
    },
  };
}

function extractChannelIdFromUrl(target: string): string | null {
  const match = target.match(/youtube\.com\/channel\/(UC[a-zA-Z0-9_-]+)/i);
  return match ? match[1] : null;
}

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

type ChannelResolutionResult =
  | { status: 'live'; videoInfo: YouTubeVideoInfoResult }
  | { status: 'offline' };

export class YouTubeAdapter implements PlatformAdapter {
  readonly platform = 'youtube' as const;

  private readonly client: YouTubeClient;
  private readonly pollIntervalMs: number;
  private readonly reconnectDelayMs: number;
  private readonly maxReconnectDelayMs: number;

  private readonly messageListeners = new Set<(msg: RawPlatformMessage) => void>();
  private readonly deleteListeners = new Set<(ev: ChatDeleteEvent) => void>();
  private readonly statusListeners = new Set<(status: PlatformStatus) => void>();
  private readonly authorNamesByChannelId = new Map<string, string>();

  private target = '';
  private generation = 0;
  private activeLiveChat: YouTubeLiveChatStream | null = null;
  private activeTimer: ReturnType<typeof setTimeout> | null = null;
  private resolvedChannelId: string | null = null;
  private consecutiveErrors = 0;

  constructor(options: YouTubeAdapterOptions = {}) {
    this.client = options.client ?? createInnertubeClient();
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.reconnectDelayMs = options.reconnectDelayMs ?? DEFAULT_RECONNECT_DELAY_MS;
    this.maxReconnectDelayMs = options.maxReconnectDelayMs ?? DEFAULT_MAX_RECONNECT_DELAY_MS;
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

  async connect(rawTarget: string): Promise<void> {
    this.teardownActiveConnection();

    const normalized = normalizeYouTubeInput(rawTarget);
    if (!normalized) {
      this.target = '';
      this.emitStatus('idle');
      return;
    }

    this.target = normalized;
    this.resolvedChannelId = extractChannelIdFromUrl(normalized);
    this.consecutiveErrors = 0;
    const generation = this.generation;

    this.emitStatus('connecting');
    await this.attemptConnect(generation);
  }

  async disconnect(): Promise<void> {
    this.teardownActiveConnection();
    this.emitStatus('idle');
  }

  private teardownActiveConnection(): void {
    this.generation += 1;
    this.clearTimer();
    if (this.activeLiveChat) {
      const chat = this.activeLiveChat;
      this.activeLiveChat = null;
      try {
        chat.stop();
      } catch {
        // Ignore stop errors during teardown.
      }
    }
    this.resolvedChannelId = null;
    this.consecutiveErrors = 0;
    this.authorNamesByChannelId.clear();
  }

  private clearTimer(): void {
    if (this.activeTimer !== null) {
      clearTimeout(this.activeTimer);
      this.activeTimer = null;
    }
  }

  private emitStatus(state: PlatformStatus['state'], detail?: string): void {
    const status: PlatformStatus = {
      platform: this.platform,
      state,
      target: this.target,
      ...(detail ? { detail } : {}),
    };
    for (const listener of this.statusListeners) {
      listener(status);
    }
  }

  private scheduleTimer(generation: number, delayMs: number): void {
    this.clearTimer();
    this.activeTimer = setTimeout(() => {
      this.activeTimer = null;
      if (generation !== this.generation) {
        return;
      }
      void this.attemptConnect(generation);
    }, delayMs);
  }

  private scheduleRecovery(generation: number): void {
    const exponent = Math.min(this.consecutiveErrors, 4);
    const delay = Math.min(this.reconnectDelayMs * 2 ** exponent, this.maxReconnectDelayMs);
    this.consecutiveErrors += 1;
    this.scheduleTimer(generation, delay);
  }

  private async attemptConnect(generation: number): Promise<void> {
    if (generation !== this.generation) {
      return;
    }

    const directVideoId = extractYouTubeVideoId(this.target);

    try {
      if (directVideoId) {
        const videoInfo = await this.client.getVideoInfo(directVideoId);
        if (generation !== this.generation) {
          return;
        }
        if (videoInfo.hasLiveChat) {
          this.attachLiveChat(videoInfo, generation);
          return;
        }
        if (videoInfo.isUpcoming) {
          this.consecutiveErrors = 0;
          this.emitStatus('waiting_for_live', 'Scheduled stream has not started yet');
          this.scheduleTimer(generation, this.pollIntervalMs);
          return;
        }
        this.emitStatus('error', 'Live chat is not available for this video');
        this.scheduleRecovery(generation);
        return;
      }

      const resolution = await this.resolveChannelLiveVideo(generation);
      if (generation !== this.generation) {
        return;
      }

      if (resolution.status === 'live') {
        this.attachLiveChat(resolution.videoInfo, generation);
        return;
      }

      this.consecutiveErrors = 0;
      this.emitStatus('waiting_for_live', 'Waiting for channel to go live');
      this.scheduleTimer(generation, this.pollIntervalMs);
    } catch (err) {
      if (generation !== this.generation) {
        return;
      }
      const error = toError(err);
      this.emitStatus('error', error.message || 'Failed to connect to YouTube live chat');
      this.scheduleRecovery(generation);
    }
  }

  private async findLiveVideoFromChannelId(
    channelId: string,
    generation: number,
  ): Promise<YouTubeVideoInfoResult | null> {
    const candidates = await this.client.getChannelLiveVideos(channelId);
    if (generation !== this.generation) {
      return null;
    }
    const activeCandidates = candidates.filter((c) => c.isLive && !c.isUpcoming);
    for (const candidate of activeCandidates) {
      const videoInfo = await this.client.getVideoInfo(candidate.videoId);
      if (generation !== this.generation) {
        return null;
      }
      if (videoInfo.hasLiveChat) {
        return videoInfo;
      }
    }
    return null;
  }

  private async resolveChannelLiveVideo(generation: number): Promise<ChannelResolutionResult> {
    let resolutionError: Error | null = null;
    let resolvedChannelSuccessfully = false;

    let channelId = this.resolvedChannelId;
    const isChannelUrl = Boolean(extractChannelIdFromUrl(this.target));
    const channelUrl = isChannelUrl ? this.target : `https://www.youtube.com/${this.target}`;
    const liveFallbackUrl = `${channelUrl}/live`;

    // Step 1: Resolve handle to channel browseId (or direct videoId) if not already known.
    if (!channelId) {
      try {
        const resolved = await this.client.resolveURL(channelUrl);
        if (generation !== this.generation) {
          return { status: 'offline' };
        }
        if (resolved?.videoId) {
          resolvedChannelSuccessfully = true;
          const videoInfo = await this.client.getVideoInfo(resolved.videoId);
          if (generation !== this.generation) {
            return { status: 'offline' };
          }
          if (videoInfo.hasLiveChat && (videoInfo.isLive || !videoInfo.isUpcoming)) {
            return { status: 'live', videoInfo };
          }
        }
        if (resolved?.browseId) {
          channelId = resolved.browseId;
          this.resolvedChannelId = channelId;
          resolvedChannelSuccessfully = true;
        }
      } catch (err) {
        resolutionError = toError(err);
      }
    }

    // Step 2: Inspect the channel's Live Streams tab for active broadcasts.
    if (channelId) {
      try {
        const liveVideo = await this.findLiveVideoFromChannelId(channelId, generation);
        if (generation !== this.generation) {
          return { status: 'offline' };
        }
        resolvedChannelSuccessfully = true;
        if (liveVideo) {
          return { status: 'live', videoInfo: liveVideo };
        }
      } catch (err) {
        resolutionError = resolutionError ?? toError(err);
      }
    }

    // Step 3: Fallback to resolving https://www.youtube.com/<handle>/live directly.
    try {
      const fallback = await this.client.resolveURL(liveFallbackUrl);
      if (generation !== this.generation) {
        return { status: 'offline' };
      }

      if (fallback?.videoId) {
        resolvedChannelSuccessfully = true;
        const videoInfo = await this.client.getVideoInfo(fallback.videoId);
        if (generation !== this.generation) {
          return { status: 'offline' };
        }
        if (videoInfo.hasLiveChat && (videoInfo.isLive || !videoInfo.isUpcoming)) {
          return { status: 'live', videoInfo };
        }
      }

      if (fallback?.browseId) {
        resolvedChannelSuccessfully = true;
        if (!channelId) {
          channelId = fallback.browseId;
          this.resolvedChannelId = channelId;
          const liveVideo = await this.findLiveVideoFromChannelId(channelId, generation);
          if (generation !== this.generation) {
            return { status: 'offline' };
          }
          if (liveVideo) {
            return { status: 'live', videoInfo: liveVideo };
          }
        }
      }
    } catch (err) {
      resolutionError = resolutionError ?? toError(err);
    }

    if (!resolvedChannelSuccessfully && resolutionError) {
      throw resolutionError;
    }

    return { status: 'offline' };
  }

  private rememberAuthorChannel(channelId: string, authorName: string): void {
    if (this.authorNamesByChannelId.size >= MAX_AUTHOR_CHANNEL_CACHE_SIZE) {
      const oldestKey = this.authorNamesByChannelId.keys().next().value;
      if (oldestKey !== undefined) {
        this.authorNamesByChannelId.delete(oldestKey);
      }
    }
    this.authorNamesByChannelId.set(channelId, authorName);
  }

  private attachLiveChat(videoInfo: YouTubeVideoInfoResult, generation: number): void {
    if (generation !== this.generation) {
      return;
    }

    this.clearTimer();
    const liveChat = videoInfo.createLiveChat();
    this.activeLiveChat = liveChat;

    liveChat.onStart(() => {
      if (generation !== this.generation || this.activeLiveChat !== liveChat) {
        return;
      }
      this.consecutiveErrors = 0;
      try {
        liveChat.applyFilter?.('LIVE_CHAT');
      } catch {
        // Not all streams expose the LIVE_CHAT/TOP_CHAT selector.
      }
      this.emitStatus('connected', videoInfo.title);
    });

    liveChat.onChatUpdate((action) => {
      if (generation !== this.generation || this.activeLiveChat !== liveChat) {
        return;
      }
      const parsed = parseYouTubeChatAction(action, {
        resolveAuthorNameByChannelId: (channelId) => this.authorNamesByChannelId.get(channelId),
      });
      if (!parsed) {
        return;
      }
      if (parsed.kind === 'message') {
        if (parsed.authorChannelId) {
          this.rememberAuthorChannel(parsed.authorChannelId, parsed.message.authorName);
        }
        for (const listener of this.messageListeners) {
          listener(parsed.message);
        }
      } else {
        for (const listener of this.deleteListeners) {
          listener(parsed.event);
        }
      }
    });

    liveChat.onError((error) => {
      if (generation !== this.generation || this.activeLiveChat !== liveChat) {
        return;
      }
      this.activeLiveChat = null;
      try {
        liveChat.stop();
      } catch {
        // Ignore stop errors during error recovery.
      }
      this.emitStatus('error', error.message || 'YouTube live chat error');
      this.scheduleRecovery(generation);
    });

    liveChat.onEnd(() => {
      if (generation !== this.generation || this.activeLiveChat !== liveChat) {
        return;
      }
      this.activeLiveChat = null;
      try {
        liveChat.stop();
      } catch {
        // Ignore stop errors during stream end handling.
      }
      const isDirectVideo = Boolean(extractYouTubeVideoId(this.target));
      if (isDirectVideo) {
        this.emitStatus('waiting_for_live', 'Live chat ended; checking stream');
        this.scheduleRecovery(generation);
      } else {
        this.consecutiveErrors = 0;
        this.emitStatus('waiting_for_live', 'Stream ended; waiting for next livestream');
        this.scheduleTimer(generation, this.pollIntervalMs);
      }
    });

    liveChat.start();
  }
}
