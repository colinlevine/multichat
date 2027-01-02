import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { YTNodes } from 'youtubei.js';
import type {
  ChatDeleteEvent,
  PlatformStatus,
  RawPlatformMessage,
} from '../../../src/shared/types';
import {
  YouTubeAdapter,
  argbToHex,
  parseYouTubeChatAction,
  type YouTubeChannelLiveCandidate,
  type YouTubeChatActionLike,
  type YouTubeClient,
  type YouTubeLiveChatStream,
  type YouTubeResolvedUrl,
  type YouTubeVideoInfoResult,
} from '../../../src/main/adapters/youtube';

class FakeLiveChatStream implements YouTubeLiveChatStream {
  started = false;
  stopped = false;
  appliedFilters: Array<'TOP_CHAT' | 'LIVE_CHAT'> = [];

  private startListeners: Array<() => void> = [];
  private chatUpdateListeners: Array<(action: YouTubeChatActionLike) => void> = [];
  private errorListeners: Array<(error: Error) => void> = [];
  private endListeners: Array<() => void> = [];

  onStart(cb: () => void): void {
    this.startListeners.push(cb);
  }

  onChatUpdate(cb: (action: YouTubeChatActionLike) => void): void {
    this.chatUpdateListeners.push(cb);
  }

  onError(cb: (error: Error) => void): void {
    this.errorListeners.push(cb);
  }

  onEnd(cb: () => void): void {
    this.endListeners.push(cb);
  }

  start(): void {
    this.started = true;
    this.stopped = false;
  }

  stop(): void {
    this.stopped = true;
  }

  applyFilter(filter: 'TOP_CHAT' | 'LIVE_CHAT'): void {
    this.appliedFilters.push(filter);
  }

  emitStart(): void {
    for (const cb of this.startListeners) {
      cb();
    }
  }

  emitAction(action: YouTubeChatActionLike): void {
    for (const cb of this.chatUpdateListeners) {
      cb(action);
    }
  }

  emitError(error: Error): void {
    for (const cb of this.errorListeners) {
      cb(error);
    }
  }

  emitEnd(): void {
    for (const cb of this.endListeners) {
      cb();
    }
  }
}

interface MockClientHarness {
  client: YouTubeClient;
  resolveURL: ReturnType<typeof vi.fn<(url: string) => Promise<YouTubeResolvedUrl | null>>>;
  getChannelLiveVideos: ReturnType<
    typeof vi.fn<(channelId: string) => Promise<YouTubeChannelLiveCandidate[]>>
  >;
  getVideoInfo: ReturnType<typeof vi.fn<(videoId: string) => Promise<YouTubeVideoInfoResult>>>;
}

function createMockClientHarness(): MockClientHarness {
  const resolveURL = vi.fn<(url: string) => Promise<YouTubeResolvedUrl | null>>(async () => null);
  const getChannelLiveVideos = vi.fn<(channelId: string) => Promise<YouTubeChannelLiveCandidate[]>>(
    async () => [],
  );
  const getVideoInfo = vi.fn<(videoId: string) => Promise<YouTubeVideoInfoResult>>(
    async (videoId: string) => ({
      videoId,
      title: `Stream ${videoId}`,
      isLive: true,
      hasLiveChat: true,
      createLiveChat: () => new FakeLiveChatStream(),
    }),
  );

  return {
    client: {
      resolveURL,
      getChannelLiveVideos,
      getVideoInfo,
    },
    resolveURL,
    getChannelLiveVideos,
    getVideoInfo,
  };
}

describe('youtube-parser', () => {
  it('converts ARGB integers and preserves CSS strings in argbToHex', () => {
    expect(argbToHex(0xff1565c0)).toBe('#1565c0');
    expect(argbToHex(0xffe62117)).toBe('#e62117');
    expect(argbToHex('#00bfa5')).toBe('#00bfa5');
    expect(argbToHex(undefined)).toBeUndefined();
  });

  it('parses LiveChatTextMessage with badges and native YouTube custom emoji runs', () => {
    const parsed = parseYouTubeChatAction({
      type: 'AddChatItemAction',
      item: {
        type: 'LiveChatTextMessage',
        id: 'msg-1',
        timestamp: 1_700_000_001_000,
        author: {
          id: 'UC_MOD_1',
          name: '@ModUser',
          is_moderator: true,
          badges: [
            { icon_type: 'OWNER', tooltip: 'Owner' },
            { icon_type: 'MODERATOR', tooltip: 'Moderator' },
            {
              tooltip: 'Member (1 year)',
              custom_thumbnail: [
                { url: 'https://yt3.ggpht.com/member-16.png', width: 16, height: 16 },
                { url: 'https://yt3.ggpht.com/member-32.png', width: 32, height: 32 },
              ],
            },
          ],
        },
        message: {
          runs: [
            { text: 'Hello chat ' },
            {
              text: ':yt_pog:',
              emoji: {
                emoji_id: 'UC123/yt_pog',
                shortcuts: [':yt_pog:'],
                is_custom: true,
                image: [
                  { url: 'https://yt3.ggpht.com/pog-24.png', width: 24, height: 24 },
                  { url: 'https://yt3.ggpht.com/pog-48.png', width: 48, height: 48 },
                ],
              },
            },
            { text: ' nice ' },
            {
              text: '🔥',
              emoji: {
                emoji_id: '🔥',
                shortcuts: [':fire:'],
                is_custom: false,
                image: [{ url: 'https://yt3.ggpht.com/fire.svg', width: 24, height: 24 }],
              },
            },
            { text: ' stream!' },
          ],
        },
      },
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.kind).toBe('message');
    if (!parsed || parsed.kind !== 'message') return;

    expect(parsed.authorChannelId).toBe('UC_MOD_1');
    expect(parsed.message).toEqual({
      id: 'msg-1',
      platform: 'youtube',
      authorName: 'moduser',
      authorDisplayName: '@ModUser',
      authorColor: '#ffd600',
      badges: [
        { id: 'owner', label: 'Owner', color: '#ffd600' },
        { id: 'moderator', label: 'Moderator', color: '#5e84f1' },
        {
          id: 'member',
          label: 'Member (1 year)',
          iconUrl: 'https://yt3.ggpht.com/member-32.png',
          color: '#2ba640',
        },
      ],
      text: 'Hello chat :yt_pog: nice 🔥 stream!',
      segments: [
        { type: 'text', text: 'Hello chat ' },
        {
          type: 'emote',
          emote: {
            id: 'UC123/yt_pog',
            name: ':yt_pog:',
            url: 'https://yt3.ggpht.com/pog-48.png',
            provider: 'youtube',
            width: 48,
            height: 48,
          },
        },
        { type: 'text', text: ' nice 🔥 stream!' },
      ],
      timestamp: 1_700_000_001_000,
    });
  });

  it('parses LiveChatPaidMessage as superchat highlight with amount and hex color', () => {
    const parsed = parseYouTubeChatAction({
      type: 'AddChatItemAction',
      item: {
        type: 'LiveChatPaidMessage',
        id: 'sc-42',
        timestamp_usec: '1700000050123456',
        purchase_amount: '$20.00',
        header_background_color: 0xffe62117,
        body_background_color: 0xffd00000,
        author: {
          id: 'UC_DONOR',
          name: 'GenerousViewer',
          badges: [],
        },
        message: {
          runs: [
            { text: 'Keep it up ' },
            {
              text: ':heart_yt:',
              emoji: {
                emoji_id: 'yt/heart',
                shortcuts: [':heart_yt:'],
                is_custom: true,
                image: [{ url: 'https://yt3.ggpht.com/heart.png', width: 24, height: 24 }],
              },
            },
          ],
        },
      },
    });

    expect(parsed?.kind).toBe('message');
    if (!parsed || parsed.kind !== 'message') return;

    expect(parsed.message.highlight).toEqual({
      kind: 'superchat',
      amount: '$20.00',
      color: '#e62117',
    });
    expect(parsed.message.timestamp).toBe(1_700_000_050_123);
    expect(parsed.message.text).toBe('Keep it up :heart_yt:');
    expect(parsed.message.segments).toEqual([
      { type: 'text', text: 'Keep it up ' },
      {
        type: 'emote',
        emote: {
          id: 'yt/heart',
          name: ':heart_yt:',
          url: 'https://yt3.ggpht.com/heart.png',
          provider: 'youtube',
          width: 24,
          height: 24,
        },
      },
    ]);
  });

  it('parses LiveChatMembershipItem for new member and milestone messages', () => {
    const joinParsed = parseYouTubeChatAction({
      type: 'AddChatItemAction',
      item: {
        type: 'LiveChatMembershipItem',
        id: 'mem-1',
        timestamp: 1_700_000_100_000,
        header_subtext: { text: 'Welcome to Channel Supporter!' },
        author: {
          id: 'UC_MEM_1',
          name: 'NewMember',
          badges: [{ icon_type: 'MEMBER', tooltip: 'New member' }],
        },
      },
    });

    expect(joinParsed?.kind).toBe('message');
    if (joinParsed && joinParsed.kind === 'message') {
      expect(joinParsed.message.highlight).toEqual({ kind: 'membership' });
      expect(joinParsed.message.text).toBe('Welcome to Channel Supporter!');
      expect(joinParsed.message.badges).toEqual([
        { id: 'member', label: 'New member', color: '#2ba640' },
      ]);
    }

    const milestoneParsed = parseYouTubeChatAction({
      type: 'AddChatItemAction',
      item: {
        type: 'LiveChatMembershipItem',
        id: 'mem-2',
        timestamp: 1_700_000_200_000,
        header_primary_text: { text: 'Member for 12 months' },
        header_subtext: { text: 'Gold Tier' },
        message: {
          runs: [
            { text: 'One whole year ' },
            {
              text: ':party:',
              emoji: {
                emoji_id: 'yt/party',
                shortcuts: [':party:'],
                is_custom: true,
                image: [{ url: 'https://yt3.ggpht.com/party.png', width: 24, height: 24 }],
              },
            },
          ],
        },
        author: {
          id: 'UC_MEM_2',
          name: 'VeteranMember',
          badges: [{ tooltip: 'Member (1 year)' }],
        },
      },
    });

    expect(milestoneParsed?.kind).toBe('message');
    if (milestoneParsed && milestoneParsed.kind === 'message') {
      expect(milestoneParsed.message.highlight).toEqual({ kind: 'membership' });
      expect(milestoneParsed.message.text).toBe('Member for 12 months · Gold Tier: One whole year :party:');
      expect(milestoneParsed.message.segments).toEqual([
        { type: 'text', text: 'Member for 12 months · Gold Tier: One whole year ' },
        {
          type: 'emote',
          emote: {
            id: 'yt/party',
            name: ':party:',
            url: 'https://yt3.ggpht.com/party.png',
            provider: 'youtube',
            width: 24,
            height: 24,
          },
        },
      ]);
    }
  });

  it('parses MarkChatItemAsDeletedAction into ChatDeleteEvent', () => {
    const parsed = parseYouTubeChatAction({
      type: 'MarkChatItemAsDeletedAction',
      target_item_id: 'msg-bad-1',
    });

    expect(parsed).toEqual({
      kind: 'delete',
      event: {
        platform: 'youtube',
        messageId: 'msg-bad-1',
      },
    });
  });

  it('parses real youtubei.js YTNodes instances offline', () => {
    const textAction = new YTNodes.AddChatItemAction({
      item: {
        liveChatTextMessageRenderer: {
          id: 'real-msg-1',
          timestampUsec: '1700000500000000',
          authorName: { simpleText: 'RealViewer' },
          authorExternalChannelId: 'UC_REAL_1',
          authorBadges: [
            {
              liveChatAuthorBadgeRenderer: {
                icon: { iconType: 'MODERATOR' },
                tooltip: 'Moderator',
              },
            },
          ],
          message: {
            runs: [
              { text: 'GG ' },
              {
                emoji: {
                  emojiId: 'UC_CHAN/gg_emote',
                  shortcuts: [':gg:'],
                  searchTerms: ['gg'],
                  isCustomEmoji: true,
                  image: {
                    thumbnails: [
                      { url: 'https://yt3.ggpht.com/gg-24.png', width: 24, height: 24 },
                    ],
                  },
                },
              },
            ],
          },
        },
      },
    });

    const parsedText = parseYouTubeChatAction(textAction as YouTubeChatActionLike);
    expect(parsedText?.kind).toBe('message');
    if (parsedText && parsedText.kind === 'message') {
      expect(parsedText.message.id).toBe('real-msg-1');
      expect(parsedText.message.authorDisplayName).toBe('RealViewer');
      expect(parsedText.message.badges).toEqual([
        { id: 'moderator', label: 'Moderator', color: '#5e84f1' },
      ]);
      expect(parsedText.message.segments).toEqual([
        { type: 'text', text: 'GG ' },
        {
          type: 'emote',
          emote: {
            id: 'UC_CHAN/gg_emote',
            name: ':gg:',
            url: 'https://yt3.ggpht.com/gg-24.png',
            provider: 'youtube',
            width: 24,
            height: 24,
          },
        },
      ]);
    }

    const deleteAction = new YTNodes.MarkChatItemAsDeletedAction({
      targetItemId: 'real-msg-1',
      deletedStateMessage: { runs: [{ text: '[message deleted]' }] },
    });
    expect(parseYouTubeChatAction(deleteAction as YouTubeChatActionLike)).toEqual({
      kind: 'delete',
      event: { platform: 'youtube', messageId: 'real-msg-1' },
    });
  });
});

describe('YouTubeAdapter', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('resolves @handle to channel live video, starts chat, applies LIVE_CHAT filter, and emits messages & deletions', async () => {
    const harness = createMockClientHarness();
    const fakeChat = new FakeLiveChatStream();

    harness.resolveURL.mockResolvedValueOnce({ browseId: 'UC_STREAMER_01' });
    harness.getChannelLiveVideos.mockResolvedValueOnce([
      { videoId: 'vod12345678', isLive: false, title: 'Old VOD' },
      { videoId: 'live1234567', isLive: true, title: 'Live Coding!' },
    ]);
    harness.getVideoInfo.mockResolvedValueOnce({
      videoId: 'live1234567',
      title: 'Live Coding!',
      isLive: true,
      hasLiveChat: true,
      createLiveChat: () => fakeChat,
    });

    const adapter = new YouTubeAdapter({ client: harness.client, pollIntervalMs: 5_000 });
    const statuses: PlatformStatus[] = [];
    const messages: RawPlatformMessage[] = [];
    const deletes: ChatDeleteEvent[] = [];

    adapter.onStatus((s) => statuses.push(s));
    adapter.onMessage((m) => messages.push(m));
    adapter.onDelete((d) => deletes.push(d));

    await adapter.connect('@LofiCoder');

    expect(harness.resolveURL).toHaveBeenCalledWith('https://www.youtube.com/@LofiCoder');
    expect(harness.getChannelLiveVideos).toHaveBeenCalledWith('UC_STREAMER_01');
    expect(harness.getVideoInfo).toHaveBeenCalledWith('live1234567');
    expect(fakeChat.started).toBe(true);

    fakeChat.emitStart();
    expect(fakeChat.appliedFilters).toEqual(['LIVE_CHAT']);
    expect(statuses).toEqual([
      { platform: 'youtube', state: 'connecting', target: '@LofiCoder' },
      { platform: 'youtube', state: 'connected', target: '@LofiCoder', detail: 'Live Coding!' },
    ]);

    fakeChat.emitAction({
      type: 'AddChatItemAction',
      item: {
        type: 'LiveChatTextMessage',
        id: 'm1',
        timestamp: 1_700_000_000_000,
        author: { id: 'UC_USER_A', name: 'Alice', badges: [] },
        message: { runs: [{ text: 'hello world' }] },
      },
    });
    fakeChat.emitAction({
      type: 'MarkChatItemAsDeletedAction',
      target_item_id: 'm1',
    });
    fakeChat.emitAction({
      type: 'MarkChatItemsByAuthorAsDeletedAction',
      external_channel_id: 'UC_USER_A',
    });

    expect(messages).toHaveLength(1);
    expect(messages[0]?.authorName).toBe('alice');
    expect(messages[0]?.text).toBe('hello world');

    expect(deletes).toEqual([
      { platform: 'youtube', messageId: 'm1' },
      { platform: 'youtube', authorName: 'alice' },
    ]);

    await adapter.disconnect();
    expect(fakeChat.stopped).toBe(true);
    expect(statuses[statuses.length - 1]).toEqual({
      platform: 'youtube',
      state: 'idle',
      target: '@LofiCoder',
    });
  });

  it('falls back to https://www.youtube.com/@handle/live when live tab has no active stream', async () => {
    const harness = createMockClientHarness();
    const fakeChat = new FakeLiveChatStream();

    harness.resolveURL
      .mockResolvedValueOnce({ browseId: 'UC_FALLBACK' })
      .mockResolvedValueOnce({ videoId: 'fbLive12345' });
    harness.getChannelLiveVideos.mockResolvedValueOnce([]);
    harness.getVideoInfo.mockResolvedValueOnce({
      videoId: 'fbLive12345',
      title: 'Fallback Live',
      isLive: true,
      hasLiveChat: true,
      createLiveChat: () => fakeChat,
    });

    const adapter = new YouTubeAdapter({ client: harness.client });
    const statuses: PlatformStatus[] = [];
    adapter.onStatus((s) => statuses.push(s));

    await adapter.connect('https://www.youtube.com/@FallbackHandle');
    fakeChat.emitStart();

    expect(harness.resolveURL).toHaveBeenNthCalledWith(
      1,
      'https://www.youtube.com/@FallbackHandle',
    );
    expect(harness.resolveURL).toHaveBeenNthCalledWith(
      2,
      'https://www.youtube.com/@FallbackHandle/live',
    );
    expect(statuses.map((s) => s.state)).toEqual(['connecting', 'connected']);
    await adapter.disconnect();
  });

  it('emits waiting_for_live when offline and polls until stream goes live', async () => {
    const harness = createMockClientHarness();
    const fakeChat = new FakeLiveChatStream();

    // First attempt: channel exists, no live videos, /live fallback returns channel page
    harness.resolveURL
      .mockResolvedValueOnce({ browseId: 'UC_POLL_01' })
      .mockResolvedValueOnce({ browseId: 'UC_POLL_01' });
    harness.getChannelLiveVideos
      .mockResolvedValueOnce([]) // poll 1: offline
      .mockResolvedValueOnce([{ videoId: 'nowLive1234', isLive: true, title: 'Just Went Live!' }]); // poll 2: live!

    harness.getVideoInfo.mockResolvedValueOnce({
      videoId: 'nowLive1234',
      title: 'Just Went Live!',
      isLive: true,
      hasLiveChat: true,
      createLiveChat: () => fakeChat,
    });

    const adapter = new YouTubeAdapter({
      client: harness.client,
      pollIntervalMs: 10_000,
    });
    const statuses: PlatformStatus[] = [];
    adapter.onStatus((s) => statuses.push(s));

    await adapter.connect('@OfflineFirst');

    expect(statuses.map((s) => s.state)).toEqual(['connecting', 'waiting_for_live']);
    expect(fakeChat.started).toBe(false);

    // Advance timer to trigger poll
    await vi.advanceTimersByTimeAsync(10_000);

    expect(fakeChat.started).toBe(true);
    fakeChat.emitStart();

    expect(statuses.map((s) => s.state)).toEqual(['connecting', 'waiting_for_live', 'connected']);
    expect(statuses[2]?.detail).toBe('Just Went Live!');

    await adapter.disconnect();
  });

  it('connects directly to a video URL without calling channel resolution', async () => {
    const harness = createMockClientHarness();
    const fakeChat = new FakeLiveChatStream();

    harness.getVideoInfo.mockResolvedValueOnce({
      videoId: 'dQw4w9WgXcQ',
      title: 'Direct Video Stream',
      isLive: true,
      hasLiveChat: true,
      createLiveChat: () => fakeChat,
    });

    const adapter = new YouTubeAdapter({ client: harness.client });
    const statuses: PlatformStatus[] = [];
    adapter.onStatus((s) => statuses.push(s));

    await adapter.connect('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    fakeChat.emitStart();

    expect(harness.resolveURL).not.toHaveBeenCalled();
    expect(harness.getChannelLiveVideos).not.toHaveBeenCalled();
    expect(harness.getVideoInfo).toHaveBeenCalledWith('dQw4w9WgXcQ');
    expect(statuses.map((s) => s.state)).toEqual(['connecting', 'connected']);

    await adapter.disconnect();
  });

  it('handles resolution and live chat errors with automatic recovery', async () => {
    const harness = createMockClientHarness();
    const firstChat = new FakeLiveChatStream();
    const secondChat = new FakeLiveChatStream();

    // First attempt: network error on both primary and fallback
    harness.resolveURL
      .mockRejectedValueOnce(new Error('Network down'))
      .mockRejectedValueOnce(new Error('Network down'))
      // Second attempt (recovery): succeeds
      .mockResolvedValueOnce({ browseId: 'UC_RECOVER' });

    harness.getChannelLiveVideos
      .mockResolvedValueOnce([{ videoId: 'vidRec11111', isLive: true }])
      .mockResolvedValueOnce([{ videoId: 'vidRec22222', isLive: true }]);

    harness.getVideoInfo
      .mockResolvedValueOnce({
        videoId: 'vidRec11111',
        title: 'First Live',
        isLive: true,
        hasLiveChat: true,
        createLiveChat: () => firstChat,
      })
      .mockResolvedValueOnce({
        videoId: 'vidRec22222',
        title: 'Recovered Live',
        isLive: true,
        hasLiveChat: true,
        createLiveChat: () => secondChat,
      });

    const adapter = new YouTubeAdapter({
      client: harness.client,
      pollIntervalMs: 10_000,
      reconnectDelayMs: 2_000,
    });
    const statuses: PlatformStatus[] = [];
    adapter.onStatus((s) => statuses.push(s));

    await adapter.connect('@RecoverChannel');
    expect(statuses.map((s) => s.state)).toEqual(['connecting', 'error']);
    expect(statuses[1]?.detail).toBe('Network down');

    // Advance past reconnect delay -> connects to firstChat
    await vi.advanceTimersByTimeAsync(2_000);
    expect(firstChat.started).toBe(true);
    firstChat.emitStart();
    expect(statuses[statuses.length - 1]?.state).toBe('connected');

    // Simulate live chat stream error -> stops firstChat, emits error, recovers to secondChat
    firstChat.emitError(new Error('Continuation expired'));
    expect(firstChat.stopped).toBe(true);
    expect(statuses[statuses.length - 1]).toEqual({
      platform: 'youtube',
      state: 'error',
      target: '@RecoverChannel',
      detail: 'Continuation expired',
    });

    await vi.advanceTimersByTimeAsync(2_000);
    expect(secondChat.started).toBe(true);
    secondChat.emitStart();
    expect(statuses[statuses.length - 1]).toEqual({
      platform: 'youtube',
      state: 'connected',
      target: '@RecoverChannel',
      detail: 'Recovered Live',
    });

    await adapter.disconnect();
  });

  it('transitions to waiting_for_live on stream end and reconnects when a new stream starts', async () => {
    const harness = createMockClientHarness();
    const firstChat = new FakeLiveChatStream();
    const nextChat = new FakeLiveChatStream();

    harness.resolveURL.mockResolvedValueOnce({ browseId: 'UC_END_TEST' });
    harness.getChannelLiveVideos
      .mockResolvedValueOnce([{ videoId: 'streamOne11', isLive: true }])
      .mockResolvedValueOnce([{ videoId: 'streamTwo22', isLive: true }]);
    harness.getVideoInfo
      .mockResolvedValueOnce({
        videoId: 'streamOne11',
        title: 'Stream 1',
        isLive: true,
        hasLiveChat: true,
        createLiveChat: () => firstChat,
      })
      .mockResolvedValueOnce({
        videoId: 'streamTwo22',
        title: 'Stream 2',
        isLive: true,
        hasLiveChat: true,
        createLiveChat: () => nextChat,
      });

    const adapter = new YouTubeAdapter({
      client: harness.client,
      pollIntervalMs: 8_000,
    });
    const statuses: PlatformStatus[] = [];
    adapter.onStatus((s) => statuses.push(s));

    await adapter.connect('@StreamEndChannel');
    firstChat.emitStart();
    expect(statuses.map((s) => s.state)).toEqual(['connecting', 'connected']);

    firstChat.emitEnd();
    expect(firstChat.stopped).toBe(true);
    expect(statuses[statuses.length - 1]?.state).toBe('waiting_for_live');

    await vi.advanceTimersByTimeAsync(8_000);
    expect(nextChat.started).toBe(true);
    nextChat.emitStart();
    expect(statuses[statuses.length - 1]).toEqual({
      platform: 'youtube',
      state: 'connected',
      target: '@StreamEndChannel',
      detail: 'Stream 2',
    });

    await adapter.disconnect();
  });

  it('stops polling timers, stops active liveChat, and ignores late events on disconnect', async () => {
    const harness = createMockClientHarness();
    const fakeChat = new FakeLiveChatStream();

    harness.resolveURL.mockResolvedValue({ browseId: 'UC_STOP_TEST' });
    harness.getChannelLiveVideos.mockResolvedValue([]);

    const adapter = new YouTubeAdapter({
      client: harness.client,
      pollIntervalMs: 5_000,
    });
    const messages: RawPlatformMessage[] = [];
    adapter.onMessage((m) => messages.push(m));

    // Start in waiting_for_live, then disconnect -> polling must stop completely.
    await adapter.connect('@StopMe');
    const callsBeforeDisconnect = harness.getChannelLiveVideos.mock.calls.length;

    await adapter.disconnect();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(harness.getChannelLiveVideos.mock.calls.length).toBe(callsBeforeDisconnect);

    // Connect to direct video, disconnect, and ensure late chat actions are ignored.
    harness.getVideoInfo.mockResolvedValueOnce({
      videoId: 'abc12345678',
      title: 'Disconnect Test',
      isLive: true,
      hasLiveChat: true,
      createLiveChat: () => fakeChat,
    });

    await adapter.connect('https://youtu.be/abc12345678');
    fakeChat.emitStart();
    await adapter.disconnect();

    expect(fakeChat.stopped).toBe(true);
    fakeChat.emitAction({
      type: 'AddChatItemAction',
      item: {
        type: 'LiveChatTextMessage',
        id: 'late-msg',
        timestamp: 1_700_000_000_000,
        author: { name: 'Ghost' },
        message: { text: 'should not be emitted' },
      },
    });
    expect(messages).toHaveLength(0);
  });

  it('handles empty target and unsubscribing listeners cleanly', async () => {
    const harness = createMockClientHarness();
    const adapter = new YouTubeAdapter({ client: harness.client });
    const statuses: PlatformStatus[] = [];

    const offStatus = adapter.onStatus((s) => statuses.push(s));
    await adapter.connect('   ');
    expect(statuses).toEqual([{ platform: 'youtube', state: 'idle', target: '' }]);

    offStatus();
    await adapter.disconnect();
    expect(statuses).toHaveLength(1);
  });

  it('supports channel URLs, upcoming direct videos, unavailable live chat, target switching, and in-flight disconnect', async () => {
    const harness = createMockClientHarness();
    const channelChat = new FakeLiveChatStream();
    const upcomingChat = new FakeLiveChatStream();

    // 1. Channel URL skips resolveURL and queries channel live videos directly
    harness.getChannelLiveVideos.mockResolvedValueOnce([
      { videoId: 'chanVid1234', isLive: true, title: 'Channel Stream' },
    ]);
    harness.getVideoInfo.mockResolvedValueOnce({
      videoId: 'chanVid1234',
      title: 'Channel Stream',
      isLive: true,
      hasLiveChat: true,
      createLiveChat: () => channelChat,
    });

    const adapter = new YouTubeAdapter({
      client: harness.client,
      pollIntervalMs: 4_000,
      reconnectDelayMs: 2_000,
    });
    const statuses: PlatformStatus[] = [];
    adapter.onStatus((s) => statuses.push(s));

    await adapter.connect('https://www.youtube.com/channel/UC1234567890123456789012');
    expect(harness.resolveURL).not.toHaveBeenCalled();
    expect(harness.getChannelLiveVideos).toHaveBeenCalledWith('UC1234567890123456789012');
    channelChat.emitStart();
    expect(statuses[statuses.length - 1]?.state).toBe('connected');

    // 2. Switching targets stops previous chat and polls upcoming direct video until live chat opens
    harness.getVideoInfo
      .mockResolvedValueOnce({
        videoId: 'upcom123456',
        title: 'Upcoming Stream',
        isLive: false,
        isUpcoming: true,
        hasLiveChat: false,
        createLiveChat: () => upcomingChat,
      })
      .mockResolvedValueOnce({
        videoId: 'upcom123456',
        title: 'Upcoming Stream',
        isLive: true,
        isUpcoming: false,
        hasLiveChat: true,
        createLiveChat: () => upcomingChat,
      });

    await adapter.connect('https://www.youtube.com/live/upcom123456');
    expect(channelChat.stopped).toBe(true);
    expect(statuses[statuses.length - 1]?.state).toBe('waiting_for_live');

    await vi.advanceTimersByTimeAsync(4_000);
    expect(upcomingChat.started).toBe(true);
    upcomingChat.emitStart();
    expect(statuses[statuses.length - 1]?.state).toBe('connected');

    // 3. Direct VOD with no live chat emits error
    harness.getVideoInfo.mockResolvedValueOnce({
      videoId: 'vodOnly1234',
      title: 'Regular VOD',
      isLive: false,
      isUpcoming: false,
      hasLiveChat: false,
      createLiveChat: () => new FakeLiveChatStream(),
    });
    await adapter.connect('https://www.youtube.com/watch?v=vodOnly1234');
    expect(statuses[statuses.length - 1]).toEqual({
      platform: 'youtube',
      state: 'error',
      target: 'https://www.youtube.com/watch?v=vodOnly1234',
      detail: 'Live chat is not available for this video',
    });

    // 4. Disconnect during in-flight getVideoInfo ignores late resolution
    let resolvePending!: (info: YouTubeVideoInfoResult) => void;
    const pendingChat = new FakeLiveChatStream();
    harness.getVideoInfo.mockImplementationOnce(
      () =>
        new Promise<YouTubeVideoInfoResult>((resolve) => {
          resolvePending = resolve;
        }),
    );

    const connectPromise = adapter.connect('https://youtu.be/slowVid1234');
    await adapter.disconnect();
    resolvePending({
      videoId: 'slowVid1234',
      title: 'Slow Video',
      isLive: true,
      hasLiveChat: true,
      createLiveChat: () => pendingChat,
    });
    await connectPromise;

    expect(pendingChat.started).toBe(false);
    expect(statuses[statuses.length - 1]?.state).toBe('idle');
  });

  it('lazy-loads youtubei.js via type-only top-level import and dynamic import()', () => {
    const adapterSource = readFileSync(
      resolve(__dirname, '../../../src/main/adapters/youtube/youtube-adapter.ts'),
      'utf8',
    );

    expect(adapterSource).not.toMatch(/^\s*import\s+(?!type\b)[^;\n]*['"]youtubei\.js['"]/m);
    expect(adapterSource).toMatch(
      /^\s*import\s+type\s+\{\s*Innertube\s*\}\s+from\s+['"]youtubei\.js['"];/m,
    );
    expect(adapterSource).toMatch(/await\s+import\(['"]youtubei\.js['"]\)/);
  });
});
