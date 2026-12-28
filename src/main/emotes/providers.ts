import type { Emote } from '../../shared/types';

export interface FetchResponseLike {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<FetchResponseLike>;

export interface ProviderEmoteBundle {
  sevenTv: Emote[];
  bttv: Emote[];
  ffz: Emote[];
  succeededProviders: number;
}

export const EMOTE_ENDPOINTS = {
  sevenTvGlobal: 'https://7tv.io/v3/emote-sets/global',
  sevenTvChannel: (roomId: string): string =>
    `https://api.7tv.app/v3/users/twitch/${encodeURIComponent(roomId)}`,
  bttvGlobal: 'https://api.betterttv.net/3/cached/emotes/global',
  bttvChannel: (roomId: string): string =>
    `https://api.betterttv.net/3/cached/users/twitch/${encodeURIComponent(roomId)}`,
  ffzGlobal: 'https://api.frankerfacez.com/v1/set/global',
  ffzChannel: (roomId: string): string =>
    `https://api.frankerfacez.com/v1/room/id/${encodeURIComponent(roomId)}`,
} as const;

interface SevenTvHostFile {
  name?: unknown;
  format?: unknown;
  width?: unknown;
  height?: unknown;
}

interface SevenTvHost {
  url?: unknown;
  files?: unknown;
}

interface SevenTvEmoteData {
  flags?: unknown;
  host?: unknown;
}

interface SevenTvActiveEmote {
  id?: unknown;
  name?: unknown;
  flags?: unknown;
  data?: unknown;
}

interface BttvEmotePayload {
  id?: unknown;
  code?: unknown;
  width?: unknown;
  height?: unknown;
}

interface FfzEmoticonPayload {
  id?: unknown;
  name?: unknown;
  urls?: unknown;
  width?: unknown;
  height?: unknown;
}

interface FetchJsonOutcome {
  data: unknown;
  ok: boolean;
  notFound: boolean;
}

const SEVEN_TV_ACTIVE_ZERO_WIDTH_FLAG = 1;
const SEVEN_TV_DATA_ZERO_WIDTH_FLAG = 1 << 8;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asPositiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function normalizeProtocolRelativeUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith('//')) {
    return `https:${trimmed}`;
  }
  return trimmed;
}

async function fetchJsonSafe(url: string, fetchImpl: FetchLike): Promise<FetchJsonOutcome> {
  try {
    const response = await fetchImpl(url);
    if (response.status === 404) {
      return { data: null, ok: false, notFound: true };
    }
    if (!response.ok) {
      return { data: null, ok: false, notFound: false };
    }
    const data = await response.json();
    return { data, ok: true, notFound: false };
  } catch {
    return { data: null, ok: false, notFound: false };
  }
}

function selectSevenTvFile(
  rawFiles: unknown,
): { name: string; width?: number; height?: number } | null {
  if (!Array.isArray(rawFiles)) {
    return null;
  }

  const validFiles: Array<{ name: string; format: string; width?: number; height?: number }> = [];
  for (const item of rawFiles) {
    if (!isRecord(item)) continue;
    const file = item as SevenTvHostFile;
    if (typeof file.name !== 'string' || file.name.trim().length === 0) continue;
    const format = typeof file.format === 'string' ? file.format.toUpperCase() : '';
    validFiles.push({
      name: file.name.trim(),
      format,
      width: asPositiveNumber(file.width),
      height: asPositiveNumber(file.height),
    });
  }

  if (validFiles.length === 0) {
    return null;
  }

  const isWebp = (f: { name: string; format: string }): boolean =>
    f.format === 'WEBP' || f.name.toLowerCase().endsWith('.webp');

  const preferred =
    validFiles.find((f) => isWebp(f) && f.name.startsWith('2x')) ??
    validFiles.find((f) => isWebp(f) && f.name.startsWith('1x')) ??
    validFiles.find((f) => isWebp(f)) ??
    validFiles.find((f) => f.name.startsWith('2x')) ??
    validFiles.find((f) => f.name.startsWith('1x')) ??
    validFiles[0];

  return {
    name: preferred.name,
    width: preferred.width,
    height: preferred.height,
  };
}

function parseSevenTvEmotes(rawList: unknown): Emote[] {
  if (!Array.isArray(rawList)) {
    return [];
  }

  const emotes: Emote[] = [];
  for (const item of rawList) {
    if (!isRecord(item)) continue;
    const active = item as SevenTvActiveEmote;
    if (typeof active.id !== 'string' || typeof active.name !== 'string') continue;

    const id = active.id.trim();
    const name = active.name.trim();
    if (!id || !name) continue;

    const data = isRecord(active.data) ? (active.data as SevenTvEmoteData) : undefined;
    const host = data && isRecord(data.host) ? (data.host as SevenTvHost) : undefined;
    if (!host || typeof host.url !== 'string' || host.url.trim().length === 0) continue;

    const file = selectSevenTvFile(host.files);
    if (!file) continue;

    const baseHostUrl = normalizeProtocolRelativeUrl(host.url).replace(/\/+$/, '');
    const activeFlags = typeof active.flags === 'number' ? active.flags : 0;
    const dataFlags = data && typeof data.flags === 'number' ? data.flags : 0;
    const zeroWidth = Boolean(
      (activeFlags & SEVEN_TV_ACTIVE_ZERO_WIDTH_FLAG) ||
        (dataFlags & SEVEN_TV_DATA_ZERO_WIDTH_FLAG),
    );

    const emote: Emote = {
      id,
      name,
      url: `${baseHostUrl}/${file.name}`,
      provider: '7tv',
      zeroWidth,
    };
    if (file.width !== undefined) emote.width = file.width;
    if (file.height !== undefined) emote.height = file.height;
    emotes.push(emote);
  }

  return emotes;
}

function parseBttvEmoteList(rawList: unknown): Emote[] {
  if (!Array.isArray(rawList)) {
    return [];
  }

  const emotes: Emote[] = [];
  for (const item of rawList) {
    if (!isRecord(item)) continue;
    const payload = item as BttvEmotePayload;
    if (typeof payload.id !== 'string' || typeof payload.code !== 'string') continue;

    const id = payload.id.trim();
    const name = payload.code.trim();
    if (!id || !name) continue;

    const emote: Emote = {
      id,
      name,
      url: `https://cdn.betterttv.net/emote/${encodeURIComponent(id)}/2x.webp`,
      provider: 'bttv',
    };
    const width = asPositiveNumber(payload.width);
    const height = asPositiveNumber(payload.height);
    if (width !== undefined) emote.width = width;
    if (height !== undefined) emote.height = height;
    emotes.push(emote);
  }

  return emotes;
}

function parseFfzEmoticons(rawList: unknown): Emote[] {
  if (!Array.isArray(rawList)) {
    return [];
  }

  const emotes: Emote[] = [];
  for (const item of rawList) {
    if (!isRecord(item)) continue;
    const payload = item as FfzEmoticonPayload;
    const rawId = payload.id;
    const id =
      typeof rawId === 'number' && Number.isFinite(rawId)
        ? String(rawId)
        : typeof rawId === 'string'
          ? rawId.trim()
          : '';
    const name = typeof payload.name === 'string' ? payload.name.trim() : '';
    if (!id || !name) continue;

    if (!isRecord(payload.urls)) continue;
    const urls = payload.urls;
    const candidateUrl =
      (typeof urls['2'] === 'string' && urls['2'].trim()) ||
      (typeof urls['1'] === 'string' && urls['1'].trim()) ||
      (typeof urls['4'] === 'string' && urls['4'].trim()) ||
      '';
    if (!candidateUrl) continue;

    const emote: Emote = {
      id,
      name,
      url: normalizeProtocolRelativeUrl(candidateUrl),
      provider: 'ffz',
    };
    const width = asPositiveNumber(payload.width);
    const height = asPositiveNumber(payload.height);
    if (width !== undefined) emote.width = width;
    if (height !== undefined) emote.height = height;
    emotes.push(emote);
  }

  return emotes;
}

export async function fetch7tvGlobal(
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<{ emotes: Emote[]; ok: boolean }> {
  const outcome = await fetchJsonSafe(EMOTE_ENDPOINTS.sevenTvGlobal, fetchImpl);
  if (!outcome.ok || !isRecord(outcome.data)) {
    return { emotes: [], ok: outcome.notFound };
  }
  return { emotes: parseSevenTvEmotes(outcome.data.emotes), ok: true };
}

export async function fetch7tvChannel(
  roomId: string,
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<{ emotes: Emote[]; ok: boolean }> {
  const outcome = await fetchJsonSafe(EMOTE_ENDPOINTS.sevenTvChannel(roomId), fetchImpl);
  if (!outcome.ok || !isRecord(outcome.data)) {
    return { emotes: [], ok: outcome.notFound };
  }
  const emoteSet = isRecord(outcome.data.emote_set) ? outcome.data.emote_set : null;
  return { emotes: emoteSet ? parseSevenTvEmotes(emoteSet.emotes) : [], ok: true };
}

export async function fetchBttvGlobal(
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<{ emotes: Emote[]; ok: boolean }> {
  const outcome = await fetchJsonSafe(EMOTE_ENDPOINTS.bttvGlobal, fetchImpl);
  if (!outcome.ok) {
    return { emotes: [], ok: outcome.notFound };
  }
  return { emotes: parseBttvEmoteList(outcome.data), ok: true };
}

export async function fetchBttvChannel(
  roomId: string,
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<{ emotes: Emote[]; ok: boolean }> {
  const outcome = await fetchJsonSafe(EMOTE_ENDPOINTS.bttvChannel(roomId), fetchImpl);
  if (!outcome.ok || !isRecord(outcome.data)) {
    return { emotes: [], ok: outcome.notFound };
  }
  const sharedEmotes = parseBttvEmoteList(outcome.data.sharedEmotes);
  const channelEmotes = parseBttvEmoteList(outcome.data.channelEmotes);
  return { emotes: [...sharedEmotes, ...channelEmotes], ok: true };
}

export async function fetchFfzGlobal(
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<{ emotes: Emote[]; ok: boolean }> {
  const outcome = await fetchJsonSafe(EMOTE_ENDPOINTS.ffzGlobal, fetchImpl);
  if (!outcome.ok || !isRecord(outcome.data)) {
    return { emotes: [], ok: outcome.notFound };
  }

  const defaultSets = Array.isArray(outcome.data.default_sets) ? outcome.data.default_sets : [];
  const sets = isRecord(outcome.data.sets) ? outcome.data.sets : null;
  if (!sets) {
    return { emotes: [], ok: true };
  }

  const emotes: Emote[] = [];
  for (const setId of defaultSets) {
    const key = String(setId);
    const setObj = sets[key];
    if (isRecord(setObj)) {
      emotes.push(...parseFfzEmoticons(setObj.emoticons));
    }
  }
  return { emotes, ok: true };
}

export async function fetchFfzChannel(
  roomId: string,
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<{ emotes: Emote[]; ok: boolean }> {
  const outcome = await fetchJsonSafe(EMOTE_ENDPOINTS.ffzChannel(roomId), fetchImpl);
  if (!outcome.ok || !isRecord(outcome.data)) {
    return { emotes: [], ok: outcome.notFound };
  }

  const room = isRecord(outcome.data.room) ? outcome.data.room : null;
  const sets = isRecord(outcome.data.sets) ? outcome.data.sets : null;
  if (!room || !sets || (typeof room.set !== 'number' && typeof room.set !== 'string')) {
    return { emotes: [], ok: true };
  }

  const setObj = sets[String(room.set)];
  return {
    emotes: isRecord(setObj) ? parseFfzEmoticons(setObj.emoticons) : [],
    ok: true,
  };
}

export async function fetchGlobalEmoteSets(
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<ProviderEmoteBundle> {
  const [sevenTvRes, bttvRes, ffzRes] = await Promise.all([
    fetch7tvGlobal(fetchImpl),
    fetchBttvGlobal(fetchImpl),
    fetchFfzGlobal(fetchImpl),
  ]);

  return {
    sevenTv: sevenTvRes.emotes,
    bttv: bttvRes.emotes,
    ffz: ffzRes.emotes,
    succeededProviders:
      (sevenTvRes.ok ? 1 : 0) + (bttvRes.ok ? 1 : 0) + (ffzRes.ok ? 1 : 0),
  };
}

export async function fetchTwitchChannelEmoteSets(
  roomId: string,
  fetchImpl: FetchLike = globalThis.fetch,
): Promise<ProviderEmoteBundle> {
  const [sevenTvRes, bttvRes, ffzRes] = await Promise.all([
    fetch7tvChannel(roomId, fetchImpl),
    fetchBttvChannel(roomId, fetchImpl),
    fetchFfzChannel(roomId, fetchImpl),
  ]);

  return {
    sevenTv: sevenTvRes.emotes,
    bttv: bttvRes.emotes,
    ffz: ffzRes.emotes,
    succeededProviders:
      (sevenTvRes.ok ? 1 : 0) + (bttvRes.ok ? 1 : 0) + (ffzRes.ok ? 1 : 0),
  };
}
