import type { Emote, MessageSegment, RawPlatformMessage } from '../../shared/types';
import {
  fetchGlobalEmoteSets,
  fetchTwitchChannelEmoteSets,
  type FetchLike,
  type ProviderEmoteBundle,
} from './providers';
import { tokenizeMessage } from './tokenizer';

export interface EmoteEngineOptions {
  fetchImpl?: FetchLike;
}

function buildPriorityMap(bundle: ProviderEmoteBundle): Map<string, Emote> {
  // Deterministic priority: 7TV > BTTV > FFZ (later inserts override earlier ones).
  const map = new Map<string, Emote>();
  for (const emote of bundle.ffz) {
    map.set(emote.name, emote);
  }
  for (const emote of bundle.bttv) {
    map.set(emote.name, emote);
  }
  for (const emote of bundle.sevenTv) {
    map.set(emote.name, emote);
  }
  return map;
}

export class EmoteEngine {
  private readonly fetchImpl: FetchLike;
  private globalEmotes = new Map<string, Emote>();
  private globalLoaded = false;
  private globalLoadPromise: Promise<void> | null = null;

  private activeRoomId: string | null = null;
  private activeChannelEmotes = new Map<string, Emote>();
  private readonly channelCache = new Map<string, Map<string, Emote>>();
  private readonly channelLoadPromises = new Map<string, Promise<void>>();

  constructor(options: EmoteEngineOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  async loadGlobal(forceRefresh = false): Promise<void> {
    if (this.globalLoaded && !forceRefresh) {
      return;
    }
    if (this.globalLoadPromise && !forceRefresh) {
      return this.globalLoadPromise;
    }

    const loadTask = (async () => {
      const bundle = await fetchGlobalEmoteSets(this.fetchImpl);
      if (bundle.succeededProviders > 0) {
        this.globalEmotes = buildPriorityMap(bundle);
        this.globalLoaded = true;
      }
    })();

    this.globalLoadPromise = loadTask;
    try {
      await loadTask;
    } finally {
      if (this.globalLoadPromise === loadTask) {
        this.globalLoadPromise = null;
      }
    }
  }

  async loadTwitchChannel(roomId: string, forceRefresh = false): Promise<void> {
    const normalizedRoomId = roomId.trim();
    if (!normalizedRoomId) {
      this.clearChannel();
      return;
    }

    const previousRoomId = this.activeRoomId;
    this.activeRoomId = normalizedRoomId;

    if (!forceRefresh) {
      const cached = this.channelCache.get(normalizedRoomId);
      if (cached) {
        this.activeChannelEmotes = cached;
        return;
      }

      if (previousRoomId !== normalizedRoomId) {
        this.activeChannelEmotes = new Map();
      }

      const inFlight = this.channelLoadPromises.get(normalizedRoomId);
      if (inFlight) {
        await inFlight;
        if (this.activeRoomId === normalizedRoomId) {
          this.activeChannelEmotes = this.channelCache.get(normalizedRoomId) ?? new Map();
        }
        return;
      }
    } else if (previousRoomId !== normalizedRoomId) {
      this.activeChannelEmotes = new Map();
    }

    const loadTask = (async () => {
      const bundle = await fetchTwitchChannelEmoteSets(normalizedRoomId, this.fetchImpl);
      if (bundle.succeededProviders > 0) {
        const nextMap = buildPriorityMap(bundle);
        this.channelCache.set(normalizedRoomId, nextMap);
        if (this.activeRoomId === normalizedRoomId) {
          this.activeChannelEmotes = nextMap;
        }
      } else if (this.activeRoomId === normalizedRoomId && !this.channelCache.has(normalizedRoomId)) {
        this.activeChannelEmotes = new Map();
      }
    })();

    this.channelLoadPromises.set(normalizedRoomId, loadTask);
    try {
      await loadTask;
    } finally {
      if (this.channelLoadPromises.get(normalizedRoomId) === loadTask) {
        this.channelLoadPromises.delete(normalizedRoomId);
      }
    }
  }

  clearChannel(): void {
    this.activeRoomId = null;
    this.activeChannelEmotes = new Map();
  }

  getActiveRoomId(): string | null {
    return this.activeRoomId;
  }

  getEmote(code: string): Emote | undefined {
    return this.activeChannelEmotes.get(code) ?? this.globalEmotes.get(code);
  }

  tokenize(raw: RawPlatformMessage): MessageSegment[] {
    return tokenizeMessage(raw, (code) => this.getEmote(code));
  }
}
