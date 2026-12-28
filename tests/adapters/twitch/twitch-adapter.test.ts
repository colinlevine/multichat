import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatDeleteEvent, PlatformStatus, RawPlatformMessage } from '../../../src/shared/types';
import {
  TWITCH_IRC_WS_URL,
  TwitchAdapter,
  buildTwitchEmoteUrl,
  formatPong,
  parseIrcLine,
  parseTwitchBadges,
  parseTwitchEmoteSegments,
  parseTwitchIrcLine,
  unescapeIrcTagValue,
  type TwitchWebSocketLike,
} from '../../../src/main/adapters/twitch';

class FakeWebSocket extends EventEmitter implements TwitchWebSocketLike {
  readyState = 0; // CONNECTING
  readonly sent: string[] = [];
  closeCalls: Array<{ code?: number; reason?: string }> = [];

  constructor(public readonly url: string) {
    super();
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closeCalls.push({ code, reason });
    this.readyState = 3; // CLOSED
  }

  simulateOpen(): void {
    this.readyState = 1; // OPEN
    this.emit('open');
  }

  simulateMessage(data: string | Buffer): void {
    this.emit('message', data);
  }

  simulateError(err: Error): void {
    this.emit('error', err);
  }

  simulateClose(code = 1006, reason = ''): void {
    this.readyState = 3;
    this.emit('close', code, Buffer.from(reason));
  }
}

describe('Twitch IRCv3 parser', () => {
  it('unescapes IRCv3 tag values in a single pass without double-unescaping', () => {
    expect(unescapeIrcTagValue('Hello\\sWorld')).toBe('Hello World');
    expect(unescapeIrcTagValue('a\\:b\\\\c\\rd\\ne')).toBe('a;b\\c\rd\ne');
    expect(unescapeIrcTagValue('\\\\s\\\\:\\\\\\\\')).toBe('\\s\\:\\\\');
    expect(unescapeIrcTagValue('unknown\\qescape\\')).toBe('unknownqescape');
    expect(unescapeIrcTagValue('plain-value')).toBe('plain-value');
  });

  it('parses IRCv3 lines with escaped tags, prefix, command, and colons in trailing text', () => {
    const parsed = parseIrcLine(
      '@display-name=Foo\\sBar;system-msg=a\\:b;empty=;flag :user!user@user.tmi.twitch.tv PRIVMSG #chan :12:34 :hello:\r\n',
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.tags).toEqual({
      'display-name': 'Foo Bar',
      'system-msg': 'a;b',
      empty: '',
      flag: '',
    });
    expect(parsed?.prefix).toBe('user!user@user.tmi.twitch.tv');
    expect(parsed?.command).toBe('PRIVMSG');
    expect(parsed?.params).toEqual(['#chan', '12:34 :hello:']);
  });

  it('splits multi-emote native Twitch ranges in correct order', () => {
    const text = 'Kappa Keepo Kappa';
    const segments = parseTwitchEmoteSegments(text, '25:0-4,12-16/1902:6-10');

    expect(segments).toEqual([
      {
        type: 'emote',
        emote: {
          id: '25',
          name: 'Kappa',
          url: buildTwitchEmoteUrl('25'),
          provider: 'twitch',
        },
      },
      { type: 'text', text: ' ' },
      {
        type: 'emote',
        emote: {
          id: '1902',
          name: 'Keepo',
          url: 'https://static-cdn.jtvnw.net/emoticons/v2/1902/default/dark/2.0',
          provider: 'twitch',
        },
      },
      { type: 'text', text: ' ' },
      {
        type: 'emote',
        emote: {
          id: '25',
          name: 'Kappa',
          url: 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/2.0',
          provider: 'twitch',
        },
      },
    ]);
  });

  it('handles Unicode surrogate pairs and astral codepoints accurately when slicing emotes', () => {
    // Codepoints: 0:'🔥', 1:'🔥', 2:' ', 3..7:'Kappa', 8:' ', 9:'🎉', 10:' ', 11..18:'PogChamp', 19:'!'
    const text = '🔥🔥 Kappa 🎉 PogChamp!';
    const segments = parseTwitchEmoteSegments(
      text,
      'emotesv2_abc123:11-18/25:3-7',
    );

    expect(segments).toEqual([
      { type: 'text', text: '🔥🔥 ' },
      {
        type: 'emote',
        emote: {
          id: '25',
          name: 'Kappa',
          url: 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/2.0',
          provider: 'twitch',
        },
      },
      { type: 'text', text: ' 🎉 ' },
      {
        type: 'emote',
        emote: {
          id: 'emotesv2_abc123',
          name: 'PogChamp',
          url: 'https://static-cdn.jtvnw.net/emoticons/v2/emotesv2_abc123/default/dark/2.0',
          provider: 'twitch',
        },
      },
      { type: 'text', text: '!' },
    ]);
  });

  it('ignores malformed, out-of-bounds, and overlapping emote ranges gracefully', () => {
    const segments = parseTwitchEmoteSegments('hi Kappa', '25:3-7,4-6,0-99,9-2,bad-range/broken');
    expect(segments).toEqual([
      { type: 'text', text: 'hi ' },
      {
        type: 'emote',
        emote: {
          id: '25',
          name: 'Kappa',
          url: 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/2.0',
          provider: 'twitch',
        },
      },
    ]);
  });

  it('parses full PRIVMSG metadata including badges, color, timestamp, and localized display name', () => {
    const line =
      '@badges=broadcaster/1,moderator/1,vip/1,subscriber/24,founder/0,custom_badge/2;' +
      'color=#FF4500;display-name=페이커;emotes=25:0-4;id=msg-001;room-id=37402112;' +
      'tmi-sent-ts=1700000123456 :faker!faker@faker.tmi.twitch.tv PRIVMSG #Shroud :Kappa GG';

    const ev = parseTwitchIrcLine(line);
    expect(ev?.type).toBe('privmsg');
    if (ev?.type !== 'privmsg') return;

    expect(ev.channel).toBe('shroud');
    expect(ev.message).toEqual({
      id: 'msg-001',
      platform: 'twitch',
      authorName: 'faker',
      authorDisplayName: '페이커',
      authorColor: '#FF4500',
      badges: [
        { id: 'broadcaster', version: '1', label: 'Broadcaster', color: '#e91916' },
        { id: 'moderator', version: '1', label: 'Mod', color: '#00ad03' },
        { id: 'vip', version: '1', label: 'VIP', color: '#e005b9' },
        { id: 'subscriber', version: '24', label: 'Sub', color: '#9146ff' },
        { id: 'founder', version: '0', label: 'Founder', color: '#9146ff' },
        { id: 'custom_badge', version: '2', label: 'custom_badge' },
      ],
      text: 'Kappa GG',
      segments: [
        {
          type: 'emote',
          emote: {
            id: '25',
            name: 'Kappa',
            url: 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/2.0',
            provider: 'twitch',
          },
        },
        { type: 'text', text: ' GG' },
      ],
      timestamp: 1700000123456,
    });
  });

  it('preserves exact badge versions, omits missing versions, and deduplicates identical id/version pairs', () => {
    expect(parseTwitchBadges(undefined)).toEqual([]);
    expect(parseTwitchBadges('')).toEqual([]);

    const badges = parseTwitchBadges(
      'broadcaster/1,subscriber/2036,nasa-artemis-ii/1,predictions/blue-1,bits/1000,' +
        'vip,moderator/,custom-no-slash,empty-ver/,' +
        'broadcaster/1,subscriber/2036,vip/,/1,, ',
    );

    expect(badges).toEqual([
      { id: 'broadcaster', version: '1', label: 'Broadcaster', color: '#e91916' },
      { id: 'subscriber', version: '2036', label: 'Sub', color: '#9146ff' },
      { id: 'nasa-artemis-ii', version: '1', label: 'nasa-artemis-ii' },
      { id: 'predictions', version: 'blue-1', label: 'predictions' },
      { id: 'bits', version: '1000', label: 'Bits', color: '#9146ff' },
      { id: 'vip', label: 'VIP', color: '#e005b9' },
      { id: 'moderator', label: 'Mod', color: '#00ad03' },
      { id: 'custom-no-slash', label: 'custom-no-slash' },
      { id: 'empty-ver', label: 'empty-ver' },
    ]);

    for (const badge of badges.slice(5)) {
      expect('version' in badge).toBe(false);
    }

    const ev = parseTwitchIrcLine(
      '@badges=broadcaster/1,subscriber/2036,nasa-artemis-ii/1,predictions/blue-1,bits/1000,turbo;' +
        'id=msg-badges;tmi-sent-ts=1700000123457 :user!user@user.tmi.twitch.tv PRIVMSG #nasa :liftoff',
    );
    expect(ev?.type).toBe('privmsg');
    if (ev?.type !== 'privmsg') return;
    expect(ev.message.badges).toEqual([
      { id: 'broadcaster', version: '1', label: 'Broadcaster', color: '#e91916' },
      { id: 'subscriber', version: '2036', label: 'Sub', color: '#9146ff' },
      { id: 'nasa-artemis-ii', version: '1', label: 'nasa-artemis-ii' },
      { id: 'predictions', version: 'blue-1', label: 'predictions' },
      { id: 'bits', version: '1000', label: 'Bits', color: '#9146ff' },
      { id: 'turbo', label: 'Turbo', color: '#8956fb' },
    ]);
  });

  it('unwraps /me CTCP ACTION messages and aligns emote indices against unwrapped text', () => {
    const line =
      '@display-name=Viewer;emotes=25:12-16;id=act-1;tmi-sent-ts=1700000000000 ' +
      ':viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #shroud :\x01ACTION dances with Kappa\x01';

    const ev = parseTwitchIrcLine(line);
    expect(ev?.type).toBe('privmsg');
    if (ev?.type !== 'privmsg') return;

    expect(ev.message.text).toBe('dances with Kappa');
    expect(ev.message.segments).toEqual([
      { type: 'text', text: 'dances with ' },
      {
        type: 'emote',
        emote: {
          id: '25',
          name: 'Kappa',
          url: 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/2.0',
          provider: 'twitch',
        },
      },
    ]);
  });

  it('parses ROOMSTATE, CLEARMSG, CLEARCHAT, PING, and RECONNECT lines', () => {
    expect(
      parseTwitchIrcLine('@emote-only=0;room-id=37402112;slow=0 :tmi.twitch.tv ROOMSTATE #Shroud'),
    ).toEqual({
      type: 'roomstate',
      channel: 'shroud',
      roomId: '37402112',
    });

    expect(
      parseTwitchIrcLine(
        '@login=troll;target-msg-id=del-42 :tmi.twitch.tv CLEARMSG #shroud :bad msg',
      ),
    ).toEqual({
      type: 'delete',
      channel: 'shroud',
      event: { platform: 'twitch', messageId: 'del-42' },
    });

    expect(
      parseTwitchIrcLine('@ban-duration=600 :tmi.twitch.tv CLEARCHAT #shroud :TrollUser'),
    ).toEqual({
      type: 'delete',
      channel: 'shroud',
      event: { platform: 'twitch', authorName: 'trolluser' },
    });

    expect(parseTwitchIrcLine('@room-id=37402112 :tmi.twitch.tv CLEARCHAT #shroud')).toEqual({
      type: 'delete',
      channel: 'shroud',
      event: { platform: 'twitch' },
    });

    expect(parseTwitchIrcLine('PING :tmi.twitch.tv')).toEqual({
      type: 'ping',
      payload: 'tmi.twitch.tv',
    });
    expect(formatPong('tmi.twitch.tv')).toBe('PONG :tmi.twitch.tv');
    expect(formatPong('')).toBe('PONG');

    expect(parseTwitchIrcLine(':tmi.twitch.tv RECONNECT')).toEqual({ type: 'reconnect' });
  });
});

describe('TwitchAdapter', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function createHarness(options?: {
    baseReconnectDelayMs?: number;
    maxReconnectDelayMs?: number;
  }) {
    const sockets: FakeWebSocket[] = [];
    const statuses: PlatformStatus[] = [];
    const messages: RawPlatformMessage[] = [];
    const deletes: ChatDeleteEvent[] = [];

    const adapter = new TwitchAdapter({
      webSocketFactory: (url) => {
        const ws = new FakeWebSocket(url);
        sockets.push(ws);
        return ws;
      },
      randomFn: () => 0.5,
      nowFn: () => 1700000000000,
      baseReconnectDelayMs: options?.baseReconnectDelayMs ?? 1000,
      maxReconnectDelayMs: options?.maxReconnectDelayMs ?? 8000,
    });

    adapter.onStatus((s) => statuses.push(s));
    adapter.onMessage((m) => messages.push(m));
    adapter.onDelete((d) => deletes.push(d));

    return { adapter, sockets, statuses, messages, deletes };
  }

  it('normalizes channel target, sends anonymous IRC handshake, and emits ROOMSTATE twitchRoomId', async () => {
    const { adapter, sockets, statuses, messages } = createHarness();

    await adapter.connect('https://www.twitch.tv/Shroud');

    expect(sockets).toHaveLength(1);
    expect(sockets[0].url).toBe(TWITCH_IRC_WS_URL);
    expect(statuses).toEqual([{ platform: 'twitch', state: 'connecting', target: 'shroud' }]);

    sockets[0].simulateOpen();

    expect(sockets[0].sent).toEqual([
      'CAP REQ :twitch.tv/tags twitch.tv/commands',
      'PASS SCHMOOPIIE',
      'NICK justinfan55000',
      'JOIN #shroud',
    ]);
    expect(statuses[statuses.length - 1]).toEqual({
      platform: 'twitch',
      state: 'connected',
      target: 'shroud',
    });

    // Multi-line frame with ROOMSTATE + duplicate ROOMSTATE + PRIVMSG
    sockets[0].simulateMessage(
      Buffer.from(
        [
          '@emote-only=0;room-id=37402112;slow=0 :tmi.twitch.tv ROOMSTATE #shroud',
          '@room-id=37402112;slow=5 :tmi.twitch.tv ROOMSTATE #shroud',
          '@badges=vip/1;color=#1E90FF;display-name=Alice;emotes=25:6-10;id=m1;tmi-sent-ts=1700000001000 :alice!alice@alice.tmi.twitch.tv PRIVMSG #shroud :hello Kappa',
          '',
        ].join('\r\n'),
      ),
    );

    expect(statuses).toEqual([
      { platform: 'twitch', state: 'connecting', target: 'shroud' },
      { platform: 'twitch', state: 'connected', target: 'shroud' },
      { platform: 'twitch', state: 'connected', target: 'shroud', twitchRoomId: '37402112' },
    ]);

    expect(messages).toHaveLength(1);
    expect(messages[0].id).toBe('m1');
    expect(messages[0].authorDisplayName).toBe('Alice');
    expect(messages[0].segments).toEqual([
      { type: 'text', text: 'hello ' },
      {
        type: 'emote',
        emote: {
          id: '25',
          name: 'Kappa',
          url: 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/2.0',
          provider: 'twitch',
        },
      },
    ]);

    await adapter.disconnect();
  });

  it('replies to PING with PONG and emits CLEARMSG and CLEARCHAT delete events', async () => {
    const { adapter, sockets, deletes } = createHarness();

    await adapter.connect('#lirik');
    sockets[0].simulateOpen();
    sockets[0].sent.length = 0;

    sockets[0].simulateMessage('PING :tmi.twitch.tv\r\n');
    expect(sockets[0].sent).toEqual(['PONG :tmi.twitch.tv']);

    sockets[0].simulateMessage(
      [
        '@login=spammer;target-msg-id=uuid-999 :tmi.twitch.tv CLEARMSG #lirik :spam',
        '@ban-duration=300 :tmi.twitch.tv CLEARCHAT #lirik :Spammer',
        '@room-id=23161357 :tmi.twitch.tv CLEARCHAT #lirik',
      ].join('\r\n'),
    );

    expect(deletes).toEqual([
      { platform: 'twitch', messageId: 'uuid-999' },
      { platform: 'twitch', authorName: 'spammer' },
      { platform: 'twitch' },
    ]);

    await adapter.disconnect();
  });

  it('uses exponential backoff on unexpected drops, resets backoff after open, and handles RECONNECT', async () => {
    const { adapter, sockets, statuses } = createHarness({
      baseReconnectDelayMs: 1000,
      maxReconnectDelayMs: 4000,
    });

    await adapter.connect('xqc');
    expect(sockets).toHaveLength(1);

    // Drop 1 -> wait 1000ms
    sockets[0].simulateClose();
    vi.advanceTimersByTime(999);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);

    // Drop 2 -> wait 2000ms
    sockets[1].simulateError(new Error('ECONNRESET'));
    expect(statuses[statuses.length - 1]).toEqual({
      platform: 'twitch',
      state: 'error',
      target: 'xqc',
      detail: 'ECONNRESET',
    });
    sockets[1].simulateClose();
    vi.advanceTimersByTime(1999);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(3);

    // Drop 3 -> wait 4000ms (cap)
    sockets[2].simulateClose();
    vi.advanceTimersByTime(3999);
    expect(sockets).toHaveLength(3);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(4);

    // Drop 4 -> stays capped at 4000ms
    sockets[3].simulateClose();
    vi.advanceTimersByTime(4000);
    expect(sockets).toHaveLength(5);

    // Socket opens -> resets backoff to 1000ms
    sockets[4].simulateOpen();
    expect(statuses[statuses.length - 1]).toEqual({
      platform: 'twitch',
      state: 'connected',
      target: 'xqc',
    });

    // Server sends RECONNECT -> closes socket and reconnects after 1000ms
    sockets[4].simulateMessage(':tmi.twitch.tv RECONNECT\r\n');
    expect(sockets[4].closeCalls).toHaveLength(1);
    vi.advanceTimersByTime(999);
    expect(sockets).toHaveLength(5);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(6);

    await adapter.disconnect();
  });

  it('cancels pending reconnect timers cleanly on disconnect with zero dangling timers', async () => {
    const { adapter, sockets, statuses } = createHarness();

    await adapter.connect('hasanabi');
    sockets[0].simulateOpen();
    sockets[0].simulateClose();

    expect(vi.getTimerCount()).toBe(1);

    await adapter.disconnect();

    expect(vi.getTimerCount()).toBe(0);
    expect(statuses[statuses.length - 1]).toEqual({
      platform: 'twitch',
      state: 'idle',
      target: '',
    });

    // Advancing time long past backoff should never open another socket
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
  });

  it('handles empty target, channel switching, and listener unsubscription cleanly', async () => {
    const { adapter, sockets, statuses, messages } = createHarness();

    await adapter.connect('   ');
    expect(sockets).toHaveLength(0);
    expect(statuses).toEqual([{ platform: 'twitch', state: 'idle', target: '' }]);

    const extraMsgs: RawPlatformMessage[] = [];
    const unsubscribe = adapter.onMessage((m) => extraMsgs.push(m));

    await adapter.connect('channelone');
    sockets[0].simulateOpen();
    unsubscribe();

    // Switch channel -> old socket closed and stale messages ignored
    await adapter.connect('channeltwo');
    expect(sockets[0].closeCalls).toHaveLength(1);
    expect(sockets).toHaveLength(2);

    sockets[0].simulateMessage(
      '@id=stale;tmi-sent-ts=1700000000000 :u!u@u.tmi.twitch.tv PRIVMSG #channelone :stale',
    );
    sockets[1].simulateOpen();
    sockets[1].simulateMessage(
      '@id=fresh;tmi-sent-ts=1700000000001 :u!u@u.tmi.twitch.tv PRIVMSG #channeltwo :fresh',
    );

    expect(messages.map((m) => m.id)).toEqual(['fresh']);
    expect(extraMsgs).toHaveLength(0);

    await adapter.disconnect();
    expect(vi.getTimerCount()).toBe(0);
  });
});
