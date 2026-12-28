import { memo, type CSSProperties } from 'react';
import type { ChatMessage, Emote, MessageSegment } from '../../../shared/types';
import { PLATFORM_LABELS, PlatformIcon } from './PlatformIcon';

const FALLBACK_AUTHOR_COLORS = [
  '#a78bfa',
  '#60a5fa',
  '#34d399',
  '#fbbf24',
  '#f472b6',
  '#38bdf8',
  '#fb923c',
  '#c084fc',
];

function resolveAuthorColor(authorColor: string | undefined, authorName: string): string {
  if (authorColor && authorColor.trim().length > 0) {
    return authorColor;
  }
  let hash = 0;
  for (let i = 0; i < authorName.length; i += 1) {
    hash = (hash * 31 + authorName.charCodeAt(i)) | 0;
  }
  return FALLBACK_AUTHOR_COLORS[Math.abs(hash) % FALLBACK_AUTHOR_COLORS.length];
}

function formatTimestamp(timestamp: number): string {
  const date = new Date(timestamp);
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

type RenderToken =
  | { kind: 'text'; text: string }
  | { kind: 'emote'; emote: Emote }
  | { kind: 'emote-stack'; base: Emote; overlays: Emote[] };

function groupSegments(segments: MessageSegment[]): RenderToken[] {
  const tokens: RenderToken[] = [];
  let i = 0;

  while (i < segments.length) {
    const seg = segments[i];
    if (seg.type === 'text') {
      tokens.push({ kind: 'text', text: seg.text });
      i += 1;
      continue;
    }

    if (seg.emote.zeroWidth) {
      tokens.push({ kind: 'emote', emote: seg.emote });
      i += 1;
      continue;
    }

    const overlays: Emote[] = [];
    let cursor = i + 1;
    while (cursor < segments.length) {
      const next = segments[cursor];
      if (next.type === 'emote' && next.emote.zeroWidth) {
        overlays.push(next.emote);
        cursor += 1;
        continue;
      }
      if (next.type === 'text' && next.text.trim() === '') {
        const afterSpace = segments[cursor + 1];
        if (afterSpace && afterSpace.type === 'emote' && afterSpace.emote.zeroWidth) {
          overlays.push(afterSpace.emote);
          cursor += 2;
          continue;
        }
      }
      break;
    }

    if (overlays.length > 0) {
      tokens.push({ kind: 'emote-stack', base: seg.emote, overlays });
    } else {
      tokens.push({ kind: 'emote', emote: seg.emote });
    }
    i = cursor;
  }

  return tokens;
}

interface MessageRowProps {
  message: ChatMessage;
  index: number;
  showTimestamps: boolean;
  compactMode: boolean;
}

export const MessageRow = memo(function MessageRow({
  message,
  index,
  showTimestamps,
  compactMode,
}: MessageRowProps) {
  const tokens = groupSegments(message.segments);
  const authorLabel = message.authorDisplayName || message.authorName;
  const authorColor = resolveAuthorColor(message.authorColor, message.authorName);

  const rowClasses = ['chat-row'];
  if (compactMode) rowClasses.push('chat-row--compact');
  if (index % 2 === 1) rowClasses.push('chat-row--alt');
  if (message.highlight?.kind === 'superchat') rowClasses.push('chat-row--superchat');
  if (message.highlight?.kind === 'membership') rowClasses.push('chat-row--membership');

  const rowStyle: CSSProperties | undefined = message.highlight?.color
    ? ({ '--highlight-color': message.highlight.color } as CSSProperties)
    : undefined;

  return (
    <div
      className={rowClasses.join(' ')}
      style={rowStyle}
      data-platform={message.platform}
      data-message-id={message.id}
    >
      {showTimestamps ? (
        <span className="chat-timestamp">{formatTimestamp(message.timestamp)}</span>
      ) : null}

      <span
        className="chat-platform-badge"
        title={PLATFORM_LABELS[message.platform]}
        aria-label={PLATFORM_LABELS[message.platform]}
      >
        <PlatformIcon platform={message.platform} size={13} />
      </span>

      {message.badges.length > 0 ? (
        <span className="chat-badges">
          {message.badges.map((badge) =>
            badge.iconUrl ? (
              <img
                key={badge.id}
                className="chat-badge-img"
                src={badge.iconUrl}
                alt={badge.label}
                title={badge.label}
              />
            ) : (
              <span
                key={badge.id}
                className="chat-badge"
                style={badge.color ? { backgroundColor: badge.color } : undefined}
              >
                {badge.label}
              </span>
            ),
          )}
        </span>
      ) : null}

      {message.highlight ? (
        <span className="chat-highlight-tag">
          {message.highlight.amount ??
            (message.highlight.kind === 'superchat' ? 'Super Chat' : 'Member')}
        </span>
      ) : null}

      <span className="chat-author" style={{ color: authorColor }}>
        {authorLabel}
      </span>
      <span className="chat-separator">:</span>

      <span className="chat-body">
        {tokens.map((token, idx) => {
          if (token.kind === 'text') {
            return <span key={idx}>{token.text}</span>;
          }
          if (token.kind === 'emote') {
            return (
              <img
                key={`${token.emote.id}-${idx}`}
                className="emote-img"
                src={token.emote.url}
                alt={token.emote.name}
                title={`${token.emote.name} (${token.emote.provider})`}
              />
            );
          }
          return (
            <span key={`${token.base.id}-${idx}`} className="emote-stack">
              <img
                className="emote-img emote-base"
                src={token.base.url}
                alt={token.base.name}
                title={`${token.base.name} (${token.base.provider})`}
              />
              {token.overlays.map((zw, zIdx) => (
                <img
                  key={`${zw.id}-${zIdx}`}
                  className="emote-zw"
                  src={zw.url}
                  alt={zw.name}
                  title={`${zw.name} (${zw.provider})`}
                />
              ))}
            </span>
          );
        })}
      </span>
    </div>
  );
});
