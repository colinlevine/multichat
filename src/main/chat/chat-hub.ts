import { join } from 'node:path';
import {
  ALL_PLATFORMS,
  type AppSettings,
  type ChatDeleteEvent,
  type ChatMessage,
  type InitialAppState,
  type ObsOverlaySettings,
  type ObsServerStatus,
  type PlatformAdapter,
  type PlatformConfig,
  type PlatformId,
  type PlatformStatus,
  type RawPlatformMessage,
} from '../../shared/types';
import {
  createIdleStatuses,
  DEFAULT_PLATFORMS,
  hasAtLeastOnePlatform,
} from '../../shared/validation';
import { TwitchAdapter } from '../adapters/twitch';
import { XAdapter } from '../adapters/x';
import { YouTubeAdapter } from '../adapters/youtube';
import { BadgeEngine } from '../badges';
import { SettingsStore, type SettingsPatch } from '../config';
import { EmoteEngine } from '../emotes';
import { ObsOverlayServer } from '../obs';

const GLOBAL_EMOTE_START_TIMEOUT_MS = 4_000;

export interface ChatHubAdapters {
  twitch: PlatformAdapter;
  youtube: PlatformAdapter;
  x: PlatformAdapter;
}

export interface ChatHubOptions {
  settingsStore?: SettingsStore;
  settingsFilePath?: string;
  initialSettings?: AppSettings;
  emoteEngine?: EmoteEngine;
  badgeEngine?: BadgeEngine;
  adapters?: Partial<ChatHubAdapters>;
  obsServer?: ObsOverlayServer;
  /** Optional port override for ObsOverlayServer (useful in tests to force ephemeral port 0). */
  obsPortOverride?: number;
  /** Maximum time start() waits for global emotes and badges before proceeding in the background. */
  globalEmoteStartTimeoutMs?: number;
}

export interface ChatHubStartOptions {
  background?: boolean;
}

function cloneSettings(settings: AppSettings): AppSettings {
  return {
    schemaVersion: settings.schemaVersion,
    platforms: { ...settings.platforms },
    obsOverlay: {
      ...settings.obsOverlay,
      chatBadges: { ...settings.obsOverlay.chatBadges },
    },
    appearance: {
      ...settings.appearance,
      chatBadges: { ...settings.appearance.chatBadges },
    },
  };
}

function arePlatformStatusesEqual(a: PlatformStatus, b: PlatformStatus): boolean {
  return (
    a.platform === b.platform &&
    a.state === b.state &&
    a.target === b.target &&
    a.detail === b.detail &&
    a.twitchRoomId === b.twitchRoomId
  );
}

function areObsStatusesEqual(a: ObsServerStatus, b: ObsServerStatus): boolean {
  return a.running === b.running && a.url === b.url && a.port === b.port && a.error === b.error;
}

export class ChatHub {
  private readonly settingsStore: SettingsStore;
  private readonly emoteEngine: EmoteEngine;
  private readonly badgeEngine: BadgeEngine;
  private readonly adapters: Record<PlatformId, PlatformAdapter>;
  private readonly obsServer: ObsOverlayServer;
  private readonly obsPortOverride: number | undefined;
  private readonly globalEmoteStartTimeoutMs: number;

  private settings: AppSettings;
  private statuses: Record<PlatformId, PlatformStatus>;
  private obsStatus: ObsServerStatus;
  private messages: ChatMessage[] = [];
  private activePlatforms: PlatformConfig = { ...DEFAULT_PLATFORMS };
  private platformGenerations: Record<PlatformId, number> = {
    twitch: 0,
    youtube: 0,
    x: 0,
  };
  private lastLoadedTwitchRoomId: string | null = null;

  private adapterUnsubscribers: Array<() => void> = [];
  private started = false;
  private opQueue: Promise<void> = Promise.resolve();

  private readonly chatMessageListeners = new Set<(msg: ChatMessage) => void>();
  private readonly chatDeleteListeners = new Set<(ev: ChatDeleteEvent) => void>();
  private readonly platformStatusListeners = new Set<(status: PlatformStatus) => void>();
  private readonly obsStatusListeners = new Set<(status: ObsServerStatus) => void>();
  private readonly settingsChangedListeners = new Set<(settings: AppSettings) => void>();

  constructor(options: ChatHubOptions = {}) {
    this.settingsStore =
      options.settingsStore ??
      new SettingsStore({
        filePath: options.settingsFilePath ?? join(process.cwd(), 'multichat-settings.json'),
        ...(options.initialSettings !== undefined
          ? { initialSettings: options.initialSettings }
          : {}),
      });
    this.emoteEngine = options.emoteEngine ?? new EmoteEngine();
    this.badgeEngine = options.badgeEngine ?? new BadgeEngine();
    this.adapters = {
      twitch: options.adapters?.twitch ?? new TwitchAdapter(),
      youtube: options.adapters?.youtube ?? new YouTubeAdapter(),
      x: options.adapters?.x ?? new XAdapter(),
    };
    this.obsServer = options.obsServer ?? new ObsOverlayServer();
    this.obsPortOverride = options.obsPortOverride;
    this.globalEmoteStartTimeoutMs = Math.max(
      0,
      options.globalEmoteStartTimeoutMs ?? GLOBAL_EMOTE_START_TIMEOUT_MS,
    );

    this.settings = this.settingsStore.get();
    this.statuses = createIdleStatuses(this.settings.platforms);
    this.obsStatus = this.obsServer.getStatus();

    this.attachAdapterListeners();
  }

  start(options?: ChatHubStartOptions): Promise<InitialAppState> {
    if (options?.background !== true) {
      return this.enqueueOp(async () => {
        if (this.started) {
          return this.getInitialState();
        }
        this.started = true;
        this.attachAdapterListeners();

        const loaded = await this.settingsStore.load();
        this.settings = loaded;
        this.statuses = createIdleStatuses(loaded.platforms);
        this.trimMessages();

        await this.loadGlobalAssetsSafely();
        await this.applyObsSettings();
        await this.reconcilePlatforms(loaded.platforms);

        return this.getInitialState();
      });
    }

    return this.startInBackground();
  }

  getInitialState(): InitialAppState {
    return {
      settings: cloneSettings(this.settings),
      statuses: {
        twitch: { ...this.statuses.twitch },
        youtube: { ...this.statuses.youtube },
        x: { ...this.statuses.x },
      },
      messages: [...this.messages],
      obsStatus: { ...this.obsStatus },
    };
  }

  updatePlatforms(platforms: PlatformConfig): Promise<AppSettings> {
    return this.enqueueOp(async () => {
      const nextSettings = await this.settingsStore.updatePlatforms(platforms);
      this.settings = nextSettings;
      if (!hasAtLeastOnePlatform(nextSettings.platforms)) {
        this.messages = [];
      }
      await this.reconcilePlatforms(nextSettings.platforms);
      this.emitSettingsChanged(nextSettings);
      return cloneSettings(nextSettings);
    });
  }

  updateSettings(
    patch: SettingsPatch,
  ): Promise<{ settings: AppSettings; obsStatus: ObsServerStatus }> {
    return this.enqueueOp(async () => {
      const nextSettings = await this.settingsStore.update(patch);
      this.settings = nextSettings;
      this.trimMessages();

      if (patch.platforms !== undefined) {
        if (!hasAtLeastOnePlatform(nextSettings.platforms)) {
          this.messages = [];
        }
        await this.reconcilePlatforms(nextSettings.platforms);
      }

      const obsStatus = await this.applyObsSettings();
      this.emitSettingsChanged(nextSettings);

      return {
        settings: cloneSettings(nextSettings),
        obsStatus: { ...obsStatus },
      };
    });
  }

  stop(): Promise<void> {
    return this.enqueueOp(async () => {
      this.started = false;
      this.detachAdapterListeners();
      for (const platform of ALL_PLATFORMS) {
        this.platformGenerations[platform] += 1;
      }
      this.activePlatforms = { ...DEFAULT_PLATFORMS };
      this.clearTwitchChannelAssets();

      await Promise.allSettled(
        ALL_PLATFORMS.map((platform) => this.adapters[platform].disconnect()),
      );

      this.statuses = createIdleStatuses(DEFAULT_PLATFORMS);

      const prevObs = this.obsStatus;
      const nextObs = await this.obsServer.stop();
      this.obsStatus = { ...nextObs };
      if (!areObsStatusesEqual(prevObs, this.obsStatus)) {
        this.emitObsStatus(this.obsStatus);
      }
    });
  }

  onChatMessage(cb: (msg: ChatMessage) => void): () => void {
    this.chatMessageListeners.add(cb);
    return () => {
      this.chatMessageListeners.delete(cb);
    };
  }

  onChatDelete(cb: (ev: ChatDeleteEvent) => void): () => void {
    this.chatDeleteListeners.add(cb);
    return () => {
      this.chatDeleteListeners.delete(cb);
    };
  }

  onPlatformStatus(cb: (status: PlatformStatus) => void): () => void {
    this.platformStatusListeners.add(cb);
    return () => {
      this.platformStatusListeners.delete(cb);
    };
  }

  onObsStatus(cb: (status: ObsServerStatus) => void): () => void {
    this.obsStatusListeners.add(cb);
    return () => {
      this.obsStatusListeners.delete(cb);
    };
  }

  onSettingsChanged(cb: (settings: AppSettings) => void): () => void {
    this.settingsChangedListeners.add(cb);
    return () => {
      this.settingsChangedListeners.delete(cb);
    };
  }

  private enqueueOp<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.opQueue.then(operation, operation);
    this.opQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private attachAdapterListeners(): void {
    if (this.adapterUnsubscribers.length > 0) {
      return;
    }

    for (const platform of ALL_PLATFORMS) {
      const adapter = this.adapters[platform];
      this.adapterUnsubscribers.push(
        adapter.onStatus((status) => this.handlePlatformStatus(status)),
        adapter.onMessage((raw) => this.handleRawMessage(raw)),
        adapter.onDelete((ev) => this.handleChatDelete(ev)),
      );
    }
  }

  private detachAdapterListeners(): void {
    const unsubs = this.adapterUnsubscribers;
    this.adapterUnsubscribers = [];
    for (const unsub of unsubs) {
      unsub();
    }
  }

  private async loadGlobalAssetsSafely(): Promise<void> {
    const loadPromise = Promise.all([
      this.emoteEngine.loadGlobal().catch(() => undefined),
      this.badgeEngine.loadGlobal().catch(() => undefined),
    ]).then(() => undefined);
    if (this.globalEmoteStartTimeoutMs <= 0) {
      return;
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, this.globalEmoteStartTimeoutMs);
      timer.unref?.();
    });

    try {
      await Promise.race([loadPromise, timeoutPromise]);
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
      }
    }
  }

  private async applyObsSettings(): Promise<ObsServerStatus> {
    const obsSettings: ObsOverlaySettings =
      this.obsPortOverride !== undefined
        ? { ...this.settings.obsOverlay, port: this.obsPortOverride }
        : this.settings.obsOverlay;

    const prev = this.obsStatus;
    const next = await this.obsServer.applySettings(obsSettings, this.messages);
    this.obsStatus = { ...next };

    if (!areObsStatusesEqual(prev, this.obsStatus)) {
      this.emitObsStatus(this.obsStatus);
    }

    return this.obsStatus;
  }

  private async reconcilePlatforms(nextPlatforms: PlatformConfig): Promise<void> {
    await Promise.all(
      ALL_PLATFORMS.map((platform) =>
        this.reconcileSinglePlatform(
          platform,
          this.activePlatforms[platform],
          nextPlatforms[platform],
        ),
      ),
    );
  }

  private async startInBackground(): Promise<InitialAppState> {
    let pendingConnects: Array<{
      platform: PlatformId;
      target: string;
      generation: number;
    }> = [];
    let shouldLaunchBackground = false;

    const initialState = await this.enqueueOp(async () => {
      if (this.started) {
        return this.getInitialState();
      }
      this.started = true;
      this.attachAdapterListeners();
      shouldLaunchBackground = true;

      const loaded = this.settingsStore.isPreseeded
        ? this.settingsStore.get()
        : await this.settingsStore.load();
      this.settings = loaded;
      this.trimMessages();

      const nextConnects: Array<{
        platform: PlatformId;
        target: string;
        generation: number;
      }> = [];

      for (const platform of ALL_PLATFORMS) {
        const target = loaded.platforms[platform];
        this.platformGenerations[platform] += 1;
        const generation = this.platformGenerations[platform];

        if (target) {
          this.activePlatforms[platform] = target;
          this.setPlatformStatus({ platform, state: 'connecting', target });
          nextConnects.push({ platform, target, generation });
        } else {
          this.activePlatforms[platform] = '';
          this.setPlatformStatus({ platform, state: 'idle', target: '' });
        }
      }

      pendingConnects = nextConnects;
      return this.getInitialState();
    });

    if (shouldLaunchBackground && this.started) {
      void this.loadGlobalAssetsSafely();
      void this.enqueueOp(async () => {
        if (this.started) {
          await this.applyObsSettings();
        }
      }).catch(() => undefined);
      for (const { platform, target, generation } of pendingConnects) {
        void this.connectPlatformInBackground(platform, target, generation);
      }
    }

    return initialState;
  }

  private async connectPlatformInBackground(
    platform: PlatformId,
    target: string,
    generation: number,
  ): Promise<void> {
    if (
      !this.started ||
      this.platformGenerations[platform] !== generation ||
      this.activePlatforms[platform] !== target
    ) {
      return;
    }

    try {
      await this.adapters[platform].connect(target);
    } catch (error) {
      if (
        this.started &&
        this.platformGenerations[platform] === generation &&
        this.activePlatforms[platform] === target
      ) {
        const detail = error instanceof Error ? error.message : String(error);
        this.setPlatformStatus({
          platform,
          state: 'error',
          target,
          detail,
        });
      }
    }
  }

  private async reconcileSinglePlatform(
    platform: PlatformId,
    prevTarget: string,
    nextTarget: string,
  ): Promise<void> {
    if (prevTarget === nextTarget) {
      return;
    }

    this.platformGenerations[platform] += 1;
    const generation = this.platformGenerations[platform];
    const adapter = this.adapters[platform];

    if (!nextTarget) {
      this.activePlatforms[platform] = '';
      if (platform === 'twitch') {
        this.clearTwitchChannelAssets();
      }
      try {
        await adapter.disconnect();
      } catch {
        // Ignore teardown failures on removal so status still resets cleanly.
      }
      if (this.platformGenerations[platform] === generation) {
        this.setPlatformStatus({ platform, state: 'idle', target: '' });
      }
      return;
    }

    if (prevTarget) {
      this.activePlatforms[platform] = '';
      if (platform === 'twitch') {
        this.clearTwitchChannelAssets();
      }
      try {
        await adapter.disconnect();
      } catch {
        // Proceed with connecting the updated target even if prior disconnect failed.
      }
    }

    this.activePlatforms[platform] = nextTarget;
    try {
      await adapter.connect(nextTarget);
    } catch (error) {
      if (
        this.platformGenerations[platform] === generation &&
        this.activePlatforms[platform] === nextTarget
      ) {
        const detail = error instanceof Error ? error.message : String(error);
        this.setPlatformStatus({
          platform,
          state: 'error',
          target: nextTarget,
          detail,
        });
      }
    }
  }

  private clearTwitchChannelAssets(): void {
    this.lastLoadedTwitchRoomId = null;
    this.emoteEngine.clearChannel();
    this.badgeEngine.clearChannel();
  }

  private handlePlatformStatus(status: PlatformStatus): void {
    if (status.target !== '' && this.activePlatforms[status.platform] !== status.target) {
      return;
    }

    this.setPlatformStatus(status);

    if (
      status.platform === 'twitch' &&
      status.twitchRoomId &&
      this.activePlatforms.twitch !== '' &&
      status.twitchRoomId !== this.lastLoadedTwitchRoomId
    ) {
      const roomId = status.twitchRoomId;
      this.lastLoadedTwitchRoomId = roomId;
      void this.emoteEngine.loadTwitchChannel(roomId).catch(() => undefined);
      void this.badgeEngine.loadTwitchChannel(roomId).catch(() => undefined);
    }
  }

  private setPlatformStatus(status: PlatformStatus): void {
    const normalized: PlatformStatus = {
      platform: status.platform,
      state: status.state,
      target: status.target,
      ...(status.detail !== undefined ? { detail: status.detail } : {}),
      ...(status.twitchRoomId !== undefined ? { twitchRoomId: status.twitchRoomId } : {}),
    };

    const prev = this.statuses[status.platform];
    if (arePlatformStatusesEqual(prev, normalized)) {
      return;
    }

    this.statuses[status.platform] = normalized;
    for (const listener of [...this.platformStatusListeners]) {
      listener({ ...normalized });
    }
  }

  private handleRawMessage(raw: RawPlatformMessage): void {
    const badges = this.badgeEngine.resolveBadges(raw.platform, raw.badges);
    const segments = this.emoteEngine.tokenize(raw);
    const message: ChatMessage = {
      id: raw.id,
      platform: raw.platform,
      authorName: raw.authorName,
      authorDisplayName: raw.authorDisplayName,
      ...(raw.authorColor !== undefined ? { authorColor: raw.authorColor } : {}),
      badges,
      segments,
      rawText: raw.text,
      timestamp: raw.timestamp,
      ...(raw.highlight !== undefined ? { highlight: raw.highlight } : {}),
    };

    this.messages.push(message);
    this.trimMessages();

    this.obsServer.broadcastMessage(message);
    for (const listener of [...this.chatMessageListeners]) {
      listener(message);
    }
  }

  private handleChatDelete(ev: ChatDeleteEvent): void {
    const targetAuthor = ev.authorName?.toLowerCase();
    this.messages = this.messages.filter((msg) => {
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

    this.obsServer.broadcastDelete(ev);
    for (const listener of [...this.chatDeleteListeners]) {
      listener(ev);
    }
  }

  private trimMessages(): void {
    const limit = this.settings.appearance.maxBufferMessages;
    if (this.messages.length > limit) {
      this.messages.splice(0, this.messages.length - limit);
    }
  }

  private emitObsStatus(status: ObsServerStatus): void {
    for (const listener of [...this.obsStatusListeners]) {
      listener({ ...status });
    }
  }

  private emitSettingsChanged(settings: AppSettings): void {
    for (const listener of [...this.settingsChangedListeners]) {
      listener(cloneSettings(settings));
    }
  }
}
