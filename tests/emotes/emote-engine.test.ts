import { describe, expect, it, vi } from 'vitest';
import type { Emote, MessageSegment, RawPlatformMessage } from '../../src/shared/types';
import {
  EMOTE_ENDPOINTS,
  EmoteEngine,
  coalesceTextSegments,
  type FetchLike,
  type FetchResponseLike,
} from '../../src/main/emotes';

type RouteHandler = () => Promise<FetchResponseLike> | FetchResponseLike;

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

function createRouterFetch(routes: Record<string, RouteHandler>): {
  fetchImpl: FetchLike;
  calls: string[];
} {
  const calls: string[] = [];
  const fetchImpl: FetchLike = async (url: string) => {
    calls.push(url);
    const handler = routes[url];
    if (!handler) {
      return httpError(404);
    }
    return handler();
  };
  return { fetchImpl, calls };
}

function makeRawMessage(overrides: Partial<RawPlatformMessage> = {}): RawPlatformMessage {
  return {
    id: 'msg-1',
    platform: 'twitch',
    authorName: 'viewer',
    authorDisplayName: 'Viewer',
    badges: [],
    text: '',
    timestamp: 1_700_000_000_000,
    ...overrides,
  };
}

const SEVEN_TV_GLOBAL_FIXTURE = {
  id: 'global',
  name: 'Global Emotes',
  emotes: [
    {
      id: '7tv-g1',
      name: 'catJAM',
      flags: 0,
      data: {
        flags: 0,
        host: {
          url: '//cdn.7tv.app/emote/7tv-g1',
          files: [
            { name: '1x.avif', format: 'AVIF', width: 32, height: 32 },
            { name: '1x.webp', format: 'WEBP', width: 32, height: 32 },
            { name: '2x.avif', format: 'AVIF', width: 64, height: 64 },
            { name: '2x.webp', format: 'WEBP', width: 64, height: 64 },
          ],
        },
      },
    },
    {
      id: '7tv-zw',
      name: 'cvHazmat',
      flags: 1,
      data: {
        flags: 0,
        host: {
          url: '//cdn.7tv.app/emote/7tv-zw',
          files: [{ name: '1x.webp', format: 'WEBP', width: 32, height: 32 }],
        },
      },
    },
    {
      id: '7tv-zw-data',
      name: 'SnowTime',
      flags: 0,
      data: {
        flags: 256,
        host: {
          url: 'https://cdn.7tv.app/emote/7tv-zw-data/',
          files: [{ name: '2x.webp', format: 'WEBP', width: 64, height: 64 }],
        },
      },
    },
    {
      id: '7tv-private-not-zw',
      name: 'NormalPrivate',
      flags: 0,
      data: {
        flags: 1,
        host: {
          url: '//cdn.7tv.app/emote/7tv-private-not-zw',
          files: [{ name: '2x.webp', format: 'WEBP', width: 64, height: 64 }],
        },
      },
    },
    {
      id: '7tv-collision',
      name: 'SharedCode',
      flags: 0,
      data: {
        flags: 0,
        host: {
          url: '//cdn.7tv.app/emote/7tv-collision',
          files: [{ name: '2x.webp', format: 'WEBP', width: 64, height: 64 }],
        },
      },
    },
  ],
};

const BTTV_GLOBAL_FIXTURE = [
  { id: 'bttv-g1', code: 'KEKW', width: 28, height: 28 },
  { id: 'bttv-collision', code: 'SharedCode' },
  { id: 'bttv-bf', code: 'BttvVsFfz' },
];

const FFZ_GLOBAL_FIXTURE = {
  default_sets: [3, 4],
  sets: {
    '3': {
      emoticons: [
        {
          id: 101,
          name: 'CatBag',
          width: 28,
          height: 28,
          urls: {
            '1': '//cdn.frankerfacez.com/emote/101/1',
            '2': '//cdn.frankerfacez.com/emote/101/2',
          },
        },
        {
          id: 102,
          name: 'OnlyOneX',
          urls: {
            '1': 'https://cdn.frankerfacez.com/emote/102/1',
          },
        },
      ],
    },
    '4': {
      emoticons: [
        {
          id: 103,
          name: 'SharedCode',
          urls: { '2': '//cdn.frankerfacez.com/emote/103/2' },
        },
        {
          id: 104,
          name: 'BttvVsFfz',
          urls: { '2': '//cdn.frankerfacez.com/emote/104/2' },
        },
      ],
    },
  },
};

const ROOM_ID = '123456';

const SEVEN_TV_CHANNEL_FIXTURE = {
  id: 'user-1',
  emote_set: {
    id: 'set-1',
    emotes: [
      {
        id: '7tv-c1',
        name: 'ChannelDance',
        flags: 3,
        data: {
          host: {
            url: '//cdn.7tv.app/emote/7tv-c1',
            files: [{ name: '2x.webp', format: 'WEBP', width: 64, height: 48 }],
          },
        },
      },
      {
        id: '7tv-chan-priority',
        name: 'ChanPriority',
        flags: 0,
        data: {
          host: {
            url: '//cdn.7tv.app/emote/7tv-chan-priority',
            files: [{ name: '2x.webp', format: 'WEBP', width: 64, height: 64 }],
          },
        },
      },
    ],
  },
};

const BTTV_CHANNEL_FIXTURE = {
  channelEmotes: [
    { id: 'bttv-c1', code: 'ChanBttv' },
    { id: 'bttv-own-wins', code: 'DupBttv' },
    { id: 'bttv-chan-priority', code: 'ChanPriority' },
  ],
  sharedEmotes: [
    { id: 'bttv-s1', code: 'SharedBttv' },
    { id: 'bttv-shared-loses', code: 'DupBttv' },
  ],
};

const FFZ_CHANNEL_FIXTURE = {
  room: { set: 999 },
  sets: {
    '999': {
      emoticons: [
        {
          id: 901,
          name: 'catJAM',
          urls: { '2': '//cdn.frankerfacez.com/emote/901/2' },
        },
        {
          id: 902,
          name: 'ChanFfz',
          urls: { '1': '//cdn.frankerfacez.com/emote/902/1' },
        },
        {
          id: 903,
          name: 'ChanPriority',
          urls: { '2': '//cdn.frankerfacez.com/emote/903/2' },
        },
      ],
    },
  },
};

function createFullRoutes(): Record<string, RouteHandler> {
  return {
    [EMOTE_ENDPOINTS.sevenTvGlobal]: () => okJson(SEVEN_TV_GLOBAL_FIXTURE),
    [EMOTE_ENDPOINTS.bttvGlobal]: () => okJson(BTTV_GLOBAL_FIXTURE),
    [EMOTE_ENDPOINTS.ffzGlobal]: () => okJson(FFZ_GLOBAL_FIXTURE),
    [EMOTE_ENDPOINTS.sevenTvChannel(ROOM_ID)]: () => okJson(SEVEN_TV_CHANNEL_FIXTURE),
    [EMOTE_ENDPOINTS.bttvChannel(ROOM_ID)]: () => okJson(BTTV_CHANNEL_FIXTURE),
    [EMOTE_ENDPOINTS.ffzChannel(ROOM_ID)]: () => okJson(FFZ_CHANNEL_FIXTURE),
  };
}

describe('EmoteEngine provider parsing & priority', () => {
  it('parses 7TV (including zero-width flags and webp preference), BTTV, and FFZ global sets', async () => {
    const { fetchImpl } = createRouterFetch(createFullRoutes());
    const engine = new EmoteEngine({ fetchImpl });
    await engine.loadGlobal();

    expect(engine.getEmote('catJAM')).toEqual<Emote>({
      id: '7tv-g1',
      name: 'catJAM',
      url: 'https://cdn.7tv.app/emote/7tv-g1/2x.webp',
      provider: '7tv',
      zeroWidth: false,
      width: 64,
      height: 64,
    });

    expect(engine.getEmote('cvHazmat')).toEqual<Emote>({
      id: '7tv-zw',
      name: 'cvHazmat',
      url: 'https://cdn.7tv.app/emote/7tv-zw/1x.webp',
      provider: '7tv',
      zeroWidth: true,
      width: 32,
      height: 32,
    });

    expect(engine.getEmote('SnowTime')?.zeroWidth).toBe(true);
    expect(engine.getEmote('SnowTime')?.url).toBe('https://cdn.7tv.app/emote/7tv-zw-data/2x.webp');
    expect(engine.getEmote('NormalPrivate')?.zeroWidth).toBe(false);

    expect(engine.getEmote('KEKW')).toEqual<Emote>({
      id: 'bttv-g1',
      name: 'KEKW',
      url: 'https://cdn.betterttv.net/emote/bttv-g1/2x.webp',
      provider: 'bttv',
      width: 28,
      height: 28,
    });

    expect(engine.getEmote('CatBag')).toEqual<Emote>({
      id: '101',
      name: 'CatBag',
      url: 'https://cdn.frankerfacez.com/emote/101/2',
      provider: 'ffz',
      width: 28,
      height: 28,
    });

    expect(engine.getEmote('OnlyOneX')).toEqual<Emote>({
      id: '102',
      name: 'OnlyOneX',
      url: 'https://cdn.frankerfacez.com/emote/102/1',
      provider: 'ffz',
    });

    // Deterministic priority: 7TV > BTTV > FFZ
    expect(engine.getEmote('SharedCode')?.provider).toBe('7tv');
    expect(engine.getEmote('BttvVsFfz')?.provider).toBe('bttv');
  });

  it('parses channel emotes across all 3 providers, merges BTTV channel+shared, and overrides global', async () => {
    const { fetchImpl } = createRouterFetch(createFullRoutes());
    const engine = new EmoteEngine({ fetchImpl });
    await engine.loadGlobal();
    await engine.loadTwitchChannel(ROOM_ID);

    expect(engine.getActiveRoomId()).toBe(ROOM_ID);

    // 7TV channel emote with flags=3 has bit 0 set -> zeroWidth=true
    expect(engine.getEmote('ChannelDance')).toEqual<Emote>({
      id: '7tv-c1',
      name: 'ChannelDance',
      url: 'https://cdn.7tv.app/emote/7tv-c1/2x.webp',
      provider: '7tv',
      zeroWidth: true,
      width: 64,
      height: 48,
    });

    // BTTV merges channelEmotes + sharedEmotes; channelEmotes wins over sharedEmotes on collision
    expect(engine.getEmote('ChanBttv')?.id).toBe('bttv-c1');
    expect(engine.getEmote('SharedBttv')?.id).toBe('bttv-s1');
    expect(engine.getEmote('DupBttv')?.id).toBe('bttv-own-wins');

    // FFZ channel emote
    expect(engine.getEmote('ChanFfz')).toEqual<Emote>({
      id: '902',
      name: 'ChanFfz',
      url: 'https://cdn.frankerfacez.com/emote/902/1',
      provider: 'ffz',
    });

    // Channel emote overrides global emote (even channel FFZ > global 7TV)
    expect(engine.getEmote('catJAM')).toEqual<Emote>({
      id: '901',
      name: 'catJAM',
      url: 'https://cdn.frankerfacez.com/emote/901/2',
      provider: 'ffz',
    });

    // Within channel scope, deterministic priority 7TV > BTTV > FFZ
    expect(engine.getEmote('ChanPriority')?.provider).toBe('7tv');

    // Clearing channel restores global emotes and removes channel-only emotes
    engine.clearChannel();
    expect(engine.getActiveRoomId()).toBeNull();
    expect(engine.getEmote('ChannelDance')).toBeUndefined();
    expect(engine.getEmote('catJAM')?.provider).toBe('7tv');
  });

  it('isolates per-provider network errors, 404s, 500s, and malformed payloads', async () => {
    const { fetchImpl } = createRouterFetch({
      [EMOTE_ENDPOINTS.sevenTvGlobal]: () => Promise.reject(new Error('network down')),
      [EMOTE_ENDPOINTS.bttvGlobal]: () => httpError(500),
      [EMOTE_ENDPOINTS.ffzGlobal]: () => okJson(FFZ_GLOBAL_FIXTURE),
      [EMOTE_ENDPOINTS.sevenTvChannel(ROOM_ID)]: () => httpError(404),
      [EMOTE_ENDPOINTS.bttvChannel(ROOM_ID)]: () => okJson(BTTV_CHANNEL_FIXTURE),
      [EMOTE_ENDPOINTS.ffzChannel(ROOM_ID)]: () => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('bad json');
        },
      }),
    });

    const engine = new EmoteEngine({ fetchImpl });
    await expect(engine.loadGlobal()).resolves.toBeUndefined();
    expect(engine.getEmote('CatBag')?.provider).toBe('ffz');
    expect(engine.getEmote('catJAM')).toBeUndefined();

    await expect(engine.loadTwitchChannel(ROOM_ID)).resolves.toBeUndefined();
    expect(engine.getEmote('ChanBttv')?.provider).toBe('bttv');
    expect(engine.getEmote('SharedBttv')?.provider).toBe('bttv');
  });

  it('caches global and channel sets, supports safe refresh, and guards against out-of-order channel switches', async () => {
    let globalRefreshFail = false;
    let resolveRoomA!: (value: FetchResponseLike) => void;
    const roomAPromise = new Promise<FetchResponseLike>((resolve) => {
      resolveRoomA = resolve;
    });

    const { fetchImpl, calls } = createRouterFetch({
      [EMOTE_ENDPOINTS.sevenTvGlobal]: () =>
        globalRefreshFail ? Promise.reject(new Error('offline')) : okJson(SEVEN_TV_GLOBAL_FIXTURE),
      [EMOTE_ENDPOINTS.bttvGlobal]: () =>
        globalRefreshFail ? httpError(503) : okJson(BTTV_GLOBAL_FIXTURE),
      [EMOTE_ENDPOINTS.ffzGlobal]: () =>
        globalRefreshFail ? httpError(503) : okJson(FFZ_GLOBAL_FIXTURE),
      [EMOTE_ENDPOINTS.sevenTvChannel('roomA')]: () => roomAPromise,
      [EMOTE_ENDPOINTS.bttvChannel('roomA')]: () => httpError(404),
      [EMOTE_ENDPOINTS.ffzChannel('roomA')]: () => httpError(404),
      [EMOTE_ENDPOINTS.sevenTvChannel('roomB')]: () => httpError(404),
      [EMOTE_ENDPOINTS.bttvChannel('roomB')]: () =>
        okJson({ channelEmotes: [{ id: 'b-only', code: 'RoomBEmote' }], sharedEmotes: [] }),
      [EMOTE_ENDPOINTS.ffzChannel('roomB')]: () => httpError(404),
    });

    const engine = new EmoteEngine({ fetchImpl });

    // Idempotent global load
    await Promise.all([engine.loadGlobal(), engine.loadGlobal()]);
    await engine.loadGlobal();
    expect(calls.filter((url) => url === EMOTE_ENDPOINTS.sevenTvGlobal)).toHaveLength(1);

    // Safe refresh preserves existing emotes if all providers fail
    globalRefreshFail = true;
    await engine.loadGlobal(true);
    expect(engine.getEmote('catJAM')?.provider).toBe('7tv');

    // Start slow roomA load, then switch to fast roomB before roomA resolves
    const loadA = engine.loadTwitchChannel('roomA');
    await engine.loadTwitchChannel('roomB');
    expect(engine.getEmote('RoomBEmote')?.id).toBe('b-only');

    // Resolve slow roomA late -> must NOT overwrite active roomB emotes
    resolveRoomA(
      okJson({
        emote_set: {
          emotes: [
            {
              id: 'a-only',
              name: 'RoomAEmote',
              flags: 0,
              data: {
                host: {
                  url: '//cdn.7tv.app/emote/a-only',
                  files: [{ name: '2x.webp', format: 'WEBP' }],
                },
              },
            },
          ],
        },
      }),
    );
    await loadA;
    expect(engine.getActiveRoomId()).toBe('roomB');
    expect(engine.getEmote('RoomBEmote')?.id).toBe('b-only');
    expect(engine.getEmote('RoomAEmote')).toBeUndefined();

    // Switching back to cached roomA uses cache without re-fetching
    const callsBeforeSwitch = calls.length;
    await engine.loadTwitchChannel('roomA');
    expect(calls.length).toBe(callsBeforeSwitch);
    expect(engine.getEmote('RoomAEmote')?.id).toBe('a-only');
    expect(engine.getEmote('RoomBEmote')).toBeUndefined();
  });
});

describe('EmoteEngine tokenization', () => {
  it('tokenizes plain text with 3rd-party emotes while preserving exact whitespace and coalescing text', async () => {
    const { fetchImpl } = createRouterFetch(createFullRoutes());
    const engine = new EmoteEngine({ fetchImpl });
    await engine.loadGlobal();

    const segments = engine.tokenize(
      makeRawMessage({ text: '  hello   catJAM cvHazmat  KEKW\tworld  ' }),
    );

    expect(segments).toEqual<MessageSegment[]>([
      { type: 'text', text: '  hello   ' },
      { type: 'emote', emote: engine.getEmote('catJAM')! },
      { type: 'text', text: ' ' },
      { type: 'emote', emote: engine.getEmote('cvHazmat')! },
      { type: 'text', text: '  ' },
      { type: 'emote', emote: engine.getEmote('KEKW')! },
      { type: 'text', text: '\tworld  ' },
    ]);
  });

  it('preserves native Twitch and YouTube emote segments untouched alongside 3rd-party emotes', async () => {
    const { fetchImpl } = createRouterFetch(createFullRoutes());
    const engine = new EmoteEngine({ fetchImpl });
    await engine.loadGlobal();

    const twitchKappa: Emote = {
      id: '25',
      name: 'Kappa',
      url: 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/2.0',
      provider: 'twitch',
    };
    const twitchConflictingCode: Emote = {
      id: '9999',
      name: 'KEKW',
      url: 'https://static-cdn.jtvnw.net/emoticons/v2/9999/default/dark/2.0',
      provider: 'twitch',
    };
    const ytCustom: Emote = {
      id: 'yt-1',
      name: ':yt_hype:',
      url: 'https://yt3.ggpht.com/custom-emoji',
      provider: 'youtube',
    };

    const segments = engine.tokenize(
      makeRawMessage({
        text: 'hi Kappa catJAM KEKW :yt_hype: CatBag',
        segments: [
          { type: 'text', text: 'hi ' },
          { type: 'emote', emote: twitchKappa },
          { type: 'text', text: ' catJAM ' },
          { type: 'emote', emote: twitchConflictingCode },
          { type: 'text', text: ' ' },
          { type: 'emote', emote: ytCustom },
          { type: 'text', text: ' CatBag' },
        ],
      }),
    );

    expect(segments).toEqual<MessageSegment[]>([
      { type: 'text', text: 'hi ' },
      { type: 'emote', emote: twitchKappa },
      { type: 'text', text: ' ' },
      { type: 'emote', emote: engine.getEmote('catJAM')! },
      { type: 'text', text: ' ' },
      { type: 'emote', emote: twitchConflictingCode },
      { type: 'text', text: ' ' },
      { type: 'emote', emote: ytCustom },
      { type: 'text', text: ' ' },
      { type: 'emote', emote: engine.getEmote('CatBag')! },
    ]);
  });

  it('handles edge cases: empty text, whitespace-only, punctuation, repeated emotes, and prototype keys', async () => {
    const { fetchImpl } = createRouterFetch(createFullRoutes());
    const engine = new EmoteEngine({ fetchImpl });
    await engine.loadGlobal();

    // Empty text
    expect(engine.tokenize(makeRawMessage({ text: '' }))).toEqual([]);

    // Whitespace only
    expect(engine.tokenize(makeRawMessage({ text: '   ' }))).toEqual([
      { type: 'text', text: '   ' },
    ]);

    // Punctuation does not false-match; exact token does
    expect(engine.tokenize(makeRawMessage({ text: 'KEKW! (KEKW), KEKW?' }))).toEqual([
      { type: 'text', text: 'KEKW! (KEKW), KEKW?' },
    ]);

    expect(engine.tokenize(makeRawMessage({ text: 'KEKW! KEKW KEKW' }))).toEqual([
      { type: 'text', text: 'KEKW! ' },
      { type: 'emote', emote: engine.getEmote('KEKW')! },
      { type: 'text', text: ' ' },
      { type: 'emote', emote: engine.getEmote('KEKW')! },
    ]);

    // Prototype keys never match Object.prototype methods
    expect(
      engine.tokenize(makeRawMessage({ text: 'constructor __proto__ toString valueOf' })),
    ).toEqual([{ type: 'text', text: 'constructor __proto__ toString valueOf' }]);

    // Coalesces adjacent text segments cleanly even when raw.segments splits text
    const coalesced = engine.tokenize(
      makeRawMessage({
        text: 'hello world',
        segments: [
          { type: 'text', text: 'hello' },
          { type: 'text', text: ' ' },
          { type: 'text', text: 'world' },
        ],
      }),
    );
    expect(coalesced).toEqual([{ type: 'text', text: 'hello world' }]);

    // Direct coalesceTextSegments helper check
    expect(
      coalesceTextSegments([
        { type: 'text', text: '' },
        { type: 'text', text: 'a' },
        { type: 'text', text: 'b' },
      ]),
    ).toEqual([{ type: 'text', text: 'ab' }]);
  });

  it('clears channel when loadTwitchChannel is given blank roomId and does not call fetch', async () => {
    const fetchMock = vi.fn<FetchLike>(async () => okJson({}));
    const engine = new EmoteEngine({ fetchImpl: fetchMock });
    await engine.loadTwitchChannel('   ');
    expect(engine.getActiveRoomId()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
