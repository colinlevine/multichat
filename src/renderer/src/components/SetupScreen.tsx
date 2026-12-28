import { useState, type FormEvent } from 'react';
import type { PlatformConfig } from '../../../shared/types';
import { hasAtLeastOnePlatform, normalizePlatforms } from '../../../shared/validation';
import { PlatformIcon } from './PlatformIcon';

interface SetupScreenProps {
  initialPlatforms: PlatformConfig;
  onSubmit: (platforms: PlatformConfig) => Promise<void>;
}

export function SetupScreen({ initialPlatforms, onSubmit }: SetupScreenProps) {
  const [twitch, setTwitch] = useState(initialPlatforms.twitch);
  const [youtube, setYoutube] = useState(initialPlatforms.youtube);
  const [x, setX] = useState(initialPlatforms.x);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const normalized = normalizePlatforms({ twitch, youtube, x });
  const canSubmit = hasAtLeastOnePlatform(normalized) && !submitting;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(normalized);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save channels');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="setup-screen">
      <section className="setup-card" aria-label="Setup channels">
        <header className="setup-header">
          <h1 className="setup-title">multichat</h1>
          <p className="setup-subtitle">
            Unified read-only live stream chat for Twitch, YouTube, and X
          </p>
        </header>

        <form className="setup-form" onSubmit={handleSubmit}>
          <div className="field-group">
            <label className="field-label" htmlFor="setup-twitch">
              <PlatformIcon platform="twitch" size={18} />
              <span>Twitch</span>
            </label>
            <input
              id="setup-twitch"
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
            <label className="field-label" htmlFor="setup-youtube">
              <PlatformIcon platform="youtube" size={18} />
              <span>YouTube</span>
            </label>
            <input
              id="setup-youtube"
              className="field-input"
              type="text"
              value={youtube}
              onChange={(e) => setYoutube(e.target.value)}
              placeholder="@handle or live URL"
              autoComplete="off"
              spellCheck={false}
            />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="setup-x">
              <PlatformIcon platform="x" size={18} />
              <span>X</span>
            </label>
            <input
              id="setup-x"
              className="field-input"
              type="text"
              value={x}
              onChange={(e) => setX(e.target.value)}
              placeholder="@handle or broadcast URL"
              autoComplete="off"
              spellCheck={false}
            />
          </div>

          <p className="field-hint">
            Enter at least one handle to get started — you can add or edit platforms anytime
          </p>

          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}

          <button className="btn btn--primary" type="submit" disabled={!canSubmit}>
            {submitting ? 'Connecting…' : 'Start multichat'}
          </button>
        </form>
      </section>
    </main>
  );
}
