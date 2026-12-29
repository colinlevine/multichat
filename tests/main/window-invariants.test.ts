import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = resolve(__dirname, '../..');

describe('main window and dark-surface invariants', () => {
  it('keeps dark background, ready-to-show gating, and secure webPreferences in src/main/index.ts', () => {
    const mainSource = readFileSync(resolve(ROOT_DIR, 'src/main/index.ts'), 'utf8');

    expect(mainSource).toContain("backgroundColor: '#111114'");
    expect(mainSource).toContain('show: false');
    expect(mainSource).toContain("win.once('ready-to-show'");
    expect(mainSource).toContain('contextIsolation: true');
    expect(mainSource).toContain('nodeIntegration: false');
    expect(mainSource).toContain('sandbox: true');

    const readyIndex = mainSource.indexOf('app.whenReady()');
    const graphicsIndex = mainSource.indexOf('configureGraphics(');
    const readSyncIndex = mainSource.indexOf('readSettingsSync(');
    expect(readSyncIndex).toBeGreaterThan(-1);
    expect(graphicsIndex).toBeGreaterThan(-1);
    expect(readyIndex).toBeGreaterThan(graphicsIndex);
    expect(graphicsIndex).toBeGreaterThan(readSyncIndex);
  });
});
