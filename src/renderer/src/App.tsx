import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  ALL_PLATFORMS,
  type AppearanceSettingsPatch,
  type AppSettings,
  type ChatDeleteEvent,
  type ChatMessage,
  type ObsOverlaySettingsPatch,
  type ObsServerStatus,
  type PlatformConfig,
  type PlatformId,
  type PlatformStatus,
  type UpdateInfo,
} from '../../shared/types';
import {
  createIdleStatuses,
  DEFAULT_SETTINGS,
  hasAtLeastOnePlatform,
} from '../../shared/validation';
import { ChatFeed, type FeedMessage } from './components/ChatFeed';
import { SettingsModal, type SettingsTab } from './components/SettingsModal';
import { SetupScreen } from './components/SetupScreen';
import { TopBar } from './components/TopBar';
import { UpdateBanner } from './components/UpdateBanner';

const INITIAL_OBS_STATUS: ObsServerStatus = {
  running: false,
  url: null,
  port: null,
};

function applyChatDelete(messages: FeedMessage[], ev: ChatDeleteEvent): FeedMessage[] {
  return messages.filter(({ message: msg }) => {
    if (msg.platform !== ev.platform) return true;
    if (ev.messageId) {
      return msg.id !== ev.messageId;
    }
    if (ev.authorName) {
      return msg.authorName.toLowerCase() !== ev.authorName.toLowerCase();
    }
    return false;
  });
}

function clampMessages(messages: FeedMessage[], limit: number): FeedMessage[] {
  if (messages.length <= limit) return messages;
  return messages.slice(messages.length - limit);
}

export function App() {
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [statuses, setStatuses] = useState<Record<PlatformId, PlatformStatus>>(() =>
    createIdleStatuses(),
  );
  const [messages, setMessages] = useState<FeedMessage[]>([]);
  const [obsStatus, setObsStatus] = useState<ObsServerStatus>(INITIAL_OBS_STATUS);
  const [visiblePlatforms, setVisiblePlatforms] = useState<Record<PlatformId, boolean>>({
    twitch: true,
    youtube: true,
    x: true,
  });
  const [settingsModal, setSettingsModal] = useState<{ open: boolean; tab: SettingsTab }>({
    open: false,
    tab: 'channels',
  });
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);

  const maxBufferRef = useRef(DEFAULT_SETTINGS.appearance.maxBufferMessages);
  const prevPlatformsRef = useRef<PlatformConfig>(DEFAULT_SETTINGS.platforms);
  const nextMessageSeqRef = useRef(0);

  const tagMessage = useCallback((message: ChatMessage): FeedMessage => {
    const seq = nextMessageSeqRef.current;
    nextMessageSeqRef.current += 1;
    return { message, isAlt: seq % 2 === 1 };
  }, []);

  const syncSettings = useCallback((nextSettings: AppSettings) => {
    const prevPlatforms = prevPlatformsRef.current;
    prevPlatformsRef.current = nextSettings.platforms;
    maxBufferRef.current = nextSettings.appearance.maxBufferMessages;
    setSettings(nextSettings);
    const newlyAdded = ALL_PLATFORMS.filter(
      (p) => !prevPlatforms[p].trim() && nextSettings.platforms[p].trim().length > 0,
    );
    if (newlyAdded.length > 0) {
      setVisiblePlatforms((prevVis) => {
        const nextVis = { ...prevVis };
        for (const p of newlyAdded) {
          nextVis[p] = true;
        }
        return nextVis;
      });
    }
    if (!hasAtLeastOnePlatform(nextSettings.platforms)) {
      nextMessageSeqRef.current = 0;
      setMessages([]);
      setSettingsModal((prev) => (prev.open ? { ...prev, open: false } : prev));
    } else {
      setMessages((prev) => clampMessages(prev, nextSettings.appearance.maxBufferMessages));
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const api = window.multichat;

    const unsubMessage = api.onChatMessage((msg) => {
      if (cancelled) return;
      setMessages((prev) => clampMessages([...prev, tagMessage(msg)], maxBufferRef.current));
    });

    const unsubDelete = api.onChatDelete((ev) => {
      if (cancelled) return;
      setMessages((prev) => applyChatDelete(prev, ev));
    });

    const unsubStatus = api.onPlatformStatus((status) => {
      if (cancelled) return;
      setStatuses((prev) => ({ ...prev, [status.platform]: status }));
    });

    const unsubObs = api.onObsStatus((nextObs) => {
      if (cancelled) return;
      setObsStatus(nextObs);
    });

    const unsubSettings = api.onSettingsChanged((nextSettings) => {
      if (cancelled) return;
      syncSettings(nextSettings);
    });

    const unsubUpdate = api.onUpdateAvailable((info) => {
      if (cancelled) return;
      setUpdateInfo(info);
    });

    api
      .getUpdateInfo()
      .then((info) => {
        if (!cancelled && info) {
          setUpdateInfo(info);
        }
      })
      .catch(() => {
        // Silent failure: update checks must never disrupt startup.
      });

    api
      .getInitialState()
      .then((initial) => {
        if (cancelled) return;
        prevPlatformsRef.current = initial.settings.platforms;
        maxBufferRef.current = initial.settings.appearance.maxBufferMessages;
        setSettings(initial.settings);
        setStatuses(initial.statuses);
        setMessages(
          clampMessages(
            initial.messages.map(tagMessage),
            initial.settings.appearance.maxBufferMessages,
          ),
        );
        setObsStatus(initial.obsStatus);
        setLoaded(true);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : 'Failed to initialize multichat');
      });

    return () => {
      cancelled = true;
      unsubMessage();
      unsubDelete();
      unsubStatus();
      unsubObs();
      unsubSettings();
      unsubUpdate();
    };
  }, [syncSettings, tagMessage]);

  useEffect(() => {
    document.documentElement.style.setProperty(
      '--app-font-size',
      `${settings.appearance.fontSize}px`,
    );
  }, [settings.appearance.fontSize]);

  const handleUpdatePlatforms = useCallback(
    async (platforms: PlatformConfig) => {
      const updated = await window.multichat.updatePlatforms(platforms);
      syncSettings(updated);
    },
    [syncSettings],
  );

  const handleUpdateObs = useCallback(
    async (patch: ObsOverlaySettingsPatch) => {
      const result = await window.multichat.updateSettings({ obsOverlay: patch });
      syncSettings(result.settings);
      setObsStatus(result.obsStatus);
    },
    [syncSettings],
  );

  const handleUpdateAppearance = useCallback(
    async (patch: AppearanceSettingsPatch) => {
      const result = await window.multichat.updateSettings({ appearance: patch });
      syncSettings(result.settings);
      setObsStatus(result.obsStatus);
    },
    [syncSettings],
  );

  const handleTogglePlatform = useCallback((platform: PlatformId) => {
    setVisiblePlatforms((prev) => ({ ...prev, [platform]: !prev[platform] }));
  }, []);

  const handleCopyToClipboard = useCallback(async (text: string) => {
    await window.multichat.copyToClipboard(text);
  }, []);

  const handleOpenReleasePage = useCallback(async () => {
    await window.multichat.openReleasePage();
  }, []);

  const handleDismissUpdate = useCallback(() => {
    setUpdateDismissed(true);
  }, []);

  const handleOpenChannels = useCallback(() => {
    setSettingsModal({ open: true, tab: 'channels' });
  }, []);

  const handleOpenSettings = useCallback(() => {
    setSettingsModal({ open: true, tab: 'appearance' });
  }, []);

  const handleCloseSettings = useCallback(() => {
    setSettingsModal((prev) => ({ ...prev, open: false }));
  }, []);

  if (loadError) {
    return (
      <main className="app-state-screen">
        <p className="field-error" role="alert">
          {loadError}
        </p>
      </main>
    );
  }

  if (!loaded) {
    return (
      <main className="app-state-screen">
        <span>Loading multichat…</span>
      </main>
    );
  }

  const appShellStyle = {
    '--app-font-size': `${settings.appearance.fontSize}px`,
  } as CSSProperties;

  const updateBanner =
    updateInfo && !updateDismissed ? (
      <UpdateBanner
        update={updateInfo}
        onOpenRelease={handleOpenReleasePage}
        onDismiss={handleDismissUpdate}
      />
    ) : null;

  if (!hasAtLeastOnePlatform(settings.platforms)) {
    return (
      <div className="app-shell" style={appShellStyle}>
        {updateBanner}
        <SetupScreen initialPlatforms={settings.platforms} onSubmit={handleUpdatePlatforms} />
      </div>
    );
  }

  return (
    <div className="app-shell" style={appShellStyle}>
      <TopBar
        platforms={settings.platforms}
        statuses={statuses}
        visiblePlatforms={visiblePlatforms}
        onTogglePlatform={handleTogglePlatform}
        onOpenChannels={handleOpenChannels}
        onOpenSettings={handleOpenSettings}
      />

      {updateBanner}

      <ChatFeed
        messages={messages}
        visiblePlatforms={visiblePlatforms}
        configuredPlatforms={settings.platforms}
        appearance={settings.appearance}
      />

      <SettingsModal
        isOpen={settingsModal.open}
        initialTab={settingsModal.tab}
        settings={settings}
        obsStatus={obsStatus}
        onClose={handleCloseSettings}
        onSavePlatforms={handleUpdatePlatforms}
        onUpdateObs={handleUpdateObs}
        onUpdateAppearance={handleUpdateAppearance}
        onCopyToClipboard={handleCopyToClipboard}
      />
    </div>
  );
}
