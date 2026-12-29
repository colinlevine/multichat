// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AppSettings, ObsServerStatus } from '../../src/shared/types';
import { DEFAULT_SETTINGS } from '../../src/shared/validation';
import { SettingsModal } from '../../src/renderer/src/components/SettingsModal';

const DEFAULT_OBS_STATUS: ObsServerStatus = {
  running: false,
  url: null,
  port: null,
};

interface SettingsOverrides {
  platforms?: Partial<AppSettings['platforms']>;
  obsOverlay?: Partial<AppSettings['obsOverlay']>;
  appearance?: Partial<AppSettings['appearance']>;
}

function createSettings(
  overrides?: Partial<AppSettings['appearance']> | SettingsOverrides,
): AppSettings {
  const isStructured =
    overrides !== undefined &&
    ('platforms' in overrides || 'obsOverlay' in overrides || 'appearance' in overrides);

  const structured: SettingsOverrides = isStructured
    ? (overrides as SettingsOverrides)
    : { appearance: overrides as Partial<AppSettings['appearance']> | undefined };

  return {
    ...DEFAULT_SETTINGS,
    platforms: { ...DEFAULT_SETTINGS.platforms, ...structured.platforms },
    obsOverlay: {
      ...DEFAULT_SETTINGS.obsOverlay,
      chatBadges: { ...DEFAULT_SETTINGS.obsOverlay.chatBadges },
      ...structured.obsOverlay,
    },
    appearance: {
      ...DEFAULT_SETTINGS.appearance,
      chatBadges: { ...DEFAULT_SETTINGS.appearance.chatBadges },
      ...structured.appearance,
    },
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('SettingsModal Appearance tab', () => {
  it('renders Animate Emotes checked by default in the main section and toggles live', async () => {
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

    const saveStatus = screen.getByTestId('settings-save-status');
    await waitFor(() => {
      expect(saveStatus).toHaveTextContent('Saved');
      expect(saveStatus).toHaveClass('modal-save-badge--visible');
    });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('has zero Apply buttons on Appearance and OBS tabs', () => {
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

    expect(screen.queryByRole('button', { name: /apply appearance/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /apply overlay settings/i })).not.toBeInTheDocument();
    expect(document.querySelector('.modal-body form')).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: /obs browser source/i }));

    expect(screen.queryByRole('button', { name: /apply overlay settings/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /apply appearance/i })).not.toBeInTheDocument();
    expect(document.querySelector('.modal-body form')).toBeNull();
  });

  it('commits Appearance numeric fields on blur and Enter, shows transient Saved badge, and snaps back invalid or clamped values', async () => {
    const onUpdateAppearance = vi.fn(async () => {});
    const props = {
      isOpen: true,
      initialTab: 'appearance' as const,
      obsStatus: DEFAULT_OBS_STATUS,
      onClose: vi.fn(),
      onSavePlatforms: vi.fn(async () => {}),
      onUpdateObs: vi.fn(async () => {}),
      onUpdateAppearance,
      onCopyToClipboard: vi.fn(async () => {}),
    };

    const { rerender } = render(
      <SettingsModal {...props} settings={createSettings({ fontSize: 14, maxBufferMessages: 500 })} />,
    );

    const fontInput = screen.getByLabelText('Font Size (px)');
    const bufferInput = screen.getByLabelText('Buffer Size (messages)');
    const saveStatus = screen.getByTestId('settings-save-status');

    expect(saveStatus).toHaveTextContent('');
    expect(saveStatus).not.toHaveClass('modal-save-badge--visible');

    // Typing does not commit mid-keystroke; blur commits
    fireEvent.change(fontInput, { target: { value: '20' } });
    expect(onUpdateAppearance).not.toHaveBeenCalled();

    fireEvent.blur(fontInput);
    expect(onUpdateAppearance).toHaveBeenCalledTimes(1);
    expect(onUpdateAppearance).toHaveBeenCalledWith({ fontSize: 20 });

    await waitFor(() => {
      expect(saveStatus).toHaveTextContent('Saved');
      expect(saveStatus).toHaveClass('modal-save-badge--visible');
    });

    rerender(
      <SettingsModal {...props} settings={createSettings({ fontSize: 20, maxBufferMessages: 500 })} />,
    );

    // Enter commits Buffer Size
    fireEvent.change(bufferInput, { target: { value: '1200' } });
    expect(onUpdateAppearance).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(bufferInput, { key: 'Enter' });
    expect(onUpdateAppearance).toHaveBeenCalledTimes(2);
    expect(onUpdateAppearance).toHaveBeenLastCalledWith({ maxBufferMessages: 1200 });

    rerender(
      <SettingsModal
        {...props}
        settings={createSettings({ fontSize: 20, maxBufferMessages: 1200 })}
      />,
    );

    // Empty/invalid input reverts cleanly without calling onUpdateAppearance
    fireEvent.change(fontInput, { target: { value: '' } });
    fireEvent.blur(fontInput);
    expect(onUpdateAppearance).toHaveBeenCalledTimes(2);
    expect(fontInput).toHaveValue(20);

    // Out-of-range value commits and snaps cleanly back to clamped persisted prop
    fireEvent.change(bufferInput, { target: { value: '99999' } });
    fireEvent.blur(bufferInput);
    expect(onUpdateAppearance).toHaveBeenCalledTimes(3);
    expect(onUpdateAppearance).toHaveBeenLastCalledWith({ maxBufferMessages: 99999 });

    rerender(
      <SettingsModal
        {...props}
        settings={createSettings({ fontSize: 20, maxBufferMessages: 5000 })}
      />,
    );

    await waitFor(() => {
      expect(bufferInput).toHaveValue(5000);
    });
  });

  it('clears the transient Saved header badge after the feedback timeout', async () => {
    vi.useFakeTimers();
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

    await act(async () => {
      fireEvent.click(screen.getByLabelText('Compact Mode'));
      await Promise.resolve();
    });

    const saveStatus = screen.getByTestId('settings-save-status');
    expect(saveStatus).toHaveTextContent('Saved');
    expect(saveStatus).toHaveClass('modal-save-badge--visible');

    act(() => {
      vi.advanceTimersByTime(1900);
    });

    expect(saveStatus).toHaveTextContent('');
    expect(saveStatus).not.toHaveClass('modal-save-badge--visible');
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
    expect(hwCheckbox).toBeChecked();
    expect(screen.getByText(/subtle background flickers/i)).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('updates hardwareAcceleration live and displays the restart status note after prop update', async () => {
    const onUpdateAppearance = vi.fn(async () => {});
    const onClose = vi.fn();
    const onSavePlatforms = vi.fn(async () => {});
    const onUpdateObs = vi.fn(async () => {});
    const onCopyToClipboard = vi.fn(async () => {});

    const { rerender } = render(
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

    fireEvent.click(screen.getByRole('button', { name: 'Experimental' }));

    const hwCheckbox = screen.getByLabelText('Enable Hardware Acceleration');
    fireEvent.click(hwCheckbox);

    expect(onUpdateAppearance).toHaveBeenCalledTimes(1);
    expect(onUpdateAppearance).toHaveBeenCalledWith({ hardwareAcceleration: false });
    await waitFor(() => {
      expect(screen.getByTestId('settings-save-status')).toHaveTextContent('Saved');
    });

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

    expect(screen.getByLabelText('Enable Hardware Acceleration')).not.toBeChecked();
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(
      'Restart multichat to apply the hardware acceleration change.',
    );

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

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});

describe('SettingsModal OBS tab and modal flushing', () => {
  it('commits OBS numeric fields on blur and Enter without committing mid-typing', async () => {
    const onUpdateObs = vi.fn(async () => {});

    render(
      <SettingsModal
        isOpen
        initialTab="obs"
        settings={createSettings()}
        obsStatus={DEFAULT_OBS_STATUS}
        onClose={vi.fn()}
        onSavePlatforms={vi.fn(async () => {})}
        onUpdateObs={onUpdateObs}
        onUpdateAppearance={vi.fn(async () => {})}
        onCopyToClipboard={vi.fn(async () => {})}
      />,
    );

    const portInput = screen.getByLabelText('Port');
    const fontInput = screen.getByLabelText('Font Size (px)');
    const maxMessagesInput = screen.getByLabelText('Max Messages');
    const fadeInput = screen.getByLabelText('Fade After (seconds)');

    fireEvent.change(portInput, { target: { value: '4' } });
    fireEvent.change(portInput, { target: { value: '48000' } });
    expect(onUpdateObs).not.toHaveBeenCalled();

    fireEvent.blur(portInput);
    expect(onUpdateObs).toHaveBeenCalledWith({ port: 48000 });

    fireEvent.change(fontInput, { target: { value: '24' } });
    fireEvent.keyDown(fontInput, { key: 'Enter' });
    expect(onUpdateObs).toHaveBeenCalledWith({ fontSize: 24 });

    fireEvent.change(maxMessagesInput, { target: { value: '80' } });
    fireEvent.blur(maxMessagesInput);
    expect(onUpdateObs).toHaveBeenCalledWith({ maxMessages: 80 });

    fireEvent.change(fadeInput, { target: { value: '45' } });
    fireEvent.keyDown(fadeInput, { key: 'Enter' });
    expect(onUpdateObs).toHaveBeenCalledWith({ fadeAfterSeconds: 45 });

    await waitFor(() => {
      expect(screen.getByTestId('settings-save-status')).toHaveTextContent('Saved');
    });
  });

  it('flushes pending OBS numeric edits on tab switch and modal close', async () => {
    const onUpdateObs = vi.fn(async () => {});
    const onClose = vi.fn();

    render(
      <SettingsModal
        isOpen
        initialTab="obs"
        settings={createSettings()}
        obsStatus={DEFAULT_OBS_STATUS}
        onClose={onClose}
        onSavePlatforms={vi.fn(async () => {})}
        onUpdateObs={onUpdateObs}
        onUpdateAppearance={vi.fn(async () => {})}
        onCopyToClipboard={vi.fn(async () => {})}
      />,
    );

    // Edit Port without blurring, then switch tabs -> flushes before unmount
    const portInput = screen.getByLabelText('Port');
    fireEvent.change(portInput, { target: { value: '49000' } });
    expect(onUpdateObs).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('tab', { name: /appearance/i }));
    expect(onUpdateObs).toHaveBeenCalledTimes(1);
    expect(onUpdateObs).toHaveBeenCalledWith({ port: 49000 });
    await waitFor(() => {
      expect(screen.getByTestId('settings-save-status')).toHaveTextContent('Saved');
    });

    // Switch back to OBS, edit Fade After, then click close button (×) -> flushes and closes
    fireEvent.click(screen.getByRole('tab', { name: /obs browser source/i }));
    const fadeInput = screen.getByLabelText('Fade After (seconds)');
    fireEvent.change(fadeInput, { target: { value: '30' } });
    expect(onUpdateObs).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /close settings/i }));
      await Promise.resolve();
    });
    expect(onUpdateObs).toHaveBeenCalledTimes(2);
    expect(onUpdateObs).toHaveBeenLastCalledWith({ fadeAfterSeconds: 30 });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('reverts a dirty numeric draft on first Escape without closing, then closes on second Escape', () => {
    const onUpdateObs = vi.fn(async () => {});
    const onClose = vi.fn();

    render(
      <SettingsModal
        isOpen
        initialTab="obs"
        settings={createSettings({ obsOverlay: { port: 47821 } })}
        obsStatus={DEFAULT_OBS_STATUS}
        onClose={onClose}
        onSavePlatforms={vi.fn(async () => {})}
        onUpdateObs={onUpdateObs}
        onUpdateAppearance={vi.fn(async () => {})}
        onCopyToClipboard={vi.fn(async () => {})}
      />,
    );

    const portInput = screen.getByLabelText('Port');
    fireEvent.change(portInput, { target: { value: '49999' } });
    expect(portInput).toHaveValue(49999);

    // First Escape reverts the draft and keeps modal open
    fireEvent.keyDown(portInput, { key: 'Escape' });
    expect(portInput).toHaveValue(47821);
    expect(onUpdateObs).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    // Second Escape closes the modal
    fireEvent.keyDown(portInput, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onUpdateObs).not.toHaveBeenCalled();
  });
});

describe('SettingsModal Channels tab', () => {
  it('disables Save channels when unchanged and enables it once a normalized handle changes', async () => {
    const onSavePlatforms = vi.fn(async () => {});
    const onClose = vi.fn();

    render(
      <SettingsModal
        isOpen
        initialTab="channels"
        settings={createSettings({
          platforms: { twitch: 'shroud', youtube: '@lofi_girl', x: '' },
        })}
        obsStatus={DEFAULT_OBS_STATUS}
        onClose={onClose}
        onSavePlatforms={onSavePlatforms}
        onUpdateObs={vi.fn(async () => {})}
        onUpdateAppearance={vi.fn(async () => {})}
        onCopyToClipboard={vi.fn(async () => {})}
      />,
    );

    const saveBtn = screen.getByRole('button', { name: /save channels/i });
    const twitchInput = screen.getByLabelText('Twitch');

    expect(saveBtn).toBeDisabled();

    // Equivalent normalized value stays disabled
    fireEvent.change(twitchInput, { target: { value: '  SHROUD  ' } });
    expect(saveBtn).toBeDisabled();

    // Actual channel change enables Save channels
    fireEvent.change(twitchInput, { target: { value: 'tarik' } });
    expect(saveBtn).toBeEnabled();

    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(onSavePlatforms).toHaveBeenCalledWith({
        twitch: 'tarik',
        youtube: '@lofi_girl',
        x: '',
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('renders the Close settings button with a symmetric SVG icon instead of a text glyph', () => {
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

    const closeBtn = screen.getByRole('button', { name: 'Close settings' });
    expect(closeBtn.textContent).toBe('');
    const svg = closeBtn.querySelector('svg[aria-hidden="true"]');
    expect(svg).not.toBeNull();
    expect(svg?.querySelectorAll('rect')).toHaveLength(2);
  });
});
