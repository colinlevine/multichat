export interface GraphicsAppLike {
  disableHardwareAcceleration(): void;
  commandLine: {
    appendSwitch(switchName: string, value?: string): void;
  };
}

export interface ConfigureGraphicsOptions {
  hardwareAcceleration?: boolean;
  argv?: readonly string[];
  env?: Readonly<Record<string, string | undefined>>;
  platform?: NodeJS.Platform;
}

export interface GraphicsConfigResult {
  hardwareAccelerationEnabled: boolean;
  source: 'cli-enable' | 'cli-disable' | 'env-enable' | 'setting' | 'default';
  switchesApplied: string[];
}

export function configureGraphics(
  appLike: GraphicsAppLike,
  options: ConfigureGraphicsOptions = {},
): GraphicsConfigResult {
  const argv = options.argv ?? process.argv;
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;

  let hardwareAccelerationEnabled = false;
  let source: GraphicsConfigResult['source'] =
    options.hardwareAcceleration === false ? 'setting' : 'default';

  if (argv.includes('--disable-gpu')) {
    hardwareAccelerationEnabled = false;
    source = 'cli-disable';
  } else if (argv.includes('--enable-gpu')) {
    hardwareAccelerationEnabled = true;
    source = 'cli-enable';
  } else if (env.MULTICHAT_ENABLE_GPU === '1' || env.MULTICHAT_ENABLE_GPU === 'true') {
    hardwareAccelerationEnabled = true;
    source = 'env-enable';
  } else if (options.hardwareAcceleration === true) {
    hardwareAccelerationEnabled = true;
    source = 'setting';
  }

  const switchesApplied: string[] = [];
  const applySwitch = (switchName: string, value?: string): void => {
    if (value === undefined) {
      appLike.commandLine.appendSwitch(switchName);
      switchesApplied.push(switchName);
    } else {
      appLike.commandLine.appendSwitch(switchName, value);
      switchesApplied.push(`${switchName}=${value}`);
    }
  };

  applySwitch('force-color-profile', 'srgb');

  if (!hardwareAccelerationEnabled) {
    appLike.disableHardwareAcceleration();
    applySwitch('disable-gpu-compositing');
    if (platform === 'win32') {
      applySwitch('disable-direct-composition');
    }
  }

  return { hardwareAccelerationEnabled, source, switchesApplied };
}
