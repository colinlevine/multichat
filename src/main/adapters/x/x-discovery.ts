import { extractXBroadcastId } from '../../../shared/validation';
import type { FetchLike } from './chatman-client';

export interface PublicDiscoveryResult {
  status: 'found' | 'not_found' | 'blocked';
  broadcastId?: string;
  detail?: string;
}

const SYNDICATION_TIMELINE_BASE =
  'https://syndication.twitter.com/srv/timeline-profile/screen-name/';

const BROADCAST_PATH_PATTERN = /(?:\\\/|\/)i(?:\\\/|\/)broadcasts(?:\\\/|\/)([a-zA-Z0-9_-]{6,})/gi;
const BROADCAST_FIELD_PATTERN = /"(?:broadcast_id|broadcastId)"\s*:\s*"([a-zA-Z0-9_-]{6,})"/g;

export function isXLoginUrl(url: string): boolean {
  if (!url) {
    return false;
  }
  return /(?:^|https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com))\/(?:i\/flow\/login|login)(?:[/?#]|$)/i.test(
    url.trim(),
  );
}

export function extractDirectBroadcastId(target: string): string | null {
  return extractXBroadcastId(target);
}

export function extractBroadcastIdsFromText(text: string): string[] {
  if (!text) {
    return [];
  }

  const seen = new Set<string>();
  const results: string[] = [];

  const add = (id: string | undefined): void => {
    if (!id || seen.has(id)) {
      return;
    }
    seen.add(id);
    results.push(id);
  };

  for (const match of text.matchAll(BROADCAST_PATH_PATTERN)) {
    add(match[1]);
  }
  for (const match of text.matchAll(BROADCAST_FIELD_PATTERN)) {
    add(match[1]);
  }

  return results;
}

export function extractFirstBroadcastIdFromText(text: string): string | null {
  const ids = extractBroadcastIdsFromText(text);
  return ids.length > 0 ? ids[0] : null;
}

function defaultFetch(): FetchLike {
  return (input, init) => fetch(input, init);
}

export async function discoverBroadcastPublicly(
  handle: string,
  fetchFn: FetchLike = defaultFetch(),
): Promise<PublicDiscoveryResult> {
  const cleanHandle = handle.trim().replace(/^@+/, '');
  if (!cleanHandle) {
    return { status: 'not_found' };
  }

  let sawBlocked = false;
  const candidateUrls = [
    `${SYNDICATION_TIMELINE_BASE}${encodeURIComponent(cleanHandle)}`,
    `https://x.com/${encodeURIComponent(cleanHandle)}`,
  ];

  for (const url of candidateUrls) {
    try {
      const response = await fetchFn(url, {
        method: 'GET',
        headers: {
          Accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
          'User-Agent':
            'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        },
      });

      if (response.url && isXLoginUrl(response.url)) {
        sawBlocked = true;
        continue;
      }

      if (response.status === 401 || response.status === 403) {
        sawBlocked = true;
        continue;
      }

      if (!response.ok) {
        continue;
      }

      const body = await response.text();
      const broadcastId = extractFirstBroadcastIdFromText(body);
      if (broadcastId) {
        return {
          status: 'found',
          broadcastId,
        };
      }
    } catch {
      // Best-effort lookup: fall through to next public source or session bridge.
    }
  }

  if (sawBlocked) {
    return {
      status: 'blocked',
      detail: 'Public X profile lookup was blocked or redirected to login',
    };
  }

  return { status: 'not_found' };
}
