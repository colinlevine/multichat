import { useEffect, useRef, useState, type FormEvent } from 'react';
import type {
  AppearanceSettingsPatch,
  AppSettings,
  ChatBadgeVisibility,
  ObsOverlaySettingsPatch,
  ObsServerStatus,
  PlatformConfig,
} from '../../../shared/types';
import { MIN_FONT_SIZE, normalizePlatforms } from '../../../shared/validation';
import { PlatformIcon } from './PlatformIcon';

export type SettingsTab = 'channels' | 'obs' | 'appearance';

interface SettingsModalProps {
  isOpen: boolean;
  initialTab: SettingsTab;
  settings: AppSettings;
  obsStatus: ObsServerStatus;
  onClose: () => void;
  onSavePlatforms: (platforms: PlatformConfig) => Promise<void>;
  onUpdateObs: (patch: ObsOverlaySettingsPatch) => Promise<void>;
  onUpdateAppearance: (patch: AppearanceSettingsPatch) => Promise<void>;
  onCopyToClipboard: (text: string) => Promise<void>;
}

interface ChatBadgeTogglesProps {
  showChatBadges: boolean;
  chatBadges: ChatBadgeVisibility;
  onToggleMaster: (enabled: boolean) => void;
  onTogglePlatform: (patch: Partial<ChatBadgeVisibility>) => void;
}

function ChatBadgeToggles({
  showChatBadges,
  chatBadges,
  onToggleMaster,
  onTogglePlatform,
}: ChatBadgeTogglesProps) {
  const subRowClass = showChatBadges ? 'checkbox-row' : 'checkbox-row checkbox-row--disabled';

  return (
    <div className="checkbox-group">
      <label className="checkbox-row">
        <input
          type="checkbox"
          checked={showChatBadges}
          onChange={(e) => onToggleMaster(e.target.checked)}
        />
        <span>Show Chat Badges</span>
      </label>

      <div className="checkbox-sublist" role="group" aria-label="Chat badges by platform">
        <label className={subRowClass}>
          <input
            type="checkbox"
            checked={chatBadges.twitch}
            disabled={!showChatBadges}
            onChange={(e) => onTogglePlatform({ twitch: e.target.checked })}
          />
          <span>Twitch Badges</span>
        </label>

        <label className={subRowClass}>
          <input
            type="checkbox"
            checked={chatBadges.youtube}
            disabled={!showChatBadges}
            onChange={(e) => onTogglePlatform({ youtube: e.target.checked })}
          />
          <span>YouTube Badges</span>
        </label>

        <label className={subRowClass}>
          <input
            type="checkbox"
            checked={chatBadges.x}
            disabled={!showChatBadges}
            onChange={(e) => onTogglePlatform({ x: e.target.checked })}
          />
          <span>X Badges</span>
        </label>
      </div>
    </div>
  );
}

type SettingsModalBodyProps = Omit<SettingsModalProps, 'isOpen'>;

function SettingsModalBody({
  initialTab,
  settings,
  obsStatus,
  onClose,
  onSavePlatforms,
  onUpdateObs,
  onUpdateAppearance,
  onCopyToClipboard,
}: SettingsModalBodyProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);

  // Channels draft
  const [twitch, setTwitch] = useState(settings.platforms.twitch);
  const [youtube, setYoutube] = useState(settings.platforms.youtube);
  const [x, setX] = useState(settings.platforms.x);
  const [savingChannels, setSavingChannels] = useState(false);
  const [channelsError, setChannelsError] = useState<string | null>(null);

  // OBS numeric drafts (booleans update live)
  const [obsPort, setObsPort] = useState(String(settings.obsOverlay.port));
  const [obsFontSize, setObsFontSize] = useState(String(settings.obsOverlay.fontSize));
  const [obsMaxMessages, setObsMaxMessages] = useState(String(settings.obsOverlay.maxMessages));
  const [obsFadeSeconds, setObsFadeSeconds] = useState(
    String(settings.obsOverlay.fadeAfterSeconds),
  );
  const [obsSaved, setObsSaved] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  // Appearance numeric drafts (booleans update live)
  const [appFontSize, setAppFontSize] = useState(String(settings.appearance.fontSize));
  const [appBufferSize, setAppBufferSize] = useState(String(settings.appearance.maxBufferMessages));
  const [appSaved, setAppSaved] = useState(false);
  const [experimentalOpen, setExperimentalOpen] = useState(false);
  const [initialHardwareAcceleration] = useState(() => settings.appearance.hardwareAcceleration);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  async function handleChannelsSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingChannels(true);
    setChannelsError(null);
    try {
      await onSavePlatforms(normalizePlatforms({ twitch, youtube, x }));
      onClose();
    } catch (err) {
      setChannelsError(err instanceof Error ? err.message : 'Failed to update channels');
    } finally {
      setSavingChannels(false);
    }
  }

  async function handleToggleObsEnabled(enabled: boolean) {
    setObsSaved(false);
    await onUpdateObs({ enabled });
  }

  async function handleObsSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setObsSaved(false);
    await onUpdateObs({
      port: Number(obsPort),
      fontSize: Number(obsFontSize),
      maxMessages: Number(obsMaxMessages),
      fadeAfterSeconds: Number(obsFadeSeconds),
    });
    setObsSaved(true);
  }

  async function handleCopyObsUrl() {
    if (!obsStatus.url) return;
    await onCopyToClipboard(obsStatus.url);
    setCopiedUrl(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedUrl(false);
      copyTimerRef.current = null;
    }, 2000);
  }

  async function handleAppearanceSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAppSaved(false);
    await onUpdateAppearance({
      fontSize: Number(appFontSize),
      maxBufferMessages: Number(appBufferSize),
    });
    setAppSaved(true);
  }

  async function handleClearAllChannels() {
    setSavingChannels(true);
    setChannelsError(null);
    try {
      await onSavePlatforms({ twitch: '', youtube: '', x: '' });
      onClose();
    } catch (err) {
      setChannelsError(err instanceof Error ? err.message : 'Failed to clear channels');
    } finally {
      setSavingChannels(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="modal-panel">
        <header className="modal-header">
          <h2 className="modal-title">Settings</h2>
          <button
            type="button"
            className="modal-close"
            onClick={onClose}
            aria-label="Close settings"
          >
            ×
          </button>
        </header>

        <nav className="modal-tabs" role="tablist" aria-label="Settings sections">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'channels'}
            className={activeTab === 'channels' ? 'modal-tab modal-tab--active' : 'modal-tab'}
            onClick={() => setActiveTab('channels')}
          >
            Channels
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'obs'}
            className={activeTab === 'obs' ? 'modal-tab modal-tab--active' : 'modal-tab'}
            onClick={() => setActiveTab('obs')}
          >
            OBS Browser Source
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'appearance'}
            className={activeTab === 'appearance' ? 'modal-tab modal-tab--active' : 'modal-tab'}
            onClick={() => setActiveTab('appearance')}
          >
            Appearance
          </button>
        </nav>

        <div className="modal-body">
          {activeTab === 'channels' ? (
            <form className="settings-section" onSubmit={handleChannelsSubmit}>
              <p className="field-hint">
                Add a handle, edit an existing channel, or clear a box to remove a platform live.
              </p>

              <div className="field-group">
                <label className="field-label" htmlFor="settings-twitch">
                  <PlatformIcon platform="twitch" size={15} />
                  <span>Twitch</span>
                </label>
                <input
                  id="settings-twitch"
                  className="field-input"
                  type="text"
                  value={twitch}
                  onChange={(e) => setTwitch(e.target.value)}
                  placeholder="handle"
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="settings-youtube">
                  <PlatformIcon platform="youtube" size={15} />
                  <span>YouTube</span>
                </label>
                <input
                  id="settings-youtube"
                  className="field-input"
                  type="text"
                  value={youtube}
                  onChange={(e) => setYoutube(e.target.value)}
                  placeholder="handle or live URL"
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="settings-x">
                  <PlatformIcon platform="x" size={15} />
                  <span>X</span>
                </label>
                <input
                  id="settings-x"
                  className="field-input"
                  type="text"
                  value={x}
                  onChange={(e) => setX(e.target.value)}
                  placeholder="handle or broadcast URL"
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>

              {channelsError ? (
                <p className="field-error" role="alert">
                  {channelsError}
                </p>
              ) : null}

              <div className="settings-actions">
                <button type="button" className="btn" onClick={onClose}>
                  Cancel
                </button>
                <button type="submit" className="btn btn--primary" disabled={savingChannels}>
                  {savingChannels ? 'Saving…' : 'Save channels'}
                </button>
              </div>

              <div className="settings-divider" />

              <div className="settings-section">
                <p className="field-hint">
                  Disconnect all active platforms and return to the initial setup screen.
                </p>
                <div className="settings-inline-actions">
                  <button
                    type="button"
                    className="btn btn--sm btn--danger"
                    disabled={savingChannels}
                    onClick={() => void handleClearAllChannels()}
                  >
                    Clear all channels
                  </button>
                </div>
              </div>
            </form>
          ) : null}

          {activeTab === 'obs' ? (
            <form className="settings-section" onSubmit={handleObsSubmit}>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={settings.obsOverlay.enabled}
                  onChange={(e) => void handleToggleObsEnabled(e.target.checked)}
                />
                <span>Enable OBS Browser Source</span>
              </label>

              {settings.obsOverlay.enabled ? (
                <div className="obs-url-box">
                  <span className="field-label">Browser Source URL</span>
                  {obsStatus.url ? (
                    <div className="obs-url-row">
                      <input
                        className="field-input field-input--mono"
                        type="text"
                        readOnly
                        value={obsStatus.url}
                        aria-label="OBS Browser Source URL"
                      />
                      <button
                        type="button"
                        className="btn btn--primary btn--sm"
                        onClick={() => void handleCopyObsUrl()}
                      >
                        {copiedUrl ? 'Copied!' : 'Copy'}
                      </button>
                    </div>
                  ) : obsStatus.error ? (
                    <p className="field-error" role="alert">
                      {obsStatus.error}
                    </p>
                  ) : (
                    <p className="field-hint">Starting local OBS overlay server…</p>
                  )}
                  <p className="field-hint">
                    Add a Browser Source in OBS Studio with this URL and a transparent background.
                  </p>
                </div>
              ) : (
                <p className="field-hint">
                  Starts a local-only (127.0.0.1) transparent chat overlay when enabled.
                </p>
              )}

              <div className="settings-grid">
                <div className="field-group">
                  <label className="field-label" htmlFor="obs-port">
                    Port
                  </label>
                  <input
                    id="obs-port"
                    className="field-input field-input--mono"
                    type="number"
                    min={1024}
                    max={65535}
                    value={obsPort}
                    onChange={(e) => setObsPort(e.target.value)}
                  />
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="obs-font-size">
                    Font Size (px)
                  </label>
                  <input
                    id="obs-font-size"
                    className="field-input"
                    type="number"
                    min={MIN_FONT_SIZE}
                    value={obsFontSize}
                    onChange={(e) => setObsFontSize(e.target.value)}
                  />
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="obs-max-messages">
                    Max Messages
                  </label>
                  <input
                    id="obs-max-messages"
                    className="field-input"
                    type="number"
                    min={5}
                    max={200}
                    value={obsMaxMessages}
                    onChange={(e) => setObsMaxMessages(e.target.value)}
                  />
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="obs-fade-seconds">
                    Fade After (seconds)
                  </label>
                  <input
                    id="obs-fade-seconds"
                    className="field-input"
                    type="number"
                    min={0}
                    max={3600}
                    value={obsFadeSeconds}
                    onChange={(e) => setObsFadeSeconds(e.target.value)}
                  />
                </div>
              </div>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={settings.obsOverlay.showTimestamps}
                  onChange={(e) => void onUpdateObs({ showTimestamps: e.target.checked })}
                />
                <span>Show Timestamps</span>
              </label>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={settings.obsOverlay.showPlatformBadges}
                  onChange={(e) => void onUpdateObs({ showPlatformBadges: e.target.checked })}
                />
                <span>Show Platform Badges</span>
              </label>

              <ChatBadgeToggles
                showChatBadges={settings.obsOverlay.showChatBadges}
                chatBadges={settings.obsOverlay.chatBadges}
                onToggleMaster={(enabled) => void onUpdateObs({ showChatBadges: enabled })}
                onTogglePlatform={(patch) => void onUpdateObs({ chatBadges: patch })}
              />

              <div className="settings-actions">
                {obsSaved ? <span className="save-feedback">Overlay settings saved</span> : null}
                <button type="submit" className="btn btn--primary">
                  Apply overlay settings
                </button>
              </div>
            </form>
          ) : null}

          {activeTab === 'appearance' ? (
            <form className="settings-section" onSubmit={handleAppearanceSubmit}>
              <div className="settings-grid">
                <div className="field-group">
                  <label className="field-label" htmlFor="app-font-size">
                    Font Size (px)
                  </label>
                  <input
                    id="app-font-size"
                    className="field-input"
                    type="number"
                    min={MIN_FONT_SIZE}
                    value={appFontSize}
                    onChange={(e) => setAppFontSize(e.target.value)}
                  />
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="app-buffer-size">
                    Buffer Size (messages)
                  </label>
                  <input
                    id="app-buffer-size"
                    className="field-input"
                    type="number"
                    min={50}
                    max={5000}
                    value={appBufferSize}
                    onChange={(e) => setAppBufferSize(e.target.value)}
                  />
                </div>
              </div>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={settings.appearance.showTimestamps}
                  onChange={(e) => void onUpdateAppearance({ showTimestamps: e.target.checked })}
                />
                <span>Show Timestamps</span>
              </label>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={settings.appearance.compactMode}
                  onChange={(e) => void onUpdateAppearance({ compactMode: e.target.checked })}
                />
                <span>Compact Mode</span>
              </label>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={settings.appearance.animateEmotes}
                  onChange={(e) => void onUpdateAppearance({ animateEmotes: e.target.checked })}
                />
                <span>Animate Emotes</span>
              </label>

              <ChatBadgeToggles
                showChatBadges={settings.appearance.showChatBadges}
                chatBadges={settings.appearance.chatBadges}
                onToggleMaster={(enabled) => void onUpdateAppearance({ showChatBadges: enabled })}
                onTogglePlatform={(patch) => void onUpdateAppearance({ chatBadges: patch })}
              />

              <div className="settings-actions">
                {appSaved ? <span className="save-feedback">Appearance saved</span> : null}
                <button type="submit" className="btn btn--primary">
                  Apply appearance
                </button>
              </div>

              <div className="settings-divider" />

              <div className="settings-dropdown">
                <button
                  type="button"
                  className="settings-dropdown-trigger"
                  aria-expanded={experimentalOpen}
                  aria-controls="settings-experimental-panel"
                  onClick={() => setExperimentalOpen((prev) => !prev)}
                >
                  <span>Experimental</span>
                  <span
                    className={
                      experimentalOpen
                        ? 'settings-dropdown-chevron settings-dropdown-chevron--open'
                        : 'settings-dropdown-chevron'
                    }
                    aria-hidden="true"
                  >
                    ▸
                  </span>
                </button>

                {experimentalOpen ? (
                  <div id="settings-experimental-panel" className="settings-dropdown-panel">
                    <label className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={settings.appearance.hardwareAcceleration}
                        onChange={(e) =>
                          void onUpdateAppearance({ hardwareAcceleration: e.target.checked })
                        }
                      />
                      <span>Enable Hardware Acceleration</span>
                    </label>
                    <p className="settings-warning-note">
                      Uncheck to use software rendering if you notice subtle background flickers.
                      Takes effect after restarting multichat.
                    </p>
                    {settings.appearance.hardwareAcceleration !== initialHardwareAcceleration ? (
                      <p className="settings-restart-note" role="status">
                        Restart multichat to apply the hardware acceleration change.
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </form>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function SettingsModal({ isOpen, ...props }: SettingsModalProps) {
  if (!isOpen) return null;
  return <SettingsModalBody {...props} />;
}
