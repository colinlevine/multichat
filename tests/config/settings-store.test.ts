import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readSettingsSync, SettingsStore } from '../../src/main/config';
import type { AppSettings } from '../../src/shared/types';
import { CURRENT_SCHEMA_VERSION, DEFAULT_CHAT_BADGES, DEFAULT_SETTINGS } from '../../src/shared/validation';

const TEST_TMP_ROOT = '/tmp/multichat-settings-store';

describe('SettingsStore', () => {
  let workDir: string;

  beforeEach(async () => {
    await mkdir(TEST_TMP_ROOT, { recursive: true });
    workDir = await mkdtemp(join(TEST_TMP_ROOT, 'case-'));
  });

  afterEach(async () => {
    await rm(workDir, { recursive: true, force: true });
  });

  it('returns DEFAULT_SETTINGS before load and when file is missing', async () => {
    const filePath = join(workDir, 'nonexistent', 'settings.json');
    const store = new SettingsStore({ filePath });

    expect(store.isPreseeded).toBe(false);
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
    const loaded = await store.load();
    expect(loaded).toEqual(DEFAULT_SETTINGS);
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
  });

  it('preseeds sanitized and cloned settings from initialSettings without calling load()', () => {
    const filePath = join(workDir, 'nonexistent', 'settings.json');
    const initialSettings: AppSettings = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      platforms: {
        twitch: '  #Shroud  ',
        youtube: 'NASA',
        x: '@jack',
      },
      obsOverlay: {
        enabled: true,
        port: 42,
        fontSize: 24,
        maxMessages: 1,
        fadeAfterSeconds: -10,
        showTimestamps: true,
        showPlatformBadges: false,
        showChatBadges: true,
        chatBadges: { twitch: false, youtube: true, x: false },
      },
      appearance: {
        fontSize: 4,
        showTimestamps: false,
        compactMode: false,
        maxBufferMessages: 999999,
        showChatBadges: true,
        chatBadges: { twitch: true, youtube: false, x: true },
        animateEmotes: false,
        hardwareAcceleration: false,
      },
    };

    const store = new SettingsStore({ filePath, initialSettings });

    expect(store.isPreseeded).toBe(true);

    const expected: AppSettings = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      platforms: {
        twitch: 'shroud',
        youtube: '@NASA',
        x: 'jack',
      },
      obsOverlay: {
        enabled: true,
        port: 1024,
        fontSize: 24,
        maxMessages: 5,
        fadeAfterSeconds: 0,
        showTimestamps: true,
        showPlatformBadges: false,
        showChatBadges: true,
        chatBadges: { twitch: false, youtube: true, x: false },
      },
      appearance: {
        fontSize: 8,
        showTimestamps: false,
        compactMode: false,
        maxBufferMessages: 5000,
        showChatBadges: true,
        chatBadges: { twitch: true, youtube: false, x: true },
        animateEmotes: false,
        hardwareAcceleration: false,
      },
    };

    expect(store.get()).toEqual(expected);

    initialSettings.platforms.twitch = 'mutated';
    initialSettings.obsOverlay.enabled = false;
    initialSettings.obsOverlay.chatBadges.youtube = false;
    initialSettings.appearance.fontSize = 99;
    initialSettings.appearance.chatBadges.x = false;

    expect(store.get()).toEqual(expected);
  });

  it('still reads and reconciles from disk when load() is called explicitly on a preseeded store', async () => {
    const filePath = join(workDir, 'settings.json');
    await writeFile(
      filePath,
      JSON.stringify({
        schemaVersion: CURRENT_SCHEMA_VERSION,
        platforms: {
          twitch: 'hasanabi',
          youtube: '@Ludwig',
          x: '',
        },
        appearance: {
          fontSize: 22,
          animateEmotes: true,
          hardwareAcceleration: true,
        },
      }),
      'utf8',
    );

    const store = new SettingsStore({
      filePath,
      initialSettings: {
        ...DEFAULT_SETTINGS,
        platforms: { twitch: 'shroud', youtube: '', x: '' },
        obsOverlay: { ...DEFAULT_SETTINGS.obsOverlay, chatBadges: { ...DEFAULT_CHAT_BADGES } },
        appearance: {
          ...DEFAULT_SETTINGS.appearance,
          fontSize: 18,
          chatBadges: { ...DEFAULT_CHAT_BADGES },
        },
      },
    });

    expect(store.isPreseeded).toBe(true);
    expect(store.get().platforms.twitch).toBe('shroud');

    const loaded = await store.load();
    expect(loaded.platforms).toEqual({ twitch: 'hasanabi', youtube: '@Ludwig', x: '' });
    expect(loaded.appearance.fontSize).toBe(22);
    expect(store.get()).toEqual(loaded);
  });

  it('returns cloned settings from get() so external mutations do not corrupt state', async () => {
    const filePath = join(workDir, 'settings.json');
    const store = new SettingsStore({ filePath });

    const snapshot = store.get();
    snapshot.platforms.twitch = 'mutated';
    snapshot.obsOverlay.enabled = true;
    snapshot.obsOverlay.chatBadges.twitch = false;
    snapshot.appearance.fontSize = 24;
    snapshot.appearance.chatBadges.x = false;

    expect(store.get()).toEqual(DEFAULT_SETTINGS);
  });

  it('recovers gracefully from corrupted, truncated, or non-object JSON without crashing', async () => {
    const filePath = join(workDir, 'settings.json');
    const store = new SettingsStore({ filePath });

    await writeFile(filePath, '{ "platforms": { "twitch": "shroud" ', 'utf8');
    expect(await store.load()).toEqual(DEFAULT_SETTINGS);

    await writeFile(filePath, 'not valid json at all', 'utf8');
    expect(await store.load()).toEqual(DEFAULT_SETTINGS);

    await writeFile(filePath, '["unexpected", "array"]', 'utf8');
    expect(await store.load()).toEqual(DEFAULT_SETTINGS);

    await writeFile(filePath, 'null', 'utf8');
    expect(await store.load()).toEqual(DEFAULT_SETTINGS);
  });

  it('sanitizes malformed or out-of-range persisted JSON on load without upper font cap', async () => {
    const filePath = join(workDir, 'settings.json');
    await writeFile(
      filePath,
      JSON.stringify({
        schemaVersion: 2,
        platforms: {
          twitch: '  https://www.twitch.tv/HasanAbi  ',
          youtube: 'Ludwig',
          x: '@jack',
        },
        obsOverlay: {
          enabled: true,
          port: 42,
          fontSize: 999,
          maxMessages: 1,
          fadeAfterSeconds: -50,
          showTimestamps: 'yes',
          showPlatformBadges: false,
          showChatBadges: false,
          chatBadges: { twitch: false, youtube: 'invalid', x: false },
        },
        appearance: {
          fontSize: 4,
          showTimestamps: false,
          compactMode: 'nope',
          maxBufferMessages: 999999,
          showChatBadges: true,
          chatBadges: { youtube: false },
        },
      }),
      'utf8',
    );

    const store = new SettingsStore({ filePath });
    const loaded = await store.load();

    expect(loaded).toEqual({
      schemaVersion: CURRENT_SCHEMA_VERSION,
      platforms: {
        twitch: 'hasanabi',
        youtube: '@Ludwig',
        x: 'jack',
      },
      obsOverlay: {
        enabled: true,
        port: 1024,
        fontSize: 999,
        maxMessages: 5,
        fadeAfterSeconds: 0,
        showTimestamps: DEFAULT_SETTINGS.obsOverlay.showTimestamps,
        showPlatformBadges: false,
        showChatBadges: false,
        chatBadges: { twitch: false, youtube: true, x: false },
      },
      appearance: {
        fontSize: 8,
        showTimestamps: false,
        compactMode: DEFAULT_SETTINGS.appearance.compactMode,
        maxBufferMessages: 5000,
        showChatBadges: true,
        chatBadges: { twitch: true, youtube: false, x: true },
        animateEmotes: true,
        hardwareAcceleration: true,
      },
    });
  });

  it('auto-creates parent directories, persists atomically across instances, and leaves no .tmp files', async () => {
    const nestedDir = join(workDir, 'nested', 'deep', 'config');
    const filePath = join(nestedDir, 'settings.json');
    const writer = new SettingsStore({ filePath });

    const toSave: AppSettings = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      platforms: {
        twitch: '  #Shroud ',
        youtube: 'https://www.youtube.com/@NASA/live',
        x: 'https://twitter.com/i/broadcasts/1RDGlabCD123',
      },
      obsOverlay: {
        enabled: true,
        port: 48123,
        fontSize: 24,
        maxMessages: 50,
        fadeAfterSeconds: 30,
        showTimestamps: true,
        showPlatformBadges: false,
        showChatBadges: true,
        chatBadges: { ...DEFAULT_CHAT_BADGES, x: false },
      },
      appearance: {
        fontSize: 28,
        showTimestamps: false,
        compactMode: false,
        maxBufferMessages: 1000,
        showChatBadges: true,
        chatBadges: { ...DEFAULT_CHAT_BADGES },
        animateEmotes: true,
        hardwareAcceleration: false,
      },
    };

    const saved = await writer.save(toSave);
    expect(saved.platforms).toEqual({
      twitch: 'shroud',
      youtube: '@NASA',
      x: 'https://x.com/i/broadcasts/1RDGlabCD123',
    });

    const entries = await readdir(nestedDir);
    expect(entries).toEqual(['settings.json']);

    const rawOnDisk = JSON.parse(await readFile(filePath, 'utf8')) as AppSettings;
    expect(rawOnDisk).toEqual(saved);

    const reader = new SettingsStore({ filePath });
    const reloaded = await reader.load();
    expect(reloaded).toEqual(saved);
    expect(reader.get()).toEqual(saved);
  });

  it('applies partial updates including nested chatBadges while preserving all untouched fields', async () => {
    const filePath = join(workDir, 'settings.json');
    const store = new SettingsStore({ filePath });

    await store.save({
      schemaVersion: CURRENT_SCHEMA_VERSION,
      platforms: { twitch: 'lirik', youtube: '@mkbhd', x: 'elonmusk' },
      obsOverlay: {
        enabled: true,
        port: 48000,
        fontSize: 18,
        maxMessages: 60,
        fadeAfterSeconds: 15,
        showTimestamps: true,
        showPlatformBadges: true,
        showChatBadges: true,
        chatBadges: { twitch: true, youtube: true, x: true },
      },
      appearance: {
        fontSize: 22,
        showTimestamps: true,
        compactMode: false,
        maxBufferMessages: 800,
        showChatBadges: true,
        chatBadges: { twitch: true, youtube: true, x: true },
        animateEmotes: true,
        hardwareAcceleration: false,
      },
    });

    const afterObsPatch = await store.update({
      obsOverlay: {
        fontSize: 100,
        showPlatformBadges: false,
        chatBadges: { twitch: false },
      },
    });
    expect(afterObsPatch.platforms).toEqual({ twitch: 'lirik', youtube: '@mkbhd', x: 'elonmusk' });
    expect(afterObsPatch.obsOverlay).toEqual({
      enabled: true,
      port: 48000,
      fontSize: 100,
      maxMessages: 60,
      fadeAfterSeconds: 15,
      showTimestamps: true,
      showPlatformBadges: false,
      showChatBadges: true,
      chatBadges: { twitch: false, youtube: true, x: true },
    });
    expect(afterObsPatch.appearance).toEqual({
      fontSize: 22,
      showTimestamps: true,
      compactMode: false,
      maxBufferMessages: 800,
      showChatBadges: true,
      chatBadges: { twitch: true, youtube: true, x: true },
      animateEmotes: true,
      hardwareAcceleration: false,
    });

    const afterAppearancePatch = await store.update({
      appearance: { compactMode: true, fontSize: undefined, chatBadges: { x: false } },
    });
    expect(afterAppearancePatch.appearance).toEqual({
      fontSize: 22,
      showTimestamps: true,
      compactMode: true,
      maxBufferMessages: 800,
      showChatBadges: true,
      chatBadges: { twitch: true, youtube: true, x: false },
      animateEmotes: true,
      hardwareAcceleration: false,
    });
    expect(afterAppearancePatch.obsOverlay.showPlatformBadges).toBe(false);

    const afterPlatformPatch = await store.update({
      platforms: { twitch: '  @xQc ' },
    });
    expect(afterPlatformPatch.platforms).toEqual({
      twitch: 'xqc',
      youtube: '@mkbhd',
      x: 'elonmusk',
    });

    const reloaded = await new SettingsStore({ filePath }).load();
    expect(reloaded).toEqual(afterPlatformPatch);
  });

  it('normalizes platform add, edit, and remove via updatePlatforms without disturbing other settings', async () => {
    const filePath = join(workDir, 'settings.json');
    const store = new SettingsStore({ filePath });

    await store.update({
      obsOverlay: { enabled: true, port: 49000 },
      appearance: { fontSize: 26 },
    });

    const added = await store.updatePlatforms({
      twitch: 'https://twitch.tv/Shroud',
      youtube: '',
      x: '',
    });
    expect(added.platforms).toEqual({ twitch: 'shroud', youtube: '', x: '' });
    expect(added.obsOverlay.enabled).toBe(true);
    expect(added.obsOverlay.port).toBe(49000);
    expect(added.appearance.fontSize).toBe(26);

    const edited = await store.updatePlatforms({
      twitch: '#HasanAbi',
      youtube: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      x: 'https://x.com/jack',
    });
    expect(edited.platforms).toEqual({
      twitch: 'hasanabi',
      youtube: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      x: 'jack',
    });

    const removed = await store.updatePlatforms({
      twitch: '   ',
      youtube: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      x: '',
    });
    expect(removed.platforms).toEqual({
      twitch: '',
      youtube: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      x: '',
    });

    const reloaded = await new SettingsStore({ filePath }).load();
    expect(reloaded).toEqual(removed);
  });

  it('serializes concurrent updates cleanly without lost writes or leftover temp files', async () => {
    const filePath = join(workDir, 'settings.json');
    const store = new SettingsStore({ filePath });

    const [r1, r2, r3] = await Promise.all([
      store.update({ platforms: { twitch: 'shroud' } }),
      store.update({ obsOverlay: { enabled: true, port: 47999 } }),
      store.update({ appearance: { fontSize: 32, showTimestamps: false } }),
    ]);

    expect(r1.platforms.twitch).toBe('shroud');
    expect(r2.obsOverlay.enabled).toBe(true);
    expect(r3).toEqual({
      schemaVersion: CURRENT_SCHEMA_VERSION,
      platforms: { twitch: 'shroud', youtube: '', x: '' },
      obsOverlay: { ...DEFAULT_SETTINGS.obsOverlay, enabled: true, port: 47999 },
      appearance: { ...DEFAULT_SETTINGS.appearance, fontSize: 32, showTimestamps: false },
    });

    const entries = await readdir(workDir);
    expect(entries).toEqual(['settings.json']);

    const reloaded = await new SettingsStore({ filePath }).load();
    expect(reloaded).toEqual(r3);
  });

  it('resets settings back to DEFAULT_SETTINGS and persists the reset to disk', async () => {
    const filePath = join(workDir, 'settings.json');
    const store = new SettingsStore({ filePath });

    await store.save({
      schemaVersion: CURRENT_SCHEMA_VERSION,
      platforms: { twitch: 'shroud', youtube: '@NASA', x: 'jack' },
      obsOverlay: {
        enabled: true,
        port: 49999,
        fontSize: 42,
        maxMessages: 100,
        fadeAfterSeconds: 60,
        showTimestamps: true,
        showPlatformBadges: false,
        showChatBadges: false,
        chatBadges: { twitch: false, youtube: false, x: false },
      },
      appearance: {
        fontSize: 36,
        showTimestamps: false,
        compactMode: false,
        maxBufferMessages: 2000,
        showChatBadges: false,
        chatBadges: { twitch: false, youtube: false, x: false },
        animateEmotes: false,
        hardwareAcceleration: false,
      },
    });

    const resetResult = await store.reset();
    expect(resetResult).toEqual(DEFAULT_SETTINGS);
    expect(store.get()).toEqual(DEFAULT_SETTINGS);

    const reloaded = await new SettingsStore({ filePath }).load();
    expect(reloaded).toEqual(DEFAULT_SETTINGS);
  });
});

describe('readSettingsSync', () => {
  let workDir: string;

  beforeEach(async () => {
    await mkdir(TEST_TMP_ROOT, { recursive: true });
    workDir = await mkdtemp(join(TEST_TMP_ROOT, 'sync-'));
  });

  afterEach(async () => {
    await rm(workDir, { recursive: true, force: true });
  });

  it('returns DEFAULT_SETTINGS when the settings file is missing', () => {
    const filePath = join(workDir, 'missing', 'settings.json');
    expect(readSettingsSync(filePath)).toEqual(DEFAULT_SETTINGS);
  });

  it('returns DEFAULT_SETTINGS for corrupt, truncated, or non-object JSON', async () => {
    const filePath = join(workDir, 'settings.json');

    await writeFile(filePath, '{ "appearance": { ', 'utf8');
    expect(readSettingsSync(filePath)).toEqual(DEFAULT_SETTINGS);

    await writeFile(filePath, 'not valid json', 'utf8');
    expect(readSettingsSync(filePath)).toEqual(DEFAULT_SETTINGS);

    await writeFile(filePath, '["array", "not", "object"]', 'utf8');
    expect(readSettingsSync(filePath)).toEqual(DEFAULT_SETTINGS);

    await writeFile(filePath, 'null', 'utf8');
    expect(readSettingsSync(filePath)).toEqual(DEFAULT_SETTINGS);
  });

  it('reads and sanitizes valid settings including hardwareAcceleration and animateEmotes', async () => {
    const filePath = join(workDir, 'settings.json');
    await writeFile(
      filePath,
      JSON.stringify({
        schemaVersion: CURRENT_SCHEMA_VERSION,
        platforms: {
          twitch: '  #Shroud  ',
          youtube: 'NASA',
          x: '@jack',
        },
        appearance: {
          fontSize: 4,
          animateEmotes: false,
          hardwareAcceleration: false,
        },
      }),
      'utf8',
    );

    const loaded = readSettingsSync(filePath);
    expect(loaded).toEqual({
      schemaVersion: CURRENT_SCHEMA_VERSION,
      platforms: {
        twitch: 'shroud',
        youtube: '@NASA',
        x: 'jack',
      },
      obsOverlay: DEFAULT_SETTINGS.obsOverlay,
      appearance: {
        ...DEFAULT_SETTINGS.appearance,
        fontSize: 8,
        animateEmotes: false,
        hardwareAcceleration: false,
      },
    });
  });
});
