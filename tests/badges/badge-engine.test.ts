import { describe, expect, it, vi } from 'vitest';
import type { ChatBadge } from '../../src/shared/types';
import {
  BADGE_ENDPOINTS,
  BadgeEngine,
  TWITCH_GQL_CHANNEL_BADGES_QUERY,
  TWITCH_GQL_CLIENT_ID,
  TWITCH_GQL_GLOBAL_BADGES_QUERY,
  type FetchLike,
  type FetchResponseLike,
} from '../../src/main/badges';

interface RecordedCall {
  url: string;
  init?: RequestInit;
}

function okJson(payload: unknown): FetchResponseLike {
  return {
    ok: true,
    status: 200,
    json: async () => payload,
  };
}

function httpError(status: number): FetchResponseLike {
  return {
    ok: false,
    status,
    json: async () => ({ error: `HTTP ${status}` }),
  };
}

function parseGqlBody(init?: RequestInit): { query?: string; variables?: Record<string, unknown> } {
  if (typeof init?.body !== 'string') {
    return {};
  }
  return JSON.parse(init.body) as { query?: string; variables?: Record<string, unknown> };
}

function getHeader(init: RequestInit | undefined, name: string): string | undefined {
  const headers = init?.headers;
  if (!headers) return undefined;
  if (headers instanceof Headers) {
    return headers.get(name) ?? undefined;
  }
  if (Array.isArray(headers)) {
    const pair = headers.find(([key]) => key.toLowerCase() === name.toLowerCase());
    return pair?.[1];
  }
  const record = headers as Record<string, string>;
  const key = Object.keys(record).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? record[key] : undefined;
}

const NASA_ICON_URL =
  'https://static-cdn.jtvnw.net/badges/v1/52f0ea34-b35a-4bab-97a0-c7d354a27268/2';
const BROADCASTER_ICON_URL =
  'https://static-cdn.jtvnw.net/badges/v1/5527c58c-fb7d-422d-b71b-f309dcb85cc1/2';
const GLOBAL_SUB_0_URL =
  'https://static-cdn.jtvnw.net/badges/v1/5d9f2208-5dd8-11e7-8513-2ff4adfae661/2';
const GLOBAL_BITS_1000_URL =
  'https://static-cdn.jtvnw.net/badges/v1/09d93036-e7ce-431c-9a9e-7044297133f2/2';
const CHANNEL_SUB_2036_URL =
  'https://static-cdn.jtvnw.net/badges/v1/channel-sub-2036-3yr/2';
const CHANNEL_SUB_0_URL =
  'https://static-cdn.jtvnw.net/badges/v1/channel-sub-0-base/2';
const CHANNEL_BITS_1000_URL =
  'https://static-cdn.jtvnw.net/badges/v1/channel-bits-1000-custom/2';

const GQL_GLOBAL_FIXTURE = {
  data: {
    badges: [
      {
        setID: 'nasa-artemis-ii',
        version: '1',
        title: 'NASA Artemis II',
        imageURL: NASA_ICON_URL,
      },
      {
        setID: 'broadcaster',
        version: '1',
        title: 'Broadcaster',
        imageURL: BROADCASTER_ICON_URL,
      },
      {
        setID: 'subscriber',
        version: '1',
        title: 'Subscriber (Alt)',
        imageURL: 'https://static-cdn.jtvnw.net/badges/v1/global-sub-1/2',
      },
      {
        setID: 'subscriber',
        version: '0',
        title: 'Subscriber',
        imageURL: GLOBAL_SUB_0_URL,
      },
      {
        setID: 'bits',
        version: '1000',
        title: 'cheer 1000',
        imageURL: GLOBAL_BITS_1000_URL,
      },
      {
        setID: 'untitled-badge',
        version: '1',
        title: '',
        imageURL: 'https://static-cdn.jtvnw.net/badges/v1/untitled/2',
      },
    ],
  },
};

const ROOM_ID = '44322889';

const GQL_CHANNEL_FIXTURE = {
  data: {
    user: {
      broadcastBadges: [
        {
          setID: 'subscriber',
          version: '2036',
          title: '3-Year Subscriber',
          imageURL: CHANNEL_SUB_2036_URL,
        },
        {
          setID: 'subscriber',
          version: '0',
          title: 'Channel Subscriber',
          imageURL: CHANNEL_SUB_0_URL,
        },
        {
          setID: 'bits',
          version: '1000',
          title: 'Custom 1K Bits',
          imageURL: CHANNEL_BITS_1000_URL,
        },
      ],
    },
  },
};

const IVR_GLOBAL_FIXTURE = [
  {
    set_id: 'nasa-artemis-ii',
    versions: [
      {
        id: '1',
        title: 'NASA Artemis II',
        image_url_1x: 'https://static-cdn.jtvnw.net/badges/v1/nasa/1',
        image_url_2x: NASA_ICON_URL,
        image_url_4x: 'https://static-cdn.jtvnw.net/badges/v1/nasa/3',
      },
    ],
  },
  {
    set_id: 'only-1x',
    versions: [
      {
        id: '1',
        title: 'One-X Badge',
        image_url_1x: 'https://static-cdn.jtvnw.net/badges/v1/only-1x/1',
        image_url_4x: 'https://static-cdn.jtvnw.net/badges/v1/only-1x/3',
      },
    ],
  },
  {
    set_id: 'only-4x',
    versions: [
      {
        id: '1',
        title: 'Four-X Badge',
        image_url_4x: 'https://static-cdn.jtvnw.net/badges/v1/only-4x/3',
      },
    ],
  },
];

const IVR_CHANNEL_FIXTURE = [
  {
    set_id: 'subscriber',
    versions: [
      {
        id: '2036',
        title: '3-Year Subscriber',
        image_url_2x: CHANNEL_SUB_2036_URL,
      },
      {
        id: '0',
        title: 'Channel Subscriber',
        image_url_2x: CHANNEL_SUB_0_URL,
      },
    ],
  },
];

describe('BadgeEngine Twitch GQL primary resolution', () => {
  it('loads global badges via Twitch GQL with Client-Id and resolves exact & default-version badges', async () => {
    const calls: RecordedCall[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push({ url, init });
      if (url === BADGE_ENDPOINTS.twitchGql) {
        const body = parseGqlBody(init);
        if (body.query === TWITCH_GQL_GLOBAL_BADGES_QUERY) {
          return okJson(GQL_GLOBAL_FIXTURE);
        }
      }
      return httpError(404);
    };

    const engine = new BadgeEngine({ fetchImpl });
    await engine.loadGlobal();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(BADGE_ENDPOINTS.twitchGql);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(getHeader(calls[0]?.init, 'Client-Id')).toBe(TWITCH_GQL_CLIENT_ID);

    const input: ChatBadge[] = [
      { id: 'nasa-artemis-ii', version: '1', label: 'nasa-artemis-ii' },
      { id: 'broadcaster', label: 'Broadcaster', color: '#e91916' },
      { id: 'untitled-badge', version: '1', label: 'Fallback Label' },
      { id: 'unknown-badge', version: '7', label: 'Unknown' },
    ];

    const resolved = engine.resolveBadges('twitch', input);

    expect(resolved).toEqual<ChatBadge[]>([
      {
        id: 'nasa-artemis-ii',
        version: '1',
        label: 'NASA Artemis II',
        iconUrl: NASA_ICON_URL,
      },
      {
        id: 'broadcaster',
        label: 'Broadcaster',
        color: '#e91916',
        iconUrl: BROADCASTER_ICON_URL,
      },
      {
        id: 'untitled-badge',
        version: '1',
        label: 'Fallback Label',
        iconUrl: 'https://static-cdn.jtvnw.net/badges/v1/untitled/2',
      },
      {
        id: 'unknown-badge',
        version: '7',
        label: 'Unknown',
      },
    ]);

    // Does not mutate input badges
    expect(input[0]?.iconUrl).toBeUndefined();
    expect(resolved[3]).not.toBe(input[3]);
  });

  it('loads channel badges via Twitch GQL, overrides global badges, and applies set-level fallbacks', async () => {
    const calls: RecordedCall[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push({ url, init });
      if (url === BADGE_ENDPOINTS.twitchGql) {
        const body = parseGqlBody(init);
        if (body.query === TWITCH_GQL_GLOBAL_BADGES_QUERY) {
          return okJson(GQL_GLOBAL_FIXTURE);
        }
        if (body.query === TWITCH_GQL_CHANNEL_BADGES_QUERY && body.variables?.id === ROOM_ID) {
          return okJson(GQL_CHANNEL_FIXTURE);
        }
      }
      return httpError(404);
    };

    const engine = new BadgeEngine({ fetchImpl });
    await engine.loadGlobal();
    await engine.loadTwitchChannel(ROOM_ID);

    expect(engine.getActiveRoomId()).toBe(ROOM_ID);
    expect(calls).toHaveLength(2);

    const resolved = engine.resolveBadges('twitch', [
      { id: 'subscriber', version: '2036', label: 'Sub', color: '#9146ff' },
      { id: 'bits', version: '1000', label: 'Bits', color: '#9146ff' },
      // Unrecognized subscriber tier falls back to channel subscriber/0
      { id: 'subscriber', version: '9999', label: 'Sub' },
      // Global badge not defined in channel still resolves cleanly
      { id: 'nasa-artemis-ii', version: '1', label: 'nasa-artemis-ii' },
      // Unrecognized global badge version falls back to global set fallback (broadcaster/1)
      { id: 'broadcaster', version: '42', label: 'Broadcaster' },
    ]);

    expect(resolved).toEqual<ChatBadge[]>([
      {
        id: 'subscriber',
        version: '2036',
        label: '3-Year Subscriber',
        color: '#9146ff',
        iconUrl: CHANNEL_SUB_2036_URL,
      },
      {
        id: 'bits',
        version: '1000',
        label: 'Custom 1K Bits',
        color: '#9146ff',
        iconUrl: CHANNEL_BITS_1000_URL,
      },
      {
        id: 'subscriber',
        version: '9999',
        label: 'Channel Subscriber',
        iconUrl: CHANNEL_SUB_0_URL,
      },
      {
        id: 'nasa-artemis-ii',
        version: '1',
        label: 'NASA Artemis II',
        iconUrl: NASA_ICON_URL,
      },
      {
        id: 'broadcaster',
        version: '42',
        label: 'Broadcaster',
        iconUrl: BROADCASTER_ICON_URL,
      },
    ]);

    // clearChannel() removes channel overrides and restores global defaults + global set fallback
    engine.clearChannel();
    expect(engine.getActiveRoomId()).toBeNull();

    const afterClear = engine.resolveBadges('twitch', [
      { id: 'subscriber', version: '2036', label: 'Sub' },
      { id: 'bits', version: '1000', label: 'Bits' },
    ]);
    expect(afterClear).toEqual<ChatBadge[]>([
      {
        id: 'subscriber',
        version: '2036',
        label: 'Subscriber',
        iconUrl: GLOBAL_SUB_0_URL,
      },
      {
        id: 'bits',
        version: '1000',
        label: 'cheer 1000',
        iconUrl: GLOBAL_BITS_1000_URL,
      },
    ]);
  });
});

describe('BadgeEngine IVR.fi automatic fallback', () => {
  it('falls back to IVR.fi for global and channel badges when GQL fails or returns 500', async () => {
    const calls: string[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push(url);
      if (url === BADGE_ENDPOINTS.twitchGql) {
        const body = parseGqlBody(init);
        if (body.query === TWITCH_GQL_GLOBAL_BADGES_QUERY) {
          return httpError(500);
        }
        return Promise.reject(new Error('gql timeout'));
      }
      if (url === BADGE_ENDPOINTS.ivrGlobal) {
        return okJson(IVR_GLOBAL_FIXTURE);
      }
      if (url === BADGE_ENDPOINTS.ivrChannel(ROOM_ID)) {
        return okJson(IVR_CHANNEL_FIXTURE);
      }
      return httpError(404);
    };

    const engine = new BadgeEngine({ fetchImpl });
    await engine.loadGlobal();
    await engine.loadTwitchChannel(ROOM_ID);

    expect(calls).toEqual([
      BADGE_ENDPOINTS.twitchGql,
      BADGE_ENDPOINTS.ivrGlobal,
      BADGE_ENDPOINTS.twitchGql,
      BADGE_ENDPOINTS.ivrChannel(ROOM_ID),
    ]);

    // Verifies image_url_2x > image_url_1x > image_url_4x preference and channel override
    const resolved = engine.resolveBadges('twitch', [
      { id: 'nasa-artemis-ii', version: '1', label: 'nasa-artemis-ii' },
      { id: 'only-1x', version: '1', label: 'only-1x' },
      { id: 'only-4x', version: '1', label: 'only-4x' },
      { id: 'subscriber', version: '2036', label: 'Sub' },
      { id: 'subscriber', version: '12', label: 'Sub' },
    ]);

    expect(resolved).toEqual<ChatBadge[]>([
      {
        id: 'nasa-artemis-ii',
        version: '1',
        label: 'NASA Artemis II',
        iconUrl: NASA_ICON_URL,
      },
      {
        id: 'only-1x',
        version: '1',
        label: 'One-X Badge',
        iconUrl: 'https://static-cdn.jtvnw.net/badges/v1/only-1x/1',
      },
      {
        id: 'only-4x',
        version: '1',
        label: 'Four-X Badge',
        iconUrl: 'https://static-cdn.jtvnw.net/badges/v1/only-4x/3',
      },
      {
        id: 'subscriber',
        version: '2036',
        label: '3-Year Subscriber',
        iconUrl: CHANNEL_SUB_2036_URL,
      },
      {
        id: 'subscriber',
        version: '12',
        label: 'Channel Subscriber',
        iconUrl: CHANNEL_SUB_0_URL,
      },
    ]);
  });

  it('falls back to IVR.fi when GQL returns GraphQL errors with null data', async () => {
    const fetchImpl: FetchLike = async (url) => {
      if (url === BADGE_ENDPOINTS.twitchGql) {
        return okJson({ data: null, errors: [{ message: 'service unavailable' }] });
      }
      if (url === BADGE_ENDPOINTS.ivrGlobal) {
        return okJson(IVR_GLOBAL_FIXTURE);
      }
      return httpError(404);
    };

    const engine = new BadgeEngine({ fetchImpl });
    await engine.loadGlobal();

    const resolved = engine.resolveBadges('twitch', [
      { id: 'nasa-artemis-ii', version: '1', label: 'nasa-artemis-ii' },
    ]);
    expect(resolved[0]?.iconUrl).toBe(NASA_ICON_URL);
    expect(resolved[0]?.label).toBe('NASA Artemis II');
  });
});

describe('BadgeEngine caching, concurrency, and race protection', () => {
  it('deduplicates concurrent loadGlobal calls and preserves global badges on failed forceRefresh', async () => {
    let failGlobal = false;
    let gqlCalls = 0;

    let releaseFirstGlobal!: (value: FetchResponseLike) => void;
    const firstGlobalPromise = new Promise<FetchResponseLike>((resolve) => {
      releaseFirstGlobal = resolve;
    });

    const fetchImpl: FetchLike = async (url) => {
      if (url === BADGE_ENDPOINTS.twitchGql) {
        gqlCalls += 1;
        if (failGlobal) {
          return httpError(503);
        }
        return gqlCalls === 1 ? firstGlobalPromise : okJson(GQL_GLOBAL_FIXTURE);
      }
      return httpError(503);
    };

    const engine = new BadgeEngine({ fetchImpl });
    const p1 = engine.loadGlobal();
    const p2 = engine.loadGlobal();
    releaseFirstGlobal(okJson(GQL_GLOBAL_FIXTURE));
    await Promise.all([p1, p2]);

    // Subsequent non-forced call is cached
    await engine.loadGlobal();
    expect(gqlCalls).toBe(1);

    // Failed forceRefresh preserves already-loaded global badges
    failGlobal = true;
    await engine.loadGlobal(true);
    expect(gqlCalls).toBe(2);
    const resolved = engine.resolveBadges('twitch', [
      { id: 'nasa-artemis-ii', version: '1', label: 'nasa-artemis-ii' },
    ]);
    expect(resolved[0]?.iconUrl).toBe(NASA_ICON_URL);
    expect(resolved[0]?.label).toBe('NASA Artemis II');
  });

  it('guards against out-of-order channel switches and caches per roomId', async () => {
    let resolveRoomA!: (value: FetchResponseLike) => void;
    const roomAPromise = new Promise<FetchResponseLike>((resolve) => {
      resolveRoomA = resolve;
    });

    let channelFetchCount = 0;
    const fetchImpl: FetchLike = async (url, init) => {
      if (url === BADGE_ENDPOINTS.twitchGql) {
        const body = parseGqlBody(init);
        if (body.query === TWITCH_GQL_CHANNEL_BADGES_QUERY) {
          channelFetchCount += 1;
          if (body.variables?.id === 'roomA') {
            return roomAPromise;
          }
          if (body.variables?.id === 'roomB') {
            return okJson({
              data: {
                user: {
                  broadcastBadges: [
                    {
                      setID: 'subscriber',
                      version: '0',
                      title: 'Room B Sub',
                      imageURL: 'https://static-cdn.jtvnw.net/badges/v1/room-b-sub/2',
                    },
                  ],
                },
              },
            });
          }
        }
      }
      return httpError(404);
    };

    const engine = new BadgeEngine({ fetchImpl });

    // Start slow roomA, then switch to fast roomB before roomA resolves
    const loadA = engine.loadTwitchChannel('roomA');
    await engine.loadTwitchChannel('roomB');

    expect(engine.getActiveRoomId()).toBe('roomB');
    expect(
      engine.resolveBadges('twitch', [{ id: 'subscriber', version: '0', label: 'Sub' }])[0]?.label,
    ).toBe('Room B Sub');

    // Now resolve slow roomA late -> must NOT overwrite active roomB badges
    resolveRoomA(
      okJson({
        data: {
          user: {
            broadcastBadges: [
              {
                setID: 'subscriber',
                version: '0',
                title: 'Room A Sub',
                imageURL: 'https://static-cdn.jtvnw.net/badges/v1/room-a-sub/2',
              },
            ],
          },
        },
      }),
    );
    await loadA;

    expect(engine.getActiveRoomId()).toBe('roomB');
    expect(
      engine.resolveBadges('twitch', [{ id: 'subscriber', version: '0', label: 'Sub' }])[0]?.label,
    ).toBe('Room B Sub');

    // Switching back to roomA hits cache with zero extra network calls
    const fetchesBeforeSwitch = channelFetchCount;
    await engine.loadTwitchChannel('roomA');
    expect(channelFetchCount).toBe(fetchesBeforeSwitch);
    expect(engine.getActiveRoomId()).toBe('roomA');
    expect(
      engine.resolveBadges('twitch', [{ id: 'subscriber', version: '0', label: 'Sub' }])[0]?.label,
    ).toBe('Room A Sub');
  });

  it('ignores late channel resolution after clearChannel() is called', async () => {
    let resolveSlow!: (value: FetchResponseLike) => void;
    const slowPromise = new Promise<FetchResponseLike>((resolve) => {
      resolveSlow = resolve;
    });

    const fetchImpl: FetchLike = async () => slowPromise;
    const engine = new BadgeEngine({ fetchImpl });

    const loadPromise = engine.loadTwitchChannel('room-slow');
    engine.clearChannel();
    expect(engine.getActiveRoomId()).toBeNull();

    resolveSlow(okJson(GQL_CHANNEL_FIXTURE));
    await loadPromise;

    expect(engine.getActiveRoomId()).toBeNull();
    expect(
      engine.resolveBadges('twitch', [{ id: 'subscriber', version: '2036', label: 'Sub' }])[0]
        ?.iconUrl,
    ).toBeUndefined();
  });

  it('clears channel on blank roomId without calling fetch', async () => {
    const fetchMock = vi.fn<FetchLike>(async () => okJson({}));
    const engine = new BadgeEngine({ fetchImpl: fetchMock });

    await engine.loadTwitchChannel('   ');
    expect(engine.getActiveRoomId()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('BadgeEngine non-Twitch passthrough and offline safety', () => {
  it('leaves YouTube and X badges untouched (shallow-cloned) even when IDs overlap Twitch badges', async () => {
    const fetchImpl: FetchLike = async (url) => {
      if (url === BADGE_ENDPOINTS.twitchGql) {
        return okJson(GQL_GLOBAL_FIXTURE);
      }
      return httpError(404);
    };

    const engine = new BadgeEngine({ fetchImpl });
    await engine.loadGlobal();

    const ytBadges: ChatBadge[] = [
      { id: 'broadcaster', label: 'Owner', color: '#ffd600' },
      {
        id: 'member',
        label: 'Member (1 year)',
        iconUrl: 'https://yt3.ggpht.com/member-badge=s32-c-k',
      },
    ];
    const xBadges: ChatBadge[] = [{ id: 'verified', label: 'Verified', color: '#1d9bf0' }];

    const resolvedYt = engine.resolveBadges('youtube', ytBadges);
    const resolvedX = engine.resolveBadges('x', xBadges);

    expect(resolvedYt).toEqual(ytBadges);
    expect(resolvedYt).not.toBe(ytBadges);
    expect(resolvedYt[0]).not.toBe(ytBadges[0]);

    expect(resolvedX).toEqual(xBadges);
    expect(resolvedX).not.toBe(xBadges);
    expect(resolvedX[0]).not.toBe(xBadges[0]);
  });

  it('handles complete offline failures gracefully without throwing', async () => {
    const fetchImpl: FetchLike = async () => Promise.reject(new Error('ENETUNREACH'));
    const engine = new BadgeEngine({ fetchImpl });

    await expect(engine.loadGlobal()).resolves.toBeUndefined();
    await expect(engine.loadTwitchChannel(ROOM_ID)).resolves.toBeUndefined();

    const input: ChatBadge[] = [{ id: 'nasa-artemis-ii', version: '1', label: 'nasa-artemis-ii' }];
    const resolved = engine.resolveBadges('twitch', input);
    expect(resolved).toEqual(input);
    expect(resolved[0]).not.toBe(input[0]);
  });
});
