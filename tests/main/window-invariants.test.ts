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
    const desktopNameIndex = mainSource.indexOf("app.setDesktopName('multichat.desktop')");
    expect(readSyncIndex).toBeGreaterThan(-1);
    expect(graphicsIndex).toBeGreaterThan(-1);
    expect(desktopNameIndex).toBeGreaterThan(-1);
    expect(readyIndex).toBeGreaterThan(graphicsIndex);
    expect(readyIndex).toBeGreaterThan(desktopNameIndex);
    expect(graphicsIndex).toBeGreaterThan(readSyncIndex);
  });

  it('keeps dark pre-stylesheet HTML and opaque paint-contained chat CSS surfaces', () => {
    const html = readFileSync(resolve(ROOT_DIR, 'src/renderer/index.html'), 'utf8');
    const css = readFileSync(resolve(ROOT_DIR, 'src/renderer/src/styles/chat.css'), 'utf8');

    expect(html).toContain('name="color-scheme" content="dark"');
    expect(html).toContain('#111114');
    expect(css).toContain('color-scheme: dark;');
    expect(css).toContain('overflow-anchor: none;');
    expect(css).toContain('contain: layout style paint;');
    expect(css).toContain('scrollbar-color: #2e2e38 #111114;');
    expect(css).toContain('.settings-dropdown-panel');
  });
});
