import type {
  ChatBadge,
  ChatDeleteEvent,
  ChatHighlight,
  Emote,
  MessageSegment,
  RawPlatformMessage,
} from '../../../shared/types';

export interface YouTubeThumbnailLike {
  url: string;
  width?: number;
  height?: number;
}

export interface YouTubeEmojiLike {
  emoji_id?: string;
  shortcuts?: string[];
  search_terms?: string[];
  image?: YouTubeThumbnailLike[];
  is_custom?: boolean;
}

export interface YouTubeRunLike {
  text?: string;
  emoji?: YouTubeEmojiLike;
}

export interface YouTubeTextLike {
  text?: string;
  runs?: YouTubeRunLike[];
  toString?: () => string;
}

export interface YouTubeBadgeLike {
  icon_type?: string;
  style?: string;
  label?: string;
  tooltip?: string;
  custom_thumbnail?: YouTubeThumbnailLike[];
}

export interface YouTubeAuthorLike {
  id?: string;
  name?: string;
  badges?: Iterable<YouTubeBadgeLike> | YouTubeBadgeLike[];
  is_moderator?: boolean;
  is_verified?: boolean;
}

export interface YouTubeLiveChatTextMessageLike {
  type: 'LiveChatTextMessage';
  id?: string;
  message?: YouTubeTextLike;
  author?: YouTubeAuthorLike;
  timestamp?: number;
  timestamp_usec?: number | string;
}

export interface YouTubeLiveChatPaidMessageLike {
  type: 'LiveChatPaidMessage';
  id?: string;
  message?: YouTubeTextLike;
  author?: YouTubeAuthorLike;
  purchase_amount?: string;
  header_background_color?: number | string;
  body_background_color?: number | string;
  timestamp?: number;
  timestamp_usec?: number | string;
}

export interface YouTubeLiveChatMembershipItemLike {
  type: 'LiveChatMembershipItem';
  id?: string;
  header_primary_text?: YouTubeTextLike;
  header_subtext?: YouTubeTextLike;
  message?: YouTubeTextLike;
  author?: YouTubeAuthorLike;
  timestamp?: number;
  timestamp_usec?: number | string;
}

export type YouTubeChatItemLike =
  | YouTubeLiveChatTextMessageLike
  | YouTubeLiveChatPaidMessageLike
  | YouTubeLiveChatMembershipItemLike
  | { type: string };

export type YouTubeChatActionLike =
  | { type: 'AddChatItemAction'; item?: YouTubeChatItemLike | null }
  | { type: 'MarkChatItemAsDeletedAction'; target_item_id?: string }
  | { type: 'RemoveChatItemAction'; target_item_id?: string }
  | { type: 'MarkChatItemsByAuthorAsDeletedAction'; external_channel_id?: string }
  | { type: 'RemoveChatItemByAuthorAction'; external_channel_id?: string }
  | { type: string };

export interface ParseYouTubeActionOptions {
  resolveAuthorNameByChannelId?: (channelId: string) => string | undefined;
  now?: () => number;
}

export type ParsedYouTubeAction =
  | { kind: 'message'; message: RawPlatformMessage; authorChannelId?: string }
  | { kind: 'delete'; event: ChatDeleteEvent }
  | null;

const OWNER_COLOR = '#ffd600';
const MODERATOR_COLOR = '#5e84f1';
const MEMBER_COLOR = '#2ba640';

export function argbToHex(value?: number | string): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const rgb = (value >>> 0) & 0xffffff;
    return `#${rgb.toString(16).padStart(6, '0')}`;
  }
  return undefined;
}

function selectBestThumbnail(
  thumbnails?: YouTubeThumbnailLike[],
): YouTubeThumbnailLike | undefined {
  if (!Array.isArray(thumbnails) || thumbnails.length === 0) {
    return undefined;
  }
  let best: YouTubeThumbnailLike | undefined;
  for (const thumb of thumbnails) {
    if (!thumb || typeof thumb.url !== 'string' || thumb.url.length === 0) {
      continue;
    }
    if (!best) {
      best = thumb;
      continue;
    }
    const thumbArea = (thumb.width ?? 0) * (thumb.height ?? 0);
    const bestArea = (best.width ?? 0) * (best.height ?? 0);
    if (thumbArea > bestArea) {
      best = thumb;
    }
  }
  return best;
}

function pushTextSegment(segments: MessageSegment[], text: string): void {
  if (text.length === 0) {
    return;
  }
  const previous = segments[segments.length - 1];
  if (previous && previous.type === 'text') {
    previous.text += text;
    return;
  }
  segments.push({ type: 'text', text });
}

function isCustomShortcut(value: string): boolean {
  return value.length > 2 && value.startsWith(':') && value.endsWith(':');
}

export function parseYouTubeText(textNode?: YouTubeTextLike): {
  text: string;
  segments: MessageSegment[];
} {
  if (!textNode) {
    return { text: '', segments: [] };
  }

  if (Array.isArray(textNode.runs) && textNode.runs.length > 0) {
    const segments: MessageSegment[] = [];
    const textParts: string[] = [];

    for (const run of textNode.runs) {
      if (!run) {
        continue;
      }

      if (run.emoji) {
        const bestImage = selectBestThumbnail(run.emoji.image);
        const shortcut = run.emoji.shortcuts?.[0] ?? run.text ?? run.emoji.emoji_id ?? '';
        const shouldRenderAsEmote =
          Boolean(bestImage?.url) &&
          (run.emoji.is_custom === true ||
            (run.emoji.is_custom !== false && isCustomShortcut(shortcut)));

        if (shouldRenderAsEmote && bestImage) {
          const name = shortcut || run.emoji.emoji_id || 'emoji';
          const id = run.emoji.emoji_id || name;
          const emote: Emote = {
            id,
            name,
            url: bestImage.url,
            provider: 'youtube',
            ...(typeof bestImage.width === 'number' && bestImage.width > 0
              ? { width: bestImage.width }
              : {}),
            ...(typeof bestImage.height === 'number' && bestImage.height > 0
              ? { height: bestImage.height }
              : {}),
          };
          segments.push({ type: 'emote', emote });
          textParts.push(name);
        } else {
          const emojiText = run.text || run.emoji.emoji_id || shortcut;
          if (emojiText) {
            pushTextSegment(segments, emojiText);
            textParts.push(emojiText);
          }
        }
        continue;
      }

      if (typeof run.text === 'string' && run.text.length > 0) {
        pushTextSegment(segments, run.text);
        textParts.push(run.text);
      }
    }

    return { text: textParts.join(''), segments };
  }

  const plainText =
    typeof textNode.text === 'string'
      ? textNode.text
      : typeof textNode.toString === 'function'
        ? textNode.toString()
        : '';

  if (plainText === 'N/A' || plainText.length === 0) {
    return { text: '', segments: [] };
  }

  return {
    text: plainText,
    segments: [{ type: 'text', text: plainText }],
  };
}

export function parseYouTubeBadges(author?: YouTubeAuthorLike): ChatBadge[] {
  if (!author) {
    return [];
  }

  const badges: ChatBadge[] = [];
  const seenIds = new Set<string>();

  const addBadge = (badge: ChatBadge): void => {
    if (seenIds.has(badge.id)) {
      return;
    }
    seenIds.add(badge.id);
    badges.push(badge);
  };

  if (author.badges) {
    for (const rawBadge of author.badges) {
      if (!rawBadge) {
        continue;
      }
      const iconType = rawBadge.icon_type?.toUpperCase() ?? '';
      const tooltip = (rawBadge.tooltip ?? rawBadge.label ?? '').trim();
      const tooltipLower = tooltip.toLowerCase();
      const customIcon = selectBestThumbnail(rawBadge.custom_thumbnail)?.url;

      if (iconType === 'OWNER' || tooltipLower === 'owner') {
        addBadge({
          id: 'owner',
          label: tooltip || 'Owner',
          color: OWNER_COLOR,
        });
      } else if (iconType === 'MODERATOR' || tooltipLower === 'moderator') {
        addBadge({
          id: 'moderator',
          label: tooltip || 'Moderator',
          color: MODERATOR_COLOR,
        });
      } else if (
        Boolean(customIcon) ||
        iconType === 'MEMBER' ||
        iconType === 'SPONSOR' ||
        tooltipLower.includes('member') ||
        tooltipLower.includes('sponsor')
      ) {
        addBadge({
          id: 'member',
          label: tooltip || 'Member',
          ...(customIcon ? { iconUrl: customIcon } : {}),
          color: MEMBER_COLOR,
        });
      } else if (
        iconType === 'VERIFIED' ||
        rawBadge.style === 'BADGE_STYLE_TYPE_VERIFIED' ||
        tooltipLower === 'verified'
      ) {
        addBadge({
          id: 'verified',
          label: tooltip || 'Verified',
        });
      }
    }
  }

  if (author.is_moderator) {
    addBadge({
      id: 'moderator',
      label: 'Moderator',
      color: MODERATOR_COLOR,
    });
  }

  if (author.is_verified) {
    addBadge({
      id: 'verified',
      label: 'Verified',
    });
  }

  return badges;
}

function resolveAuthorColor(badges: readonly ChatBadge[]): string | undefined {
  if (badges.some((b) => b.id === 'owner')) {
    return OWNER_COLOR;
  }
  if (badges.some((b) => b.id === 'moderator')) {
    return MODERATOR_COLOR;
  }
  if (badges.some((b) => b.id === 'member')) {
    return MEMBER_COLOR;
  }
  return undefined;
}

function resolveTimestampMs(
  timestamp: number | undefined,
  timestampUsec: number | string | undefined,
  now: () => number,
): number {
  if (typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp > 0) {
    return Math.floor(timestamp);
  }
  if (timestampUsec !== undefined) {
    const parsed =
      typeof timestampUsec === 'number' ? timestampUsec : Number.parseInt(timestampUsec, 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.floor(parsed / 1000);
    }
  }
  return now();
}

function normalizeAuthor(author?: YouTubeAuthorLike): {
  authorName: string;
  authorDisplayName: string;
  authorChannelId?: string;
} {
  const rawName = author?.name?.trim();
  const authorDisplayName = rawName && rawName !== 'N/A' ? rawName : 'Unknown';
  const stripped = authorDisplayName.replace(/^@+/, '').toLowerCase();
  const authorName = stripped.length > 0 ? stripped : 'unknown';
  const authorChannelId =
    author?.id && author.id !== 'N/A' && author.id.trim().length > 0 ? author.id.trim() : undefined;
  return { authorName, authorDisplayName, authorChannelId };
}

function buildMessage(params: {
  id?: string;
  author?: YouTubeAuthorLike;
  text: string;
  segments: MessageSegment[];
  timestamp?: number;
  timestampUsec?: number | string;
  highlight?: ChatHighlight;
  now: () => number;
}): { kind: 'message'; message: RawPlatformMessage; authorChannelId?: string } {
  const timestamp = resolveTimestampMs(params.timestamp, params.timestampUsec, params.now);
  const { authorName, authorDisplayName, authorChannelId } = normalizeAuthor(params.author);
  const badges = parseYouTubeBadges(params.author);
  const authorColor = resolveAuthorColor(badges);
  const id = params.id && params.id.trim().length > 0 ? params.id : `yt-${timestamp}-${authorName}`;

  const message: RawPlatformMessage = {
    id,
    platform: 'youtube',
    authorName,
    authorDisplayName,
    ...(authorColor ? { authorColor } : {}),
    badges,
    text: params.text,
    ...(params.segments.length > 0 ? { segments: params.segments } : {}),
    timestamp,
    ...(params.highlight ? { highlight: params.highlight } : {}),
  };

  return { kind: 'message', message, authorChannelId };
}

function isTextMessage(item: YouTubeChatItemLike): item is YouTubeLiveChatTextMessageLike {
  return item.type === 'LiveChatTextMessage';
}

function isPaidMessage(item: YouTubeChatItemLike): item is YouTubeLiveChatPaidMessageLike {
  return item.type === 'LiveChatPaidMessage';
}

function isMembershipItem(item: YouTubeChatItemLike): item is YouTubeLiveChatMembershipItemLike {
  return item.type === 'LiveChatMembershipItem';
}

function parseMembershipContent(item: YouTubeLiveChatMembershipItemLike): {
  text: string;
  segments: MessageSegment[];
} {
  const primary = parseYouTubeText(item.header_primary_text).text.trim();
  const subtext = parseYouTubeText(item.header_subtext).text.trim();
  const headerParts = [primary, subtext].filter((part) => part.length > 0);
  const headerText = headerParts.join(' · ');

  const body = parseYouTubeText(item.message);
  if (body.text.trim().length > 0) {
    if (headerText.length === 0) {
      return body;
    }
    const prefix = `${headerText}: `;
    const segments: MessageSegment[] = [];
    pushTextSegment(segments, prefix);
    for (const seg of body.segments) {
      if (seg.type === 'text') {
        pushTextSegment(segments, seg.text);
      } else {
        segments.push(seg);
      }
    }
    return {
      text: `${prefix}${body.text}`,
      segments,
    };
  }

  const fallbackText = headerText.length > 0 ? headerText : 'Joined channel membership';
  return {
    text: fallbackText,
    segments: [{ type: 'text', text: fallbackText }],
  };
}

export function parseYouTubeChatAction(
  action: YouTubeChatActionLike,
  options?: ParseYouTubeActionOptions,
): ParsedYouTubeAction {
  const now = options?.now ?? Date.now;

  if (action.type === 'AddChatItemAction') {
    const item = 'item' in action ? action.item : null;
    if (!item) {
      return null;
    }

    if (isTextMessage(item)) {
      const { text, segments } = parseYouTubeText(item.message);
      return buildMessage({
        id: item.id,
        author: item.author,
        text,
        segments,
        timestamp: item.timestamp,
        timestampUsec: item.timestamp_usec,
        now,
      });
    }

    if (isPaidMessage(item)) {
      const { text, segments } = parseYouTubeText(item.message);
      const amount = item.purchase_amount?.trim() || undefined;
      const color =
        argbToHex(item.header_background_color) ?? argbToHex(item.body_background_color);
      const highlight: ChatHighlight = {
        kind: 'superchat',
        ...(amount ? { amount } : {}),
        ...(color ? { color } : {}),
      };
      return buildMessage({
        id: item.id,
        author: item.author,
        text,
        segments,
        timestamp: item.timestamp,
        timestampUsec: item.timestamp_usec,
        highlight,
        now,
      });
    }

    if (isMembershipItem(item)) {
      const { text, segments } = parseMembershipContent(item);
      return buildMessage({
        id: item.id,
        author: item.author,
        text,
        segments,
        timestamp: item.timestamp,
        timestampUsec: item.timestamp_usec,
        highlight: { kind: 'membership' },
        now,
      });
    }

    return null;
  }

  if (action.type === 'MarkChatItemAsDeletedAction' || action.type === 'RemoveChatItemAction') {
    const messageId = 'target_item_id' in action ? action.target_item_id?.trim() : undefined;
    if (!messageId) {
      return null;
    }
    return {
      kind: 'delete',
      event: {
        platform: 'youtube',
        messageId,
      },
    };
  }

  if (
    action.type === 'MarkChatItemsByAuthorAsDeletedAction' ||
    action.type === 'RemoveChatItemByAuthorAction'
  ) {
    const channelId =
      'external_channel_id' in action ? action.external_channel_id?.trim() : undefined;
    if (!channelId) {
      return null;
    }
    const authorName = options?.resolveAuthorNameByChannelId?.(channelId) ?? channelId;
    return {
      kind: 'delete',
      event: {
        platform: 'youtube',
        authorName,
      },
    };
  }

  return null;
}
