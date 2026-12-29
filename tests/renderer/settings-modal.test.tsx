// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { AppSettings, ObsServerStatus } from '../../src/shared/types';
import { DEFAULT_SETTINGS } from '../../src/shared/validation';
import { SettingsModal } from '../../src/renderer/src/components/SettingsModal';

const DEFAULT_OBS_STATUS: ObsServerStatus = {
  running: false,
  url: null,
  port: null,
};

function createSettings(overrides?: Partial<AppSettings['appearance']>): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    platforms: { ...DEFAULT_SETTINGS.platforms },
    obsOverlay: {
      ...DEFAULT_SETTINGS.obsOverlay,
      chatBadges: { ...DEFAULT_SETTINGS.obsOverlay.chatBadges },
    },
    appearance: {
      ...DEFAULT_SETTINGS.appearance,
      chatBadges: { ...DEFAULT_SETTINGS.appearance.chatBadges },
      ...overrides,
    },
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('SettingsModal Appearance tab', () => {
  it('renders Animate Emotes checked by default in the main section and toggles live', () => {
    const onUpdateAppearance = vi.fn(async () => {});

    render(
      <SettingsModal
        isOpen
        initialTab="appearance"
        settings={createSettings()}
        obsStatus={DEFAULT_OBS_STATUS}
        onClose={vi.fn()}
        onSavePlatforms={vi.fn(async () => {})}
        onUpdateObs={vi.fn(async () => {})}
        onUpdateAppearance={onUpdateAppearance}
        onCopyToClipboard={vi.fn(async () => {})}
      />,
    );

    const animateCheckbox = screen.getByLabelText('Animate Emotes');
    expect(animateCheckbox).toBeChecked();

    fireEvent.click(animateCheckbox);
    expect(onUpdateAppearance).toHaveBeenCalledTimes(1);
    expect(onUpdateAppearance).toHaveBeenCalledWith({ animateEmotes: false });
  });

  it('starts with the Experimental dropdown collapsed', () => {
    render(
      <SettingsModal
        isOpen
        initialTab="appearance"
        settings={createSettings()}
        obsStatus={DEFAULT_OBS_STATUS}
        onClose={vi.fn()}
        onSavePlatforms={vi.fn(async () => {})}
        onUpdateObs={vi.fn(async () => {})}
        onUpdateAppearance={vi.fn(async () => {})}
        onCopyToClipboard={vi.fn(async () => {})}
      />,
    );

    const trigger = screen.getByRole('button', { name: 'Experimental' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveAttribute('aria-controls', 'settings-experimental-panel');
    expect(screen.queryByLabelText('Enable Hardware Acceleration')).not.toBeInTheDocument();
  });

  it('expands Experimental to reveal Enable Hardware Acceleration and the flicker warning', () => {
    render(
      <SettingsModal
        isOpen
        initialTab="appearance"
        settings={createSettings()}
        obsStatus={DEFAULT_OBS_STATUS}
        onClose={vi.fn()}
        onSavePlatforms={vi.fn(async () => {})}
        onUpdateObs={vi.fn(async () => {})}
        onUpdateAppearance={vi.fn(async () => {})}
        onCopyToClipboard={vi.fn(async () => {})}
      />,
    );

    const trigger = screen.getByRole('button', { name: 'Experimental' });
    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const hwCheckbox = screen.getByLabelText('Enable Hardware Acceleration');
    expect(hwCheckbox).not.toBeChecked();
    expect(screen.getByText(/May cause subtle background flickers/i)).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('updates hardwareAcceleration live and displays the restart status note after prop update', () => {
    const onUpdateAppearance = vi.fn(async () => {});
    const onClose = vi.fn();
    const onSavePlatforms = vi.fn(async () => {});
    const onUpdateObs = vi.fn(async () => {});
    const onCopyToClipboard = vi.fn(async () => {});

    const { rerender } = render(
      <SettingsModal
        isOpen
        initialTab="appearance"
        settings={createSettings({ hardwareAcceleration: false })}
        obsStatus={DEFAULT_OBS_STATUS}
        onClose={onClose}
        onSavePlatforms={onSavePlatforms}
        onUpdateObs={onUpdateObs}
        onUpdateAppearance={onUpdateAppearance}
        onCopyToClipboard={onCopyToClipboard}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Experimental' }));

    const hwCheckbox = screen.getByLabelText('Enable Hardware Acceleration');
    fireEvent.click(hwCheckbox);

    expect(onUpdateAppearance).toHaveBeenCalledTimes(1);
    expect(onUpdateAppearance).toHaveBeenCalledWith({ hardwareAcceleration: true });

    rerender(
      <SettingsModal
        isOpen
        initialTab="appearance"
        settings={createSettings({ hardwareAcceleration: true })}
        obsStatus={DEFAULT_OBS_STATUS}
        onClose={onClose}
        onSavePlatforms={onSavePlatforms}
        onUpdateObs={onUpdateObs}
        onUpdateAppearance={onUpdateAppearance}
        onCopyToClipboard={onCopyToClipboard}
      />,
    );

    expect(screen.getByLabelText('Enable Hardware Acceleration')).toBeChecked();
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(
      'Restart multichat to apply the hardware acceleration change.',
    );

    rerender(
      <SettingsModal
        isOpen
        initialTab="appearance"
        settings={createSettings({ hardwareAcceleration: false })}
        obsStatus={DEFAULT_OBS_STATUS}
        onClose={onClose}
        onSavePlatforms={onSavePlatforms}
        onUpdateObs={onUpdateObs}
        onUpdateAppearance={onUpdateAppearance}
        onCopyToClipboard={onCopyToClipboard}
      />,
    );

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
