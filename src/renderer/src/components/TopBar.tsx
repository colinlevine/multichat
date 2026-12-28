import {
  ALL_PLATFORMS,
  type PlatformConfig,
  type PlatformConnectionState,
  type PlatformId,
  type PlatformStatus,
} from '../../../shared/types';
import { PLATFORM_LABELS, PlatformIcon } from './PlatformIcon';

interface TopBarProps {
  platforms: PlatformConfig;
  statuses: Record<PlatformId, PlatformStatus>;
  visiblePlatforms: Record<PlatformId, boolean>;
  onTogglePlatform: (platform: PlatformId) => void;
  onOpenXSignIn: () => void;
  onOpenChannels: () => void;
  onOpenSettings: () => void;
}

function formatStateLabel(state: PlatformConnectionState): string {
  switch (state) {
    case 'connected':
      return 'Connected';
    case 'connecting':
      return 'Connecting';
    case 'waiting_for_live':
      return 'Waiting for live';
    case 'auth_required':
      return 'Sign-in required';
    case 'error':
      return 'Error';
    case 'idle':
      return 'Idle';
  }
}

function formatCompactTarget(platform: PlatformId, target: string): string {
  if (platform === 'x' && target.includes('/i/broadcasts/')) {
    const id = target.split('/i/broadcasts/')[1] ?? target;
    return id.length > 12 ? `${id.slice(0, 12)}…` : id;
  }
  if (platform === 'youtube' && /^https?:\/\//i.test(target)) {
    const videoMatch = target.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
    if (videoMatch) return videoMatch[1];
    return target.replace(/^https?:\/\/(?:www\.)?youtube\.com\//i, '');
  }
  return target;
}

export function TopBar({
  platforms,
  statuses,
  visiblePlatforms,
  onTogglePlatform,
  onOpenXSignIn,
  onOpenChannels,
  onOpenSettings,
}: TopBarProps) {
  const configuredPlatforms = ALL_PLATFORMS.filter((p) => platforms[p].trim().length > 0);
  const showStandaloneXAuth =
    statuses.x.state === 'auth_required' && !configuredPlatforms.includes('x');

  return (
    <header className="topbar">
      <div className="topbar-pills" role="toolbar" aria-label="Platform filters">
        {configuredPlatforms.map((platform) => {
          const status = statuses[platform];
          const isVisible = visiblePlatforms[platform];
          const displayTarget = formatCompactTarget(platform, platforms[platform]);
          const stateLabel = formatStateLabel(status.state);
          const tooltip = status.detail
            ? `${PLATFORM_LABELS[platform]} (${platforms[platform]}) — ${stateLabel}: ${status.detail}`
            : `${PLATFORM_LABELS[platform]} (${platforms[platform]}) — ${stateLabel}`;

          return (
            <div key={platform} className="platform-pill-group">
              <button
                type="button"
                className={isVisible ? 'platform-pill' : 'platform-pill platform-pill--muted'}
                onClick={() => onTogglePlatform(platform)}
                aria-pressed={isVisible}
                aria-label={`${PLATFORM_LABELS[platform]} ${displayTarget}`}
                title={tooltip}
              >
                <PlatformIcon platform={platform} size={13} />
                <span className="platform-pill-label">{displayTarget}</span>
                <span
                  className={`status-dot status-dot--${status.state}`}
                  aria-label={stateLabel}
                />
              </button>

              {platform === 'x' && status.state === 'auth_required' ? (
                <button
                  type="button"
                  className="topbar-auth-btn"
                  onClick={onOpenXSignIn}
                >
                  Sign in to X
                </button>
              ) : null}
            </div>
          );
        })}

        {showStandaloneXAuth ? (
          <button type="button" className="topbar-auth-btn" onClick={onOpenXSignIn}>
            Sign in to X
          </button>
        ) : null}
      </div>

      <div className="topbar-actions">
        <button type="button" className="topbar-btn" onClick={onOpenChannels}>
          Channels
        </button>
        <button
          type="button"
          className="topbar-btn topbar-btn--icon"
          onClick={onOpenSettings}
          aria-label="Settings"
          title="Settings"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M12 8.75a3.25 3.25 0 100 6.5 3.25 3.25 0 000-6.5z"
              stroke="currentColor"
              strokeWidth="2"
            />
            <path
              d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09a1.65 1.65 0 00-1-1.51 1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09a1.65 1.65 0 001.51-1 1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>
    </header>
  );
}
