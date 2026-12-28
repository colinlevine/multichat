import { randomUUID } from 'node:crypto';
import type {
  ChatBadge,
  ChatDeleteEvent,
  MessageSegment,
  RawPlatformMessage,
} from '../../../shared/types';

export interface ParsedIrcLine {
  raw: string;
  tags: Record<string, string>;
  prefix: string | null;
  command: string;
  params: string[];
}

export type TwitchIrcEvent =
  | { type: 'ping'; payload: string }
  | { type: 'reconnect' }
  | { type: 'roomstate'; channel: string; roomId?: string }
  | { type: 'privmsg'; channel: string; message: RawPlatformMessage }
  | { type: 'delete'; channel: string; event: ChatDeleteEvent }
  | { type: 'notice'; channel?: string; msgId?: string; text: string };

interface BadgeMeta {
  label: string;
  color?: string;
}

const KNOWN_TWITCH_BADGES: Readonly<Record<string, BadgeMeta>> = {
  broadcaster: { label: 'Broadcaster', color: '#e91916' },
  moderator: { label: 'Mod', color: '#00ad03' },
  lead_moderator: { label: 'Lead Mod', color: '#00ad03' },
  vip: { label: 'VIP', color: '#e005b9' },
  founder: { label: 'Founder', color: '#9146ff' },
  subscriber: { label: 'Sub', color: '#9146ff' },
  staff: { label: 'Staff', color: '#9146ff' },
  admin: { label: 'Admin', color: '#faaf19' },
  global_mod: { label: 'Global Mod', color: '#00ad03' },
  partner: { label: 'Verified', color: '#9146ff' },
  turbo: { label: 'Turbo', color: '#8956fb' },
  premium: { label: 'Prime', color: '#00a8fc' },
  'artist-badge': { label: 'Artist', color: '#1e69ff' },
  bits: { label: 'Bits', color: '#9146ff' },
};

const CTCP_ACTION_PREFIX = '\x01ACTION ';
const CTCP_DELIMITER = '\x01';

/**
 * Unescapes an IRCv3 message tag value in a single pass per the IRCv3 spec:
 * `\:` -> `;`, `\s` -> ` `, `\\` -> `\`, `\r` -> CR, `\n` -> LF.
 */
export function unescapeIrcTagValue(value: string): string {
  if (!value.includes('\\')) return value;
  let result = '';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch !== '\\') {
      result += ch;
      continue;
    }
    if (i + 1 >= value.length) {
      break;
    }
    i += 1;
    const escaped = value[i];
    switch (escaped) {
      case ':':
        result += ';';
        break;
      case 's':
        result += ' ';
        break;
      case '\\':
        result += '\\';
        break;
      case 'r':
        result += '\r';
        break;
      case 'n':
        result += '\n';
        break;
      default:
        result += escaped;
        break;
    }
  }
  return result;
}

export function parseIrcTags(rawTags: string): Record<string, string> {
  const tags: Record<string, string> = {};
  if (!rawTags) return tags;

  const pairs = rawTags.split(';');
  for (const pair of pairs) {
    if (!pair) continue;
    const eqIndex = pair.indexOf('=');
    if (eqIndex === -1) {
      tags[pair] = '';
    } else {
      const key = pair.slice(0, eqIndex);
      const rawVal = pair.slice(eqIndex + 1);
      if (key) {
        tags[key] = unescapeIrcTagValue(rawVal);
      }
    }
  }
  return tags;
}

export function parseIrcLine(rawLine: string): ParsedIrcLine | null {
  const line = rawLine.replace(/\r?\n$/, '');
  if (!line.trim()) return null;

  let index = 0;
  const len = line.length;
  let tags: Record<string, string> = {};
  let prefix: string | null = null;

  if (line[index] === '@') {
    const spaceIdx = line.indexOf(' ', index);
    if (spaceIdx === -1) return null;
    tags = parseIrcTags(line.slice(1, spaceIdx));
    index = spaceIdx + 1;
    while (index < len && line[index] === ' ') index += 1;
  }

  if (index < len && line[index] === ':') {
    const spaceIdx = line.indexOf(' ', index);
    if (spaceIdx === -1) return null;
    prefix = line.slice(index + 1, spaceIdx);
    index = spaceIdx + 1;
    while (index < len && line[index] === ' ') index += 1;
  }

  if (index >= len) return null;

  const commandEnd = line.indexOf(' ', index);
  if (commandEnd === -1) {
    return {
      raw: line,
      tags,
      prefix,
      command: line.slice(index).toUpperCase(),
      params: [],
    };
  }

  const command = line.slice(index, commandEnd).toUpperCase();
  index = commandEnd + 1;

  const params: string[] = [];
  while (index < len) {
    while (index < len && line[index] === ' ') index += 1;
    if (index >= len) break;

    if (line[index] === ':') {
      params.push(line.slice(index + 1));
      break;
    }

    const nextSpace = line.indexOf(' ', index);
    if (nextSpace === -1) {
      params.push(line.slice(index));
      break;
    }
    params.push(line.slice(index, nextSpace));
    index = nextSpace + 1;
  }

  return { raw: line, tags, prefix, command, params };
}

export function buildTwitchEmoteUrl(emoteId: string): string {
  return `https://static-cdn.jtvnw.net/emoticons/v2/${encodeURIComponent(emoteId)}/default/dark/2.0`;
}

interface EmoteSpan {
  id: string;
  start: number;
  end: number;
}

/**
 * Splits a message string using Twitch's `emotes` tag (`id:start-end,start-end/id2:start-end`),
 * indexing strictly by Unicode codepoints (`Array.from(text)`).
 */
export function parseTwitchEmoteSegments(text: string, emotesTag?: string): MessageSegment[] {
  if (!text) return [];
  if (!emotesTag) {
    return [{ type: 'text', text }];
  }

  const codepoints = Array.from(text);
  const spans: EmoteSpan[] = [];

  for (const group of emotesTag.split('/')) {
    if (!group) continue;
    const colonIdx = group.indexOf(':');
    if (colonIdx <= 0) continue;

    const emoteId = group.slice(0, colonIdx);
    const rangeList = group.slice(colonIdx + 1);
    if (!emoteId || !rangeList) continue;

    for (const range of rangeList.split(',')) {
      const dashIdx = range.indexOf('-');
      if (dashIdx <= 0) continue;

      const startStr = range.slice(0, dashIdx);
      const endStr = range.slice(dashIdx + 1);
      if (!/^\d+$/.test(startStr) || !/^\d+$/.test(endStr)) continue;

      const start = Number(startStr);
      const end = Number(endStr);
      if (start < 0 || end < start || end >= codepoints.length) continue;

      spans.push({ id: emoteId, start, end });
    }
  }

  if (spans.length === 0) {
    return [{ type: 'text', text }];
  }

  spans.sort((a, b) => a.start - b.start || a.end - b.end);

  const segments: MessageSegment[] = [];
  let cursor = 0;

  for (const span of spans) {
    if (span.start < cursor) continue;
    if (span.start > cursor) {
      segments.push({
        type: 'text',
        text: codepoints.slice(cursor, span.start).join(''),
      });
    }

    const name = codepoints.slice(span.start, span.end + 1).join('');
    segments.push({
      type: 'emote',
      emote: {
        id: span.id,
        name,
        url: buildTwitchEmoteUrl(span.id),
        provider: 'twitch',
      },
    });
    cursor = span.end + 1;
  }

  if (cursor < codepoints.length) {
    segments.push({
      type: 'text',
      text: codepoints.slice(cursor).join(''),
    });
  }

  return segments;
}

export function parseTwitchBadges(badgesTag?: string): ChatBadge[] {
  if (!badgesTag) return [];
  const badges: ChatBadge[] = [];
  const seen = new Set<string>();

  for (const entry of badgesTag.split(',')) {
    if (!entry) continue;
    const slashIdx = entry.indexOf('/');
    const id = (slashIdx === -1 ? entry : entry.slice(0, slashIdx)).trim();
    if (!id) continue;

    const version = slashIdx === -1 ? '' : entry.slice(slashIdx + 1).trim();
    const dedupeKey = `${id}\0${version}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const meta = KNOWN_TWITCH_BADGES[id];
    const badge: ChatBadge = meta
      ? {
          id,
          ...(version ? { version } : {}),
          label: meta.label,
          ...(meta.color ? { color: meta.color } : {}),
        }
      : {
          id,
          ...(version ? { version } : {}),
          label: id,
        };
    badges.push(badge);
  }

  return badges;
}

export function unwrapCtcpAction(rawText: string): string {
  if (!rawText.startsWith(CTCP_ACTION_PREFIX)) {
    return rawText;
  }
  const withoutPrefix = rawText.slice(CTCP_ACTION_PREFIX.length);
  return withoutPrefix.endsWith(CTCP_DELIMITER)
    ? withoutPrefix.slice(0, -CTCP_DELIMITER.length)
    : withoutPrefix;
}

export function formatPong(payload: string): string {
  return payload ? `PONG :${payload}` : 'PONG';
}

function normalizeChannelParam(param: string | undefined): string {
  if (!param) return '';
  return param.replace(/^#/, '').trim().toLowerCase();
}

function extractNickFromPrefix(prefix: string | null): string {
  if (!prefix) return '';
  const bangIdx = prefix.indexOf('!');
  const nick = bangIdx === -1 ? prefix : prefix.slice(0, bangIdx);
  return nick.trim().toLowerCase();
}

function parseTimestamp(rawTs: string | undefined, nowFn: () => number): number {
  if (rawTs) {
    const parsed = Number(rawTs);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.trunc(parsed);
    }
  }
  return nowFn();
}

export function parseTwitchIrcLine(
  rawLine: string,
  nowFn: () => number = Date.now,
): TwitchIrcEvent | null {
  const parsed = parseIrcLine(rawLine);
  if (!parsed) return null;

  switch (parsed.command) {
    case 'PING':
      return { type: 'ping', payload: parsed.params[0] ?? '' };

    case 'RECONNECT':
      return { type: 'reconnect' };

    case 'ROOMSTATE': {
      const channel = normalizeChannelParam(parsed.params[0]);
      const roomId = parsed.tags['room-id']?.trim() || undefined;
      return { type: 'roomstate', channel, ...(roomId ? { roomId } : {}) };
    }

    case 'PRIVMSG': {
      const channel = normalizeChannelParam(parsed.params[0]);
      const rawText = parsed.params[1] ?? '';
      const text = unwrapCtcpAction(rawText);
      const displayNameTag = parsed.tags['display-name']?.trim() ?? '';
      const prefixNick = extractNickFromPrefix(parsed.prefix);
      const authorName = prefixNick || displayNameTag.toLowerCase() || 'anonymous';
      const authorDisplayName = displayNameTag || authorName;
      const authorColor = parsed.tags['color']?.trim() || undefined;
      const id = parsed.tags['id']?.trim() || `twitch-${randomUUID()}`;
      const timestamp = parseTimestamp(parsed.tags['tmi-sent-ts'], nowFn);
      const badges = parseTwitchBadges(parsed.tags['badges']);
      const segments = parseTwitchEmoteSegments(text, parsed.tags['emotes']);

      const message: RawPlatformMessage = {
        id,
        platform: 'twitch',
        authorName,
        authorDisplayName,
        ...(authorColor ? { authorColor } : {}),
        badges,
        text,
        segments,
        timestamp,
      };
      return { type: 'privmsg', channel, message };
    }

    case 'CLEARMSG': {
      const channel = normalizeChannelParam(parsed.params[0]);
      const targetMsgId = parsed.tags['target-msg-id']?.trim();
      if (!targetMsgId) return null;
      const event: ChatDeleteEvent = {
        platform: 'twitch',
        messageId: targetMsgId,
      };
      return { type: 'delete', channel, event };
    }

    case 'CLEARCHAT': {
      const channel = normalizeChannelParam(parsed.params[0]);
      const targetUser = parsed.params[1]?.trim().toLowerCase() || undefined;
      const event: ChatDeleteEvent = targetUser
        ? { platform: 'twitch', authorName: targetUser }
        : { platform: 'twitch' };
      return { type: 'delete', channel, event };
    }

    case 'NOTICE': {
      const channel = normalizeChannelParam(parsed.params[0]) || undefined;
      const msgId = parsed.tags['msg-id']?.trim() || undefined;
      const text = parsed.params[1] ?? '';
      return {
        type: 'notice',
        ...(channel ? { channel } : {}),
        ...(msgId ? { msgId } : {}),
        text,
      };
    }

    default:
      return null;
  }
}
