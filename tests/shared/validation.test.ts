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

  it('sanitizes partial or malformed persisted settings safely', () => {
    const clean = sanitizeSettings({
      platforms: { twitch: '  #xQc  ', youtube: 'ludwig', x: '@someone' },
      obsOverlay: { enabled: true, port: 80, fontSize: 200 },
      appearance: { fontSize: 2, maxBufferMessages: 99999 },
    });

    expect(clean.platforms).toEqual(
      normalizePlatforms({ twitch: 'xqc', youtube: '@ludwig', x: 'someone' }),
    );
    expect(clean.obsOverlay.enabled).toBe(true);
    expect(clean.obsOverlay.port).toBe(1024);
    expect(clean.obsOverlay.fontSize).toBe(48);
    expect(clean.appearance.fontSize).toBe(10);
    expect(clean.appearance.maxBufferMessages).toBe(5000);
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
  });
});
