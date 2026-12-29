import { describe, expect, it, vi } from 'vitest';
import { configureGraphics, type GraphicsAppLike } from '../../src/main/graphics';

function createMockApp() {
  const disableHardwareAcceleration = vi.fn();
  const appendSwitch = vi.fn();
  const appLike: GraphicsAppLike = {
    disableHardwareAcceleration,
    commandLine: { appendSwitch },
  };
  return { appLike, disableHardwareAcceleration, appendSwitch };
}

describe('configureGraphics', () => {
  it('disables hardware acceleration and Windows DirectComposition by default on win32', () => {
    const { appLike, disableHardwareAcceleration, appendSwitch } = createMockApp();

    const result = configureGraphics(appLike, {
      argv: ['multichat'],
      env: {},
      platform: 'win32',
    });

    expect(result).toEqual({
      hardwareAccelerationEnabled: false,
      source: 'default',
      switchesApplied: [
        'force-color-profile=srgb',
        'disable-gpu-compositing',
        'disable-direct-composition',
      ],
    });
    expect(disableHardwareAcceleration).toHaveBeenCalledTimes(1);
    expect(appendSwitch.mock.calls).toEqual([
      ['force-color-profile', 'srgb'],
      ['disable-gpu-compositing'],
      ['disable-direct-composition'],
    ]);
  });

  it.each(['darwin', 'linux'] as const)(
    'disables hardware acceleration without disable-direct-composition by default on %s',
    (platform) => {
      const { appLike, disableHardwareAcceleration, appendSwitch } = createMockApp();

      const result = configureGraphics(appLike, {
        argv: ['multichat'],
        env: {},
        platform,
      });

      expect(result).toEqual({
        hardwareAccelerationEnabled: false,
        source: 'default',
        switchesApplied: ['force-color-profile=srgb', 'disable-gpu-compositing'],
      });
      expect(disableHardwareAcceleration).toHaveBeenCalledTimes(1);
      expect(appendSwitch.mock.calls).toEqual([
        ['force-color-profile', 'srgb'],
        ['disable-gpu-compositing'],
      ]);
    },
  );

  it('records source as setting when hardwareAcceleration is explicitly false', () => {
    const { appLike, disableHardwareAcceleration, appendSwitch } = createMockApp();

    const result = configureGraphics(appLike, {
      hardwareAcceleration: false,
      argv: ['multichat'],
      env: {},
      platform: 'win32',
    });

    expect(result).toEqual({
      hardwareAccelerationEnabled: false,
      source: 'setting',
      switchesApplied: [
        'force-color-profile=srgb',
        'disable-gpu-compositing',
        'disable-direct-composition',
      ],
    });
    expect(disableHardwareAcceleration).toHaveBeenCalledTimes(1);
    expect(appendSwitch.mock.calls).toEqual([
      ['force-color-profile', 'srgb'],
      ['disable-gpu-compositing'],
      ['disable-direct-composition'],
    ]);
  });

  it.each(['win32', 'darwin', 'linux'] as const)(
    'enables hardware acceleration from persisted setting on %s while keeping force-color-profile=srgb',
    (platform) => {
      const { appLike, disableHardwareAcceleration, appendSwitch } = createMockApp();

      const result = configureGraphics(appLike, {
        hardwareAcceleration: true,
        argv: ['multichat'],
        env: {},
        platform,
      });

      expect(result).toEqual({
        hardwareAccelerationEnabled: true,
        source: 'setting',
        switchesApplied: ['force-color-profile=srgb'],
      });
      expect(disableHardwareAcceleration).not.toHaveBeenCalled();
      expect(appendSwitch.mock.calls).toEqual([['force-color-profile', 'srgb']]);
    },
  );

  it('enables hardware acceleration when --enable-gpu is passed even if setting is false', () => {
    const { appLike, disableHardwareAcceleration, appendSwitch } = createMockApp();

    const result = configureGraphics(appLike, {
      hardwareAcceleration: false,
      argv: ['multichat', '--enable-gpu'],
      env: {},
      platform: 'win32',
    });

    expect(result).toEqual({
      hardwareAccelerationEnabled: true,
      source: 'cli-enable',
      switchesApplied: ['force-color-profile=srgb'],
    });
    expect(disableHardwareAcceleration).not.toHaveBeenCalled();
    expect(appendSwitch.mock.calls).toEqual([['force-color-profile', 'srgb']]);
  });

  it('gives --disable-gpu highest precedence over --enable-gpu, env, and persisted setting', () => {
    const { appLike, disableHardwareAcceleration, appendSwitch } = createMockApp();

    const result = configureGraphics(appLike, {
      hardwareAcceleration: true,
      argv: ['multichat', '--enable-gpu', '--disable-gpu'],
      env: { MULTICHAT_ENABLE_GPU: '1' },
      platform: 'win32',
    });

    expect(result).toEqual({
      hardwareAccelerationEnabled: false,
      source: 'cli-disable',
      switchesApplied: [
        'force-color-profile=srgb',
        'disable-gpu-compositing',
        'disable-direct-composition',
      ],
    });
    expect(disableHardwareAcceleration).toHaveBeenCalledTimes(1);
    expect(appendSwitch.mock.calls).toEqual([
      ['force-color-profile', 'srgb'],
      ['disable-gpu-compositing'],
      ['disable-direct-composition'],
    ]);
  });

  it.each(['1', 'true'] as const)(
    'enables hardware acceleration when MULTICHAT_ENABLE_GPU=%s overrides setting=false',
    (envVal) => {
      const { appLike, disableHardwareAcceleration, appendSwitch } = createMockApp();

      const result = configureGraphics(appLike, {
        hardwareAcceleration: false,
        argv: ['multichat'],
        env: { MULTICHAT_ENABLE_GPU: envVal },
        platform: 'win32',
      });

      expect(result).toEqual({
        hardwareAccelerationEnabled: true,
        source: 'env-enable',
        switchesApplied: ['force-color-profile=srgb'],
      });
      expect(disableHardwareAcceleration).not.toHaveBeenCalled();
      expect(appendSwitch.mock.calls).toEqual([['force-color-profile', 'srgb']]);
    },
  );

  it('ignores non-truthy MULTICHAT_ENABLE_GPU values', () => {
    const { appLike, disableHardwareAcceleration } = createMockApp();

    const result = configureGraphics(appLike, {
      hardwareAcceleration: false,
      argv: ['multichat'],
      env: { MULTICHAT_ENABLE_GPU: '0' },
      platform: 'linux',
    });

    expect(result).toEqual({
      hardwareAccelerationEnabled: false,
      source: 'setting',
      switchesApplied: ['force-color-profile=srgb', 'disable-gpu-compositing'],
    });
    expect(disableHardwareAcceleration).toHaveBeenCalledTimes(1);
  });
});
