// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SettingsNumberField } from '../../src/renderer/src/components/SettingsNumberField';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('SettingsNumberField', () => {
  it('commits changed finite numbers on blur and avoids duplicate commits', async () => {
    const onCommit = vi.fn(async () => {});
    const { rerender } = render(
      <SettingsNumberField id="font-size" label="Font Size (px)" value={14} min={8} onCommit={onCommit} />,
    );

    const input = screen.getByLabelText('Font Size (px)');
    expect(input).toHaveValue(14);

    fireEvent.change(input, { target: { value: '24' } });
    expect(onCommit).not.toHaveBeenCalled();

    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(24);

    // Repeated blur without new edits does not re-commit
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledTimes(1);

    rerender(
      <SettingsNumberField id="font-size" label="Font Size (px)" value={24} min={8} onCommit={onCommit} />,
    );
    await waitFor(() => {
      expect(input).toHaveValue(24);
    });
  });

  it('commits on Enter and snaps back to clamped persisted value after commit resolves', async () => {
    const onCommit = vi.fn(async () => {});
    render(
      <SettingsNumberField id="font-size" label="Font Size (px)" value={8} min={8} onCommit={onCommit} />,
    );

    const input = screen.getByLabelText('Font Size (px)');
    fireEvent.change(input, { target: { value: '2' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(2);

    // Persisted value stayed 8 (clamped); input snaps cleanly back to 8
    await waitFor(() => {
      expect(input).toHaveValue(8);
    });
  });

  it('reverts empty or unchanged inputs on blur without calling onCommit', () => {
    const onCommit = vi.fn();
    render(
      <SettingsNumberField id="port" label="Port" value={47821} min={1024} max={65535} mono onCommit={onCommit} />,
    );

    const input = screen.getByLabelText('Port');
    expect(input).toHaveClass('field-input--mono');

    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect(onCommit).not.toHaveBeenCalled();
    expect(input).toHaveValue(47821);

    fireEvent.change(input, { target: { value: '47821' } });
    fireEvent.blur(input);
    expect(onCommit).not.toHaveBeenCalled();
    expect(input).toHaveValue(47821);
  });

  it('reverts dirty draft on Escape and stops propagation without calling onCommit', () => {
    const onCommit = vi.fn();
    const onParentKeyDown = vi.fn();

    render(
      <div onKeyDown={onParentKeyDown}>
        <SettingsNumberField id="buffer" label="Buffer Size" value={500} min={50} max={5000} onCommit={onCommit} />
      </div>,
    );

    const input = screen.getByLabelText('Buffer Size');
    fireEvent.change(input, { target: { value: '1200' } });
    fireEvent.keyDown(input, { key: 'Escape' });

    expect(onCommit).not.toHaveBeenCalled();
    expect(onParentKeyDown).not.toHaveBeenCalled();
    expect(input).toHaveValue(500);

    // Second Escape when clean bubbles normally
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onParentKeyDown).toHaveBeenCalledTimes(1);
  });

  it('flushes pending edits via registerFlush without waiting for blur', () => {
    const onCommit = vi.fn();
    const flushers = new Set<() => void>();
    const registerFlush = (fn: () => void) => {
      flushers.add(fn);
      return () => {
        flushers.delete(fn);
      };
    };

    const { unmount } = render(
      <SettingsNumberField
        id="fade"
        label="Fade After"
        value={0}
        min={0}
        max={3600}
        onCommit={onCommit}
        registerFlush={registerFlush}
      />,
    );

    const input = screen.getByLabelText('Fade After');
    fireEvent.change(input, { target: { value: '45' } });
    expect(onCommit).not.toHaveBeenCalled();

    for (const flush of flushers) flush();
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(45);

    unmount();
    expect(flushers.size).toBe(0);
  });
});
