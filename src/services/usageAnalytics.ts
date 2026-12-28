import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import appJson from '../../app.json';
import { getAppSettings } from './storageService';
import { getNotificationPermissionStatus, hasActiveWebPushSubscription } from './notificationService';
import { BACKEND_URL } from '../config/backend';

const ANALYTICS_URL = BACKEND_URL;

const INSTALL_ID_KEY = 'claimr_install_id';
const LEGACY_INSTALL_ID_KEY = 'lootquest_install_id';
const LAST_PING_KEY = 'claimr_last_ping';
const LEGACY_LAST_PING_KEY = 'lootquest_last_ping';
const PING_TIMEOUT_MS = 5000;

export { ANALYTICS_URL };

export type ClientPlatform = 'android' | 'pwa' | 'web';

export function detectClientPlatform(): ClientPlatform {
  if (Platform.OS === 'android') {
    return 'android';
  }
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined') {
      const isStandalone =
        window.matchMedia('(display-mode: standalone)').matches ||
        (window.navigator as any).standalone === true;
      if (isStandalone) {
        return 'pwa';
      }
    }
    return 'web';
  }
  return 'web';
}

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    try {
      return crypto.randomUUID();
    } catch {}
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export async function getInstallId(): Promise<string> {
  try {
    let existing = await AsyncStorage.getItem(INSTALL_ID_KEY);
    if (!existing) {
      existing = await AsyncStorage.getItem(LEGACY_INSTALL_ID_KEY);
    }
    if (existing) return existing;
    const fresh = generateUuid();
    await AsyncStorage.setItem(INSTALL_ID_KEY, fresh);
    return fresh;
  } catch {
    return generateUuid();
  }
}

let isPingInFlight = false;

async function getClientUserName(): Promise<string | null> {
  try {
    let name = await AsyncStorage.getItem('claimr_user_name');
    if (!name) name = await AsyncStorage.getItem('lootquest_user_name');
    if (!name && typeof window !== 'undefined' && window.localStorage) {
      name = localStorage.getItem('claimr_user_name') || localStorage.getItem('lootquest_user_name') || localStorage.getItem('lq_desktop_username');
    }
    const clean = (name || '').trim();
    return clean && clean.toLowerCase() !== 'hunter' ? clean : (clean === 'Hunter' ? 'Hunter' : null);
  } catch {
    return null;
  }
}

async function getVaultCount(): Promise<number> {
  try {
    const raw = await AsyncStorage.getItem('fgf_claimed_posts');
    if (!raw) return 0;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

function getDeviceModel(): string | null {
  try {
    if (Platform.OS === 'android') {
      const constants: any = Platform.constants || {};
      const brand = constants.Brand || '';
      const model = constants.Model || '';
      const release = constants.Release ? `Android ${constants.Release}` : 'Android';
      const parts = [brand, model, release].filter(Boolean);
      return parts.length > 0 ? parts.join(' ') : 'Android Device';
    }
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.navigator) {
      const ua = window.navigator.userAgent || '';
      let os = 'Web';
      if (/windows/i.test(ua)) os = 'Windows';
      else if (/macintosh|mac os x/i.test(ua)) os = 'macOS';
      else if (/iphone|ipad|ipod/i.test(ua)) os = 'iOS';
      else if (/android/i.test(ua)) os = 'Android Web';
      else if (/linux/i.test(ua)) os = 'Linux';

      let browser = 'Browser';
      if (/edg/i.test(ua)) browser = 'Edge';
      else if (/chrome|crios/i.test(ua)) browser = 'Chrome';
      else if (/firefox|fxios/i.test(ua)) browser = 'Firefox';
      else if (/safari/i.test(ua)) browser = 'Safari';

      return `${os} · ${browser}`;
    }
    return null;
  } catch {
    return null;
  }
}

async function isPushPermissionEnabled(): Promise<boolean> {
  try {
    if (Platform.OS === 'web') {
      if (typeof window === 'undefined' || !('Notification' in window) || Notification.permission !== 'granted') {
        return false;
      }
      // Report true only when an active browser PushSubscription exists (catches browsers blocking push or failed SW subscribe)
      const hasSub = await hasActiveWebPushSubscription();
      return hasSub;
    }
    return (await getNotificationPermissionStatus()) === 'granted';
  } catch {
    return false;
  }
}

export async function sendDailyPing(force = false): Promise<void> {
  if (!ANALYTICS_URL || isPingInFlight) return;
  isPingInFlight = true;

  try {
    const settings = await getAppSettings();
    if (!settings.anonymousUsageCount) return;

    // Send on every launch: only debounce rapid 5-second duplicate calls to prevent double-firing on mount
    if (!force) {
      const lastPingRaw = await AsyncStorage.getItem(LAST_PING_KEY);
      const lastPingMs = lastPingRaw && !isNaN(Number(lastPingRaw)) ? Number(lastPingRaw) : 0;
      if (lastPingMs > 0 && Date.now() - lastPingMs < 5 * 1000) {
        return;
      }
    }

    const id = await getInstallId();
    const version = appJson.expo.version;
    const platform = detectClientPlatform();
    const userName = await getClientUserName();
    const vaultCount = await getVaultCount();
    const deviceModel = getDeviceModel();
    const pushEnabled = await isPushPermissionEnabled();

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), PING_TIMEOUT_MS);

    try {
      const response = await fetch(`${ANALYTICS_URL}/ping`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id,
          v: version,
          platform,
          p: platform,
          userName,
          vaultCount,
          deviceModel,
          pushEnabled,
        }),
        signal: controller.signal,
      });
      if (response.ok) {
        await AsyncStorage.setItem(LAST_PING_KEY, Date.now().toString());
      }
    } finally {
      clearTimeout(timeout);
    }
  } catch {
    // Silent by design: no UI, no retry loop, no startup impact.
  } finally {
    isPingInFlight = false;
  }
}
