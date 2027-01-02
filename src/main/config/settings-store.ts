import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type {
  AppearanceSettingsPatch,
  AppSettings,
  ObsOverlaySettingsPatch,
  PlatformConfig,
} from '../../shared/types';
import { DEFAULT_SETTINGS, sanitizeSettings } from '../../shared/validation';

export interface SettingsStoreOptions {
  filePath: string;
  initialSettings?: AppSettings;
}

export interface SettingsPatch {
  platforms?: Partial<PlatformConfig>;
  obsOverlay?: ObsOverlaySettingsPatch;
  appearance?: AppearanceSettingsPatch;
}

function cloneSettings(settings: AppSettings): AppSettings {
  return {
    schemaVersion: settings.schemaVersion,
    platforms: { ...settings.platforms },
    obsOverlay: {
      ...settings.obsOverlay,
      chatBadges: { ...settings.obsOverlay.chatBadges },
    },
    appearance: {
      ...settings.appearance,
      chatBadges: { ...settings.appearance.chatBadges },
    },
  };
}

function mergeDefined<T extends object>(base: T, patch?: Partial<T>): T {
  if (!patch) {
    return { ...base };
  }
  const merged: T = { ...base };
  for (const key of Object.keys(patch) as Array<keyof T>) {
    const value = patch[key];
    if (value !== undefined) {
      merged[key] = value;
    }
  }
  return merged;
}

function parseSettingsJson(raw: string): AppSettings {
  const parsed: unknown = JSON.parse(raw);
  return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
    ? sanitizeSettings(parsed)
    : sanitizeSettings(DEFAULT_SETTINGS);
}

export function readSettingsSync(filePath: string): AppSettings {
  try {
    return parseSettingsJson(readFileSync(filePath, 'utf8'));
  } catch {
    return sanitizeSettings(DEFAULT_SETTINGS);
  }
}

export class SettingsStore {
  readonly filePath: string;
  readonly isPreseeded: boolean;
  private current: AppSettings;
  private opQueue: Promise<void> = Promise.resolve();

  constructor(options: SettingsStoreOptions) {
    this.filePath = options.filePath;
    this.isPreseeded = options.initialSettings !== undefined;
    this.current = sanitizeSettings(options.initialSettings ?? DEFAULT_SETTINGS);
  }

  get(): AppSettings {
    return cloneSettings(this.current);
  }

  async load(): Promise<AppSettings> {
    return this.enqueue(async () => {
      try {
        const raw = await readFile(this.filePath, 'utf8');
        this.current = parseSettingsJson(raw);
      } catch {
        this.current = sanitizeSettings(DEFAULT_SETTINGS);
      }
      return cloneSettings(this.current);
    });
  }

  async save(settings: AppSettings): Promise<AppSettings> {
    return this.enqueue(async () => {
      const sanitized = sanitizeSettings(settings);
      await this.writeAtomic(sanitized);
      this.current = sanitized;
      return cloneSettings(this.current);
    });
  }

  async update(patch: SettingsPatch): Promise<AppSettings> {
    return this.enqueue(async () => {
      const nextObs = mergeDefined(
        this.current.obsOverlay,
        patch.obsOverlay
          ? {
              ...patch.obsOverlay,
              chatBadges: mergeDefined(
                this.current.obsOverlay.chatBadges,
                patch.obsOverlay.chatBadges,
              ),
            }
          : undefined,
      );
      const nextAppearance = mergeDefined(
        this.current.appearance,
        patch.appearance
          ? {
              ...patch.appearance,
              chatBadges: mergeDefined(
                this.current.appearance.chatBadges,
                patch.appearance.chatBadges,
              ),
            }
          : undefined,
      );
      const next = sanitizeSettings({
        schemaVersion: this.current.schemaVersion,
        platforms: mergeDefined(this.current.platforms, patch.platforms),
        obsOverlay: nextObs,
        appearance: nextAppearance,
      });
      await this.writeAtomic(next);
      this.current = next;
      return cloneSettings(this.current);
    });
  }

  async updatePlatforms(platforms: PlatformConfig): Promise<AppSettings> {
    return this.enqueue(async () => {
      const next = sanitizeSettings({
        ...this.current,
        platforms,
      });
      await this.writeAtomic(next);
      this.current = next;
      return cloneSettings(this.current);
    });
  }

  async reset(): Promise<AppSettings> {
    return this.enqueue(async () => {
      const defaults = sanitizeSettings(DEFAULT_SETTINGS);
      await this.writeAtomic(defaults);
      this.current = defaults;
      return cloneSettings(this.current);
    });
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.opQueue.then(operation, operation);
    this.opQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async writeAtomic(settings: AppSettings): Promise<void> {
    const parentDir = dirname(this.filePath);
    await mkdir(parentDir, { recursive: true });
    const suffix = `${process.pid}.${Date.now()}.${randomBytes(6).toString('hex')}.tmp`;
    const tmpPath = `${this.filePath}.${suffix}`;
    const payload = `${JSON.stringify(settings, null, 2)}\n`;

    try {
      await writeFile(tmpPath, payload, 'utf8');
      await rename(tmpPath, this.filePath);
    } catch (error) {
      await rm(tmpPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }
}
