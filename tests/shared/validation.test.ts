import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  extractXBroadcastId,
  extractYouTubeVideoId,
  hasAtLeastOnePlatform,
  normalizePlatforms,
  normalizeTwitchInput,
  normalizeXInput,
  normalizeYouTubeInput,
  sanitizeSettings,
} from '../../src/shared/validation';

describe('shared validation & normalization', () => {
  it('normalizes Twitch handles and channel URLs', () => {
    expect(normalizeTwitchInput('  @Shroud ')).toBe('shroud');
    expect(normalizeTwitchInput('#LIRIK')).toBe('lirik');
    expect(normalizeTwitchInput('https://www.twitch.tv/HasanAbi')).toBe('hasanabi');
    expect(normalizeTwitchInput('   ')).toBe('');
  });

  it('normalizes YouTube handles, channel URLs, and live video URLs', () => {
    expect(normalizeYouTubeInput('Ludwig')).toBe('@Ludwig');
    expect(normalizeYouTubeInput('@NASA')).toBe('@NASA');
    expect(normalizeYouTubeInput('https://www.youtube.com/@mkbhd/live')).toBe('@mkbhd');
    expect(normalizeYouTubeInput('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    );
    expect(extractYouTubeVideoId('https://youtu.be/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(extractYouTubeVideoId('https://www.youtube.com/live/dQw4w9WgXcQ?si=abc')).toBe(
      'dQw4w9WgXcQ',
    );
  });

  it('normalizes X handles and direct broadcast URLs', () => {
    expect(normalizeXInput('@elonmusk')).toBe('elonmusk');
    expect(normalizeXInput('https://x.com/jack')).toBe('jack');
    expect(normalizeXInput('https://x.com/i/broadcasts/1RDGlabCD123')).toBe(
      'https://x.com/i/broadcasts/1RDGlabCD123',
    );
    expect(extractXBroadcastId('https://twitter.com/i/broadcasts/1RDGlabCD123')).toBe(
      '1RDGlabCD123',
    );
  });

  it('requires at least one non-empty platform for setup', () => {
    expect(hasAtLeastOnePlatform({ twitch: '', youtube: '', x: '' })).toBe(false);
    expect(hasAtLeastOnePlatform({ twitch: 'shroud', youtube: '', x: '' })).toBe(true);
    expect(hasAtLeastOnePlatform({ twitch: '', youtube: '@NASA', x: '' })).toBe(true);
    expect(hasAtLeastOnePlatform({ twitch: '', youtube: '', x: 'jack' })).toBe(true);
  });

  it('sanitizes partial or malformed persisted settings safely without upper font cap', () => {
    const clean = sanitizeSettings({
      schemaVersion: 2,
      platforms: { twitch: '  #xQc  ', youtube: 'ludwig', x: '@someone' },
      obsOverlay: {
        enabled: true,
        port: 80,
        fontSize: 200,
        showChatBadges: false,
        chatBadges: { twitch: false, youtube: true, x: false },
      },
      appearance: {
        fontSize: 2,
        maxBufferMessages: 99999,
        chatBadges: { x: false },
      },
    });

    expect(clean.platforms).toEqual(
      normalizePlatforms({ twitch: 'xqc', youtube: '@ludwig', x: 'someone' }),
    );
    expect(clean.obsOverlay.enabled).toBe(true);
    expect(clean.obsOverlay.port).toBe(1024);
    expect(clean.obsOverlay.fontSize).toBe(200);
    expect(clean.obsOverlay.showChatBadges).toBe(false);
    expect(clean.obsOverlay.chatBadges).toEqual({ twitch: false, youtube: true, x: false });
    expect(clean.appearance.fontSize).toBe(8);
    expect(clean.appearance.maxBufferMessages).toBe(5000);
    expect(clean.appearance.showChatBadges).toBe(true);
    expect(clean.appearance.chatBadges).toEqual({ twitch: true, youtube: true, x: false });
    expect(clean.appearance.animateEmotes).toBe(true);
    expect(clean.appearance.hardwareAcceleration).toBe(false);
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
  });

  it('sanitizes animateEmotes and hardwareAcceleration booleans with safe defaults', () => {
    expect(DEFAULT_SETTINGS.appearance.animateEmotes).toBe(true);
    expect(DEFAULT_SETTINGS.appearance.hardwareAcceleration).toBe(false);

    const toggled = sanitizeSettings({
      schemaVersion: 3,
      appearance: {
        animateEmotes: false,
        hardwareAcceleration: true,
      },
    });
    expect(toggled.appearance.animateEmotes).toBe(false);
    expect(toggled.appearance.hardwareAcceleration).toBe(true);

    const malformed = sanitizeSettings({
      schemaVersion: 3,
      appearance: {
        animateEmotes: 'no',
        hardwareAcceleration: 1,
      },
    });
    expect(malformed.appearance.animateEmotes).toBe(true);
    expect(malformed.appearance.hardwareAcceleration).toBe(false);
  });

  it('migrates untouched v1 (13) and v2 (20) default desktop font sizes to 14 while keeping OBS default 16 and custom values', () => {
    const migratedV1 = sanitizeSettings({
      platforms: { twitch: 'shroud', youtube: '', x: '' },
      obsOverlay: { fontSize: 16 },
      appearance: { fontSize: 13 },
    });
    expect(migratedV1.schemaVersion).toBe(3);
    expect(migratedV1.appearance.fontSize).toBe(14);
    expect(migratedV1.obsOverlay.fontSize).toBe(16);
    expect(migratedV1.appearance.showChatBadges).toBe(true);
    expect(migratedV1.obsOverlay.showChatBadges).toBe(true);

    const migratedV2 = sanitizeSettings({
      schemaVersion: 2,
      platforms: { twitch: 'shroud', youtube: '', x: '' },
      obsOverlay: { fontSize: 16 },
      appearance: { fontSize: 20 },
    });
    expect(migratedV2.schemaVersion).toBe(3);
    expect(migratedV2.appearance.fontSize).toBe(14);

    const customV2 = sanitizeSettings({
      schemaVersion: 2,
      appearance: { fontSize: 26 },
      obsOverlay: { fontSize: 24 },
    });
    expect(customV2.appearance.fontSize).toBe(26);
    expect(customV2.obsOverlay.fontSize).toBe(24);

    const customV3 = sanitizeSettings({
      schemaVersion: 3,
      appearance: { fontSize: 20 },
    });
    expect(customV3.appearance.fontSize).toBe(20);
  });
});
