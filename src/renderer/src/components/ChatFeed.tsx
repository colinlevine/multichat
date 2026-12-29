import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ALL_PLATFORMS,
  type AppearanceSettings,
  type ChatMessage,
  type PlatformConfig,
  type PlatformId,
} from '../../../shared/types';
import { MessageRow } from './MessageRow';

const BOTTOM_THRESHOLD_PX = 28;

export interface FeedMessage {
  message: ChatMessage;
  isAlt: boolean;
}

interface ChatFeedProps {
  messages: FeedMessage[];
  visiblePlatforms: Record<PlatformId, boolean>;
  configuredPlatforms: PlatformConfig;
  appearance: AppearanceSettings;
}

export function ChatFeed({
  messages,
  visiblePlatforms,
  configuredPlatforms,
  appearance,
}: ChatFeedProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [isPaused, setIsPaused] = useState(false);

  const filteredMessages = useMemo(() => {
    const visible = messages.filter((entry) => visiblePlatforms[entry.message.platform]);
    if (visible.length > appearance.maxBufferMessages) {
      return visible.slice(visible.length - appearance.maxBufferMessages);
    }
    return visible;
  }, [messages, visiblePlatforms, appearance.maxBufferMessages]);

  const anyConfiguredVisible = ALL_PLATFORMS.some(
    (p) => configuredPlatforms[p].trim().length > 0 && visiblePlatforms[p],
  );

  useEffect(() => {
    if (isPaused) return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [filteredMessages, isPaused, appearance.fontSize, appearance.compactMode]);

  function handleScroll() {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nextPaused = distanceFromBottom > BOTTOM_THRESHOLD_PX;
    if (nextPaused !== isPaused) {
      setIsPaused(nextPaused);
    }
  }

  function handleJumpToBottom() {
    const el = scrollRef.current;
    setIsPaused(false);
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }

  const feedStyle = {
    '--chat-font-size': `${appearance.fontSize}px`,
  } as CSSProperties;

  return (
    <section className="chat-feed-container" aria-label="Chat feed">
      <div
        ref={scrollRef}
        className="chat-feed-scroll"
        style={feedStyle}
        onScroll={handleScroll}
        role="log"
        aria-live="polite"
      >
        {filteredMessages.length === 0 ? (
          <div className="chat-empty-state">
            {anyConfiguredVisible
              ? 'Waiting for live chat messages…'
              : 'All configured platforms are hidden. Click a platform pill above to show chat.'}
          </div>
        ) : (
          filteredMessages.map(({ message: msg, isAlt }) => (
            <MessageRow
              key={msg.id}
              message={msg}
              isAlt={isAlt}
              showTimestamps={appearance.showTimestamps}
              compactMode={appearance.compactMode}
              showBadges={appearance.showChatBadges && appearance.chatBadges[msg.platform]}
            />
          ))
        )}
      </div>

      {isPaused ? (
        <button
          type="button"
          className="scroll-pause-btn"
          onClick={handleJumpToBottom}
        >
          Scroll paused — jump to bottom
        </button>
      ) : null}
    </section>
  );
}
