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
  unsubscribes: ReturnType<typeof vi.fn>[];
}

function createMockMultichat(overrides?: Partial<InitialAppState>): MockMultichatController {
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
        platforms: { ...currentSettings.platforms, ...patch.platforms },
        obsOverlay: { ...currentSettings.obsOverlay, ...patch.obsOverlay },
        appearance: { ...currentSettings.appearance, ...patch.appearance },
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
    openXSignIn: vi.fn(async () => {}),
    signOutX: vi.fn(async () => {}),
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
    unsubscribes,
  };
}

afterEach(() => {
  cleanup();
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

    // Unmount cleans up all 5 subscriptions
    unmount();
    expect(mock.unsubscribes).toHaveLength(5);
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

    const copyBtn = screen.getByRole('button', { name: /copy url/i });
    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(mock.api.copyToClipboard).toHaveBeenCalledWith('http://127.0.0.1:47821/overlay');
    });
    expect(await screen.findByRole('button', { name: /copied!/i })).toBeInTheDocument();
  });

  it('shows Sign in to X button when X status is auth_required and invokes openXSignIn', async () => {
    const mock = createMockMultichat({
      settings: {
        ...DEFAULT_SETTINGS,
        platforms: { twitch: 'shroud', youtube: '', x: 'streamerx' },
      },
      statuses: {
        twitch: { platform: 'twitch', state: 'connected', target: 'shroud' },
        youtube: { platform: 'youtube', state: 'idle', target: '' },
        x: { platform: 'x', state: 'connecting', target: 'streamerx' },
      },
    });

    render(<App />);
    await screen.findByRole('button', { name: /x streamerx/i });
    expect(screen.queryByRole('button', { name: /sign in to x/i })).not.toBeInTheDocument();

    act(() => {
      mock.emitStatus({
        platform: 'x',
        state: 'auth_required',
        target: 'streamerx',
        detail: 'X login required',
      });
    });

    const signInBtn = screen.getByRole('button', { name: /sign in to x/i });
    fireEvent.click(signInBtn);

    expect(mock.api.openXSignIn).toHaveBeenCalledTimes(1);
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
});
