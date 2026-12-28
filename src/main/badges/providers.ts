export interface FetchResponseLike {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<FetchResponseLike>;

export interface BadgeAsset {
  setId: string;
  version: string;
  title: string;
  imageUrl: string;
}

export type BadgeAssetMap = Map<string, BadgeAsset>;

export type BadgeProviderSource = 'gql' | 'ivr';

export interface BadgeFetchResult {
  badges: BadgeAssetMap;
  ok: boolean;
  source?: BadgeProviderSource;
}

export const TWITCH_GQL_CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';

export const BADGE_ENDPOINTS = {
  twitchGql: 'https://gql.twitch.tv/gql',
  ivrGlobal: 'https://api.ivr.fi/v2/twitch/badges/global',
  ivrChannel: (roomId: string): string =>
    `https://api.ivr.fi/v2/twitch/badges/channel?id=${encodeURIComponent(roomId)}`,
} as const;

export const TWITCH_GQL_GLOBAL_BADGES_QUERY =
  '{ badges { setID version title imageURL(size: DOUBLE) } }';

export const TWITCH_GQL_CHANNEL_BADGES_QUERY =
  'query($id: ID!) { user(id: $id) { broadcastBadges { setID version title imageURL(size: DOUBLE) } } }';

interface GqlBadgePayload {
  setID?: unknown;
  version?: unknown;
  title?: unknown;
  imageURL?: unknown;
}

interface IvrBadgeVersionPayload {
  id?: unknown;
  title?: unknown;
  image_url_2x?: unknown;
  image_url_1x?: unknown;
  image_url_4x?: unknown;
}

interface IvrBadgeSetPayload {
  set_id?: unknown;
  versions?: unknown;
}

interface FetchJsonOutcome {
  data: unknown;
  ok: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asTrimmedId(value: unknown): string {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return '';
}

function normalizeHttpUrl(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }
  const normalized = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  return /^https?:\/\//i.test(normalized) ? normalized : '';
}

function insertBadgeAsset(map: BadgeAssetMap, asset: BadgeAsset): void {
  if (!asset.setId || !asset.version || asset.setId.includes('/') || !asset.imageUrl) {
    return;
  }

  map.set(`${asset.setId}/${asset.version}`, asset);

  const existingFallback = map.get(asset.setId);
  if (!existingFallback) {
    map.set(asset.setId, asset);
  } else if (asset.version === '0' && existingFallback.version !== '0') {
    map.set(asset.setId, asset);
  } else if (
    asset.version === '1' &&
    existingFallback.version !== '0' &&
    existingFallback.version !== '1'
  ) {
    map.set(asset.setId, asset);
  }
}

async function fetchJsonSafe(
  url: string,
  fetchImpl: FetchLike,
  init?: RequestInit,
): Promise<FetchJsonOutcome> {
  try {
    const response = await fetchImpl(url, init);
    if (!response.ok) {
      return { data: null, ok: false };
    }
    const data = await response.json();
    return { data, ok: true };
  } catch {
    return { data: null, ok: false };
  }
}

function parseGqlBadges(rawList: unknown): BadgeAssetMap {
  const map: BadgeAssetMap = new Map();
  if (!Array.isArray(rawList)) {
    return map;
  }

  for (const item of rawList) {
    if (!isRecord(item)) continue;
    const payload = item as GqlBadgePayload;
    const setId = asTrimmedId(payload.setID);
    const version = asTrimmedId(payload.version);
    const imageUrl = normalizeHttpUrl(payload.imageURL);
    if (!setId || !version || !imageUrl) continue;

    const title = typeof payload.title === 'string' ? payload.title.trim() : '';
    insertBadgeAsset(map, { setId, version, title, imageUrl });
  }

  return map;
}

function parseIvrBadgeSets(rawSets: unknown): BadgeAssetMap {
  const map: BadgeAssetMap = new Map();
  if (!Array.isArray(rawSets)) {
    return map;
  }

  for (const item of rawSets) {
    if (!isRecord(item)) continue;
    const setPayload = item as IvrBadgeSetPayload;
    const setId = asTrimmedId(setPayload.set_id);
    if (!setId || !Array.isArray(setPayload.versions)) continue;

    for (const rawVersion of setPayload.versions) {
      if (!isRecord(rawVersion)) continue;
      const versionPayload = rawVersion as IvrBadgeVersionPayload;
      const version = asTrimmedId(versionPayload.id);
      const imageUrl =
        normalizeHttpUrl(versionPayload.image_url_2x) ||
        normalizeHttpUrl(versionPayload.image_url_1x) ||
        normalizeHttpUrl(versionPayload.image_url_4x);
      if (!version || !imageUrl) continue;

      const title = typeof versionPayload.title === 'string' ? versionPayload.title.trim() : '';
      insertBadgeAsset(map, { setId, version, title, imageUrl });
    }
  }

  return map;
}

function hasGqlErrors(payload: Record<string, unknown>): boolean {
  return Array.isArray(payload.errors) && payload.errors.length > 0;
}

export async function fetchTwitchGqlGlobalBadges(
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<BadgeFetchResult> {
  const outcome = await fetchJsonSafe(BADGE_ENDPOINTS.twitchGql, fetchImpl, {
    method: 'POST',
    headers: {
      'Client-Id': TWITCH_GQL_CLIENT_ID,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query: TWITCH_GQL_GLOBAL_BADGES_QUERY }),
  });

  if (!outcome.ok || !isRecord(outcome.data)) {
    return { badges: new Map(), ok: false };
  }

  const data = isRecord(outcome.data.data) ? outcome.data.data : null;
  if (!data || !Array.isArray(data.badges)) {
    return { badges: new Map(), ok: false };
  }
  if (hasGqlErrors(outcome.data) && data.badges.length === 0) {
    return { badges: new Map(), ok: false };
  }

  return {
    badges: parseGqlBadges(data.badges),
    ok: true,
    source: 'gql',
  };
}

export async function fetchTwitchGqlChannelBadges(
  roomId: string,
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<BadgeFetchResult> {
  const normalizedRoomId = roomId.trim();
  if (!normalizedRoomId) {
    return { badges: new Map(), ok: false };
  }

  const outcome = await fetchJsonSafe(BADGE_ENDPOINTS.twitchGql, fetchImpl, {
    method: 'POST',
    headers: {
      'Client-Id': TWITCH_GQL_CLIENT_ID,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      query: TWITCH_GQL_CHANNEL_BADGES_QUERY,
      variables: { id: normalizedRoomId },
    }),
  });

  if (!outcome.ok || !isRecord(outcome.data)) {
    return { badges: new Map(), ok: false };
  }

  const data = isRecord(outcome.data.data) ? outcome.data.data : null;
  const user = data && isRecord(data.user) ? data.user : null;
  if (!user || !Array.isArray(user.broadcastBadges)) {
    return { badges: new Map(), ok: false };
  }
  if (hasGqlErrors(outcome.data) && user.broadcastBadges.length === 0) {
    return { badges: new Map(), ok: false };
  }

  return {
    badges: parseGqlBadges(user.broadcastBadges),
    ok: true,
    source: 'gql',
  };
}

export async function fetchIvrGlobalBadges(
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<BadgeFetchResult> {
  const outcome = await fetchJsonSafe(BADGE_ENDPOINTS.ivrGlobal, fetchImpl);
  if (!outcome.ok || !Array.isArray(outcome.data)) {
    return { badges: new Map(), ok: false };
  }

  return {
    badges: parseIvrBadgeSets(outcome.data),
    ok: true,
    source: 'ivr',
  };
}

export async function fetchIvrChannelBadges(
  roomId: string,
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<BadgeFetchResult> {
  const normalizedRoomId = roomId.trim();
  if (!normalizedRoomId) {
    return { badges: new Map(), ok: false };
  }

  const outcome = await fetchJsonSafe(BADGE_ENDPOINTS.ivrChannel(normalizedRoomId), fetchImpl);
  if (!outcome.ok || !Array.isArray(outcome.data)) {
    return { badges: new Map(), ok: false };
  }

  return {
    badges: parseIvrBadgeSets(outcome.data),
    ok: true,
    source: 'ivr',
  };
}

export async function fetchTwitchGlobalBadges(
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<BadgeFetchResult> {
  const gqlResult = await fetchTwitchGqlGlobalBadges(fetchImpl);
  if (gqlResult.ok) {
    return gqlResult;
  }
  return fetchIvrGlobalBadges(fetchImpl);
}

export async function fetchTwitchChannelBadges(
  roomId: string,
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<BadgeFetchResult> {
  const normalizedRoomId = roomId.trim();
  if (!normalizedRoomId) {
    return { badges: new Map(), ok: false };
  }

  const gqlResult = await fetchTwitchGqlChannelBadges(normalizedRoomId, fetchImpl);
  if (gqlResult.ok) {
    return gqlResult;
  }
  return fetchIvrChannelBadges(normalizedRoomId, fetchImpl);
}
