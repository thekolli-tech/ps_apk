import { Capacitor } from '@capacitor/core';
import { CapacitorUpdater } from '@capgo/capacitor-updater';
import { getApiBaseUrl } from './nativeApi';

interface OtaManifest {
  version: string;
  url: string;
  checksum?: string;
  minNativeVersion?: number;
  channel?: string;
}

const NATIVE_VERSION_CODE = 1;
const OTA_VERSION_STORAGE_KEY = 'ps_ota_applied_version';

function isNewerVersion(remote: string, local: string): boolean {
  const rParts = remote.split('.').map((n) => parseInt(n, 10) || 0);
  const lParts = local.split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(rParts.length, lParts.length);
  for (let i = 0; i < len; i++) {
    const r = rParts[i] ?? 0;
    const l = lParts[i] ?? 0;
    if (r > l) return true;
    if (r < l) return false;
  }
  return false;
}

let checking = false;

export async function checkAndDownloadOtaUpdate(): Promise<void> {
  if (checking || typeof window === 'undefined' || !Capacitor.isNativePlatform()) {
    return;
  }
  checking = true;
  try {
    const baseUrl = getApiBaseUrl();
    const manifestUrls = [
      `https://github.com/thekolli-tech/ps_apk/releases/download/ota-android-latest/manifest.json?t=${Date.now()}`,
      `${baseUrl}/ota/android/manifest.json?t=${Date.now()}`,
    ];

    let manifest: OtaManifest | null = null;
    for (const url of manifestUrls) {
      try {
        const res = await fetch(url, { cache: 'no-store' });
        if (res.ok) {
          manifest = (await res.json()) as OtaManifest;
          break;
        }
      } catch {
        // Try next manifest source
      }
    }
    if (!manifest?.version || !manifest?.url) return;
    if (manifest.minNativeVersion && manifest.minNativeVersion > NATIVE_VERSION_CODE) {
      return;
    }

    const currentVersion =
      localStorage.getItem(OTA_VERSION_STORAGE_KEY) ||
      (import.meta.env.VITE_APP_VERSION as string | undefined) ||
      '1.0.0';

    if (!isNewerVersion(manifest.version, currentVersion)) {
      return;
    }

    const bundle = await CapacitorUpdater.download({
      url: manifest.url,
      version: manifest.version,
      checksum: manifest.checksum,
    });

    await CapacitorUpdater.set(bundle);
    localStorage.setItem(OTA_VERSION_STORAGE_KEY, manifest.version);
    window.dispatchEvent(new CustomEvent('ps:ota-ready', { detail: { version: manifest.version } }));
  } catch {
    // Fail silently on offline/network errors; built-in or current bundle remains active
  } finally {
    checking = false;
  }
}

export function initOtaUpdater(): void {
  if (typeof window === 'undefined' || !Capacitor.isNativePlatform()) {
    return;
  }

  CapacitorUpdater.notifyAppReady().catch(() => {});
  setTimeout(() => {
    void checkAndDownloadOtaUpdate();
  }, 2500);

  window.addEventListener('ps:app-resumed', () => {
    void checkAndDownloadOtaUpdate();
  });
}

initOtaUpdater();
