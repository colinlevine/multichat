import type { ChatBadge } from '../../../shared/types';

interface BadgeIconProps {
  badge: ChatBadge;
}

function isHttpUrl(url: string | undefined): url is string {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
}

export function BadgeIcon({ badge }: BadgeIconProps) {
  if (isHttpUrl(badge.iconUrl)) {
    return (
      <img
        className="chat-badge-img"
        src={badge.iconUrl}
        alt={badge.label}
        title={badge.label}
        decoding="async"
      />
    );
  }

  const normalizedId = badge.id.toLowerCase();

  if (normalizedId === 'owner') {
    const fill = badge.color ?? '#ffd600';
    return (
      <svg
        className="chat-badge-svg"
        viewBox="0 0 24 24"
        fill="none"
        role="img"
        aria-label={badge.label}
        data-badge-id={badge.id}
      >
        <title>{badge.label}</title>
        <path
          d="M3 18h18v2H3v-2zm0-2L5 7l4.5 4L12 5l2.5 6L19 7l2 9H3z"
          fill={fill}
        />
      </svg>
    );
  }

  if (normalizedId === 'moderator') {
    const fill = badge.color ?? '#5e84f1';
    return (
      <svg
        className="chat-badge-svg"
        viewBox="0 0 24 24"
        fill="none"
        role="img"
        aria-label={badge.label}
        data-badge-id={badge.id}
      >
        <title>{badge.label}</title>
        <path
          d="M21 18.2l-6.2-6.2a5.5 5.5 0 00-7.2-7.2l3.1 3.1-2.2 2.2-3.1-3.1a5.5 5.5 0 007.2 7.2l6.2 6.2a1.6 1.6 0 002.2-2.2z"
          fill={fill}
        />
      </svg>
    );
  }

  if (normalizedId === 'member') {
    const fill = badge.color ?? '#2ba640';
    return (
      <svg
        className="chat-badge-svg"
        viewBox="0 0 24 24"
        fill="none"
        role="img"
        aria-label={badge.label}
        data-badge-id={badge.id}
      >
        <title>{badge.label}</title>
        <path
          d="M12 2l2.9 6.3 6.9.7-5.2 4.6 1.5 6.8L12 16.9 5.9 20.4l1.5-6.8L2.2 9l6.9-.7L12 2z"
          fill={fill}
        />
      </svg>
    );
  }

  if (normalizedId === 'verified') {
    const fill = badge.color ?? '#d4d4d8';
    return (
      <svg
        className="chat-badge-svg"
        viewBox="0 0 24 24"
        fill="none"
        role="img"
        aria-label={badge.label}
        data-badge-id={badge.id}
      >
        <title>{badge.label}</title>
        <circle cx="12" cy="12" r="10" fill={fill} />
        <path
          d="M9.5 16.2L5.8 12.5l1.4-1.4 2.3 2.3 6.3-6.3 1.4 1.4-7.7 7.7z"
          fill="#111114"
        />
      </svg>
    );
  }

  if (normalizedId === 'x-verified') {
    const fill = badge.color ?? '#1d9bf0';
    return (
      <svg
        className="chat-badge-svg"
        viewBox="0 0 24 24"
        fill="none"
        role="img"
        aria-label={badge.label}
        data-badge-id={badge.id}
      >
        <title>{badge.label}</title>
        <circle cx="12" cy="12" r="10" fill={fill} />
        <path
          d="M9.5 16.2L5.8 12.5l1.4-1.4 2.3 2.3 6.3-6.3 1.4 1.4-7.7 7.7z"
          fill="#ffffff"
        />
      </svg>
    );
  }

  if (normalizedId === 'x-moderator') {
    const fill = badge.color ?? '#00ba7c';
    return (
      <svg
        className="chat-badge-svg"
        viewBox="0 0 24 24"
        fill="none"
        role="img"
        aria-label={badge.label}
        data-badge-id={badge.id}
      >
        <title>{badge.label}</title>
        <path
          d="M12 2L4 5v6.1c0 5.1 3.4 9.8 8 10.9 4.6-1.1 8-5.8 8-10.9V5l-8-3z"
          fill={fill}
        />
        <path
          d="M10.2 15.2l-2.8-2.8 1.2-1.2 1.6 1.6 4.4-4.4 1.2 1.2-5.6 5.6z"
          fill="#ffffff"
        />
      </svg>
    );
  }

  return (
    <span
      className="chat-badge"
      style={badge.color ? { backgroundColor: badge.color } : undefined}
      title={badge.label}
    >
      {badge.label}
    </span>
  );
}
