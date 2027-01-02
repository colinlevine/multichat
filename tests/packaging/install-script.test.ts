import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const INSTALL_SCRIPT = resolve(REPO_ROOT, 'install.sh');
const REPO_ICON = resolve(REPO_ROOT, 'build/icon.png');

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function buildFakeAppImage(
  workDir: string,
  versionMarker: string,
  extraFile?: { name: string; content: string },
): string {
  const scriptPath = join(workDir, `fake-${versionMarker}.AppImage`);
  const escapedIcon = REPO_ICON.replaceAll("'", "'\"'\"'");
  const extraSetup = extraFile
    ? `printf '%s' '${extraFile.content.replaceAll("'", "'\"'\"'")}' > "squashfs-root/${extraFile.name}"\n`
    : '';

  const content = [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    'if [ "${1:-}" = "--appimage-extract" ]; then',
    '  mkdir -p squashfs-root',
    '  cat > squashfs-root/AppRun <<\'EOF\'',
    '#!/usr/bin/env bash',
    `printf 'version=${versionMarker} args=%s\\n' "$*"`,
    'EOF',
    '  chmod 0755 squashfs-root/AppRun',
    `  cp '${escapedIcon}' squashfs-root/multichat.png`,
    extraSetup.trimEnd(),
    '  exit 0',
    'fi',
    'echo "unexpected invocation: $*" >&2',
    'exit 1',
    '',
  ]
    .filter((line) => line !== undefined)
    .join('\n');

  writeFileSync(scriptPath, content, 'utf8');
  chmodSync(scriptPath, 0o755);
  return scriptPath;
}

function runInstaller(
  args: string[],
  envOverrides: Record<string, string | undefined>,
): SpawnSyncReturns<string> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.XDG_DATA_HOME;
  delete env.MULTICHAT_APPIMAGE_URL;
  delete env.MULTICHAT_ICON_URL;
  delete env.MULTICHAT_OS;
  delete env.MULTICHAT_ARCH;
  delete env.MULTICHAT_EUID;
  delete env.MULTICHAT_ALLOW_ROOT;

  for (const [key, value] of Object.entries(envOverrides)) {
    if (value === undefined) {
      delete env[key];
    } else {
      env[key] = value;
    }
  }

  return spawnSync('bash', [INSTALL_SCRIPT, ...args], {
    env,
    encoding: 'utf8',
  });
}

function hasCommand(cmd: string): boolean {
  const res = spawnSync('which', [cmd], { encoding: 'utf8' });
  return res.status === 0;
}

function validateDesktopFileIfAvailable(desktopFilePath: string): void {
  if (!hasCommand('desktop-file-validate')) {
    return;
  }
  const result = spawnSync('desktop-file-validate', [desktopFilePath], {
    encoding: 'utf8',
  });
  expect(result.status, `desktop-file-validate stderr: ${result.stderr}`).toBe(0);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

const isLinux = process.platform === 'linux';

describe('install.sh Linux no-sudo installer', () => {
  it('exists, stays <= 220 lines, and passes Linux mode + bash -n checks', () => {
    expect(existsSync(INSTALL_SCRIPT)).toBe(true);

    const lines = readFileSync(INSTALL_SCRIPT, 'utf8').trimEnd().split('\n');
    expect(lines.length).toBeLessThanOrEqual(220);

    if (isLinux) {
      const mode = statSync(INSTALL_SCRIPT).mode & 0o777;
      expect(mode).toBe(0o755);

      const syntaxCheck = spawnSync('bash', ['-n', INSTALL_SCRIPT], { encoding: 'utf8' });
      expect(syntaxCheck.status, syntaxCheck.stderr).toBe(0);
    }
  });

  if (isLinux) {
    describe('Linux execution', () => {
    it('performs a fresh install with launcher, extracted app, icon, desktop entry, and arg forwarding', () => {
    const root = createTempDir('multichat-install-fresh-');
    const homeDir = join(root, 'home');
    mkdirSync(homeDir, { recursive: true });
    const fakeAppImage = buildFakeAppImage(root, 'v1.0.0');

    const res = runInstaller([], {
      HOME: homeDir,
      MULTICHAT_OS: 'Linux',
      MULTICHAT_ARCH: 'x86_64',
      MULTICHAT_APPIMAGE_URL: `file://${fakeAppImage}`,
      PATH: process.env.PATH,
    });
    expect(res.status, `stderr: ${res.stderr}\nstdout: ${res.stdout}`).toBe(0);

    const launcherPath = join(homeDir, '.local/bin/multichat');
    const appRunPath = join(homeDir, '.local/share/multichat/app/AppRun');
    const iconPath = join(homeDir, '.local/share/icons/hicolor/512x512/apps/multichat.png');
    const desktopPath = join(homeDir, '.local/share/applications/multichat.desktop');

    expect(existsSync(launcherPath)).toBe(true);
    expect(statSync(launcherPath).mode & 0o777).toBe(0o755);
    expect(existsSync(appRunPath)).toBe(true);
    expect(existsSync(iconPath)).toBe(true);
    expect(existsSync(desktopPath)).toBe(true);

    expect(readFileSync(iconPath).equals(readFileSync(REPO_ICON))).toBe(true);

    const desktopContent = readFileSync(desktopPath, 'utf8');
    expect(desktopContent).toContain('[Desktop Entry]');
    expect(desktopContent).toContain('Version=1.0');
    expect(desktopContent).toContain('Type=Application');
    expect(desktopContent).toContain('Name=multichat');
    expect(desktopContent).toContain('GenericName=Multi-Platform Stream Chat');
    expect(desktopContent).toContain(
      'Comment=Real-time multi-stream chat viewer for Twitch, YouTube, and X',
    );
    expect(desktopContent).toContain(`Exec=${launcherPath} %U`);
    expect(desktopContent).toContain('Icon=multichat');
    expect(desktopContent).toContain('Terminal=false');
    expect(desktopContent).toContain('Categories=Network;Chat;');
    expect(desktopContent).toContain('Keywords=twitch;youtube;x;chat;stream;obs;');
    expect(desktopContent).toContain('StartupWMClass=multichat');
    expect(desktopContent).toContain('StartupNotify=true');

    validateDesktopFileIfAvailable(desktopPath);

    const launchRes = spawnSync(launcherPath, ['--channel', 'twitch:shroud'], {
      encoding: 'utf8',
    });
    expect(launchRes.status, launchRes.stderr).toBe(0);
    expect(launchRes.stdout.trim()).toBe('version=v1.0.0 args=--channel twitch:shroud');
  });

  it('performs an idempotent upgrade replacing stale files without leftover temp dirs', () => {
    const root = createTempDir('multichat-install-upgrade-');
    const homeDir = join(root, 'home');
    mkdirSync(homeDir, { recursive: true });

    const fakeV1 = buildFakeAppImage(root, 'v1.0.0', {
      name: 'stale-v1.txt',
      content: 'old-payload',
    });
    const fakeV2 = buildFakeAppImage(root, 'v2.0.0', {
      name: 'fresh-v2.txt',
      content: 'new-payload',
    });

    const first = runInstaller([], {
      HOME: homeDir,
      MULTICHAT_OS: 'Linux',
      MULTICHAT_ARCH: 'x86_64',
      MULTICHAT_APPIMAGE_URL: `file://${fakeV1}`,
    });
    expect(first.status, first.stderr).toBe(0);
    expect(existsSync(join(homeDir, '.local/share/multichat/app/stale-v1.txt'))).toBe(true);

    const second = runInstaller([], {
      HOME: homeDir,
      MULTICHAT_OS: 'Linux',
      MULTICHAT_ARCH: 'x86_64',
      MULTICHAT_APPIMAGE_URL: `file://${fakeV2}`,
    });
    expect(second.status, second.stderr).toBe(0);

    const appRoot = join(homeDir, '.local/share/multichat');
    expect(readdirSync(appRoot)).toEqual(['app']);
    expect(existsSync(join(appRoot, 'app/stale-v1.txt'))).toBe(false);
    expect(existsSync(join(appRoot, 'app/fresh-v2.txt'))).toBe(true);

    const launcherPath = join(homeDir, '.local/bin/multichat');
    const launchRes = spawnSync(launcherPath, ['--upgraded'], { encoding: 'utf8' });
    expect(launchRes.status, launchRes.stderr).toBe(0);
    expect(launchRes.stdout.trim()).toBe('version=v2.0.0 args=--upgraded');
  });

  it('handles $HOME paths containing spaces with valid XDG quoting and clean launching', () => {
    const root = createTempDir('multichat-install-spaces-');
    const homeDir = join(root, 'My Home Dir');
    mkdirSync(homeDir, { recursive: true });
    const fakeAppImage = buildFakeAppImage(root, 'v1.2.3');

    const res = runInstaller([], {
      HOME: homeDir,
      MULTICHAT_OS: 'Linux',
      MULTICHAT_ARCH: 'x86_64',
      MULTICHAT_APPIMAGE_URL: `file://${fakeAppImage}`,
    });
    expect(res.status, res.stderr).toBe(0);

    const launcherPath = join(homeDir, '.local/bin/multichat');
    const desktopPath = join(homeDir, '.local/share/applications/multichat.desktop');
    const desktopContent = readFileSync(desktopPath, 'utf8');

    expect(desktopContent).toContain(`Exec="${launcherPath}" %U`);
    validateDesktopFileIfAvailable(desktopPath);

    const launchRes = spawnSync(launcherPath, ['arg one', 'arg two'], { encoding: 'utf8' });
    expect(launchRes.status, launchRes.stderr).toBe(0);
    expect(launchRes.stdout.trim()).toBe('version=v1.2.3 args=arg one arg two');
  });

  it('uninstalls cleanly and is idempotent when run twice', () => {
    const root = createTempDir('multichat-install-uninstall-');
    const homeDir = join(root, 'home');
    mkdirSync(homeDir, { recursive: true });
    const fakeAppImage = buildFakeAppImage(root, 'v1.0.0');

    const installRes = runInstaller([], {
      HOME: homeDir,
      MULTICHAT_OS: 'Linux',
      MULTICHAT_ARCH: 'x86_64',
      MULTICHAT_APPIMAGE_URL: `file://${fakeAppImage}`,
    });
    expect(installRes.status, installRes.stderr).toBe(0);

    const paths = [
      join(homeDir, '.local/bin/multichat'),
      join(homeDir, '.local/share/multichat'),
      join(homeDir, '.local/share/applications/multichat.desktop'),
      join(homeDir, '.local/share/icons/hicolor/512x512/apps/multichat.png'),
    ];
    for (const p of paths) {
      expect(existsSync(p)).toBe(true);
    }

    const uninstallFirst = runInstaller(['--uninstall'], { HOME: homeDir });
    expect(uninstallFirst.status, uninstallFirst.stderr).toBe(0);
    for (const p of paths) {
      expect(existsSync(p)).toBe(false);
    }

    const uninstallSecond = runInstaller(['--uninstall'], { HOME: homeDir });
    expect(uninstallSecond.status, uninstallSecond.stderr).toBe(0);
  });

  it('handles --help, unknown flags, unsupported OS, and unsupported architecture', () => {
    const helpRes = runInstaller(['--help'], {});
    expect(helpRes.status).toBe(0);
    expect(helpRes.stdout).toContain('Usage:');
    expect(helpRes.stdout).toContain('--uninstall');

    const unknownRes = runInstaller(['--bogus-flag'], {});
    expect(unknownRes.status).not.toBe(0);
    expect(unknownRes.stderr).toContain('unknown option');

    const darwinRes = runInstaller([], {
      MULTICHAT_OS: 'Darwin',
      MULTICHAT_ARCH: 'x86_64',
    });
    expect(darwinRes.status).not.toBe(0);
    expect(darwinRes.stderr).toContain('unsupported OS');
    expect(darwinRes.stderr).toContain('Darwin');

    const armRes = runInstaller([], {
      MULTICHAT_OS: 'Linux',
      MULTICHAT_ARCH: 'aarch64',
    });
    expect(armRes.status).not.toBe(0);
    expect(armRes.stderr).toContain('unsupported architecture');
    expect(armRes.stderr).toContain('aarch64');

    const rootRes = runInstaller([], {
      MULTICHAT_OS: 'Linux',
      MULTICHAT_ARCH: 'x86_64',
      MULTICHAT_EUID: '0',
    });
    expect(rootRes.status).not.toBe(0);
    expect(rootRes.stderr).toContain('do not run as root/sudo');

    const httpRes = runInstaller([], {
      HOME: createTempDir('multichat-install-http-'),
      MULTICHAT_OS: 'Linux',
      MULTICHAT_ARCH: 'x86_64',
      MULTICHAT_APPIMAGE_URL: 'http://example.com/multichat.AppImage',
    });
    expect(httpRes.status).not.toBe(0);
    expect(httpRes.stderr).toContain('refusing insecure download URL');

    const newlineHomeRes = runInstaller([], {
      HOME: '/tmp/bad\nhome',
      MULTICHAT_OS: 'Linux',
      MULTICHAT_ARCH: 'x86_64',
    });
    expect(newlineHomeRes.status).not.toBe(0);
    expect(newlineHomeRes.stderr).toContain('must not contain newlines');
  });
    });
  }
});
