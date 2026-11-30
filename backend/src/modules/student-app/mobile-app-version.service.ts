import { PlatformSettingsModel } from '../../database/models/platform-settings.model.js';
import { cache } from '../../infrastructure/cache/cache.service.js';

export interface MobileAppVersionConfig {
  latestVersion: string;
  minVersion: string;
  forceUpdate: boolean;
  updateTitle: string;
  updateMessage: string;
  androidUpdateUrl: string;
  iosUpdateUrl: string;
}

const SETTINGS_KEY = 'mobile_app_config';
const CACHE_KEY = 'platform:mobile_app_config';
const CACHE_TTL_SECONDS = 60;

export const DEFAULT_MOBILE_APP_CONFIG: MobileAppVersionConfig = {
  latestVersion: '1.0.0',
  minVersion: '1.0.0',
  forceUpdate: true,
  updateTitle: 'تحديث إجباري للتطبيق',
  updateMessage:
    'يرجى تحديث التطبيق الآن للاستفادة من التحديثات والمميزات الجديدة (وضع الطالب، الملفات، والصوتيات) وضمان عمل التطبيق بشكل سليم.',
  androidUpdateUrl: 'https://play.google.com/store/apps/details?id=app.monazem.parent',
  iosUpdateUrl: 'https://apps.apple.com/app/id0000000000',
};

export class MobileAppVersionService {
  static async getConfig(): Promise<MobileAppVersionConfig> {
    try {
      const cached = await cache.get<MobileAppVersionConfig>(CACHE_KEY);
      if (cached) return cached;
    } catch {
      // Redis optional
    }

    const doc = await PlatformSettingsModel.findOne({ key: SETTINGS_KEY }).lean();
    const config: MobileAppVersionConfig = {
      ...DEFAULT_MOBILE_APP_CONFIG,
      ...(doc?.value && typeof doc.value === 'object' ? (doc.value as Partial<MobileAppVersionConfig>) : {}),
    };

    try {
      await cache.set(CACHE_KEY, config, CACHE_TTL_SECONDS);
    } catch {
      // Redis optional
    }

    return config;
  }

  static async updateConfig(patch: Partial<MobileAppVersionConfig>): Promise<MobileAppVersionConfig> {
    const current = await MobileAppVersionService.getConfig();
    const next: MobileAppVersionConfig = {
      latestVersion: (patch.latestVersion ?? current.latestVersion).trim(),
      minVersion: (patch.minVersion ?? current.minVersion).trim(),
      forceUpdate: typeof patch.forceUpdate === 'boolean' ? patch.forceUpdate : current.forceUpdate,
      updateTitle: (patch.updateTitle ?? current.updateTitle).trim(),
      updateMessage: (patch.updateMessage ?? current.updateMessage).trim(),
      androidUpdateUrl: (patch.androidUpdateUrl ?? current.androidUpdateUrl).trim(),
      iosUpdateUrl: (patch.iosUpdateUrl ?? current.iosUpdateUrl).trim(),
    };

    await PlatformSettingsModel.findOneAndUpdate(
      { key: SETTINGS_KEY },
      { $set: { value: next } },
      { upsert: true, new: true }
    );

    try {
      await cache.del(CACHE_KEY);
    } catch {
      // Redis optional
    }

    return next;
  }
}
