import { Notifications } from '../utils/expoGoCompat';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { fetchFreeGameFindings, RedditPost, parseRedditTitle } from './redditService';
import { getAppSettings, getSeenPosts, addSeenPosts } from './storageService';
import { getCachedDeal } from './DealCache';
import { Deal } from '../models/Deal';
import { BACKEND_URL } from '../config/backend';
import {
  normalizeTitle,
  getCanonicalPlatform,
  getCleanPlatform,
  isStoreHost,
  isThirdPartyTaskHost,
  determineClaimMethod,
  isJunkOrTaskGiveaway,
  isFreeToPlayOrTrial,
  isDealExpired,
  isLowQualityItchDeal,
  hasActualArtwork,
} from '../utils/dealUtils';

let messaging: any = null;
try {
  if (Platform.OS !== 'web') {
    const rawMessaging = require('@react-native-firebase/messaging');
    messaging = typeof rawMessaging === 'function' ? rawMessaging : (rawMessaging?.default || rawMessaging);
    if (__DEV__) {
      console.log('[NotificationService] Firebase Messaging initialized.');
    }
  }
} catch (e) {
  if (__DEV__) {
    console.warn('[NotificationService] Firebase Messaging is not available (Expo Go / non-native environment). FCM notifications disabled.');
  }
}

const FCM_TOKEN_CACHE_KEY = 'fgf_fcm_token_v1';

const BACKGROUND_FETCH_TASK = 'FGF_BACKGROUND_FETCH_TASK';

// Configure how notifications are handled when the app is open
try {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: true,
      shouldSetBadge: true,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
} catch {
  // Expo Go: expo-notifications native handler not available
}

/**
 * Configure dedicated notification channel on Android for custom sound & high importance
 */
export async function setupNotificationChannel(): Promise<void> {
  if (Platform.OS === 'android') {
    try {
      await Notifications.setNotificationChannelAsync('fgf_loot_alerts', {
        name: 'Claimr Alerts',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#39ff14',
        enableVibrate: true,
        showBadge: true,
      });
    } catch {}
  }
}

// Ensure notification channel is initialized early on module load
setupNotificationChannel().catch(() => {});

/**
 * Check current notification permission status without prompting
 */
export async function getNotificationPermissionStatus(): Promise<'granted' | 'denied' | 'undetermined'> {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'granted') return 'granted';
      if (Notification.permission === 'denied') return 'denied';
      return 'undetermined';
    }
    return 'denied';
  }

  try {
    const { status } = await Notifications.getPermissionsAsync();
    if (status === 'granted') return 'granted';
    if (status === 'denied') return 'denied';
    return 'undetermined';
  } catch {
    return 'undetermined';
  }
}

/**
 * Request permission for local notifications
 */
export async function requestNotificationPermissions(): Promise<boolean> {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      try {
        let permission: NotificationPermission = Notification.permission;
        if (permission === 'default') {
          try {
            const req = Notification.requestPermission();
            if (req && typeof req.then === 'function') {
              permission = await req;
            } else {
              permission = await new Promise<NotificationPermission>((resolve) => {
                Notification.requestPermission((p) => resolve(p));
              });
            }
          } catch {
            permission = await new Promise<NotificationPermission>((resolve) => {
              Notification.requestPermission((p) => resolve(p));
            });
          }
        }
        return permission === 'granted';
      } catch (err) {
        console.warn('[NotificationService] Web notification permission error:', err);
        return false;
      }
    }
    return false;
  }

  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;
  
  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }
  
  if (finalStatus === 'granted') {
    await setupNotificationChannel();
  }
  
  return finalStatus === 'granted';
}

export function stripEmojis(str: string): string {
  if (!str) return '';
  return str
    .replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F191}-\u{1F251}\u{1F004}\u{1F0CF}\u{1F170}-\u{1F171}\u{1F17E}-\u{1F17F}\u{1F18E}\u{3030}\u{2B50}\u{2B55}\u{2934}-\u{2935}\u{2B05}-\u{2B07}\u{2B1B}-\u{2B1C}\u{3297}\u{3299}\u{FE0F}]/gu, '')
    .replace(/^[🆓🎁🎮📢🔥⚡✨👀\s]+/u, '')
    .replace(/[🆓🎁🎮📢🔥⚡✨👀]+/u, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Helper to format type tags nicely (e.g. free_game -> Free Game, dlc -> DLC)
 */
export function formatType(type: string): string {
  if (!type) return 'Game';
  return type
    .split(/[-_]+/)
    .map(word => {
      const w = word.toLowerCase();
      if (w === 'dlc') return 'DLC';
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

/**
 * Resolves the true platform/host and claim difficulty by verifying URLs and raw titles.
 */
export function resolveDealHostAndDifficulty(
  rawPlatform: string,
  url?: string,
  title?: string,
  selftext?: string,
  isTaskFlag?: boolean
): {
  keyPlatform: string;     // The platform the key activates on (Steam, Epic, GOG, etc.)
  actualHost: string;      // The actual place where user claims (Steam, Givee.Club, Alienware Arena, etc.)
  isDirectStore: boolean;  // True if hosted directly on official storefront
  isTask: boolean;         // True if tasks/entries required
  claimMethod: 'one_click' | 'tasks';
} {
  const plat = (rawPlatform || '').trim();
  const rawUrl = (url || '').trim();
  const rawTitle = (title || '').trim();
  const rawSelf = (selftext || '').trim();

  const actualHost = getCleanPlatform(plat, rawTitle, rawSelf, rawUrl);
  const directStore = isStoreHost(rawUrl);
  const taskHost = isThirdPartyTaskHost(`${plat} ${rawTitle} ${rawSelf} ${rawUrl}`);
  const method = determineClaimMethod(rawSelf, rawTitle, plat, rawUrl);
  const requiresTasks = Boolean(isTaskFlag) || taskHost || (!directStore && Boolean(rawUrl)) || method === 'tasks';

  let keyPlat = plat;
  if (!keyPlat || keyPlat.toLowerCase() === 'unknown' || keyPlat.toLowerCase() === 'pc') {
    if (directStore) {
      keyPlat = actualHost;
    }
  }

  return {
    keyPlatform: keyPlat,
    actualHost: actualHost || plat || 'PC',
    isDirectStore: directStore,
    isTask: requiresTasks,
    claimMethod: requiresTasks ? 'tasks' : 'one_click',
  };
}

/**
 * Returns a simple, calm, verified notification title without clickbait or shouty emojis.
 */
export function getCatchyNotificationTitle(
  platform: string,
  type: string,
  url?: string,
  title?: string,
  isTask?: boolean
): string {
  const rawType = (type || '').trim().toLowerCase();
  if (rawType.includes('announcement')) {
    return 'Claimr update';
  }

  const { keyPlatform, actualHost, isDirectStore, isTask: requiresTasks } = resolveDealHostAndDifficulty(
    platform,
    url,
    title,
    '',
    isTask
  );

  const isDlc = rawType.includes('dlc') || rawType.includes('expansion') || rawType.includes('addon');
  const isBeta = rawType.includes('beta') || rawType.includes('alpha') || rawType.includes('playtest');

  // If this is a third-party task host (e.g. Givee.Club, Gleam, Alienware Arena, etc.)
  if (!isDirectStore && requiresTasks) {
    const keyPrefix = keyPlatform && keyPlatform.toLowerCase() !== 'pc' && keyPlatform.toLowerCase() !== actualHost.toLowerCase()
      ? `${keyPlatform} `
      : '';
    if (isDlc) {
      return `${keyPrefix}DLC Key on ${actualHost}`;
    }
    if (isBeta) {
      return `${keyPrefix}Beta on ${actualHost}`;
    }
    return `${keyPrefix}Key on ${actualHost}`;
  }

  // Direct storefront or non-task giveaway
  const displayHost = isDirectStore ? actualHost : (actualHost || platform || 'PC');
  if (isDlc) {
    return `Free DLC on ${displayHost}`;
  }
  if (isBeta) {
    return `Beta on ${displayHost}`;
  }
  return `Free on ${displayHost}`;
}

/**
 * Returns a calm, truthful notification description / alert log subtitle.
 */
export function getCatchyNotificationDescription(
  platform: string,
  type: string,
  url?: string,
  title?: string,
  isTask?: boolean
): string {
  const rawType = (type || '').trim().toLowerCase();
  const { actualHost, isDirectStore, isTask: requiresTasks, keyPlatform } = resolveDealHostAndDifficulty(
    platform,
    url,
    title,
    '',
    isTask
  );

  if (!isDirectStore && requiresTasks) {
    const keyInfo = keyPlatform && keyPlatform.toLowerCase() !== actualHost.toLowerCase()
      ? `${keyPlatform} key giveaway`
      : 'Giveaway';
    return `${keyInfo} on ${actualHost} (tasks required).`;
  }

  if (rawType.includes('dlc')) {
    return `Free DLC on ${actualHost}. Requires base game.`;
  }
  if (rawType.includes('beta')) {
    return `Beta access on ${actualHost}. Limited time.`;
  }
  return `Free on ${actualHost}. Limited time claim.`;
}

/**
 * Send a local notification for a free game
 */
export async function sendFreeGameNotification(post: RedditPost, bypassContentFilter = false): Promise<void> {
  if (!bypassContentFilter && (
    isJunkOrTaskGiveaway(post as any) ||
    isFreeToPlayOrTrial(post as any) ||
    isDealExpired(post as any) ||
    isLowQualityItchDeal(post as any)
  )) {
    return;
  }
  const storeTitle = getCatchyNotificationTitle(post.platform, post.type, post.url, post.title, post.isTask);
  const { isTask, actualHost } = resolveDealHostAndDifficulty(post.platform, post.url, post.title, post.selftext, post.isTask);
  const rawRichBody = String((post as any).pushBody || (post as any).quickTake || '').trim();
  const hasRichBody = Boolean(
    rawRichBody &&
    cleanTitleForMatching(rawRichBody) &&
    cleanTitleForMatching(rawRichBody) !== cleanTitleForMatching(post.cleanTitle || '')
  );

  // Keep lockscreen titles <= 44 chars so the platform/catch suffix is never truncated
  const shortHost = String(actualHost || post.platform || 'Steam')
    .replace(/^Epic Games$/i, 'Epic')
    .replace(/^Epic Games Mobile$/i, 'Epic Mobile')
    .replace(/^PlayStation$/i, 'PS');
  const compactStore = isTask
    ? storeTitle.replace(/\s+on\s+.+$/i, '').trim()
    : storeTitle.replace(/^Free on .+$/i, `Free · ${shortHost}`).replace(/^Free DLC on .+$/i, `DLC · ${shortHost}`).replace(/^Beta on .+$/i, `Beta · ${shortHost}`);

  let title = storeTitle;
  if (hasRichBody) {
    const MAX_TITLE = 44;
    const full = `${post.cleanTitle} · ${storeTitle}`;
    const withShort = `${post.cleanTitle} · ${compactStore}`;
    if (full.length <= MAX_TITLE) {
      title = full;
    } else if (withShort.length <= MAX_TITLE) {
      title = withShort;
    } else {
      const avail = Math.max(12, MAX_TITLE - compactStore.length - 4);
      let trimmed = String(post.cleanTitle || '').slice(0, avail);
      const lastSpace = trimmed.lastIndexOf(' ');
      if (lastSpace >= Math.floor(avail * 0.55)) trimmed = trimmed.slice(0, lastSpace);
      title = `${trimmed.replace(/[\s,;:–—-]+$/, '')}… · ${compactStore}`;
    }
  }

  const baseBody = hasRichBody ? rawRichBody : post.cleanTitle;
  const needsTasksSuffix = Boolean(isTask && !baseBody.toLowerCase().includes('task') && !baseBody.toLowerCase().includes('quest'));
  const tasksSuffix = needsTasksSuffix ? ' · Tasks required' : '';
  const MAX_BODY = 110;
  const bodyRoom = Math.max(20, MAX_BODY - tasksSuffix.length);
  let body = baseBody;
  if (body.length > bodyRoom) {
    let trimmed = body.slice(0, bodyRoom - 1);
    const lastSpace = trimmed.lastIndexOf(' ');
    if (lastSpace >= Math.floor(bodyRoom * 0.6)) trimmed = trimmed.slice(0, lastSpace);
    body = `${trimmed.replace(/[\s,;:–—-]+$/, '')}…`;
  }
  body += tasksSuffix;

  if (Platform.OS === 'web') {
    // 1. Dispatch browser / ServiceWorker notification
    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      if ('serviceWorker' in navigator) {
        try {
          const reg = await navigator.serviceWorker.ready;
          await reg.showNotification(title, {
            body: body,
            icon: post.coverImage || '/Icon_Latest.png',
            badge: '/favicon.png',
            data: {
              url: post.url || post.permalink,
              postId: post.id,
              gameTitle: post.cleanTitle,
              platform: post.platform,
              isTask: isTask,
              publishedAt: (post as any).createdAt || Date.now(),
              expiresAt: (post as any).expiresAt || undefined,
              originalPrice: (post as any).originalPrice || undefined,
            },
          });
          return;
        } catch (swErr) {
          console.warn('[NotificationService] ServiceWorker notification error:', swErr);
        }
      }

      try {
        new Notification(title, {
          body: body,
          icon: post.coverImage || '/Icon_Latest.png',
        });
      } catch (e) {
        console.warn('[NotificationService] Window Notification error:', e);
      }
    }
    return;
  }

  await Notifications.scheduleNotificationAsync({
    content: {
      title: title,
      body: body,
      data: {
        postId: post.id,
        url: post.url,
        permalink: post.permalink,
        gameTitle: post.cleanTitle,
        platform: post.platform,
        isTask: isTask,
        publishedAt: (post as any).createdAt || Date.now(),
        expiresAt: (post as any).expiresAt || undefined,
        originalPrice: (post as any).originalPrice || undefined,
      },
      priority: Notifications.AndroidNotificationPriority.HIGH,
      ...Platform.select({
        ios: {
          sound: 'default',
        },
        android: {
          channelId: 'fgf_loot_alerts',
        },
      }),
    },
    trigger: null, // deliver immediately
  });
}

function playNotificationChime() {
  if (typeof window === 'undefined') return;
  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    const now = ctx.currentTime;

    // First tone (D5: 587.33Hz)
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(587.33, now);
    gain1.gain.setValueAtTime(0.18, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.3);

    // Second tone (A5: 880Hz)
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(880, now + 0.1);
    gain2.gain.setValueAtTime(0.2, now + 0.1);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.1);
    osc2.stop(now + 0.5);
  } catch {}
}

/**
 * Send an immediate test notification to verify delivery and permissions
 */
export async function sendTestNotification(): Promise<{ success: boolean; message: string }> {
  try {
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && 'Notification' in window) {
        let perm = Notification.permission;
        if (perm !== 'granted') {
          perm = await Notification.requestPermission();
        }
        if (perm === 'granted') {
          // Play audible confirmation chime immediately
          playNotificationChime();

          const origin = window.location.origin || '';
          const iconUrl = origin ? `${origin}/Icon_Latest.png` : '/Icon_Latest.png';
          const badgeUrl = origin ? `${origin}/favicon.png` : '/favicon.png';

          let sentViaSW = false;
          if ('serviceWorker' in navigator) {
            try {
              // 1. Try Service Worker with race timeout so it never hangs
              const reg = await Promise.race([
                navigator.serviceWorker.ready,
                new Promise<null>((r) => setTimeout(() => r(null), 1500)),
              ]);
              if (reg && typeof reg.showNotification === 'function') {
                await reg.showNotification('Free on Steam · Claimr', {
                  body: 'Half-Life 2 · 100% Free to Keep',
                  icon: iconUrl,
                  badge: badgeUrl,
                  tag: 'test-notification-' + Date.now(),
                  requireInteraction: true,
                });
                sentViaSW = true;
              }
            } catch (swErr) {
              console.warn('[NotificationService] SW showNotification error:', swErr);
            }
          }

          // 2. Direct Window Notification fallback if SW didn't fire
          if (!sentViaSW) {
            try {
              const notif = new Notification('Free on Steam · Claimr', {
                body: 'Half-Life 2 · 100% Free to Keep',
                icon: iconUrl,
                requireInteraction: true,
              });
              notif.onclick = () => window.focus();
            } catch (wErr) {
              console.warn('[NotificationService] Direct Notification error:', wErr);
            }
          }

          return { success: true, message: 'Dispatched to Windows/Browser' };
        }
        return { success: false, message: 'Notification permission denied in browser' };
      }
      return { success: false, message: 'Web notifications not supported' };
    }

    try {
      await requestNotificationPermissions();
    } catch {}

    await setupNotificationChannel();

    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Free on Steam',
        body: 'Half-Life 2',
        data: {
          postId: 'test-alert-' + Date.now(),
          gameTitle: 'Half-Life 2',
          platform: 'Steam',
          isTest: true,
        },
        priority: Notifications.AndroidNotificationPriority.HIGH,
        ...Platform.select({
          ios: {
            sound: 'default',
          },
          android: {
            channelId: 'fgf_loot_alerts',
          },
        }),
      },
      trigger: null, // deliver immediately
    });

    try {
      await addAlertLog({
        id: 'test-' + Date.now(),
        title: '[Steam] Half-Life 2 (Free / 100% off)',
        cleanTitle: 'Half-Life 2',
        platform: 'Steam',
        type: 'game',
        url: 'https://store.steampowered.com/app/220/HalfLife_2/',
        permalink: 'https://store.steampowered.com/app/220/HalfLife_2/',
        author: 'Claimr',
        selftext: '',
        domain: 'steampowered.com',
        isTask: false,
        createdAt: Date.now(),
      });
    } catch {}

    return { success: true, message: 'Test notification delivered!' };
  } catch (err: any) {
    console.warn('[NotificationService] sendTestNotification error:', err);
    return { success: false, message: err?.message || 'Failed to dispatch notification' };
  }
}


/**
 * Log a new alert to stored notification logs history
 */
// Helper to extract Steam App ID from URL
function extractSteamAppId(url?: string): string | null {
  if (!url) return null;
  const match = url.match(/\/app\/(\d+)/i);
  return match ? match[1] : null;
}

// Helper to extract Reddit post ID (e.g. 15x123) from a full ID or URL
function extractRedditId(idOrUrl?: string): string | null {
  if (!idOrUrl) return null;
  
  if (idOrUrl.includes('reddit.com') && idOrUrl.includes('/comments/')) {
    const match = idOrUrl.match(/\/comments\/([a-z0-9]{5,8})/i);
    if (match) return match[1];
  }
  
  const lastPart = idOrUrl.split(':').pop() || '';
  const cleanId = lastPart.replace('t3_', '').trim();
  if (/^[a-z0-9]{5,10}$/i.test(cleanId) && !idOrUrl.startsWith('gp_')) {
    return cleanId;
  }
  return null;
}

// Helper to clean URL for comparison
function cleanUrlForComparison(url?: string): string {
  if (!url) return '';
  try {
    const u = new URL(url);
    return (u.hostname + u.pathname).toLowerCase().replace(/\/$/, '');
  } catch {
    return url.toLowerCase().replace(/https?:\/\//, '').replace(/\/$/, '');
  }
}

const BACKEND_BASE_URL = BACKEND_URL;

export interface WebPushPreferences {
  enabled: boolean;
  platforms: string[];
  types: string[];
  alwaysShow18Plus: boolean;
  onlyOneClick: boolean;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function isDuplicateAlertLog(
  logs: any[],
  id: string,
  title: string,
  platform: string,
  isAnnouncement = false
): boolean {
  if (!Array.isArray(logs) || logs.length === 0) return false;
  if (logs.some((l: any) => l && l.id === id)) return true;
  if (isAnnouncement) return false;

  const incomingTitleClean = cleanTitleForMatching(title);
  const incomingPlatCanonical = getCanonicalPlatform(platform);
  if (!incomingTitleClean || incomingTitleClean.length < 2) return false;

  const now = Date.now();
  return logs.some((l: any) => {
    if (!l || l.isAnnouncement) return false;
    const logTitleClean = cleanTitleForMatching(l.title || '');
    const logPlatCanonical = getCanonicalPlatform(l.platform || '');
    const isRecent = Math.abs(now - (l.timestamp || 0)) < SEVEN_DAYS_MS;
    return Boolean(logTitleClean && logTitleClean === incomingTitleClean && logPlatCanonical === incomingPlatCanonical && isRecent);
  });
}

async function isNsfwBlockedBySettings(rawTitle: string, is18Flag?: boolean): Promise<boolean> {
  const lower = (rawTitle || '').toLowerCase();
  const isNsfwPost =
    Boolean(is18Flag) ||
    lower.includes('nsfw') ||
    lower.includes('18+') ||
    /\b(sex|sexual|porn|porno|pornography|hentai|eroge|adult.?only|xxx|nude|nudity|ecchi|r-?18)\b/i.test(rawTitle || '');
  if (!isNsfwPost) return false;
  const raw18PlusVal = await AsyncStorage.getItem('claimr_always_show_18plus');
  const alwaysShow18 = raw18PlusVal === 'true' || raw18PlusVal === '"true"';
  return !alwaysShow18;
}

export async function getCurrentWebPushPreferences(
  override?: Partial<WebPushPreferences>
): Promise<WebPushPreferences> {
  const settings = await getAppSettings();
  let alwaysShow18Plus = false;
  try {
    const raw18 = await AsyncStorage.getItem('claimr_always_show_18plus');
    alwaysShow18Plus = raw18 === 'true' || raw18 === '"true"';
  } catch {}

  return {
    enabled: override?.enabled ?? settings.notificationsEnabled ?? true,
    platforms: override?.platforms ?? settings.notificationPlatforms ?? [],
    types: override?.types ?? settings.notificationTypes ?? [],
    alwaysShow18Plus: override?.alwaysShow18Plus ?? alwaysShow18Plus,
    onlyOneClick: override?.onlyOneClick ?? Boolean(settings.onlyOneClickNotifications),
  };
}

/**
 * Log a new alert to stored notification logs history
 */
export async function addAlertLog(post: RedditPost, skipTitleDedupe = false): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem('fgf_notification_logs_v2');
    const logs = raw ? JSON.parse(raw) : [];

    const isAnnouncement = post.type === 'announcement';
    const candidateTitle = isAnnouncement ? post.title : (post.cleanTitle || post.title);

    // Deduplicate by ID (and 7-day normalized title + platform for auto-feeds)
    if (skipTitleDedupe) {
      if (Array.isArray(logs) && logs.some((l: any) => l && l.id === post.id)) return false;
    } else if (isDuplicateAlertLog(logs, post.id, candidateTitle, post.platform || 'PC', isAnnouncement)) {
      return false;
    }

    // Resolve cover image from current feed cache or deal cache with robust matching
    let coverImage = post.coverImage;

    if (!coverImage) {
      try {
        const feedCacheRaw = (await AsyncStorage.getItem('fgf_merged_feed_cache_v9')) || (await AsyncStorage.getItem('fgf_merged_feed_cache_v3'));
        const feedDeals: Deal[] = feedCacheRaw ? JSON.parse(feedCacheRaw) : [];

        const alertRedditId = extractRedditId(post.id) || extractRedditId(post.url);
        const alertCleanUrl = post.url ? cleanUrlForComparison(post.url) : '';
        const alertNormTitle = normalizeTitle(post.title);
        const alertSteamAppId = extractSteamAppId(post.url);

        let matchedDealId: string | undefined = undefined;

        for (const deal of feedDeals) {
          let isMatch = deal.id === post.id;

          if (!isMatch && alertRedditId) {
            const dealRedditId = extractRedditId(deal.id) || extractRedditId(deal.redditUrl) || extractRedditId(deal.url);
            if (dealRedditId && dealRedditId === alertRedditId) {
              isMatch = true;
            }
          }

          if (!isMatch && alertSteamAppId) {
            const dealSteamAppId = extractSteamAppId(deal.url);
            if (dealSteamAppId && dealSteamAppId === alertSteamAppId) {
              isMatch = true;
            }
          }

          if (!isMatch && alertCleanUrl) {
            const dealCleanUrl = deal.url ? cleanUrlForComparison(deal.url) : '';
            const dealRedditCleanUrl = deal.redditUrl ? cleanUrlForComparison(deal.redditUrl) : '';
            if (dealCleanUrl === alertCleanUrl || dealRedditCleanUrl === alertCleanUrl) {
              isMatch = true;
            }
          }

          if (!isMatch) {
            const dealNormTitle = normalizeTitle(deal.title);
            const isSamePlatform = 
              post.platform.toLowerCase() === deal.platform.toLowerCase() ||
              (post.platform.toLowerCase().includes('epic') && deal.platform.toLowerCase().includes('epic')) ||
              (post.platform.toLowerCase().includes('steam') && deal.platform.toLowerCase().includes('steam'));
            if (isSamePlatform && alertNormTitle && alertNormTitle === dealNormTitle) {
              isMatch = true;
            }
          }

          if (isMatch) {
            matchedDealId = deal.id;
            if (deal.image && deal.image !== 'placeholder') {
              coverImage = deal.image;
              break;
            }
          }
        }

        if (!coverImage) {
          const cacheKeysToTry = new Set<string>();
          cacheKeysToTry.add(post.id);
          if (alertRedditId) {
            cacheKeysToTry.add(alertRedditId);
            cacheKeysToTry.add(`t3_${alertRedditId}`);
          }
          if (matchedDealId) {
            cacheKeysToTry.add(matchedDealId);
          }

          for (const cacheKey of cacheKeysToTry) {
            const cachedDeal = await getCachedDeal(cacheKey);
            if (cachedDeal && cachedDeal.image && cachedDeal.image !== 'placeholder') {
              coverImage = cachedDeal.image;
              break;
            }
          }
        }
      } catch (e) {
        console.warn('[NotificationService] Error matching image during addAlertLog:', e);
      }
    }

    const hostDetails = resolveDealHostAndDifficulty(
      post.platform,
      post.url,
      post.title,
      post.selftext,
      post.isTask
    );

    const newAlert = {
      id: post.id,
      title: stripEmojis(isAnnouncement ? post.title : (post.cleanTitle || post.title)),
      description: stripEmojis(
        isAnnouncement
          ? post.cleanTitle
          : getCatchyNotificationDescription(post.platform, post.type, post.url, post.title, hostDetails.isTask)
      ),
      timestamp: Date.now(),
      platform: hostDetails.actualHost || post.platform,
      isLive: true,
      claimedCount: isAnnouncement ? 'Notice' : (hostDetails.isTask ? 'Tasks' : 'Active'),
      actionType: post.url ? 'claim' : 'details',
      actionUrl: post.url || undefined,
      coverImage: coverImage || undefined,
    };

    const updated = [newAlert, ...logs].slice(0, 50); // Keep last 50 alerts
    await AsyncStorage.setItem('fgf_notification_logs_v2', JSON.stringify(updated));
    return true;
  } catch (e) {
    console.error('Error adding alert log:', e);
    return false;
  }
}

/**
 * Log an incoming push notification (FCM remote or local) directly into Alerts screen storage
 */
export async function addAlertLogFromNotification(content: any): Promise<void> {
  try {
    if (!content) return;
    const data = content.data || {};
    const rawTitle = content.title || data.title || '';
    const rawBody = content.body || data.body || '';
    const id = data.postId ? String(data.postId) : `notif_${Date.now()}`;
    const url = data.url || undefined;

    const isAnnouncement =
      data.isCustom === 'true' ||
      data.isCustom === true ||
      data.type === 'announcement' ||
      (data.platform || '').toLowerCase() === 'announcement';

    let displayTitle = rawTitle;
    if (data.gameTitle) {
      displayTitle = data.gameTitle;
    } else if (data.redditTitle) {
      displayTitle = data.redditTitle.replace(/^\[[^\]]+\]\s*/, '').replace(/\([^)]+\)\s*/, '').trim();
    }
    displayTitle = stripEmojis(displayTitle);

    const hostDetails = resolveDealHostAndDifficulty(
      data.platform || 'PC',
      url,
      data.redditTitle || rawTitle,
      '',
      data.isTask === 'true' || data.isTask === true
    );

    const platform = isAnnouncement
      ? 'Announcement'
      : (hostDetails.actualHost || data.platform || 'PC');
    const description = stripEmojis(rawBody || (isAnnouncement
      ? displayTitle
      : getCatchyNotificationDescription(data.platform || 'PC', data.type || 'game', url, rawTitle, hostDetails.isTask)));

    const raw = await AsyncStorage.getItem('fgf_notification_logs_v2');
    const logs: any[] = raw ? JSON.parse(raw) : [];

    // Deduplicate by ID and 7-day normalized title + platform
    if (isDuplicateAlertLog(logs, id, displayTitle || rawTitle, platform, isAnnouncement)) {
      return;
    }

    const newAlert = {
      id,
      title: displayTitle || 'New Freebie Alert',
      description,
      timestamp: Date.now(),
      platform,
      isLive: true,
      isAnnouncement,
      actionUrl: isAnnouncement ? undefined : url, // Announcements have no claim link
      coverImage: data.image || undefined,
    };

    const updated = [newAlert, ...logs].slice(0, 50);
    await AsyncStorage.setItem('fgf_notification_logs_v2', JSON.stringify(updated));

    // Update unread count
    const curUnread = await AsyncStorage.getItem('fgf_unread_alerts_count');
    const nextCount = (parseInt(curUnread || '0', 10) || 0) + 1;
    await AsyncStorage.setItem('fgf_unread_alerts_count', String(nextCount));
  } catch (e) {
    console.warn('[NotificationService] Error logging incoming notification to alerts:', e);
  }
}

/**
 * Syncs any pending push notifications captured by the Service Worker (in Cache API)
 * into AsyncStorage ('fgf_notification_logs_v2') and increments unread count.
 */
export async function syncPendingPwaAlerts(): Promise<void> {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !('caches' in window)) {
    return;
  }
  try {
    const cache = await window.caches.open('claimr-alerts-cache');
    const res = await cache.match('/__claimr_alerts.json');
    if (!res) return;

    const swAlerts = await res.json();
    if (!Array.isArray(swAlerts) || swAlerts.length === 0) return;

    const raw = await AsyncStorage.getItem('fgf_notification_logs_v2');
    const logs: any[] = raw ? JSON.parse(raw) : [];

    let addedCount = 0;
    for (const a of swAlerts) {
      if (a && a.id) {
        const alertTitle = stripEmojis(a.title || 'New Freebie Alert');
        const alertPlatform = a.platform || 'Steam';
        const isAnn = Boolean(a.isAnnouncement);
        if (isDuplicateAlertLog(logs, a.id, alertTitle, alertPlatform, isAnn)) {
          continue;
        }
        logs.unshift({
          id: a.id,
          title: alertTitle,
          description: stripEmojis(a.description || 'Limited time claim.'),
          timestamp: a.timestamp || Date.now(),
          platform: alertPlatform,
          isLive: true,
          isAnnouncement: isAnn,
          actionUrl: a.actionUrl,
          coverImage: a.coverImage,
        });
        addedCount++;
      }
    }

    if (addedCount > 0) {
      const updated = logs.slice(0, 50);
      await AsyncStorage.setItem('fgf_notification_logs_v2', JSON.stringify(updated));

      const curUnread = await AsyncStorage.getItem('fgf_unread_alerts_count');
      const nextCount = (parseInt(curUnread || '0', 10) || 0) + addedCount;
      await AsyncStorage.setItem('fgf_unread_alerts_count', String(nextCount));
    }
  } catch (err) {
    console.warn('[NotificationService] Error syncing pending PWA alerts:', err);
  }
}

/**
 * Register the background fetch task (No-op after pre-release hardening)
 */
export async function registerBackgroundFetch(): Promise<void> {
  // Client-side background fetch task removed in favor of backend FCM push notifications.
  return Promise.resolve();
}

/**
 * Unregister background fetch task (No-op after pre-release hardening)
 */
export async function unregisterBackgroundFetch(): Promise<void> {
  return Promise.resolve();
}

/**
 * Utility to seed initial post IDs so the app doesn't notify about existing hot posts
 * when first installed / opened.
 */
export async function seedInitialSeenPosts(): Promise<void> {
  try {
    const seenIds = await getSeenPosts();
    if (seenIds.length === 0) {
      const posts = await fetchFreeGameFindings('new', 30);
      const postIds = posts.map((p) => p.id);
      await addSeenPosts(postIds);
      console.log('Seeded initial seen posts successfully.');

      // Prepopulate the top 5 recent posts as initial alert logs in the Alerts screen
      const initialAlerts = posts.slice(0, 5).map((post) => ({
        id: post.id,
        title: post.cleanTitle || post.title,
        description: `Free ${post.type || 'game'} on ${post.platform}! Claim it now.`,
        timestamp: post.createdAt || Date.now(),
        platform: post.platform,
        isLive: true,
        claimedCount: 'Active',
        actionType: 'claim',
        actionUrl: post.url,
        coverImage: post.coverImage || undefined,
      }));
      await AsyncStorage.setItem('fgf_notification_logs_v2', JSON.stringify(initialAlerts));
      console.log('Seeded initial alert logs successfully.');
    }
  } catch (err) {
    console.error('Error seeding seen posts:', err);
  }
}

async function sendTokenToBackendWithRetry(token: string, retriesLeft = 3): Promise<boolean> {
  if (!BACKEND_BASE_URL) return false;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    const response = await fetch(`${BACKEND_BASE_URL}/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (response.ok) {
      await AsyncStorage.setItem(FCM_TOKEN_CACHE_KEY, token);
      console.log('[NotificationService] ✅ FCM token registered with backend.');
      return true;
    } else if (retriesLeft > 0) {
      setTimeout(() => sendTokenToBackendWithRetry(token, retriesLeft - 1), 3500);
      return false;
    }
  } catch (err) {
    if (retriesLeft > 0) {
      setTimeout(() => sendTokenToBackendWithRetry(token, retriesLeft - 1), 3500);
      return false;
    } else {
      console.warn('[NotificationService] Failed to register FCM token after retries:', err);
      return false;
    }
  }
  return false;
}

let isRegisteringFCM = false;
let lastFCMRegistrationTime = 0;

/**
 * Register FCM token with the backend.
 * - Debounced: skips duplicate in-flight requests or calls within 60s of last sync.
 * - Skips gracefully if Firebase Messaging is unavailable (Expo Go / non-native builds).
 * - Sends the token on app launch (heartbeat/re-sync) so the backend
 *   automatically re-populates its token table after any redeploy that wipes
 *   in-memory or SQLite state. The backend upserts via INSERT OR REPLACE,
 *   so duplicate registrations are safe and cheap.
 * - Decoupled on Android: Google Play Services acquires the token independently
 *   of visual notification display permissions, ensuring active device registration.
 * - Fire-and-forget: never blocks app startup.
 */
export async function registerFCMToken(): Promise<boolean> {
  const now = Date.now();
  if (isRegisteringFCM || now - lastFCMRegistrationTime < 60000) {
    return true;
  }
  isRegisteringFCM = true;

  try {
    if (Platform.OS === 'web') return false;

    if (!messaging) {
      console.warn('[NotificationService] Skipping registerFCMToken: Firebase Messaging is not available (Expo Go / non-native environment).');
      return false;
    }

    // iOS requires explicit APNs notification permission before token registration
    if (Platform.OS === 'ios') {
      try {
        const authStatus = await messaging().requestPermission();
        const enabled =
          authStatus === messaging.AuthorizationStatus?.AUTHORIZED ||
          authStatus === messaging.AuthorizationStatus?.PROVISIONAL ||
          authStatus === 1 ||
          authStatus === 2;
        if (!enabled) {
          console.warn('[NotificationService] iOS FCM permission not granted. Skipping token registration.');
          return false;
        }
      } catch (permErr) {
        console.warn('[NotificationService] iOS requestPermission error:', permErr);
        return false;
      }
    }

    // On Android, GMS FCM tokens are generated independent of visual display permissions.
    let fcmToken = '';
    try {
      fcmToken = await messaging().getToken();
    } catch (tokenErr: any) {
      if (tokenErr?.message?.includes('FIS_AUTH_ERROR')) {
        console.warn('[NotificationService] Firebase FIS_AUTH_ERROR: Development package name not registered in Firebase console.');
      } else {
        console.warn('[NotificationService] messaging().getToken() failed:', tokenErr);
      }
      return false;
    }

    if (!fcmToken) {
      console.warn('[NotificationService] Could not acquire FCM token. Device may not support FCM.');
      return false;
    }

    console.log('[NotificationService] FCM Token acquired:', fcmToken.substring(0, 20) + '...');

    // Register token with backend (with auto-retry for cold boots)
    const success = await sendTokenToBackendWithRetry(fcmToken, 3);
    if (success) {
      lastFCMRegistrationTime = Date.now();
    }
    return success;
  } catch (error: any) {
    console.error('[NotificationService] Error in registerFCMToken:', error);
    return false;
  } finally {
    isRegisteringFCM = false;
  }
}

export const VAPID_PUBLIC_KEY =
  process.env.EXPO_PUBLIC_VAPID_PUBLIC_KEY ||
  'BKhdpUFx1EmuDrTGDwlGieYyrXY-rLHsdy4dFOnwN22AerSslFLAKnYNB9rZoDqUfy_aRvjAfT5lrmHEvkwgE6M';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function arraysEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

async function waitForActiveSwRegistration(
  initialReg: ServiceWorkerRegistration | null
): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  let reg = initialReg;
  try {
    if (!reg) {
      reg = (await navigator.serviceWorker.getRegistration()) || (await navigator.serviceWorker.register('/sw.js'));
    }
  } catch {
    return null;
  }
  if (reg?.active) return reg;

  const readyPromise = navigator.serviceWorker.ready.catch(() => null);
  const worker = reg?.installing || reg?.waiting;
  const activatedPromise = worker
    ? new Promise<ServiceWorkerRegistration | null>((resolve) => {
        const onState = () => {
          if (worker.state === 'activated' || reg?.active) {
            worker.removeEventListener('statechange', onState);
            resolve(reg);
          } else if (worker.state === 'redundant') {
            worker.removeEventListener('statechange', onState);
            resolve(null);
          }
        };
        worker.addEventListener('statechange', onState);
      })
    : new Promise<null>(() => {});

  const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 10000));
  const resolved = await Promise.race([readyPromise, activatedPromise, timeoutPromise]);
  if (resolved?.active) return resolved;
  return reg?.active ? reg : null;
}

export async function hasActiveWebPushSubscription(): Promise<boolean> {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  if (!('Notification' in window) || Notification.permission !== 'granted') return false;
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg || !reg.pushManager) return false;
    const sub = await reg.pushManager.getSubscription();
    return Boolean(sub && sub.endpoint);
  } catch {
    return false;
  }
}

/**
 * Subscribes to standard browser Web Push (VAPID) and registers the subscription
 * with the Claimr backend server so notifications arrive even when PWA/browser is closed.
 */
export async function registerWebPushSubscription(
  overridePrefs?: Partial<WebPushPreferences>
): Promise<boolean> {
  if (!BACKEND_BASE_URL) return false;
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return false;
  if (!('Notification' in window) || Notification.permission !== 'granted') return false;

  try {
    let existingReg: ServiceWorkerRegistration | null = null;
    try {
      existingReg = (await navigator.serviceWorker.getRegistration()) || null;
      if (!existingReg) {
        existingReg = await navigator.serviceWorker.register('/sw.js');
      }
    } catch (e) {
      console.warn('[NotificationService] Service worker register check:', e);
    }

    const finalReg = await waitForActiveSwRegistration(existingReg);
    if (!finalReg || !finalReg.pushManager) {
      console.warn('[NotificationService] Active ServiceWorker/PushManager unavailable for push registration.');
      return false;
    }

    const convertedKey = urlBase64ToUint8Array(VAPID_PUBLIC_KEY);
    let sub = await finalReg.pushManager.getSubscription();

    // Re-subscribe if existing browser subscription used an outdated/mismatched VAPID key
    if (sub && sub.options?.applicationServerKey) {
      const existingKey = new Uint8Array(sub.options.applicationServerKey);
      if (!arraysEqual(existingKey, convertedKey)) {
        await sub.unsubscribe().catch(() => {});
        sub = null;
      }
    }

    if (!sub) {
      sub = await finalReg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: convertedKey as any,
      });
    }

    if (sub) {
      const subJson = sub.toJSON();
      if (!subJson?.endpoint || !subJson?.keys?.p256dh || !subJson?.keys?.auth) {
        return false;
      }
      const preferences = await getCurrentWebPushPreferences(overridePrefs);
      const bodyStr = JSON.stringify({ subscription: subJson, preferences });

      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await fetch(`${BACKEND_BASE_URL}/register-web-push`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: bodyStr,
          });
          if (res.ok) {
            console.log('[NotificationService] Web push subscription & preferences registered:', res.status);
            return true;
          }
          console.warn('[NotificationService] /register-web-push returned HTTP', res.status);
        } catch (netErr) {
          console.warn('[NotificationService] /register-web-push attempt failed:', netErr);
        }
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 2500));
        }
      }
    }
  } catch (err) {
    console.warn('[NotificationService] Web push subscription failed:', err);
  }
  return false;
}

/**
 * Syncs Web / PWA notification filter preferences (global toggle, stores, types, 18+)
 * to the backend so unwanted or disabled deals are never pushed to this browser.
 */
export async function syncWebPushPreferences(
  overridePrefs?: Partial<WebPushPreferences>
): Promise<boolean> {
  if (!BACKEND_BASE_URL) return false;
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return false;

  try {
    const preferences = await getCurrentWebPushPreferences(overridePrefs);
    const reg = (await navigator.serviceWorker.getRegistration()) || null;
    if (!reg || !reg.pushManager) return false;

    const sub = await reg.pushManager.getSubscription();
    if (!sub) {
      if (preferences.enabled && Notification.permission === 'granted') {
        return await registerWebPushSubscription(preferences);
      }
      return false;
    }

    const res = await fetch(`${BACKEND_BASE_URL}/update-web-push-preferences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: sub.endpoint,
        subscription: sub.toJSON(),
        preferences,
      }),
    });
    return res.ok;
  } catch (err) {
    console.warn('[NotificationService] Failed to sync web push preferences:', err);
    return false;
  }
}

function cleanTitleForMatching(t: string): string {
  if (!t) return "";
  return t
    .toLowerCase()
    .replace(/\[[^\]]+\]/g, "") // remove brackets
    .replace(/\([^)]+\)/g, "")   // remove parentheses
    // remove common platform/promo keywords as words
    .replace(/\b(steam|gog|epicgames|epic|itchio|itch|playstation|xbox|pc|dlc|key|giveaway|free|game|pack|bundle)\b/g, "")
    .replace(/[^a-z0-9]/gi, "")  // remove non-alphanumeric
    .trim();
}

export function isPlatformSelectedForNotification(
  dealPlatform: string | string[],
  selectedPlatforms: string[],
  url?: string,
  title?: string,
  isTask?: boolean
): boolean {
  if (!selectedPlatforms || selectedPlatforms.length === 0) {
    return false;
  }

  const platStr = Array.isArray(dealPlatform) ? dealPlatform.join(' ') : (dealPlatform || '');
  const selectedLower = selectedPlatforms.map((p) => p.toLowerCase().trim());
  const hasOthersSelected = selectedLower.includes('others') || selectedLower.includes('other');

  // If a URL is available, resolve verified actual host and check if it's a direct store
  if (url) {
    const { actualHost, isDirectStore } = resolveDealHostAndDifficulty(
      platStr,
      url,
      title,
      '',
      isTask
    );
    const actualHostLower = actualHost.toLowerCase();

    // 1. Direct storefronts match their corresponding store selection
    if (isDirectStore) {
      const matchedStores: string[] = [];
      if (actualHostLower.includes('steam')) matchedStores.push('steam');
      if (actualHostLower.includes('epic')) matchedStores.push('epic games');
      if (actualHostLower.includes('gog')) matchedStores.push('gog');
      if (/\bitch(?:\.io)?\b/i.test(actualHostLower)) matchedStores.push('itch.io');
      if (actualHostLower.includes('ubisoft') || actualHostLower.includes('uplay')) matchedStores.push('ubisoft');
      if (actualHostLower.includes('stove')) matchedStores.push('stove');
      if (actualHostLower.includes('prime') || actualHostLower.includes('amazon')) matchedStores.push('prime gaming');
      if (actualHostLower.includes('playstation') || actualHostLower.includes('ps4') || actualHostLower.includes('ps5') || actualHostLower.includes('psn')) matchedStores.push('playstation');
      if (actualHostLower.includes('xbox')) matchedStores.push('xbox');
      if (actualHostLower.includes('indiegala') || actualHostLower.includes('gala')) {
        return selectedLower.includes('indiegala') || hasOthersSelected;
      }

      if (matchedStores.length > 0) {
        return matchedStores.some((store) => selectedLower.includes(store));
      }

      return (
        hasOthersSelected ||
        selectedLower.includes('pc')
      );
    }

    // 2. Specific external giveaway hosts (e.g. Alienware Arena)
    if (actualHostLower.includes('alienware')) {
      return selectedLower.includes('alienware arena') || hasOthersSelected;
    }

    // 3. Other third-party giveaway hosts (Givee.Club, Gleam, Keylol, GrabFreeGame, Giveaway.su, etc.)
    // These belong to the "Others" category.
    // They do NOT falsely match direct store toggles like "Steam" or "Epic Games"
    // They are ONLY allowed if "Others" is enabled!
    return hasOthersSelected;
  }

  // Fallback when no URL is available (match based on platform string)
  const platLower = platStr.toLowerCase().trim();
  const matchedStores: string[] = [];
  if (platLower.includes('steam')) matchedStores.push('steam');
  if (platLower.includes('epic')) matchedStores.push('epic games');
  if (platLower.includes('gog')) matchedStores.push('gog');
  if (/\bitch(?:\.io)?\b/i.test(platLower)) matchedStores.push('itch.io');
  if (platLower.includes('ubisoft') || platLower.includes('uplay')) matchedStores.push('ubisoft');
  if (platLower.includes('stove')) matchedStores.push('stove');
  if (platLower.includes('alienware')) matchedStores.push('alienware arena');
  if (platLower.includes('prime') || platLower.includes('amazon')) matchedStores.push('prime gaming');
  if (platLower.includes('playstation') || platLower.includes('ps4') || platLower.includes('ps5') || platLower.includes('psn')) matchedStores.push('playstation');
  if (platLower.includes('xbox')) matchedStores.push('xbox');
  if (platLower.includes('indiegala') || platLower.includes('gala')) {
    return selectedLower.includes('indiegala') || hasOthersSelected;
  }

  if (matchedStores.length > 0) {
    return matchedStores.some((store) => selectedLower.includes(store));
  }

  return (
    hasOthersSelected ||
    selectedLower.includes('pc')
  );
}

export function isTypeSelectedForNotification(
  rawType: string,
  rawTitle: string,
  selectedTypes: string[]
): boolean {
  if (!selectedTypes || selectedTypes.length === 0) {
    return false;
  }

  const selectedLower = selectedTypes.map((t) => t.toLowerCase());
  const typeLower = (rawType || '').toLowerCase().trim();
  const titleLower = (rawTitle || '').toLowerCase().trim();

  let category = 'game';

  // 1. Beta / Alpha / Playtest
  if (
    typeLower.includes('beta') ||
    typeLower.includes('alpha') ||
    typeLower.includes('playtest') ||
    /\((?:beta|alpha|playtest)\)/i.test(titleLower) ||
    /\b(closed beta|open beta|playtest|alpha test)\b/i.test(titleLower)
  ) {
    category = 'beta';
  }
  // 2. DLC / In-game loot / Items
  else if (
    typeLower.includes('dlc') ||
    typeLower.includes('item') ||
    typeLower.includes('loot') ||
    /\((?:dlc|expansion|add-on|addon|loot|item)\)/i.test(titleLower) ||
    /\b(dlc|expansion|add-on|addon|season pass)\b/i.test(titleLower)
  ) {
    category = 'dlc';
  }
  // 3. Full games
  else {
    category = 'game';
  }

  return selectedLower.includes(category);
}

/**
 * Processes incoming foreground/background FCM messages.
 */
async function handleRemoteMessage(remoteMessage: any): Promise<void> {
  try {
    const data = remoteMessage.data || {};
    const notification = remoteMessage.notification || {};
    const title = data.title || notification.title || '';
    const body = data.body || notification.body || '';
    const { url, postId, isCustom, image, redditTitle, gameTitle, isManualPush, backendVerified, originalPrice, expiresAt, publishedAt, platform, type } = data;

    if (title || body) {
      const settings = await getAppSettings();

      if (isCustom === 'true') {
        const mockPost: RedditPost = {
          id: postId || remoteMessage.messageId || String(Date.now()),
          title: title || 'Claimr Alert',
          cleanTitle: body || '',
          platform: 'Announcement',
          type: 'announcement',
          url: url || '',
          permalink: url || '',
          author: 'Admin',
          createdAt: Date.now(),
          selftext: '',
          domain: '',
          isTask: false,
        };

        // Custom announcements bypass platform/type filters but respect global switch
        if (!settings.notificationsEnabled) {
          if (__DEV__) {
            console.log('[NotificationService] Skipping announcement because notifications are disabled globally.');
          }
          return;
        }

        // Schedule notification with exact custom title and message body
        await Notifications.scheduleNotificationAsync({
          content: {
            title: mockPost.title,
            body: mockPost.cleanTitle,
            data: { 
              postId: mockPost.id, 
              url: mockPost.url, 
              permalink: mockPost.permalink,
              gameTitle: mockPost.title,
              platform: mockPost.platform,
              isTask: mockPost.isTask,
            },
            priority: Notifications.AndroidNotificationPriority.HIGH,
            ...Platform.select({
              ios: {
                sound: 'default',
              },
              android: {
                channelId: 'fgf_loot_alerts',
              },
            }),
          },
          trigger: null, // deliver immediately
        });

        // Add to alert log
        await addAlertLog(mockPost);

        // Increment unread count
        const currentUnreadRaw = await AsyncStorage.getItem('fgf_unread_alerts_count');
        const currentUnread = currentUnreadRaw ? Number(currentUnreadRaw) : 0;
        await AsyncStorage.setItem('fgf_unread_alerts_count', String(currentUnread + 1));
        return;
      }

      // Standard game deal formatting
      let rawTitle = '';
      if (redditTitle) {
        rawTitle = redditTitle;
      } else if (gameTitle) {
        const cleanGameName = String(gameTitle).trim();
        const platformName = platform || 'Steam';
        rawTitle = `[${platformName}] (Game) ${cleanGameName}`;
      } else if (title && title.startsWith('🆓 ')) {
        const cleanGameName = title.replace('🆓 ', '').trim();
        const platformName = platform || 'Steam';
        rawTitle = `[${platformName}] (Game) ${cleanGameName}`;
      } else if (title && (!body || title !== body)) {
        const cleanGameName = String(title).trim();
        const platformName = platform || 'Steam';
        rawTitle = `[${platformName}] (Game) ${cleanGameName}`;
      } else {
        rawTitle = body || title || '';
      }

      const parsed = parseRedditTitle(rawTitle, url || '', '');

      const resolvedPlatform = (parsed.platform && parsed.platform !== 'Unknown')
        ? parsed.platform
        : (platform || 'Steam');

      const resolvedType = (parsed.type && parsed.type !== 'Game')
        ? parsed.type
        : (type || parsed.type || 'Game');

      const hostDetails = resolveDealHostAndDifficulty(
        resolvedPlatform,
        url || '',
        rawTitle,
        '',
        parsed.isTask
      );

      const safeImageUrl =
        image && hasActualArtwork({ image })
          ? image
          : undefined;

      const parsedPubTime = publishedAt ? Number(publishedAt) : 0;
      const resolvedCleanTitle = (gameTitle && String(gameTitle).trim()) || parsed.cleanTitle || title || 'Free Game';
      const rawPushBody = String((data as any).pushBody || (data as any).pushTagline || (data as any).quickTake || body || '').trim();
      const safePushBody = (rawPushBody && cleanTitleForMatching(rawPushBody) !== cleanTitleForMatching(resolvedCleanTitle))
        ? rawPushBody
        : undefined;
      const mockPost: RedditPost = {
        id: postId || remoteMessage.messageId || String(Date.now()),
        title: rawTitle,
        cleanTitle: resolvedCleanTitle,
        platform: hostDetails.actualHost || resolvedPlatform,
        type: resolvedType,
        url: url || '',
        permalink: url || '',
        author: 'Freebie Radar',
        createdAt: Number.isFinite(parsedPubTime) && parsedPubTime > 0 ? parsedPubTime : Date.now(),
        selftext: '',
        domain: '',
        isTask: hostDetails.isTask,
        coverImage: safeImageUrl,
        ...(safePushBody ? { pushBody: safePushBody } : {}),
        ...(expiresAt ? { expiresAt: String(expiresAt) } : {}),
        ...(originalPrice ? { originalPrice: String(originalPrice) } : {}),
      } as any;

      const isExplicitManualPush =
        String(isManualPush || '').toLowerCase() === 'true' ||
        String(mockPost.id || '').startsWith('custom_');
      const isTrustedBackendPush =
        isExplicitManualPush ||
        String(backendVerified || '').toLowerCase() === 'true';
      const isAdminManualPush = isTrustedBackendPush;

      // Deduplicate auto-deals within 7 days; always deliver explicit admin manual pushes (custom_*)
      if (!isAdminManualPush) {
        const incomingTitleClean = cleanTitleForMatching(mockPost.cleanTitle || mockPost.title);
        const incomingPlatCanonical = getCanonicalPlatform(mockPost.platform);

        const rawLogs = await AsyncStorage.getItem('fgf_notification_logs_v2');
        if (rawLogs) {
          let logs = [];
          try {
            logs = JSON.parse(rawLogs);
          } catch (e) {
            console.warn('[NotificationService] Error parsing notification logs history:', e);
          }
          const isDuplicate = logs.some((log: any) => {
            const logTitleClean = cleanTitleForMatching(log.title);
            const logPlatCanonical = getCanonicalPlatform(log.platform);

            const titleMatches = logTitleClean === incomingTitleClean;
            const platformMatches = logPlatCanonical === incomingPlatCanonical;

            const timeDiff = Math.abs(Date.now() - (log.timestamp || 0));
            const isRecent = timeDiff < 7 * 24 * 60 * 60 * 1000; // 7 days

            return titleMatches && platformMatches && isRecent;
          });

          if (isDuplicate) {
            if (__DEV__) {
              console.log(`[NotificationService] Skipping duplicate notification for "${mockPost.cleanTitle}" on platform "${mockPost.platform}".`);
            }
            return;
          }
        }
      }

      // Filter check 1: Global notifications switch
      if (!settings.notificationsEnabled) {
        if (__DEV__) {
          console.log('[NotificationService] Skipping notification because notifications are disabled globally.');
        }
        return;
      }

      // Filter check 2: Platform filtering (verified host)
      const platformMatches = isPlatformSelectedForNotification(
        mockPost.platform || '',
        settings.notificationPlatforms || [],
        mockPost.url,
        mockPost.title,
        mockPost.isTask
      );

      if (!platformMatches) {
        if (__DEV__) {
          console.log(`[NotificationService] Skipping notification for "${mockPost.cleanTitle}" because platform/host "${hostDetails.actualHost}" is unchecked.`);
        }
        return;
      }

      // Filter check 3: Content Type filtering
      const typeMatches = isTypeSelectedForNotification(
        mockPost.type || '',
        mockPost.title || mockPost.cleanTitle || '',
        settings.notificationTypes || []
      );

      if (!typeMatches) {
        if (__DEV__) {
          console.log(`[NotificationService] Skipping notification for "${mockPost.cleanTitle}" because type "${mockPost.type}" is unchecked.`);
        }
        return;
      }

      // Filter check 3b: Respect user's One-Click-Only setting on non-explicit-manual auto-drops
      if (!isExplicitManualPush && settings.onlyOneClickNotifications && mockPost.isTask) {
        if (__DEV__) {
          console.log(`[NotificationService] Skipping task notification for "${mockPost.cleanTitle}" (onlyOneClickNotifications enabled).`);
        }
        return;
      }

      // Filter check 4: 18+ / NSFW — skip notification unless user opted into always-show-18+
      const titleFor18Check = (mockPost.cleanTitle || mockPost.title || '').toLowerCase();
      const rawTitleFor18Check = (rawTitle || '').toLowerCase();
      const isNsfwPayload = remoteMessage.data?.is18Plus === 'true' || remoteMessage.data?.isNsfw === 'true';
      const isNsfwPost =
        isNsfwPayload ||
        rawTitleFor18Check.includes('nsfw') ||
        titleFor18Check.includes('nsfw') ||
        titleFor18Check.includes('18+') ||
        /\b(sex|sexual|porn|porno|pornography|hentai|eroge|adult.?only|xxx|nude|nudity|ecchi|r-?18)\b/i.test(mockPost.cleanTitle || mockPost.title || '');
      if (isNsfwPost) {
        const raw18PlusVal = await AsyncStorage.getItem('claimr_always_show_18plus');
        // Value is stored as JSON.stringify(boolean) → "true" or "false"
        const alwaysShow18 = raw18PlusVal === 'true' || raw18PlusVal === '"true"';
        if (!alwaysShow18) {
          if (__DEV__) {
            console.log(`[NotificationService] Skipping 18+ notification for "${mockPost.cleanTitle}" (user has not opted into always-show-18+).`);
          }
          return;
        }
      }

      // Filter check 5-7 apply to auto-feed drops; explicit Admin custom_* pushes only check user toggles
      if (!isAdminManualPush) {
        // Filter check 5: Purge Givee, Gleam & junk task giveaways completely
        if (isJunkOrTaskGiveaway(mockPost) || isJunkOrTaskGiveaway({ title: rawTitle, url: remoteMessage.data?.url })) {
          if (__DEV__) {
            console.log(`[NotificationService] Dropping notification for junk/task giveaway "${mockPost.cleanTitle}".`);
          }
          return;
        }

        // Filter check 6: Purge Free-to-Play, free weekends, trials
        if (isFreeToPlayOrTrial(mockPost as any) || isFreeToPlayOrTrial({ title: rawTitle, url: remoteMessage.data?.url } as any)) {
          if (__DEV__) {
            console.log(`[NotificationService] Dropping notification for free-to-play/trial game "${mockPost.cleanTitle}".`);
          }
          return;
        }

        // Filter check 7: Never notify for expired deals or low-quality itch.io items
        if (
          isDealExpired(mockPost as any) ||
          isDealExpired({ title: rawTitle, url: remoteMessage.data?.url } as any) ||
          isLowQualityItchDeal(mockPost as any) ||
          isLowQualityItchDeal({ title: rawTitle, url: remoteMessage.data?.url } as any)
        ) {
          if (__DEV__) {
            console.log(`[NotificationService] Dropping notification for expired or low-quality itch deal "${mockPost.cleanTitle}".`);
          }
          return;
        }
      }

      await sendFreeGameNotification(mockPost, isAdminManualPush);
      await addAlertLog(mockPost, isAdminManualPush);

      const currentUnreadRaw = await AsyncStorage.getItem('fgf_unread_alerts_count');
      const currentUnread = currentUnreadRaw ? Number(currentUnreadRaw) : 0;
      await AsyncStorage.setItem('fgf_unread_alerts_count', String(currentUnread + 1));
    }
  } catch (err) {
    console.error('[NotificationService] Error handling remote message:', err);
  }
}

/**
 * Diagnostic helper to simulate receiving an FCM push notification
 */
export async function testReceiveFCM(
  platform: string,
  type: string,
  cleanTitle: string,
  url?: string
): Promise<string> {
  const mockRedditTitle = `[${platform}] (${type}) ${cleanTitle}`;
  const dealUrl = url || '';
  const parsed = parseRedditTitle(mockRedditTitle, dealUrl, '');
  const hostDetails = resolveDealHostAndDifficulty(
    platform,
    dealUrl,
    mockRedditTitle,
    '',
    parsed.isTask
  );

  const remoteMessage = {
    data: {
      title: 'Claimr Alert',
      body: mockRedditTitle,
      redditTitle: mockRedditTitle,
      platform: platform,
      url: dealUrl,
      postId: 'test_fcm_' + platform.toLowerCase() + '_' + Date.now(),
    }
  };

  const settings = await getAppSettings();

  // Platform matching (verified host aware)
  const platformMatches = isPlatformSelectedForNotification(
    platform,
    settings.notificationPlatforms || [],
    dealUrl,
    mockRedditTitle,
    hostDetails.isTask
  );

  // Type matching
  const typeMatches = isTypeSelectedForNotification(type, mockRedditTitle, settings.notificationTypes || []);

  // Trace duplicate checking
  let isDuplicate = false;
  const incomingTitleClean = cleanTitleForMatching(cleanTitle);
  const incomingPlatCanonical = getCanonicalPlatform(platform);
  const rawLogs = await AsyncStorage.getItem('fgf_notification_logs_v2');
  if (rawLogs) {
    let logs = [];
    try {
      logs = JSON.parse(rawLogs);
    } catch (e) {
      console.warn('[NotificationService] Error parsing logs in testReceiveFCM:', e);
    }
    isDuplicate = logs.some((log: any) => {
      const logTitleClean = cleanTitleForMatching(log.title);
      const logPlatCanonical = getCanonicalPlatform(log.platform);
      
      const titleMatches = logTitleClean === incomingTitleClean;
      const platformMatches = logPlatCanonical === incomingPlatCanonical;
      
      const timeDiff = Math.abs(Date.now() - (log.timestamp || 0));
      const isRecent = timeDiff < 7 * 24 * 60 * 60 * 1000; // 7 days
      
      return titleMatches && platformMatches && isRecent;
    });
  }

  const allowed = settings.notificationsEnabled && platformMatches && typeMatches && !isDuplicate;

  if (allowed) {
    await handleRemoteMessage(remoteMessage);
    return `Allowed & Scheduled: "${mockRedditTitle}" (Host: ${hostDetails.actualHost}, Platform Switch: ${platformMatches ? 'On' : 'Off'}, Type Switch: ${typeMatches ? 'On' : 'Off'})`;
  } else if (isDuplicate) {
    return `Blocked: "${mockRedditTitle}" (Reason: Duplicate / Already Notified)`;
  } else {
    return `Blocked: "${mockRedditTitle}" (Global Notifications: ${settings.notificationsEnabled ? 'On' : 'Off'}, Host: ${hostDetails.actualHost}, Platform Switch: ${platformMatches ? 'On' : 'Off'}, Type Switch: ${typeMatches ? 'On' : 'Off'})`;
  }
}

// Register FCM background message handler at the module level ( Hermes / entry point early registration )
if (messaging && Platform.OS !== 'web') {
  try {
    messaging().setBackgroundMessageHandler(async (remoteMessage: any) => {
      console.log('[NotificationService] Background FCM message received:', remoteMessage);
      await handleRemoteMessage(remoteMessage);
    });

    // Handle foreground messages
    messaging().onMessage(async (remoteMessage: any) => {
      console.log('[NotificationService] Foreground FCM message received:', remoteMessage);
      await handleRemoteMessage(remoteMessage);
    });

    // Listen for FCM token refreshes and automatically sync with backend
    messaging().onTokenRefresh(async (refreshedToken: string) => {
      if (!refreshedToken || !BACKEND_BASE_URL) return;
      try {
        await fetch(`${BACKEND_BASE_URL}/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: refreshedToken }),
        });
        await AsyncStorage.setItem(FCM_TOKEN_CACHE_KEY, refreshedToken);
        console.log('[NotificationService] ✅ Refreshed FCM token registered with backend.');
      } catch (err) {
        console.error('[NotificationService] Failed to sync refreshed FCM token:', err);
      }
    });
  } catch (e) {
    if (__DEV__) {
      console.warn('[NotificationService] Failed to set FCM message handlers:', e);
    }
  }
}

/**
 * Starts periodic checking for new deals when running on Web / PWA.
 */
let webPollerStarted = false;
export function startWebDealPoller(onNewAlert?: () => void): () => void {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || webPollerStarted) {
    return () => {};
  }
  webPollerStarted = true;

  const checkWebDeals = async () => {
    try {
      const settings = await getAppSettings();
      if (!settings.notificationsEnabled) return;

      const seenIds = await getSeenPosts();
      if (!seenIds || seenIds.length === 0) return;

      const posts = await fetchFreeGameFindings('new', 25);
      const newPosts = posts.filter((p) => !seenIds.includes(p.id));

      if (newPosts.length === 0) return;

      for (const post of newPosts) {
        if (
          isJunkOrTaskGiveaway(post as any) ||
          isFreeToPlayOrTrial(post as any) ||
          isLowQualityItchDeal(post as any) ||
          isDealExpired(post as any) ||
          !hasActualArtwork(post as any)
        ) {
          continue;
        }

        if (settings.onlyOneClickNotifications && post.isTask) {
          continue;
        }

        if (await isNsfwBlockedBySettings(post.cleanTitle || post.title || '', (post as any).over18)) {
          continue;
        }

        const platformMatches = isPlatformSelectedForNotification(
          post.platform || '',
          settings.notificationPlatforms || [],
          post.url,
          post.title,
          post.isTask
        );
        const typeMatches = isTypeSelectedForNotification(
          post.type || '',
          post.title || post.cleanTitle || '',
          settings.notificationTypes || []
        );

        if (platformMatches && typeMatches) {
          // Push notifications on Web/PWA are delivered by backend VAPID Web Push through service worker.
          // In-client poller only updates alert log & unread badge count when not already logged by Web Push.
          const added = await addAlertLog(post);
          if (added) {
            const currentUnreadRaw = await AsyncStorage.getItem('fgf_unread_alerts_count');
            const currentUnread = currentUnreadRaw ? Number(currentUnreadRaw) : 0;
            await AsyncStorage.setItem('fgf_unread_alerts_count', String(currentUnread + 1));

            if (onNewAlert) {
              onNewAlert();
            }
          }
        }
      }

      await addSeenPosts(newPosts.map((p) => p.id));
    } catch (err) {
      console.warn('[NotificationService] Web deal polling error:', err);
    }
  };

  // Poll every 5 minutes
  const interval = setInterval(checkWebDeals, 5 * 60 * 1000);

  // Also check when tab becomes visible again
  const handleVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      checkWebDeals();
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  return () => {
    clearInterval(interval);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  };
}

/**
 * Dispatches a web browser notification directly
 */
export async function sendWebNotification(
  title: string,
  body: string,
  icon?: string,
  url?: string
): Promise<void> {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;

  try {
    const notif = new Notification(title, {
      body,
      icon: icon || '/Icon_Latest.png',
      badge: '/favicon.png',
      data: { url },
    });
    if (url) {
      notif.onclick = () => {
        window.open(url, '_blank');
      };
    }
  } catch {
    if ('serviceWorker' in navigator) {
      try {
        const reg = await navigator.serviceWorker.ready;
        await reg.showNotification(title, {
          body,
          icon: icon || '/Icon_Latest.png',
          badge: '/favicon.png',
          data: { url },
        });
      } catch {}
    }
  }
}



