import type { Emote, MessageSegment, RawPlatformMessage } from '../../shared/types';

export type EmoteLookup = (code: string) => Emote | undefined;

const WHITESPACE_SPLIT_RE = /(\s+)/;
const WHITESPACE_ONLY_RE = /^\s+$/;

function pushTextSegment(target: MessageSegment[], text: string): void {
  if (text.length === 0) {
    return;
  }
  const previous = target[target.length - 1];
  if (previous && previous.type === 'text') {
    previous.text += text;
    return;
  }
  target.push({ type: 'text', text });
}

export function coalesceTextSegments(segments: readonly MessageSegment[]): MessageSegment[] {
  const result: MessageSegment[] = [];
  for (const segment of segments) {
    if (segment.type === 'emote') {
      result.push(segment);
    } else {
      pushTextSegment(result, segment.text);
    }
  }
  return result;
}

export function tokenizeMessage(
  raw: RawPlatformMessage,
  lookupEmote: EmoteLookup,
): MessageSegment[] {
  const baseSegments: readonly MessageSegment[] =
    raw.segments ?? [{ type: 'text', text: raw.text }];

  const result: MessageSegment[] = [];

  for (const segment of baseSegments) {
    if (segment.type === 'emote') {
      result.push(segment);
      continue;
    }

    if (segment.text.length === 0) {
      continue;
    }

    const parts = segment.text.split(WHITESPACE_SPLIT_RE);
    for (const part of parts) {
      if (part.length === 0) {
        continue;
      }

      if (WHITESPACE_ONLY_RE.test(part)) {
        pushTextSegment(result, part);
        continue;
      }

      const emote = lookupEmote(part);
      if (emote) {
        result.push({ type: 'emote', emote });
      } else {
        pushTextSegment(result, part);
      }
    }
  }

  return result;
}
