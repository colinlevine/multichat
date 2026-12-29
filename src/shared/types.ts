export type PlatformId = 'twitch' | 'youtube' | 'x';

export const ALL_PLATFORMS: readonly PlatformId[] = ['twitch', 'youtube', 'x'] as const;

export type EmoteProvider = 'twitch' | 'youtube' | '7tv' | 'bttv' | 'ffz';

export interface Emote {
  id: string;
  name: string;
  url: string;
  provider: EmoteProvider;
  zeroWidth?: boolean;
  width?: number;
  height?: number;
}

export type MessageSegment =
  | { type: 'text'; text: string }
  | { type: 'emote'; emote: Emote };

export interface ChatBadge {
  id: string;
  version?: string;
  label: string;
  iconUrl?: string;
  color?: string;
}

export interface ChatBadgeVisibility {
  twitch: boolean;
  youtube: boolean;
  x: boolean;
}

export interface ChatHighlight {
  kind: 'superchat' | 'membership';
  amount?: string;
  color?: string;
}

export interface RawPlatformMessage {
  id: string;
  platform: PlatformId;
  authorName: string;
  authorDisplayName: string;
  authorColor?: string;
  badges: ChatBadge[];
  text: string;
  /** Optional pre-segmented native emotes (Twitch byte-range emotes or YouTube custom emojis). */
  segments?: MessageSegment[];
  timestamp: number;
  highlight?: ChatHighlight;
}

export interface ChatMessage {
  id: string;
  platform: PlatformId;
  authorName: string;
  authorDisplayName: string;
  authorColor?: string;
  badges: ChatBadge[];
  segments: MessageSegment[];
  rawText: string;
  timestamp: number;
  highlight?: ChatHighlight;
}

export interface ChatDeleteEvent {
  platform: PlatformId;
  messageId?: string;
  authorName?: string;
}

export type PlatformConnectionState =
  | 'idle'
  | 'connecting'
  | 'waiting_for_live'
  | 'connected'
  | 'auth_required'
  | 'error';

export interface PlatformStatus {
  platform: PlatformId;
  state: PlatformConnectionState;
  target: string;
  detail?: string;
  twitchRoomId?: string;
}

export interface PlatformConfig {
  twitch: string;
  youtube: string;
  x: string;
}

export interface ObsOverlaySettings {
  enabled: boolean;
  port: number;
  fontSize: number;
  maxMessages: number;
  fadeAfterSeconds: number;
  showTimestamps: boolean;
  showPlatformBadges: boolean;
  showChatBadges: boolean;
  chatBadges: ChatBadgeVisibility;
}

export interface AppearanceSettings {
  fontSize: number;
  showTimestamps: boolean;
  compactMode: boolean;
  maxBufferMessages: number;
  showChatBadges: boolean;
  chatBadges: ChatBadgeVisibility;
  animateEmotes: boolean;
  hardwareAcceleration: boolean;
}

export interface AppSettings {
  schemaVersion?: number;
  platforms: PlatformConfig;
  obsOverlay: ObsOverlaySettings;
  appearance: AppearanceSettings;
}

export interface ObsServerStatus {
  running: boolean;
  url: string | null;
  port: number | null;
  error?: string;
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  releaseUrl: string;
  releaseName?: string;
}

export interface InitialAppState {
  settings: AppSettings;
  statuses: Record<PlatformId, PlatformStatus>;
  messages: ChatMessage[];
  obsStatus: ObsServerStatus;
}

export interface PlatformAdapter {
  readonly platform: PlatformId;
  connect(target: string): Promise<void>;
  disconnect(): Promise<void>;
  onMessage(cb: (msg: RawPlatformMessage) => void): () => void;
  onDelete(cb: (ev: ChatDeleteEvent) => void): () => void;
  onStatus(cb: (status: PlatformStatus) => void): () => void;
}

export const IPC_CHANNELS = {
  GET_INITIAL_STATE: 'multichat:get-initial-state',
  UPDATE_SETTINGS: 'multichat:update-settings',
  UPDATE_PLATFORMS: 'multichat:update-platforms',
  COPY_TO_CLIPBOARD: 'multichat:copy-to-clipboard',
  CHAT_MESSAGE: 'multichat:chat-message',
  CHAT_DELETE: 'multichat:chat-delete',
  PLATFORM_STATUS: 'multichat:platform-status',
  OBS_STATUS: 'multichat:obs-status',
  SETTINGS_CHANGED: 'multichat:settings-changed',
  GET_UPDATE_INFO: 'multichat:get-update-info',
  UPDATE_AVAILABLE: 'multichat:update-available',
  OPEN_RELEASE_PAGE: 'multichat:open-release-page',
} as const;

export type ObsOverlaySettingsPatch = Partial<Omit<ObsOverlaySettings, 'chatBadges'>> & {
  chatBadges?: Partial<ChatBadgeVisibility>;
};

export type AppearanceSettingsPatch = Partial<Omit<AppearanceSettings, 'chatBadges'>> & {
  chatBadges?: Partial<ChatBadgeVisibility>;
};

export interface PreloadApi {
  getInitialState(): Promise<InitialAppState>;
  updateSettings(patch: {
    platforms?: Partial<PlatformConfig>;
    obsOverlay?: ObsOverlaySettingsPatch;
    appearance?: AppearanceSettingsPatch;
  }): Promise<{ settings: AppSettings; obsStatus: ObsServerStatus }>;
  updatePlatforms(platforms: PlatformConfig): Promise<AppSettings>;
  copyToClipboard(text: string): Promise<void>;
  onChatMessage(cb: (msg: ChatMessage) => void): () => void;
  onChatDelete(cb: (ev: ChatDeleteEvent) => void): () => void;
  onPlatformStatus(cb: (status: PlatformStatus) => void): () => void;
  onObsStatus(cb: (status: ObsServerStatus) => void): () => void;
  onSettingsChanged(cb: (settings: AppSettings) => void): () => void;
  getUpdateInfo(): Promise<UpdateInfo | null>;
  onUpdateAvailable(cb: (info: UpdateInfo) => void): () => void;
  openReleasePage(): Promise<void>;
}
