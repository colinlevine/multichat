// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { UpdateInfo } from '../../src/shared/types';
import { UpdateBanner } from '../../src/renderer/src/components/UpdateBanner';

const SAMPLE_UPDATE: UpdateInfo = {
  currentVersion: '0.1.0',
  latestVersion: '0.2.0',
  releaseUrl: 'https://example.test/releases/tag/v0.2.0',
  releaseName: 'v0.2.0',
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('UpdateBanner', () => {
  it('renders a polite status banner displaying both latest and current versions', () => {
    render(
      <UpdateBanner
        update={SAMPLE_UPDATE}
        onOpenRelease={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );

    const banner = screen.getByRole('status');
    expect(banner).toHaveAttribute('aria-live', 'polite');
    expect(banner).toHaveTextContent('v0.2.0');
    expect(banner).toHaveTextContent('v0.1.0');
  });

  it('invokes onOpenRelease once when Download is clicked', () => {
    const onOpenRelease = vi.fn(async () => {});
    const onDismiss = vi.fn();

    render(
      <UpdateBanner
        update={SAMPLE_UPDATE}
        onOpenRelease={onOpenRelease}
        onDismiss={onDismiss}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(onOpenRelease).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('invokes onDismiss once when the dismiss button is clicked', () => {
    const onOpenRelease = vi.fn();
    const onDismiss = vi.fn();

    render(
      <UpdateBanner
        update={SAMPLE_UPDATE}
        onOpenRelease={onOpenRelease}
        onDismiss={onDismiss}
      />,
    );

    const dismissButton = screen.getByRole('button', { name: 'Dismiss update notification' });
    expect(dismissButton).toHaveAttribute('title', 'Dismiss for this session');

    fireEvent.click(dismissButton);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onOpenRelease).not.toHaveBeenCalled();
  });

  it('never renders raw external anchor links', () => {
    const { container } = render(
      <UpdateBanner
        update={SAMPLE_UPDATE}
        onOpenRelease={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );

    expect(container.querySelectorAll('a')).toHaveLength(0);
    expect(container.querySelector('[href]')).toBeNull();
  });
});
