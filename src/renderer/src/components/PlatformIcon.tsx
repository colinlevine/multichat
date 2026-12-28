import type { PlatformId } from '../../../shared/types';

export const PLATFORM_LABELS: Record<PlatformId, string> = {
  twitch: 'Twitch',
  youtube: 'YouTube',
  x: 'X',
};

interface PlatformIconProps {
  platform: PlatformId;
  size?: number;
  className?: string;
}

export function PlatformIcon({ platform, size = 14, className = '' }: PlatformIconProps) {
  const combinedClass = className ? `platform-icon ${className}` : 'platform-icon';

  if (platform === 'twitch') {
    return (
      <svg
        className={combinedClass}
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M4.2 2L2 5.7v14.5h4.8V23l3.1-2.8h2.9L21 12.1V2H4.2zm14.9 9.2l-3.2 3.2h-3.4l-2.8 2.5v-2.5H6.2V3.9h12.9v7.3z"
          fill="#9146ff"
        />
        <rect x="14.6" y="6.6" width="1.9" height="5" fill="#9146ff" />
        <rect x="10.2" y="6.6" width="1.9" height="5" fill="#9146ff" />
      </svg>
    );
  }

  if (platform === 'youtube') {
    return (
      <svg
        className={combinedClass}
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <rect x="2" y="4.5" width="20" height="15" rx="4" fill="#ff3b30" />
        <path d="M10 8.8l5.8 3.2-5.8 3.2V8.8z" fill="#ffffff" />
      </svg>
    );
  }

  return (
    <svg
      className={combinedClass}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M17.8 3H21l-7 8 8.2 10h-6.4l-5-6.5L5.2 21H2l7.5-8.6L1.7 3h6.6l4.5 6 5-6zm-1.1 16.2h1.8L7.3 4.7H5.4l11.3 14.5z"
        fill="#e4e4e7"
      />
    </svg>
  );
}
