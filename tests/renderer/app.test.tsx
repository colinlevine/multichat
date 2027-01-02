// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type {
  AppSettings,
  ChatDeleteEvent,
  ChatMessage,
  InitialAppState,
  ObsServerStatus,
  PlatformConfig,
  PlatformStatus,
  PreloadApi,
  UpdateInfo,
} from '../../src/shared/types';
import { createIdleStatuses, DEFAULT_SETTINGS, sanitizeSettings } from '../../src/shared/validation';
import { App } from '../../src/renderer/src/App';

interface MockMultichatController {
  api: PreloadApi;
  emitMessage: (msg: ChatMessage) => void;
  emitDelete: (ev: ChatDeleteEvent) => void;
  emitStatus: (status: PlatformStatus) => void;
  emitObsStatus: (obsStatus: ObsServerStatus) => void;
  emitSettingsChanged: (settings: AppSettings) => void;
  emitUpdateAvailable: (info: UpdateInfo) => void;
  unsubscribes: ReturnType<typeof vi.fn>[];
}

function createMockMultichat(
  overrides?: Partial<InitialAppState> & { updateInfo?: UpdateInfo | null },
): MockMultichatController {
  let currentSettings: AppSettings = overrides?.settings
    ? sanitizeSettings(overrides.settings)
    : sanitizeSettings(DEFAULT_SETTINGS);

  let currentObsStatus: ObsServerStatus = overrides?.obsStatus ?? {
    running: false,
    url: null,
    port: null,
  };

  const currentStatuses = overrides?.statuses ?? createIdleStatuses(currentSettings.platforms);
  const initialMessages = overrides?.messages ?? [];

  const messageListeners = new Set<(msg: ChatMessage) => void>();
  const deleteListeners = new Set<(ev: ChatDeleteEvent) => void>();
  const statusListeners = new Set<(status: PlatformStatus) => void>();
  const obsListeners = new Set<(obsStatus: ObsServerStatus) => void>();
  const settingsListeners = new Set<(settings: AppSettings) => void>();
  const updateListeners = new Set<(info: UpdateInfo) => void>();
  let currentUpdateInfo: UpdateInfo | null = overrides?.updateInfo ?? null;
  const unsubscribes: ReturnType<typeof vi.fn>[] = [];

  const api: PreloadApi = {
    getInitialState: vi.fn(async () => ({
      settings: currentSettings,
      statuses: currentStatuses,
      messages: initialMessages,
      obsStatus: currentObsStatus,
    })),
    updateSettings: vi.fn(async (patch) => {
      currentSettings = sanitizeSettings({
        schemaVersion: currentSettings.schemaVersion,
        platforms: { ...currentSettings.platforms, ...patch.platforms },
        obsOverlay: {
          ...currentSettings.obsOverlay,
          ...patch.obsOverlay,
          chatBadges: {
            ...currentSettings.obsOverlay.chatBadges,
            ...patch.obsOverlay?.chatBadges,
          },
        },
        appearance: {
          ...currentSettings.appearance,
          ...patch.appearance,
          chatBadges: {
            ...currentSettings.appearance.chatBadges,
            ...patch.appearance?.chatBadges,
          },
        },
      });
      if (currentSettings.obsOverlay.enabled) {
        const port = currentSettings.obsOverlay.port;
        currentObsStatus = {
          running: true,
          port,
          url: `http://127.0.0.1:${port}/overlay`,
        };
      } else {
        currentObsStatus = { running: false, port: null, url: null };
      }
      return { settings: currentSettings, obsStatus: currentObsStatus };
    }),
    updatePlatforms: vi.fn(async (platforms: PlatformConfig) => {
      currentSettings = sanitizeSettings({
        ...currentSettings,
        platforms,
      });
      return currentSettings;
    }),
    copyToClipboard: vi.fn(async () => {}),
    onChatMessage: vi.fn((cb) => {
      messageListeners.add(cb);
      const unsub = vi.fn(() => {
        messageListeners.delete(cb);
      });
      unsubscribes.push(unsub);
      return unsub;
    }),
    onChatDelete: vi.fn((cb) => {
      deleteListeners.add(cb);
      const unsub = vi.fn(() => {
        deleteListeners.delete(cb);
      });
      unsubscribes.push(unsub);
      return unsub;
    }),
    onPlatformStatus: vi.fn((cb) => {
      statusListeners.add(cb);
      const unsub = vi.fn(() => {
        statusListeners.delete(cb);
      });
      unsubscribes.push(unsub);
      return unsub;
    }),
    onObsStatus: vi.fn((cb) => {
      obsListeners.add(cb);
      const unsub = vi.fn(() => {
        obsListeners.delete(cb);
      });
      unsubscribes.push(unsub);
      return unsub;
    }),
    onSettingsChanged: vi.fn((cb) => {
      settingsListeners.add(cb);
      const unsub = vi.fn(() => {
        settingsListeners.delete(cb);
      });
      unsubscribes.push(unsub);
      return unsub;
    }),
    getUpdateInfo: vi.fn(async () => currentUpdateInfo),
    onUpdateAvailable: vi.fn((cb) => {
      updateListeners.add(cb);
      const unsub = vi.fn(() => {
        updateListeners.delete(cb);
      });
      unsubscribes.push(unsub);
      return unsub;
    }),
    openReleasePage: vi.fn(async () => {}),
  };

  window.multichat = api;

  return {
    api,
    emitMessage: (msg) => {
      for (const cb of messageListeners) cb(msg);
    },
    emitDelete: (ev) => {
      for (const cb of deleteListeners) cb(ev);
    },
    emitStatus: (status) => {
      for (const cb of statusListeners) cb(status);
    },
    emitObsStatus: (obsStatus) => {
      currentObsStatus = obsStatus;
      for (const cb of obsListeners) cb(obsStatus);
    },
    emitSettingsChanged: (settings) => {
      currentSettings = settings;
      for (const cb of settingsListeners) cb(settings);
    },
    emitUpdateAvailable: (info) => {
      currentUpdateInfo = info;
      for (const cb of updateListeners) cb(info);
    },
    unsubscribes,
  };
}

afterEach(() => {
  cleanup();
  document.documentElement.style.removeProperty('--app-font-size');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('multichat renderer UI', () => {
  it('requires at least one platform on SetupScreen and submits updatePlatforms', async () => {
    const mock = createMockMultichat();
    render(<App />);

    const submitBtn = await screen.findByRole('button', { name: /start multichat/i });
    expect(submitBtn).toBeDisabled();

    const twitchInput = screen.getByLabelText(/twitch/i);
    fireEvent.change(twitchInput, { target: { value: '   ' } });
    expect(submitBtn).toBeDisabled();

    fireEvent.change(twitchInput, { target: { value: 'Shroud' } });
    expect(submitBtn).toBeEnabled();

    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(mock.api.updatePlatforms).toHaveBeenCalledWith({
        twitch: 'shroud',
        youtube: '',
        x: '',
      });
    });

    expect(await screen.findByRole('button', { name: /twitch shroud/i })).toBeInTheDocument();
  });

  it('renders Twitch, YouTube, and X messages with emotes, zero-width stacking, Super Chat, deletions, and platform filter toggles', async () => {
    const platforms: PlatformConfig = {
      twitch: 'shroud',
      youtube: '@lofi_girl',
      x: 'streamerx',
    };
    const mock = createMockMultichat({
      settings: {
        ...DEFAULT_SETTINGS,
        platforms,
      },
      statuses: {
        twitch: { platform: 'twitch', state: 'connected', target: 'shroud' },
        youtube: { platform: 'youtube', state: 'connected', target: '@lofi_girl' },
        x: { platform: 'x', state: 'connected', target: 'streamerx' },
      },
    });

    const { unmount } = render(<App />);
    await screen.findByRole('button', { name: /twitch shroud/i });

    const twitchMsg: ChatMessage = {
      id: 'tw-1',
      platform: 'twitch',
      authorName: 'alice',
      authorDisplayName: 'Alice',
      authorColor: '#9146ff',
      badges: [{ id: 'mod', label: 'Mod' }],
      rawText: 'hello KEKW cvHazmat KEKW2 Pog',
      timestamp: new Date(2026, 0, 1, 14, 5).getTime(),
      segments: [
        { type: 'text', text: 'hello ' },
        {
          type: 'emote',
          emote: {
            id: '7tv-1',
            name: 'KEKW',
            url: 'https://cdn.example.test/7tv/kekw.webp',
            provider: '7tv',
          },
        },
        { type: 'text', text: ' ' },
        {
          type: 'emote',
          emote: {
            id: '7tv-zw',
            name: 'cvHazmat',
            url: 'https://cdn.example.test/7tv/cvhazmat.webp',
            provider: '7tv',
            zeroWidth: true,
          },
        },
        { type: 'text', text: ' ' },
        {
          type: 'emote',
          emote: {
            id: 'bttv-1',
            name: 'CatJAM',
            url: 'https://cdn.example.test/bttv/catjam.gif',
            provider: 'bttv',
          },
        },
        { type: 'text', text: ' ' },
        {
          type: 'emote',
          emote: {
            id: 'ffz-1',
            name: 'PogU',
            url: 'https://cdn.example.test/ffz/pogu.png',
            provider: 'ffz',
          },
        },
      ],
    };

    const youtubeSuperChat: ChatMessage = {
      id: 'yt-1',
      platform: 'youtube',
      authorName: 'bob',
      authorDisplayName: 'Bob',
      badges: [{ id: 'owner', label: 'Owner' }],
      rawText: 'Great stream!',
      timestamp: new Date(2026, 0, 1, 14, 6).getTime(),
      segments: [{ type: 'text', text: 'Great stream!' }],
      highlight: { kind: 'superchat', amount: '$10.00', color: '#f59e0b' },
    };

    const xMsg: ChatMessage = {
      id: 'x-1',
      platform: 'x',
      authorName: 'carol',
      authorDisplayName: 'Carol',
      badges: [],
      rawText: 'Live from X!',
      timestamp: new Date(2026, 0, 1, 14, 7).getTime(),
      segments: [{ type: 'text', text: 'Live from X!' }],
    };

    act(() => {
      mock.emitMessage(twitchMsg);
      mock.emitMessage(youtubeSuperChat);
      mock.emitMessage(xMsg);
    });

    // Verify all 3 messages rendered
    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();
    expect(screen.getByText('Carol')).toBeInTheDocument();
    expect(screen.getByText('Mod')).toBeInTheDocument();
    expect(screen.getByText('14:05')).toBeInTheDocument();

    // Verify 7TV, BTTV, FFZ emotes and zero-width stacking
    const kekwImg = screen.getByAltText('KEKW');
    const zwImg = screen.getByAltText('cvHazmat');
    expect(kekwImg).toHaveClass('emote-base');
    expect(zwImg).toHaveClass('emote-zw');
    expect(kekwImg.parentElement).toHaveClass('emote-stack');
    expect(zwImg.parentElement).toBe(kekwImg.parentElement);
    expect(screen.getByAltText('CatJAM')).toHaveAttribute(
      'src',
      'https://cdn.example.test/bttv/catjam.gif',
    );
    expect(screen.getByAltText('PogU')).toHaveAttribute(
      'src',
      'https://cdn.example.test/ffz/pogu.png',
    );

    // Verify Super Chat highlight
    expect(screen.getByText('$10.00')).toBeInTheDocument();
    const superChatRow = screen.getByText('Great stream!').closest('.chat-row');
    expect(superChatRow).toHaveClass('chat-row--superchat');

    // Toggle YouTube filter pill OFF -> hides YouTube messages
    const ytPill = screen.getByRole('button', { name: /youtube @lofi_girl/i });
    expect(ytPill).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(ytPill);
    expect(ytPill).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByText('Great stream!')).not.toBeInTheDocument();
    expect(screen.getByText('Live from X!')).toBeInTheDocument();

    // Toggle YouTube back ON
    fireEvent.click(ytPill);
    expect(screen.getByText('Great stream!')).toBeInTheDocument();

    // Delete Twitch message by id
    act(() => {
      mock.emitDelete({ platform: 'twitch', messageId: 'tw-1' });
    });
    expect(screen.queryByText('Alice')).not.toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();

    // Delete X message by authorName
    act(() => {
      mock.emitDelete({ platform: 'x', authorName: 'carol' });
    });
    expect(screen.queryByText('Live from X!')).not.toBeInTheDocument();

    // Unmount cleans up all 6 subscriptions
    unmount();
    expect(mock.unsubscribes).toHaveLength(6);
    for (const unsub of mock.unsubscribes) {
      expect(unsub).toHaveBeenCalledTimes(1);
    }
  });

  it('allows adding X and removing YouTube later via Settings Channels tab', async () => {
    const mock = createMockMultichat({
      settings: {
        ...DEFAULT_SETTINGS,
        platforms: {
          twitch: 'shroud',
          youtube: '@lofi_girl',
          x: '',
        },
      },
      statuses: {
        twitch: { platform: 'twitch', state: 'connected', target: 'shroud' },
        youtube: { platform: 'youtube', state: 'connected', target: '@lofi_girl' },
        x: { platform: 'x', state: 'idle', target: '' },
      },
    });

    render(<App />);
    await screen.findByRole('button', { name: /twitch shroud/i });
    expect(screen.getByRole('button', { name: /youtube @lofi_girl/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^channels$/i }));

    const dialog = screen.getByRole('dialog', { name: /settings/i });
    const ytInput = within(dialog).getByLabelText(/^youtube$/i);
    const xInput = within(dialog).getByLabelText(/^x$/i);
    fireEvent.change(ytInput, { target: { value: '' } });
    fireEvent.change(xInput, { target: { value: '@streamerx' } });

    fireEvent.click(within(dialog).getByRole('button', { name: /save channels/i }));

    await waitFor(() => {
      expect(mock.api.updatePlatforms).toHaveBeenCalledWith({
        twitch: 'shroud',
        youtube: '',
        x: 'streamerx',
      });
    });

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /youtube/i })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /x streamerx/i })).toBeInTheDocument();
    });
  });

  it('enables OBS Browser Source, displays copyable URL, and copies via copyToClipboard', async () => {
    const mock = createMockMultichat({
      settings: {
        ...DEFAULT_SETTINGS,
        platforms: { twitch: 'shroud', youtube: '', x: '' },
      },
    });

    render(<App />);
    await screen.findByRole('button', { name: /twitch shroud/i });

    fireEvent.click(screen.getByRole('button', { name: /^settings$/i }));
    fireEvent.click(screen.getByRole('tab', { name: /obs browser source/i }));

    const obsToggle = screen.getByLabelText(/enable obs browser source/i);
    expect(obsToggle).not.toBeChecked();

    fireEvent.click(obsToggle);

    const urlInput = await screen.findByLabelText(/obs browser source url/i);
    expect(urlInput).toHaveValue('http://127.0.0.1:47821/overlay');
    expect(mock.api.updateSettings).toHaveBeenCalledWith({
      obsOverlay: { enabled: true },
    });

    const copyBtn = screen.getByRole('button', { name: /^copy$/i });
    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(mock.api.copyToClipboard).toHaveBeenCalledWith('http://127.0.0.1:47821/overlay');
    });
    expect(await screen.findByRole('button', { name: /copied!/i })).toBeInTheDocument();
  });

  it('clears all channels from Settings and returns cleanly to the setup screen', async () => {
    const mock = createMockMultichat({
      settings: {
        ...DEFAULT_SETTINGS,
        platforms: { twitch: 'shroud', youtube: '@NASA', x: 'streamerx' },
      },
      statuses: {
        twitch: { platform: 'twitch', state: 'connected', target: 'shroud' },
        youtube: { platform: 'youtube', state: 'connected', target: '@NASA' },
        x: { platform: 'x', state: 'connected', target: 'streamerx' },
      },
    });

    render(<App />);
    await screen.findByRole('button', { name: /twitch shroud/i });

    fireEvent.click(screen.getByRole('button', { name: /^channels$/i }));
    const clearBtn = screen.getByRole('button', { name: /clear all channels/i });
    fireEvent.click(clearBtn);

    await waitFor(() => {
      expect(mock.api.updatePlatforms).toHaveBeenCalledWith({
        twitch: '',
        youtube: '',
        x: '',
      });
    });

    expect(await screen.findByRole('button', { name: /start multichat/i })).toBeDisabled();
  });

  it('pauses auto-scroll when scrolled up and honors maxBufferMessages bound', async () => {
    const mock = createMockMultichat({
      settings: {
        ...DEFAULT_SETTINGS,
        platforms: { twitch: 'shroud', youtube: '', x: '' },
        appearance: {
          ...DEFAULT_SETTINGS.appearance,
          maxBufferMessages: 50,
        },
      },
    });

    render(<App />);
    await screen.findByRole('button', { name: /twitch shroud/i });

    act(() => {
      for (let i = 1; i <= 55; i += 1) {
        mock.emitMessage({
          id: `msg-${i}`,
          platform: 'twitch',
          authorName: `user${i}`,
          authorDisplayName: `User${i}`,
          badges: [],
          rawText: `Message #${i}`,
          timestamp: Date.now(),
          segments: [{ type: 'text', text: `Message #${i}` }],
        });
      }
    });

    expect(screen.queryByText('Message #1')).not.toBeInTheDocument();
    expect(screen.queryByText('Message #5')).not.toBeInTheDocument();
    expect(screen.getByText('Message #6')).toBeInTheDocument();
    expect(screen.getByText('Message #55')).toBeInTheDocument();

    const logEl = screen.getByRole('log');
    Object.defineProperty(logEl, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(logEl, 'clientHeight', { value: 300, configurable: true });
    Object.defineProperty(logEl, 'scrollTop', { value: 100, writable: true, configurable: true });

    fireEvent.scroll(logEl);

    const resumeBtn = screen.getByRole('button', { name: /scroll paused — jump to bottom/i });
    expect(resumeBtn).toBeInTheDocument();

    fireEvent.click(resumeBtn);
    expect(
      screen.queryByRole('button', { name: /scroll paused — jump to bottom/i }),
    ).not.toBeInTheDocument();
    expect(logEl.scrollTop).toBe(1000);
  });

  it('renders resolved Twitch badge images, YouTube/X SVG role icons, and fallback pills', async () => {
    const mock = createMockMultichat({
      settings: {
        ...DEFAULT_SETTINGS,
        platforms: { twitch: 'shroud', youtube: '@lofi_girl', x: 'streamerx' },
      },
      statuses: {
        twitch: { platform: 'twitch', state: 'connected', target: 'shroud' },
        youtube: { platform: 'youtube', state: 'connected', target: '@lofi_girl' },
        x: { platform: 'x', state: 'connected', target: 'streamerx' },
      },
    });

    render(<App />);
    await screen.findByRole('button', { name: /twitch shroud/i });

    act(() => {
      mock.emitMessage({
        id: 'tw-badges-1',
        platform: 'twitch',
        authorName: 'astronaut',
        authorDisplayName: 'Astronaut',
        badges: [
          {
            id: 'nasa-artemis-ii',
            version: '1',
            label: 'NASA Artemis II',
            iconUrl: 'https://static-cdn.jtvnw.net/badges/v1/artemis/2',
          },
          {
            id: 'subscriber',
            version: '2036',
            label: '3-Year Subscriber',
            iconUrl: 'https://static-cdn.jtvnw.net/badges/v1/sub-3yr/2',
          },
          {
            id: 'custom-unmapped',
            label: 'VIP-X',
          },
        ],
        rawText: 'liftoff!',
        timestamp: Date.now(),
        segments: [{ type: 'text', text: 'liftoff!' }],
      });

      mock.emitMessage({
        id: 'yt-badges-1',
        platform: 'youtube',
        authorName: 'ytcreator',
        authorDisplayName: 'YTCreator',
        badges: [
          { id: 'owner', label: 'Owner' },
          { id: 'moderator', label: 'Moderator' },
          { id: 'member', label: 'Member' },
          { id: 'verified', label: 'Verified' },
        ],
        rawText: 'hello youtube',
        timestamp: Date.now(),
        segments: [{ type: 'text', text: 'hello youtube' }],
      });

      mock.emitMessage({
        id: 'x-badges-1',
        platform: 'x',
        authorName: 'xmod',
        authorDisplayName: 'XMod',
        badges: [
          { id: 'x-verified', label: 'X Verified' },
          { id: 'x-moderator', label: 'X Moderator' },
        ],
        rawText: 'hello x',
        timestamp: Date.now(),
        segments: [{ type: 'text', text: 'hello x' }],
      });
    });

    const artemisImg = screen.getByAltText('NASA Artemis II');
    expect(artemisImg).toHaveClass('chat-badge-img');
    expect(artemisImg).toHaveAttribute(
      'src',
      'https://static-cdn.jtvnw.net/badges/v1/artemis/2',
    );
    expect(artemisImg).toHaveAttribute('title', 'NASA Artemis II');

    const subImg = screen.getByAltText('3-Year Subscriber');
    expect(subImg).toHaveClass('chat-badge-img');
    expect(subImg).toHaveAttribute(
      'src',
      'https://static-cdn.jtvnw.net/badges/v1/sub-3yr/2',
    );

    // Fallback pill for unknown badge without iconUrl or built-in role icon
    expect(screen.getByText('VIP-X')).toHaveClass('chat-badge');

    // Built-in SVG role icons for YouTube & X
    for (const [label, badgeId] of [
      ['Owner', 'owner'],
      ['Moderator', 'moderator'],
      ['Member', 'member'],
      ['Verified', 'verified'],
      ['X Verified', 'x-verified'],
      ['X Moderator', 'x-moderator'],
    ] as const) {
      const icon = screen.getByRole('img', { name: label });
      expect(icon.tagName.toLowerCase()).toBe('svg');
      expect(icon).toHaveClass('chat-badge-svg');
      expect(icon).toHaveAttribute('data-badge-id', badgeId);
    }
  });

  it('toggles desktop chat badges via master Show Chat Badges and independent per-platform checkboxes', async () => {
    const mock = createMockMultichat({
      settings: {
        ...DEFAULT_SETTINGS,
        platforms: { twitch: 'shroud', youtube: '@lofi_girl', x: 'streamerx' },
      },
      messages: [
        {
          id: 'tw-1',
          platform: 'twitch',
          authorName: 'alice',
          authorDisplayName: 'Alice',
          badges: [
            {
              id: 'nasa-artemis-ii',
              version: '1',
              label: 'NASA Artemis II',
              iconUrl: 'https://static-cdn.jtvnw.net/badges/v1/artemis/2',
            },
          ],
          rawText: 'hi twitch',
          timestamp: Date.now(),
          segments: [{ type: 'text', text: 'hi twitch' }],
        },
        {
          id: 'yt-1',
          platform: 'youtube',
          authorName: 'bob',
          authorDisplayName: 'Bob',
          badges: [{ id: 'owner', label: 'YT Owner' }],
          rawText: 'hi youtube',
          timestamp: Date.now(),
          segments: [{ type: 'text', text: 'hi youtube' }],
        },
        {
          id: 'x-1',
          platform: 'x',
          authorName: 'carol',
          authorDisplayName: 'Carol',
          badges: [{ id: 'x-verified', label: 'X Verified' }],
          rawText: 'hi x',
          timestamp: Date.now(),
          segments: [{ type: 'text', text: 'hi x' }],
        },
      ],
    });

    render(<App />);
    await screen.findByRole('button', { name: /twitch shroud/i });

    // All three platform badges initially visible
    expect(screen.getByAltText('NASA Artemis II')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'YT Owner' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'X Verified' })).toBeInTheDocument();

    // Open Settings -> Appearance tab
    fireEvent.click(screen.getByRole('button', { name: /^settings$/i }));
    const dialog = screen.getByRole('dialog', { name: /settings/i });

    const masterToggle = within(dialog).getByLabelText(/^show chat badges$/i);
    const twitchToggle = within(dialog).getByLabelText(/^twitch badges$/i);
    const youtubeToggle = within(dialog).getByLabelText(/^youtube badges$/i);
    const xToggle = within(dialog).getByLabelText(/^x badges$/i);

    expect(masterToggle).toBeChecked();
    expect(twitchToggle).toBeChecked();
    expect(youtubeToggle).toBeChecked();
    expect(xToggle).toBeChecked();

    // Disable Twitch badges only
    fireEvent.click(twitchToggle);
    await waitFor(() => {
      expect(mock.api.updateSettings).toHaveBeenCalledWith({
        appearance: { chatBadges: { twitch: false } },
      });
    });
    expect(screen.queryByAltText('NASA Artemis II')).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'YT Owner' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'X Verified' })).toBeInTheDocument();

    // Disable YouTube badges only (Twitch stays off, X stays on)
    fireEvent.click(youtubeToggle);
    await waitFor(() => {
      expect(mock.api.updateSettings).toHaveBeenCalledWith({
        appearance: { chatBadges: { youtube: false } },
      });
    });
    expect(screen.queryByAltText('NASA Artemis II')).not.toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'YT Owner' })).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'X Verified' })).toBeInTheDocument();

    // Disable X badges -> all gone
    fireEvent.click(xToggle);
    await waitFor(() => {
      expect(mock.api.updateSettings).toHaveBeenCalledWith({
        appearance: { chatBadges: { x: false } },
      });
    });
    expect(screen.queryByRole('img', { name: 'X Verified' })).not.toBeInTheDocument();

    // Re-enable Twitch badges -> only Twitch shows
    fireEvent.click(twitchToggle);
    await waitFor(() => {
      expect(screen.getByAltText('NASA Artemis II')).toBeInTheDocument();
    });
    expect(screen.queryByRole('img', { name: 'YT Owner' })).not.toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'X Verified' })).not.toBeInTheDocument();

    // Master toggle OFF hides remaining badges and disables per-platform checkboxes
    fireEvent.click(masterToggle);
    await waitFor(() => {
      expect(mock.api.updateSettings).toHaveBeenCalledWith({
        appearance: { showChatBadges: false },
      });
      expect(screen.queryByAltText('NASA Artemis II')).not.toBeInTheDocument();
      expect(twitchToggle).toBeDisabled();
      expect(youtubeToggle).toBeDisabled();
      expect(xToggle).toBeDisabled();
    });

    // Master toggle back ON restores Twitch badges
    fireEvent.click(masterToggle);
    await waitFor(() => {
      expect(screen.getByAltText('NASA Artemis II')).toBeInTheDocument();
    });
    expect(twitchToggle).toBeEnabled();
  });

  it('dispatches OBS overlay chat badge master and per-platform toggles and supports uncapped OBS font size', async () => {
    const mock = createMockMultichat({
      settings: {
        ...DEFAULT_SETTINGS,
        platforms: { twitch: 'shroud', youtube: '', x: '' },
      },
    });

    render(<App />);
    await screen.findByRole('button', { name: /twitch shroud/i });

    fireEvent.click(screen.getByRole('button', { name: /^settings$/i }));
    fireEvent.click(screen.getByRole('tab', { name: /obs browser source/i }));

    const dialog = screen.getByRole('dialog', { name: /settings/i });
    const obsFontInput = within(dialog).getByLabelText(/font size \(px\)/i);
    expect(obsFontInput).toHaveAttribute('min', '8');
    expect(obsFontInput).not.toHaveAttribute('max');

    const masterToggle = within(dialog).getByLabelText(/^show chat badges$/i);
    const twitchToggle = within(dialog).getByLabelText(/^twitch badges$/i);
    const youtubeToggle = within(dialog).getByLabelText(/^youtube badges$/i);
    const xToggle = within(dialog).getByLabelText(/^x badges$/i);

    expect(masterToggle).toBeChecked();
    expect(twitchToggle).toBeChecked();
    expect(youtubeToggle).toBeChecked();
    expect(xToggle).toBeChecked();

    fireEvent.click(twitchToggle);
    await waitFor(() => {
      expect(mock.api.updateSettings).toHaveBeenCalledWith({
        obsOverlay: { chatBadges: { twitch: false } },
      });
    });

    fireEvent.click(youtubeToggle);
    await waitFor(() => {
      expect(mock.api.updateSettings).toHaveBeenCalledWith({
        obsOverlay: { chatBadges: { youtube: false } },
      });
    });

    fireEvent.click(xToggle);
    await waitFor(() => {
      expect(mock.api.updateSettings).toHaveBeenCalledWith({
        obsOverlay: { chatBadges: { x: false } },
      });
    });

    fireEvent.click(masterToggle);
    await waitFor(() => {
      expect(mock.api.updateSettings).toHaveBeenCalledWith({
        obsOverlay: { showChatBadges: false },
      });
      expect(twitchToggle).toBeDisabled();
      expect(youtubeToggle).toBeDisabled();
      expect(xToggle).toBeDisabled();
    });
  });

  it('allows uncapped desktop chat font size and applies it to the chat feed', async () => {
    const mock = createMockMultichat({
      settings: {
        ...DEFAULT_SETTINGS,
        platforms: { twitch: 'shroud', youtube: '', x: '' },
      },
    });

    render(<App />);
    await screen.findByRole('button', { name: /twitch shroud/i });

    const logEl = screen.getByRole('log');
    expect(logEl.style.getPropertyValue('--chat-font-size')).toBe('14px');
    expect(document.documentElement.style.getPropertyValue('--app-font-size')).toBe('14px');

    fireEvent.click(screen.getByRole('button', { name: /^settings$/i }));
    const dialog = screen.getByRole('dialog', { name: /settings/i });

    const fontInput = within(dialog).getByLabelText(/font size \(px\)/i);
    expect(fontInput).toHaveAttribute('min', '8');
    expect(fontInput).not.toHaveAttribute('max');
    expect(fontInput).toHaveValue(14);

    fireEvent.change(fontInput, { target: { value: '72' } });
    fireEvent.blur(fontInput);

    await waitFor(() => {
      expect(mock.api.updateSettings).toHaveBeenCalledWith({
        appearance: { fontSize: 72 },
      });
      expect(logEl.style.getPropertyValue('--chat-font-size')).toBe('72px');
      expect(document.documentElement.style.getPropertyValue('--app-font-size')).toBe('72px');
    });
  });

  it('shows the update banner below the top bar, opens the release page, and dismisses it for the current session', async () => {
    const mock = createMockMultichat({
      settings: {
        ...DEFAULT_SETTINGS,
        platforms: { twitch: 'shroud', youtube: '', x: '' },
      },
    });

    render(<App />);
    await screen.findByRole('button', { name: /twitch shroud/i });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    act(() => {
      mock.emitUpdateAvailable({
        currentVersion: '0.1.0',
        latestVersion: '0.2.0',
        releaseUrl: 'https://github.com/colinlevine/multichat/releases/tag/v0.2.0',
      });
    });

    const banner = await screen.findByRole('status');
    expect(banner).toHaveTextContent(/update available:\s*v0\.2\.0/i);
    expect(banner).toHaveTextContent(/current v0\.1\.0/i);

    const header = screen.getByRole('banner');
    const feed = screen.getByRole('log');
    expect(header.compareDocumentPosition(banner) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(banner.compareDocumentPosition(feed) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(within(banner).getByRole('button', { name: /download/i }));
    expect(mock.api.openReleasePage).toHaveBeenCalledTimes(1);

    fireEvent.click(within(banner).getByRole('button', { name: /dismiss update notification/i }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(mock.api.updateSettings).not.toHaveBeenCalled();

    // Subsequent update events in the same session stay dismissed
    act(() => {
      mock.emitUpdateAvailable({
        currentVersion: '0.1.0',
        latestVersion: '0.2.1',
        releaseUrl: 'https://github.com/colinlevine/multichat/releases/tag/v0.2.1',
      });
    });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows an already-available update on the setup screen and allows dismissing it', async () => {
    createMockMultichat({
      updateInfo: {
        currentVersion: '0.1.0',
        latestVersion: '0.2.0',
        releaseUrl: 'https://github.com/colinlevine/multichat/releases/tag/v0.2.0',
      },
    });

    render(<App />);
    await screen.findByRole('button', { name: /start multichat/i });

    const banner = await screen.findByRole('status');
    expect(banner).toHaveTextContent(/v0\.2\.0/i);

    fireEvent.click(within(banner).getByRole('button', { name: /dismiss update notification/i }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('preserves alternating row shading on existing messages when the buffer trims old messages', async () => {
    const initialMessages: ChatMessage[] = Array.from({ length: 50 }, (_, i) => ({
      id: `msg-${i}`,
      platform: 'twitch',
      authorName: 'alice',
      authorDisplayName: 'Alice',
      badges: [],
      rawText: `line ${i}`,
      timestamp: 1_700_000_000_000 + i * 1000,
      segments: [{ type: 'text', text: `line ${i}` }],
    }));

    const mock = createMockMultichat({
      settings: {
        ...DEFAULT_SETTINGS,
        platforms: { twitch: 'shroud', youtube: '', x: '' },
        appearance: {
          ...DEFAULT_SETTINGS.appearance,
          maxBufferMessages: 50,
        },
      },
      messages: initialMessages,
    });

    const { container } = render(<App />);
    await screen.findByText('line 49');

    const rowBefore1 = container.querySelector('[data-message-id="msg-1"]');
    const rowBefore2 = container.querySelector('[data-message-id="msg-2"]');
    expect(rowBefore1).toHaveClass('chat-row--alt');
    expect(rowBefore2).not.toHaveClass('chat-row--alt');

    act(() => {
      mock.emitMessage({
        id: 'msg-50',
        platform: 'twitch',
        authorName: 'alice',
        authorDisplayName: 'Alice',
        badges: [],
        rawText: 'line 50',
        timestamp: 1_700_000_050_000,
        segments: [{ type: 'text', text: 'line 50' }],
      });
    });

    await screen.findByText('line 50');
    expect(container.querySelector('[data-message-id="msg-0"]')).toBeNull();
    expect(container.querySelector('[data-message-id="msg-1"]')).toHaveClass('chat-row--alt');
    expect(container.querySelector('[data-message-id="msg-2"]')).not.toHaveClass('chat-row--alt');
    expect(container.querySelector('[data-message-id="msg-50"]')).not.toHaveClass('chat-row--alt');
  });

  it('renders animated emotes and badge images with decoding="async" and intrinsic emote dimensions', async () => {
    createMockMultichat({
      settings: {
        ...DEFAULT_SETTINGS,
        platforms: { twitch: 'shroud', youtube: '', x: '' },
        appearance: {
          ...DEFAULT_SETTINGS.appearance,
          animateEmotes: true,
        },
      },
      messages: [
        {
          id: 'anim-1',
          platform: 'twitch',
          authorName: 'alice',
          authorDisplayName: 'Alice',
          badges: [
            {
              id: 'subscriber',
              version: '12',
              label: '1-Year Subscriber',
              iconUrl: 'https://static-cdn.jtvnw.net/badges/v1/sub-1yr/2',
            },
          ],
          rawText: 'PogChamp KEKW cvHazmat',
          timestamp: Date.now(),
          segments: [
            {
              type: 'emote',
              emote: {
                id: 'tw-emote-1',
                name: 'PogChamp',
                url: 'https://static-cdn.jtvnw.net/emoticons/v2/emotesv2_abc123/default/dark/2.0',
                provider: 'twitch',
                width: 56,
                height: 56,
              },
            },
            { type: 'text', text: ' ' },
            {
              type: 'emote',
              emote: {
                id: '7tv-base',
                name: 'KEKW',
                url: 'https://cdn.example.test/7tv/kekw-anim.webp',
                provider: '7tv',
                width: 64,
                height: 48,
              },
            },
            {
              type: 'emote',
              emote: {
                id: '7tv-zw',
                name: 'cvHazmat',
                url: 'https://cdn.example.test/7tv/hazmat-anim.webp',
                provider: '7tv',
                zeroWidth: true,
                width: 56,
                height: 56,
              },
            },
          ],
        },
      ],
    });

    render(<App />);
    await screen.findByText('Alice');

    const badgeImg = screen.getByAltText('1-Year Subscriber');
    expect(badgeImg.tagName.toLowerCase()).toBe('img');
    expect(badgeImg).toHaveAttribute('decoding', 'async');

    const pogImg = screen.getByAltText('PogChamp');
    expect(pogImg.tagName.toLowerCase()).toBe('img');
    expect(pogImg).toHaveAttribute(
      'src',
      'https://static-cdn.jtvnw.net/emoticons/v2/emotesv2_abc123/default/dark/2.0',
    );
    expect(pogImg).toHaveAttribute('decoding', 'async');
    expect(pogImg).toHaveAttribute('width', '56');
    expect(pogImg).toHaveAttribute('height', '56');
    expect(pogImg).not.toHaveAttribute('data-static-emote');

    const kekwImg = screen.getByAltText('KEKW');
    expect(kekwImg.tagName.toLowerCase()).toBe('img');
    expect(kekwImg).toHaveAttribute('decoding', 'async');
    expect(kekwImg).toHaveAttribute('width', '64');
    expect(kekwImg).toHaveAttribute('height', '48');

    const zwImg = screen.getByAltText('cvHazmat');
    expect(zwImg.tagName.toLowerCase()).toBe('img');
    expect(zwImg).toHaveAttribute('decoding', 'async');
    expect(zwImg).toHaveAttribute('width', '56');
    expect(zwImg).toHaveAttribute('height', '56');
  });

  it('renders static emotes by rewriting Twitch /default/ URLs to /static/ and drawing 7TV/BTTV emotes on canvas', async () => {
    createMockMultichat({
      settings: {
        ...DEFAULT_SETTINGS,
        platforms: { twitch: 'shroud', youtube: '', x: '' },
        appearance: {
          ...DEFAULT_SETTINGS.appearance,
          animateEmotes: false,
        },
      },
      messages: [
        {
          id: 'static-1',
          platform: 'twitch',
          authorName: 'alice',
          authorDisplayName: 'Alice',
          badges: [],
          rawText: 'PogChamp KEKW cvHazmat CatJAM',
          timestamp: Date.now(),
          segments: [
            {
              type: 'emote',
              emote: {
                id: 'tw-emote-2',
                name: 'PogChamp',
                url: 'https://static-cdn.jtvnw.net/emoticons/v2/emotesv2_xyz789/default/dark/2.0',
                provider: 'twitch',
                width: 56,
                height: 56,
              },
            },
            { type: 'text', text: ' ' },
            {
              type: 'emote',
              emote: {
                id: '7tv-base-2',
                name: 'KEKW',
                url: 'https://cdn.example.test/7tv/kekw-static.webp',
                provider: '7tv',
                width: 64,
                height: 48,
              },
            },
            { type: 'text', text: ' ' },
            {
              type: 'emote',
              emote: {
                id: '7tv-zw-2',
                name: 'cvHazmat',
                url: 'https://cdn.example.test/7tv/hazmat-static.webp',
                provider: '7tv',
                zeroWidth: true,
                width: 56,
                height: 56,
              },
            },
            { type: 'text', text: ' ' },
            {
              type: 'emote',
              emote: {
                id: 'bttv-static-1',
                name: 'CatJAM',
                url: 'https://cdn.example.test/bttv/catjam-static.gif',
                provider: 'bttv',
                width: 56,
                height: 56,
              },
            },
          ],
        },
      ],
    });

    render(<App />);
    await screen.findByText('Alice');

    // Twitch /default/ URL is rewritten to /static/ <img>
    const twitchImg = screen.getByAltText('PogChamp');
    expect(twitchImg.tagName.toLowerCase()).toBe('img');
    expect(twitchImg).toHaveAttribute(
      'src',
      'https://static-cdn.jtvnw.net/emoticons/v2/emotesv2_xyz789/static/dark/2.0',
    );
    expect(twitchImg).toHaveAttribute('decoding', 'async');
    expect(twitchImg).toHaveAttribute('data-static-emote', 'true');
    expect(twitchImg).toHaveAttribute('width', '56');
    expect(twitchImg).toHaveAttribute('height', '56');

    // 7TV base emote and zero-width overlay render as static <canvas role="img">
    const kekwCanvas = screen.getByRole('img', { name: 'KEKW' });
    expect(kekwCanvas.tagName.toLowerCase()).toBe('canvas');
    expect(kekwCanvas).toHaveClass('emote-img', 'emote-base');
    expect(kekwCanvas).toHaveAttribute('data-static-emote', 'true');
    expect(kekwCanvas).toHaveAttribute('data-emote-src', 'https://cdn.example.test/7tv/kekw-static.webp');
    expect(kekwCanvas).toHaveAttribute('width', '64');
    expect(kekwCanvas).toHaveAttribute('height', '48');

    const zwCanvas = screen.getByRole('img', { name: 'cvHazmat' });
    expect(zwCanvas.tagName.toLowerCase()).toBe('canvas');
    expect(zwCanvas).toHaveClass('emote-zw');
    expect(zwCanvas).toHaveAttribute('data-static-emote', 'true');
    expect(zwCanvas).toHaveAttribute('data-emote-src', 'https://cdn.example.test/7tv/hazmat-static.webp');
    expect(zwCanvas.parentElement).toHaveClass('emote-stack');
    expect(zwCanvas.parentElement).toBe(kekwCanvas.parentElement);

    // BTTV emote renders as static <canvas role="img">
    const catjamCanvas = screen.getByRole('img', { name: 'CatJAM' });
    expect(catjamCanvas.tagName.toLowerCase()).toBe('canvas');
    expect(catjamCanvas).toHaveClass('emote-img');
    expect(catjamCanvas).toHaveAttribute('data-static-emote', 'true');
    expect(catjamCanvas).toHaveAttribute('data-emote-src', 'https://cdn.example.test/bttv/catjam-static.gif');
  });

  it('uses ResizeObserver to re-pin scroll to bottom when unpaused and skips snapping when paused', async () => {
    let resizeCallback: ResizeObserverCallback | null = null;
    const observeSpy = vi.fn();
    const disconnectSpy = vi.fn();

    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallback = cb;
      }
      observe = observeSpy;
      unobserve = vi.fn();
      disconnect = disconnectSpy;
    }

    vi.stubGlobal('ResizeObserver', MockResizeObserver);

    createMockMultichat({
      settings: {
        ...DEFAULT_SETTINGS,
        platforms: { twitch: 'shroud', youtube: '', x: '' },
      },
      messages: [
        {
          id: 'ro-1',
          platform: 'twitch',
          authorName: 'alice',
          authorDisplayName: 'Alice',
          badges: [],
          rawText: 'hello resize',
          timestamp: Date.now(),
          segments: [{ type: 'text', text: 'hello resize' }],
        },
      ],
    });

    const { container, unmount } = render(<App />);
    await screen.findByText('hello resize');

    const feedList = container.querySelector('.chat-feed-list');
    expect(feedList).not.toBeNull();
    expect(observeSpy).toHaveBeenCalledWith(feedList);
    expect(resizeCallback).not.toBeNull();

    const logEl = screen.getByRole('log');
    let currentScrollHeight = 800;
    Object.defineProperty(logEl, 'scrollHeight', {
      get: () => currentScrollHeight,
      configurable: true,
    });
    Object.defineProperty(logEl, 'clientHeight', { value: 300, configurable: true });
    Object.defineProperty(logEl, 'scrollTop', { value: 450, writable: true, configurable: true });

    // Unpaused resize (e.g. async image load growing content) re-pins to bottom
    act(() => {
      resizeCallback?.([], {} as ResizeObserver);
    });
    expect(logEl.scrollTop).toBe(800);

    // User scrolls up to pause auto-scroll
    logEl.scrollTop = 100;
    fireEvent.scroll(logEl);
    expect(
      screen.getByRole('button', { name: /scroll paused — jump to bottom/i }),
    ).toBeInTheDocument();

    // Subsequent resize while paused must NOT snap scroll back to bottom
    currentScrollHeight = 1200;
    act(() => {
      resizeCallback?.([], {} as ResizeObserver);
    });
    expect(logEl.scrollTop).toBe(100);

    unmount();
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
  });

  it('buffers push events arriving before getInitialState resolves without clobbering status/OBS or duplicating messages', async () => {
    let resolveInitial!: (state: InitialAppState) => void;
    const initialPromise = new Promise<InitialAppState>((resolve) => {
      resolveInitial = resolve;
    });

    const mock = createMockMultichat();
    mock.api.getInitialState = vi.fn(() => initialPromise);

    const makeMsg = (id: string, text: string): ChatMessage => ({
      id,
      platform: 'twitch',
      authorName: 'alice',
      authorDisplayName: 'Alice',
      badges: [],
      rawText: text,
      timestamp: 1_700_000_000_000,
      segments: [{ type: 'text', text }],
    });

    const msgInitialDeleted = makeMsg('m-initial-deleted', 'Initial then deleted');
    const msgShared = makeMsg('m-shared', 'Shared message');
    const msgNew = makeMsg('m-new', 'Buffered new message');
    const msgDeleted = makeMsg('m-deleted', 'Buffered then deleted');

    const { container } = render(<App />);
    expect(screen.getByText(/loading multichat/i)).toBeInTheDocument();

    // Push events arrive while getInitialState() is still in flight
    act(() => {
      mock.emitStatus({ platform: 'twitch', state: 'connected', target: 'shroud' });
      mock.emitObsStatus({
        running: true,
        port: 47821,
        url: 'http://127.0.0.1:47821/overlay',
      });
      mock.emitMessage(msgShared);
      mock.emitMessage(msgNew);
      mock.emitMessage(msgDeleted);
      mock.emitDelete({ platform: 'twitch', messageId: 'm-deleted' });
      mock.emitDelete({ platform: 'twitch', messageId: 'm-initial-deleted' });
    });

    // Stale initial snapshot resolves with older connecting status, stopped OBS, and overlapping messages
    await act(async () => {
      resolveInitial({
        settings: sanitizeSettings({
          ...DEFAULT_SETTINGS,
          platforms: { twitch: 'shroud', youtube: '', x: '' },
          obsOverlay: { ...DEFAULT_SETTINGS.obsOverlay, enabled: true },
        }),
        statuses: {
          twitch: { platform: 'twitch', state: 'connecting', target: 'shroud' },
          youtube: { platform: 'youtube', state: 'idle', target: '' },
          x: { platform: 'x', state: 'idle', target: '' },
        },
        obsStatus: { running: false, url: null, port: null },
        messages: [msgInitialDeleted, msgShared],
      });
      await initialPromise;
    });

    const twitchPill = await screen.findByRole('button', { name: /twitch shroud/i });
    const statusDot = within(twitchPill).getByLabelText('Connected');
    expect(statusDot).toHaveClass('status-dot--connected');

    // Overlapping message appears once; buffered new message is kept; deleted messages stay removed
    expect(container.querySelectorAll('[data-message-id="m-shared"]')).toHaveLength(1);
    expect(screen.getByText('Buffered new message')).toBeInTheDocument();
    expect(screen.queryByText('Buffered then deleted')).not.toBeInTheDocument();
    expect(screen.queryByText('Initial then deleted')).not.toBeInTheDocument();

    // OBS status update from before hydration is preserved
    fireEvent.click(screen.getByRole('button', { name: /^settings$/i }));
    fireEvent.click(screen.getByRole('tab', { name: /obs browser source/i }));
    expect(screen.getByLabelText(/obs browser source url/i)).toHaveValue(
      'http://127.0.0.1:47821/overlay',
    );

    // Post-hydration events continue applying directly and deduplicating by ID
    const msgPost = makeMsg('m-post', 'Post hydration message');
    act(() => {
      mock.emitMessage(msgPost);
      mock.emitMessage(msgPost);
    });
    expect(container.querySelectorAll('[data-message-id="m-post"]')).toHaveLength(1);
  });

  it('replays buffered onSettingsChanged events arriving before getInitialState resolves', async () => {
    let resolveInitial!: (state: InitialAppState) => void;
    const initialPromise = new Promise<InitialAppState>((resolve) => {
      resolveInitial = resolve;
    });

    const mock = createMockMultichat();
    mock.api.getInitialState = vi.fn(() => initialPromise);

    render(<App />);

    const updatedSettings = sanitizeSettings({
      ...DEFAULT_SETTINGS,
      platforms: { twitch: 'shroud', youtube: '@lofi_girl', x: '' },
      appearance: {
        ...DEFAULT_SETTINGS.appearance,
        fontSize: 24,
        maxBufferMessages: 50,
      },
    });
    const makeMsg = (id: string, text: string): ChatMessage => ({
      id,
      platform: 'twitch',
      authorName: 'alice',
      authorDisplayName: 'Alice',
      badges: [],
      rawText: text,
      timestamp: 1_700_000_000_000,
      segments: [{ type: 'text', text }],
    });

    act(() => {
      mock.emitSettingsChanged(updatedSettings);
      for (let i = 1; i <= 52; i += 1) {
        mock.emitMessage(makeMsg(`buf-${i}`, `Buffered #${i}`));
      }
    });

    await act(async () => {
      resolveInitial({
        settings: sanitizeSettings({
          ...DEFAULT_SETTINGS,
          platforms: { twitch: 'shroud', youtube: '', x: '' },
          appearance: {
            ...DEFAULT_SETTINGS.appearance,
            fontSize: 14,
            maxBufferMessages: 100,
          },
        }),
        statuses: {
          twitch: { platform: 'twitch', state: 'connected', target: 'shroud' },
          youtube: { platform: 'youtube', state: 'connecting', target: '@lofi_girl' },
          x: { platform: 'x', state: 'idle', target: '' },
        },
        obsStatus: { running: false, url: null, port: null },
        messages: [],
      });
      await initialPromise;
    });

    expect(await screen.findByRole('button', { name: /youtube @lofi_girl/i })).toBeInTheDocument();
    expect(document.documentElement.style.getPropertyValue('--app-font-size')).toBe('24px');
    expect(screen.queryByText('Buffered #1')).not.toBeInTheDocument();
    expect(screen.queryByText('Buffered #2')).not.toBeInTheDocument();
    expect(screen.getByText('Buffered #3')).toBeInTheDocument();
    expect(screen.getByText('Buffered #52')).toBeInTheDocument();
  });
});
