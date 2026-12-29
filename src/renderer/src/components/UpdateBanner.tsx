import type { UpdateInfo } from '../../../shared/types';

export interface UpdateBannerProps {
  update: UpdateInfo;
  onOpenRelease: () => void | Promise<void>;
  onDismiss: () => void;
}

export function UpdateBanner({ update, onOpenRelease, onDismiss }: UpdateBannerProps) {
  return (
    <div className="update-banner" role="status" aria-live="polite">
      <span className="update-banner-text">
        Update available: v{update.latestVersion}{' '}
        <span className="update-banner-meta">(current v{update.currentVersion})</span>
      </span>

      <div className="update-banner-actions">
        <button
          type="button"
          className="update-banner-download"
          onClick={() => void onOpenRelease()}
        >
          Download
        </button>
        <button
          type="button"
          className="update-banner-dismiss"
          onClick={onDismiss}
          aria-label="Dismiss update notification"
          title="Dismiss for this session"
        >
          ×
        </button>
      </div>
    </div>
  );
}
