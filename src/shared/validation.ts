import type {
  AppearanceSettings,
  AppSettings,
  ChatBadgeVisibility,
  ObsOverlaySettings,
  PlatformConfig,
  PlatformId,
  PlatformStatus,
} from './types';

export const CURRENT_SCHEMA_VERSION = 3;
export const MIN_FONT_SIZE = 8;

export const DEFAULT_CHAT_BADGES: ChatBadgeVisibility = {
  twitch: true,
  youtube: true,
  x: true,
};

export const DEFAULT_OBS_SETTINGS: ObsOverlaySettings = {
  enabled: false,
  port: 47821,
  fontSize: 16,
  maxMessages: 40,
  fadeAfterSeconds: 0,
  showTimestamps: false,
  showPlatformBadges: true,
  showChatBadges: true,
  chatBadges: { ...DEFAULT_CHAT_BADGES },
};

export const DEFAULT_APPEARANCE_SETTINGS: AppearanceSettings = {
  fontSize: 14,
  showTimestamps: true,
  compactMode: true,
  maxBufferMessages: 500,
  showChatBadges: true,
  chatBadges: { ...DEFAULT_CHAT_BADGES },
  animateEmotes: true,
  hardwareAcceleration: false,
};

export const DEFAULT_PLATFORMS: PlatformConfig = {
  twitch: '',
  youtube: '',
  x: '',
};

export const DEFAULT_SETTINGS: AppSettings = {
  schemaVersion: CURRENT_SCHEMA_VERSION,
  platforms: { ...DEFAULT_PLATFORMS },
  obsOverlay: { ...DEFAULT_OBS_SETTINGS, chatBadges: { ...DEFAULT_CHAT_BADGES } },
  appearance: { ...DEFAULT_APPEARANCE_SETTINGS, chatBadges: { ...DEFAULT_CHAT_BADGES } },
};

export function createIdleStatuses(
  platforms: PlatformConfig = DEFAULT_PLATFORMS,
): Record<PlatformId, PlatformStatus> {
  return {
    twitch: { platform: 'twitch', state: 'idle', target: platforms.twitch },
    youtube: { platform: 'youtube', state: 'idle', target: platforms.youtube },
    x: { platform: 'x', state: 'idle', target: platforms.x },
  };
}

export function normalizeTwitchInput(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  const urlMatch = trimmed.match(/^(?:https?:\/\/)?(?:www\.|m\.)?twitch\.tv\/([a-zA-Z0-9_]+)/i);
  const raw = urlMatch ? urlMatch[1] : trimmed.replace(/^[#@]+/, '');
  return raw.trim().toLowerCase();
}

export function extractYouTubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const watchMatch = trimmed.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
  if (watchMatch) return watchMatch[1];
  const shortMatch = trimmed.match(
    /^(?:https?:\/\/)?(?:www\.|m\.)?(?:youtu\.be\/|youtube\.com\/(?:live|embed|shorts)\/)([a-zA-Z0-9_-]{11})/i,
  );
  if (shortMatch) return shortMatch[1];
  return null;
}

export function normalizeYouTubeInput(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (extractYouTubeVideoId(trimmed)) {
    return trimmed;
  }
  const handleUrl = trimmed.match(
    /^(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\/(@[a-zA-Z0-9._-]+)/i,
  );
  if (handleUrl) {
    return handleUrl[1];
  }
  const channelUrl = trimmed.match(
    /^(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\/channel\/(UC[a-zA-Z0-9_-]+)/i,
  );
  if (channelUrl) {
    return `https://www.youtube.com/channel/${channelUrl[1]}`;
  }
  if (/^UC[a-zA-Z0-9_-]{20,}$/.test(trimmed)) {
    return `https://www.youtube.com/channel/${trimmed}`;
  }
  return trimmed.startsWith('@') ? trimmed : `@${trimmed.replace(/^@+/, '')}`;
}

export function extractXBroadcastId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const match = trimmed.match(
    /(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x\.com|twitter\.com)\/i\/broadcasts\/([a-zA-Z0-9_-]+)/i,
  );
  return match ? match[1] : null;
}

export function normalizeXInput(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  const broadcastId = extractXBroadcastId(trimmed);
  if (broadcastId) {
    return `https://x.com/i/broadcasts/${broadcastId}`;
  }
  const profileMatch = trimmed.match(
    /^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x\.com|twitter\.com)\/([a-zA-Z0-9_]+)/i,
  );
  const raw = profileMatch ? profileMatch[1] : trimmed.replace(/^@+/, '');
  return raw.trim().replace(/^@+/, '');
}

export function normalizePlatforms(platforms: Partial<PlatformConfig> | undefined): PlatformConfig {
  return {
    twitch: normalizeTwitchInput(platforms?.twitch ?? ''),
    youtube: normalizeYouTubeInput(platforms?.youtube ?? ''),
    x: normalizeXInput(platforms?.x ?? ''),
  };
}

export function hasAtLeastOnePlatform(platforms: PlatformConfig): boolean {
  return Boolean(platforms.twitch.trim() || platforms.youtube.trim() || platforms.x.trim());
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function clampMinInt(value: unknown, fallback: number, min: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.round(value));
}

function asBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function sanitizeChatBadges(raw: unknown): ChatBadgeVisibility {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    twitch: asBool(obj.twitch, DEFAULT_CHAT_BADGES.twitch),
    youtube: asBool(obj.youtube, DEFAULT_CHAT_BADGES.youtube),
    x: asBool(obj.x, DEFAULT_CHAT_BADGES.x),
  };
}

export function sanitizeSettings(raw: unknown): AppSettings {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawSchemaVersion = typeof obj.schemaVersion === 'number' ? obj.schemaVersion : 1;
  const hasPersistedData =
    obj.platforms !== undefined || obj.obsOverlay !== undefined || obj.appearance !== undefined;
  const isLegacyV1 = rawSchemaVersion < 2 && hasPersistedData;
  const isLegacyV2 = rawSchemaVersion === 2 && hasPersistedData;

  const rawPlatforms =
    obj.platforms && typeof obj.platforms === 'object'
      ? (obj.platforms as Partial<PlatformConfig>)
      : undefined;
  const rawObs =
    obj.obsOverlay && typeof obj.obsOverlay === 'object'
      ? (obj.obsOverlay as Record<string, unknown>)
      : {};
  const rawApp =
    obj.appearance && typeof obj.appearance === 'object'
      ? (obj.appearance as Record<string, unknown>)
      : {};

  const rawObsFontSize = rawObs.fontSize;
  const rawAppFontSize =
    (isLegacyV1 && rawApp.fontSize === 13) || (isLegacyV2 && rawApp.fontSize === 20)
      ? DEFAULT_APPEARANCE_SETTINGS.fontSize
      : rawApp.fontSize;

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    platforms: normalizePlatforms(rawPlatforms),
    obsOverlay: {
      enabled: asBool(rawObs.enabled, DEFAULT_OBS_SETTINGS.enabled),
      port: clampInt(rawObs.port, DEFAULT_OBS_SETTINGS.port, 1024, 65535),
      fontSize: clampMinInt(rawObsFontSize, DEFAULT_OBS_SETTINGS.fontSize, MIN_FONT_SIZE),
      maxMessages: clampInt(rawObs.maxMessages, DEFAULT_OBS_SETTINGS.maxMessages, 5, 200),
      fadeAfterSeconds: clampInt(
        rawObs.fadeAfterSeconds,
        DEFAULT_OBS_SETTINGS.fadeAfterSeconds,
        0,
        3600,
      ),
      showTimestamps: asBool(rawObs.showTimestamps, DEFAULT_OBS_SETTINGS.showTimestamps),
      showPlatformBadges: asBool(
        rawObs.showPlatformBadges,
        DEFAULT_OBS_SETTINGS.showPlatformBadges,
      ),
      showChatBadges: asBool(rawObs.showChatBadges, DEFAULT_OBS_SETTINGS.showChatBadges),
      chatBadges: sanitizeChatBadges(rawObs.chatBadges),
    },
    appearance: {
      fontSize: clampMinInt(rawAppFontSize, DEFAULT_APPEARANCE_SETTINGS.fontSize, MIN_FONT_SIZE),
      showTimestamps: asBool(rawApp.showTimestamps, DEFAULT_APPEARANCE_SETTINGS.showTimestamps),
      compactMode: asBool(rawApp.compactMode, DEFAULT_APPEARANCE_SETTINGS.compactMode),
      maxBufferMessages: clampInt(
        rawApp.maxBufferMessages,
        DEFAULT_APPEARANCE_SETTINGS.maxBufferMessages,
        50,
        5000,
      ),
      showChatBadges: asBool(rawApp.showChatBadges, DEFAULT_APPEARANCE_SETTINGS.showChatBadges),
      chatBadges: sanitizeChatBadges(rawApp.chatBadges),
      animateEmotes: asBool(rawApp.animateEmotes, DEFAULT_APPEARANCE_SETTINGS.animateEmotes),
      hardwareAcceleration: asBool(
        rawApp.hardwareAcceleration,
        DEFAULT_APPEARANCE_SETTINGS.hardwareAcceleration,
      ),
    },
  };
}
