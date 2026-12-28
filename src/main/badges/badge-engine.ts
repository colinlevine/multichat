import type { ChatBadge, PlatformId } from '../../shared/types';
import {
  fetchTwitchChannelBadges,
  fetchTwitchGlobalBadges,
  type BadgeAsset,
  type BadgeAssetMap,
  type FetchLike,
} from './providers';

export interface BadgeEngineOptions {
  fetchImpl?: FetchLike;
}

export class BadgeEngine {
  private readonly fetchImpl: FetchLike;
  private globalBadges: BadgeAssetMap = new Map();
  private globalLoaded = false;
  private globalLoadPromise: Promise<void> | null = null;
  private globalLoadGeneration = 0;

  private activeRoomId: string | null = null;
  private activeChannelBadges: BadgeAssetMap = new Map();
  private channelSwitchGeneration = 0;
  private readonly channelCache = new Map<string, BadgeAssetMap>();
  private readonly channelLoadPromises = new Map<string, Promise<void>>();
  private readonly roomLoadGenerations = new Map<string, number>();

  constructor(options: BadgeEngineOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  async loadGlobal(forceRefresh = false): Promise<void> {
    if (this.globalLoaded && !forceRefresh) {
      return;
    }
    if (this.globalLoadPromise && !forceRefresh) {
      return this.globalLoadPromise;
    }

    const generation = ++this.globalLoadGeneration;
    const loadTask = (async () => {
      const result = await fetchTwitchGlobalBadges(this.fetchImpl);
      if (result.ok && generation === this.globalLoadGeneration) {
        this.globalBadges = result.badges;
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

    const switchGen = ++this.channelSwitchGeneration;
    const previousRoomId = this.activeRoomId;
    this.activeRoomId = normalizedRoomId;

    if (!forceRefresh) {
      const cached = this.channelCache.get(normalizedRoomId);
      if (cached) {
        this.activeChannelBadges = cached;
        return;
      }

      if (previousRoomId !== normalizedRoomId) {
        this.activeChannelBadges = new Map();
      }

      const inFlight = this.channelLoadPromises.get(normalizedRoomId);
      if (inFlight) {
        await inFlight;
        if (this.activeRoomId === normalizedRoomId && this.channelSwitchGeneration === switchGen) {
          this.activeChannelBadges = this.channelCache.get(normalizedRoomId) ?? new Map();
        }
        return;
      }
    } else if (previousRoomId !== normalizedRoomId) {
      this.activeChannelBadges = new Map();
    }

    const roomGen = (this.roomLoadGenerations.get(normalizedRoomId) ?? 0) + 1;
    this.roomLoadGenerations.set(normalizedRoomId, roomGen);

    const loadTask = (async () => {
      const result = await fetchTwitchChannelBadges(normalizedRoomId, this.fetchImpl);
      if (this.roomLoadGenerations.get(normalizedRoomId) !== roomGen) {
        return;
      }

      if (result.ok) {
        this.channelCache.set(normalizedRoomId, result.badges);
        if (this.activeRoomId === normalizedRoomId && this.channelSwitchGeneration === switchGen) {
          this.activeChannelBadges = result.badges;
        }
      } else if (
        this.activeRoomId === normalizedRoomId &&
        this.channelSwitchGeneration === switchGen &&
        !this.channelCache.has(normalizedRoomId)
      ) {
        this.activeChannelBadges = new Map();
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
    this.channelSwitchGeneration += 1;
    this.activeRoomId = null;
    this.activeChannelBadges = new Map();
  }

  getActiveRoomId(): string | null {
    return this.activeRoomId;
  }

  getBadgeAsset(setId: string, version?: string): BadgeAsset | undefined {
    const normalizedSetId = setId.trim();
    if (!normalizedSetId) {
      return undefined;
    }
    const normalizedVersion = version?.trim() || '1';
    const exactKey = `${normalizedSetId}/${normalizedVersion}`;

    return (
      this.activeChannelBadges.get(exactKey) ??
      this.globalBadges.get(exactKey) ??
      this.activeChannelBadges.get(normalizedSetId) ??
      this.globalBadges.get(normalizedSetId)
    );
  }

  resolveBadges(platform: PlatformId, badges: readonly ChatBadge[]): ChatBadge[] {
    if (badges.length === 0) {
      return [];
    }
    if (platform !== 'twitch') {
      return badges.map((badge) => ({ ...badge }));
    }

    return badges.map((badge) => {
      const match = this.getBadgeAsset(badge.id, badge.version);
      if (!match) {
        return { ...badge };
      }
      return {
        ...badge,
        iconUrl: match.imageUrl,
        label: match.title || badge.label,
      };
    });
  }
}
