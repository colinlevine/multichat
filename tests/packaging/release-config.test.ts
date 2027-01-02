import { accessSync, constants, existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function buildCrcTable(): Uint32Array {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
}

const CRC_TABLE = buildCrcTable();

function crc32(buffer: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    c = CRC_TABLE[(c ^ buffer[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function readRepoFile(relativePath: string): string {
  return readFileSync(resolve(REPO_ROOT, relativePath), 'utf8');
}

describe('cross-platform packaging assets and release workflow', () => {
  it('provides a valid 512x512 RGBA PNG icon at build/icon.png', () => {
    const iconPath = resolve(REPO_ROOT, 'build/icon.png');
    expect(existsSync(iconPath)).toBe(true);

    const bytes = readFileSync(iconPath);
    expect(bytes.length).toBeGreaterThan(33);
    expect(bytes.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);

    let offset = 8;
    const chunks: Array<{ type: string; data: Buffer }> = [];

    while (offset < bytes.length) {
      const length = bytes.readUInt32BE(offset);
      const type = bytes.subarray(offset + 4, offset + 8).toString('ascii');
      const dataStart = offset + 8;
      const dataEnd = dataStart + length;
      const expectedCrc = bytes.readUInt32BE(dataEnd);
      const actualCrc = crc32(bytes.subarray(offset + 4, dataEnd));

      expect(actualCrc).toBe(expectedCrc);
      chunks.push({ type, data: bytes.subarray(dataStart, dataEnd) });
      offset = dataEnd + 4;
    }

    expect(offset).toBe(bytes.length);
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(chunks[0]?.type).toBe('IHDR');
    expect(chunks[chunks.length - 1]?.type).toBe('IEND');

    const ihdr = chunks[0]!.data;
    expect(ihdr.length).toBe(13);
    expect(ihdr.readUInt32BE(0)).toBe(512);
    expect(ihdr.readUInt32BE(4)).toBe(512);
    expect(ihdr[8]).toBe(8); // 8-bit channel depth
    expect(ihdr[9]).toBe(6); // RGBA color type

    const idatData = Buffer.concat(
      chunks.filter((chunk) => chunk.type === 'IDAT').map((chunk) => chunk.data),
    );
    expect(idatData.length).toBeGreaterThan(0);

    const rawPixels = inflateSync(idatData);
    expect(rawPixels.length).toBe(512 * (1 + 512 * 4));
  });

  it('configures required macOS hardened runtime and networking entitlements', () => {
    const plistPath = resolve(REPO_ROOT, 'build/entitlements.mac.plist');
    expect(existsSync(plistPath)).toBe(true);

    const plist = readRepoFile('build/entitlements.mac.plist');
    expect(plist).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(plist).toContain('Apple//DTD PLIST 1.0//EN');
    expect(plist).toContain('<plist version="1.0">');
    expect(plist).toContain('<dict>');
    expect(plist).toContain('</dict>');
    expect(plist).toContain('</plist>');

    const requiredEntitlements = [
      'com.apple.security.cs.allow-jit',
      'com.apple.security.cs.allow-unsigned-executable-memory',
      'com.apple.security.cs.allow-dyld-environment-variables',
      'com.apple.security.network.client',
      'com.apple.security.network.server',
    ];

    for (const entitlement of requiredEntitlements) {
      const pattern = new RegExp(`<key>${entitlement.replaceAll('.', '\\.')}</key>\\s*<true/>`);
      expect(plist).toMatch(pattern);
    }
  });

  it('defines a cross-platform GitHub Actions release workflow on Node 24', () => {
    const workflowPath = resolve(REPO_ROOT, '.github/workflows/release.yml');
    expect(existsSync(workflowPath)).toBe(true);

    const workflow = readRepoFile('.github/workflows/release.yml');
    expect(workflow).toMatch(/tags:\s*\n\s*-\s*['"]?v\*['"]?/);
    expect(workflow).toContain('workflow_dispatch');
    expect(workflow).toMatch(/node-version:\s*['"]?24['"]?/);
    expect(workflow).toContain('bash scripts/verify.sh');
    expect(workflow).toContain('npx electron-builder');

    expect(workflow).toContain('ubuntu-latest');
    expect(workflow).toContain('windows-latest');
    expect(workflow).toContain('macos-latest');

    expect(workflow).toMatch(/--linux\s+AppImage\s+deb\s+--x64/);
    expect(workflow).toMatch(/--win\s+nsis\s+zip\s+--x64/);
    expect(workflow).toMatch(/--mac\s+dmg\s+zip\s+--arm64/);
    expect(workflow).toMatch(/--mac\s+dmg\s+zip\s+--x64/);

    expect(workflow).toContain('actions/checkout@v7');
    expect(workflow).toContain('actions/setup-node@v7');
    expect(workflow).toContain('actions/upload-artifact@v7');
    expect(workflow).toContain('actions/download-artifact@v8');
    expect(workflow).toContain('--draft');
  });

  it('satisfies all build resource paths declared in electron-builder.yml', () => {
    const builderConfig = readRepoFile('electron-builder.yml');
    const buildRefs = builderConfig.match(/build\/[A-Za-z0-9._/-]+/g) ?? [];
    expect(buildRefs.length).toBeGreaterThan(0);

    for (const ref of new Set(buildRefs)) {
      expect(existsSync(resolve(REPO_ROOT, ref))).toBe(true);
    }
  });

  it('aligns Linux desktop metadata, executable install.sh, and README install docs', () => {
    const builderConfig = readRepoFile('electron-builder.yml');
    expect(builderConfig).toMatch(/desktop:\s*\n\s+entry:/);
    expect(builderConfig).toContain('Name: multichat');
    expect(builderConfig).toContain('StartupWMClass: multichat');
    expect(builderConfig).toContain('Categories: Network;Chat;');
    expect(builderConfig).toContain('StartupNotify: true');

    const installScriptPath = resolve(REPO_ROOT, 'install.sh');
    expect(existsSync(installScriptPath)).toBe(true);
    expect(() => accessSync(installScriptPath, constants.X_OK)).not.toThrow();

    const readme = readRepoFile('README.md');
    expect(readme).toMatch(/^## Download & install$/m);
    expect(readme).toContain(
      'https://raw.githubusercontent.com/colinlevine/multichat/main/install.sh',
    );
    expect(readme).toContain('--uninstall');
    expect(readme).not.toContain('sudo install -m 755 /tmp/multichat.AppImage');
  });

  it('defines reusable CI checks on Node 24 called by PR CI without skipped main jobs', () => {
    const ciPath = resolve(REPO_ROOT, '.github/workflows/ci.yml');
    const prCiPath = resolve(REPO_ROOT, '.github/workflows/pr-ci.yml');
    expect(existsSync(ciPath)).toBe(true);
    expect(existsSync(prCiPath)).toBe(true);

    const prCi = readRepoFile('.github/workflows/pr-ci.yml');
    expect(prCi).toContain('pull_request:');
    expect(prCi).not.toMatch(/^\s*push:\s*$/m);
    expect(prCi).toContain('uses: ./.github/workflows/ci.yml');
    expect(prCi).toContain('#### Verification & Budget (Ubuntu)');
    expect(prCi).toContain('pull-requests: write');
    expect(prCi).toContain('/issues/${env.PR_NUMBER}/comments');

    const ci = readRepoFile('.github/workflows/ci.yml');
    expect(ci).toMatch(/push:\s*\n\s*branches:\s*\n\s*-\s*main/);
    expect(ci).toContain('workflow_call:');
    expect(ci).not.toContain('pull_request:');
    expect(ci).not.toContain('pull-requests: write');
    expect(ci).toContain('ubuntu-latest');
    expect(ci).toContain('windows-latest');
    expect(ci).toContain('macos-latest');
    expect(ci).toMatch(/node-version:\s*['"]?24['"]?/);
    expect(ci).toContain('actions/checkout@v7');
    expect(ci).toContain('actions/setup-node@v7');
    expect(ci).toContain('bash scripts/verify.sh --invariants-only');
    expect(ci).toContain('bash scripts/measure.sh --check');
    expect(ci).toContain('Verification & Budget (Ubuntu)');
  });
});
