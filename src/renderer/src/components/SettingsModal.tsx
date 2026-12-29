import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type {
  AppearanceSettingsPatch,
  AppSettings,
  ChatBadgeVisibility,
  ObsOverlaySettingsPatch,
  ObsServerStatus,
  PlatformConfig,
  PlatformId,
} from '../../../shared/types';
import { MIN_FONT_SIZE, normalizePlatforms } from '../../../shared/validation';
import { PlatformIcon } from './PlatformIcon';
import { SettingsNumberField } from './SettingsNumberField';

export type SettingsTab = 'channels' | 'obs' | 'appearance';

const SETTINGS_TABS: ReadonlyArray<{ id: SettingsTab; label: string }> = [
  { id: 'channels', label: 'Channels' },
  { id: 'obs', label: 'OBS Browser Source' },
  { id: 'appearance', label: 'Appearance' },
];

const BADGE_PLATFORMS: ReadonlyArray<{ id: PlatformId; label: string }> = [
  { id: 'twitch', label: 'Twitch Badges' },
  { id: 'youtube', label: 'YouTube Badges' },
  { id: 'x', label: 'X Badges' },
];

const CHANNEL_FIELDS: ReadonlyArray<{ id: PlatformId; label: string; placeholder: string }> = [
  { id: 'twitch', label: 'Twitch', placeholder: 'handle' },
  { id: 'youtube', label: 'YouTube', placeholder: 'handle or live URL' },
  { id: 'x', label: 'X', placeholder: 'handle or broadcast URL' },
];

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
        {BADGE_PLATFORMS.map(({ id, label }) => (
          <label key={id} className={subRowClass}>
            <input
              type="checkbox"
              checked={chatBadges[id]}
              disabled={!showChatBadges}
              onChange={(e) => onTogglePlatform({ [id]: e.target.checked })}
            />
            <span>{label}</span>
          </label>
        ))}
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
  const [channelsDraft, setChannelsDraft] = useState<PlatformConfig>(() => ({
    ...settings.platforms,
  }));
  const [savingChannels, setSavingChannels] = useState(false);
  const [channelsError, setChannelsError] = useState<string | null>(null);

  const normalizedChannels = normalizePlatforms(channelsDraft);
  const channelsDirty =
    normalizedChannels.twitch !== settings.platforms.twitch ||
    normalizedChannels.youtube !== settings.platforms.youtube ||
    normalizedChannels.x !== settings.platforms.x;

  // UI feedback & transient timers
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [savedIndicatorVisible, setSavedIndicatorVisible] = useState(false);
  const [experimentalOpen, setExperimentalOpen] = useState(false);
  const [initialHardwareAcceleration] = useState(() => settings.appearance.hardwareAcceleration);

  const mountedRef = useRef(true);
  const copyTimerRef = useRef<number | null>(null);
  const savedTimerRef = useRef<number | null>(null);
  const flushersRef = useRef<Set<() => void>>(new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current);
    };
  }, []);

  const showSavedIndicator = useCallback(() => {
    setSavedIndicatorVisible(true);
    if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current);
    savedTimerRef.current = window.setTimeout(() => {
      setSavedIndicatorVisible(false);
      savedTimerRef.current = null;
    }, 1800);
  }, []);

  const registerFlush = useCallback((flush: () => void) => {
    const flushers = flushersRef.current;
    flushers.add(flush);
    return () => {
      flushers.delete(flush);
    };
  }, []);

  const flushPendingNumbers = useCallback(() => {
    for (const flush of flushersRef.current) flush();
  }, []);

  const handleClose = useCallback(() => {
    flushPendingNumbers();
    onClose();
  }, [flushPendingNumbers, onClose]);

  function handleSelectTab(nextTab: SettingsTab) {
    if (nextTab === activeTab) return;
    flushPendingNumbers();
    setActiveTab(nextTab);
  }

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        handleClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleClose]);

  const saveObs = useCallback(
    async (patch: ObsOverlaySettingsPatch) => {
      await onUpdateObs(patch);
      if (mountedRef.current) showSavedIndicator();
    },
    [onUpdateObs, showSavedIndicator],
  );

  const saveAppearance = useCallback(
    async (patch: AppearanceSettingsPatch) => {
      await onUpdateAppearance(patch);
      if (mountedRef.current) showSavedIndicator();
    },
    [onUpdateAppearance, showSavedIndicator],
  );

  async function submitChannels(nextPlatforms: PlatformConfig, fallbackError: string) {
    setSavingChannels(true);
    setChannelsError(null);
    try {
      await onSavePlatforms(nextPlatforms);
      onClose();
    } catch (err) {
      setChannelsError(err instanceof Error ? err.message : fallbackError);
    } finally {
      setSavingChannels(false);
    }
  }

  async function handleChannelsSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!channelsDirty) return;
    await submitChannels(normalizedChannels, 'Failed to update channels');
  }

  async function handleCopyObsUrl() {
    if (!obsStatus.url) return;
    await onCopyToClipboard(obsStatus.url);
    setCopiedUrl(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedUrl(false);
      copyTimerRef.current = null;
    }, 2000);
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      onClick={(event) => {
        if (event.target === event.currentTarget) handleClose();
      }}
    >
      <div className="modal-panel">
        <header className="modal-header">
          <h2 className="modal-title">Settings</h2>
          <div className="modal-header-actions">
            <span
              className={
                savedIndicatorVisible
                  ? 'modal-save-badge modal-save-badge--visible'
                  : 'modal-save-badge'
              }
              aria-live="polite"
              data-testid="settings-save-status"
            >
              {savedIndicatorVisible ? 'Saved' : ''}
            </span>
            <button
              type="button"
              className="modal-close"
              onClick={handleClose}
              aria-label="Close settings"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <rect x="7" y="1" width="2" height="14" rx="1" transform="rotate(45 8 8)" />
                <rect x="7" y="1" width="2" height="14" rx="1" transform="rotate(-45 8 8)" />
              </svg>
            </button>
          </div>
        </header>

        <nav className="modal-tabs" role="tablist" aria-label="Settings sections">
          {SETTINGS_TABS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={activeTab === id}
              className={activeTab === id ? 'modal-tab modal-tab--active' : 'modal-tab'}
              onClick={() => handleSelectTab(id)}
            >
              {label}
            </button>
          ))}
        </nav>

        <div className="modal-body">
          {activeTab === 'channels' ? (
            <form className="settings-section" onSubmit={handleChannelsSubmit}>
              <p className="field-hint">
                Add a handle, edit an existing channel, or clear a box to remove a platform live.
              </p>

              {CHANNEL_FIELDS.map(({ id, label, placeholder }) => (
                <div key={id} className="field-group">
                  <label className="field-label" htmlFor={`settings-${id}`}>
                    <PlatformIcon platform={id} size={15} />
                    <span>{label}</span>
                  </label>
                  <input
                    id={`settings-${id}`}
                    className="field-input"
                    type="text"
                    value={channelsDraft[id]}
                    onChange={(e) =>
                      setChannelsDraft((prev) => ({ ...prev, [id]: e.target.value }))
                    }
                    placeholder={placeholder}
                    autoComplete="off"
                    spellCheck={false}
                  />
                </div>
              ))}

              {channelsError ? (
                <p className="field-error" role="alert">
                  {channelsError}
                </p>
              ) : null}

              <div className="settings-actions">
                <button type="button" className="btn" onClick={onClose}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn--primary"
                  disabled={!channelsDirty || savingChannels}
                >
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
                    onClick={() =>
                      void submitChannels(
                        { twitch: '', youtube: '', x: '' },
                        'Failed to clear channels',
                      )
                    }
                  >
                    Clear all channels
                  </button>
                </div>
              </div>
            </form>
          ) : null}

          {activeTab === 'obs' ? (
            <div className="settings-section">
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={settings.obsOverlay.enabled}
                  onChange={(e) => void saveObs({ enabled: e.target.checked })}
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
                <SettingsNumberField
                  id="obs-port"
                  label="Port"
                  value={settings.obsOverlay.port}
                  min={1024}
                  max={65535}
                  mono
                  onCommit={(port) => saveObs({ port })}
                  registerFlush={registerFlush}
                />

                <SettingsNumberField
                  id="obs-font-size"
                  label="Font Size (px)"
                  value={settings.obsOverlay.fontSize}
                  min={MIN_FONT_SIZE}
                  onCommit={(fontSize) => saveObs({ fontSize })}
                  registerFlush={registerFlush}
                />

                <SettingsNumberField
                  id="obs-max-messages"
                  label="Max Messages"
                  value={settings.obsOverlay.maxMessages}
                  min={5}
                  max={200}
                  onCommit={(maxMessages) => saveObs({ maxMessages })}
                  registerFlush={registerFlush}
                />

                <SettingsNumberField
                  id="obs-fade-seconds"
                  label="Fade After (seconds)"
                  value={settings.obsOverlay.fadeAfterSeconds}
                  min={0}
                  max={3600}
                  onCommit={(fadeAfterSeconds) => saveObs({ fadeAfterSeconds })}
                  registerFlush={registerFlush}
                />
              </div>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={settings.obsOverlay.showTimestamps}
                  onChange={(e) => void saveObs({ showTimestamps: e.target.checked })}
                />
                <span>Show Timestamps</span>
              </label>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={settings.obsOverlay.showPlatformBadges}
                  onChange={(e) => void saveObs({ showPlatformBadges: e.target.checked })}
                />
                <span>Show Platform Badges</span>
              </label>

              <ChatBadgeToggles
                showChatBadges={settings.obsOverlay.showChatBadges}
                chatBadges={settings.obsOverlay.chatBadges}
                onToggleMaster={(enabled) => void saveObs({ showChatBadges: enabled })}
                onTogglePlatform={(patch) => void saveObs({ chatBadges: patch })}
              />
            </div>
          ) : null}

          {activeTab === 'appearance' ? (
            <div className="settings-section">
              <div className="settings-grid">
                <SettingsNumberField
                  id="app-font-size"
                  label="Font Size (px)"
                  value={settings.appearance.fontSize}
                  min={MIN_FONT_SIZE}
                  onCommit={(fontSize) => saveAppearance({ fontSize })}
                  registerFlush={registerFlush}
                />

                <SettingsNumberField
                  id="app-buffer-size"
                  label="Buffer Size (messages)"
                  value={settings.appearance.maxBufferMessages}
                  min={50}
                  max={5000}
                  onCommit={(maxBufferMessages) => saveAppearance({ maxBufferMessages })}
                  registerFlush={registerFlush}
                />
              </div>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={settings.appearance.showTimestamps}
                  onChange={(e) => void saveAppearance({ showTimestamps: e.target.checked })}
                />
                <span>Show Timestamps</span>
              </label>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={settings.appearance.compactMode}
                  onChange={(e) => void saveAppearance({ compactMode: e.target.checked })}
                />
                <span>Compact Mode</span>
              </label>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={settings.appearance.animateEmotes}
                  onChange={(e) => void saveAppearance({ animateEmotes: e.target.checked })}
                />
                <span>Animate Emotes</span>
              </label>

              <ChatBadgeToggles
                showChatBadges={settings.appearance.showChatBadges}
                chatBadges={settings.appearance.chatBadges}
                onToggleMaster={(enabled) => void saveAppearance({ showChatBadges: enabled })}
                onTogglePlatform={(patch) => void saveAppearance({ chatBadges: patch })}
              />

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
                          void saveAppearance({ hardwareAcceleration: e.target.checked })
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
            </div>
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
