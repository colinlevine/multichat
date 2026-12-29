import { useEffect, useRef, useState } from 'react';
import type { Emote } from '../../../shared/types';

const TWITCH_DEFAULT_EMOTE_RE =
  /^https:\/\/static-cdn\.jtvnw\.net\/emoticons\/v2\/[^/]+\/default\//i;
const MAX_STATIC_EMOTE_CACHE = 400;
const staticEmoteCache = new Map<string, HTMLImageElement>();

export function toStaticTwitchEmoteUrl(url: string): string | null {
  return TWITCH_DEFAULT_EMOTE_RE.test(url) ? url.replace(/\/default\//i, '/static/') : null;
}

function getOrLoadStaticEmote(url: string): HTMLImageElement {
  const cached = staticEmoteCache.get(url);
  if (cached) return cached;
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  if (staticEmoteCache.size >= MAX_STATIC_EMOTE_CACHE) {
    const oldestKey = staticEmoteCache.keys().next().value;
    if (oldestKey !== undefined) staticEmoteCache.delete(oldestKey);
  }
  staticEmoteCache.set(url, img);
  return img;
}

interface EmoteImageProps {
  emote: Emote;
  className: string;
  animate: boolean;
}

export function EmoteImage({ emote, className, animate }: EmoteImageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const staticTwitchUrl = animate ? null : toStaticTwitchEmoteUrl(emote.url);
  const useCanvas = !animate && staticTwitchUrl === null && failedUrl !== emote.url;

  useEffect(() => {
    if (!useCanvas) return;
    let cancelled = false;
    const img = getOrLoadStaticEmote(emote.url);

    const drawFrame = () => {
      if (cancelled) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      let ctx: CanvasRenderingContext2D | null = null;
      try {
        ctx = canvas.getContext('2d');
      } catch {
        ctx = null;
      }
      if (!ctx) return;
      const w = img.naturalWidth || emote.width || 56;
      const h = img.naturalHeight || emote.height || 56;
      canvas.width = w;
      canvas.height = h;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
    };

    const handleError = () => {
      if (staticEmoteCache.get(emote.url) === img) staticEmoteCache.delete(emote.url);
      if (!cancelled) setFailedUrl(emote.url);
    };

    if (img.complete && img.naturalWidth > 0) {
      drawFrame();
      return () => {
        cancelled = true;
      };
    }

    img.addEventListener('load', drawFrame);
    img.addEventListener('error', handleError);
    return () => {
      cancelled = true;
      img.removeEventListener('load', drawFrame);
      img.removeEventListener('error', handleError);
    };
  }, [useCanvas, emote.url, emote.width, emote.height]);

  const title = `${emote.name} (${emote.provider})`;

  if (useCanvas) {
    return (
      <canvas
        ref={canvasRef}
        className={className}
        role="img"
        aria-label={emote.name}
        title={title}
        data-static-emote="true"
        data-emote-src={emote.url}
        width={emote.width}
        height={emote.height}
      />
    );
  }

  return (
    <img
      className={className}
      src={staticTwitchUrl ?? emote.url}
      alt={emote.name}
      title={title}
      decoding="async"
      width={emote.width}
      height={emote.height}
      data-static-emote={staticTwitchUrl ? 'true' : undefined}
    />
  );
}
