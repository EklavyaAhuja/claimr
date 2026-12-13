import AsyncStorage from '@react-native-async-storage/async-storage';
import { RedditPost } from './redditService';

const ASYNC_KEYS = {
  SETTINGS: 'fgf_user_settings',
  SEEN_POSTS: 'fgf_seen_post_ids',
};

export interface AppSettings {
  notificationsEnabled: boolean;
  notificationPlatforms: string[]; // e.g. ['Steam', 'Epic Games', 'GOG'] (empty = all)
  notificationTypes: string[]; // e.g. ['Game', 'DLC', 'Beta'] (empty = all)
  onlyOneClickNotifications?: boolean;
  backgroundIntervalMinutes: number; // e.g. 15, 30, 60
  theme: 'cartoon-classic' | 'cartoon-dark' | 'cartoon-pastel';
  redditClientId?: string; // Optional client id for authenticated requests
  hasMigratedToAllEnabledV3?: boolean;
  anonymousUsageCount: boolean; // e.g. default true
  introAnimation?: boolean;
  hapticsEnabled?: boolean;
}

export const DEFAULT_NOTIFICATION_PLATFORMS = [
  'Steam',
  'Epic Games',
  'GOG',
  'itch.io',
  'Ubisoft',
  'Stove',
  'Alienware Arena',
  'Prime Gaming',
  'Playstation',
  'Xbox',
  'Others',
];

export const DEFAULT_NOTIFICATION_TYPES = ['Game', 'DLC', 'Beta'];

const DEFAULT_SETTINGS: AppSettings = {
  notificationsEnabled: true,
  notificationPlatforms: [...DEFAULT_NOTIFICATION_PLATFORMS],
  notificationTypes: [...DEFAULT_NOTIFICATION_TYPES],
  onlyOneClickNotifications: false,
  backgroundIntervalMinutes: 30,
  theme: 'cartoon-classic',
  redditClientId: '',
  hasMigratedToAllEnabledV3: true,
  anonymousUsageCount: true,
  introAnimation: true,
  hapticsEnabled: true,
};

/**
 * REDDIT OAUTH TOKEN CACHE
 */
export async function getRedditAccessToken(): Promise<string | null> {
  try {
    const token = await AsyncStorage.getItem('fgf_reddit_token');
    const expiry = await AsyncStorage.getItem('fgf_reddit_token_expiry');
    if (!token || !expiry) return null;
    
    // Check if expired (leave 60 seconds buffer)
    if (Date.now() > Number(expiry) - 60000) {
      return null;
    }
    return token;
  } catch (e) {
    return null;
  }
}

export async function saveRedditAccessToken(token: string, expiresSeconds: number): Promise<void> {
  try {
    const expiryTime = Date.now() + (expiresSeconds * 1000);
    await AsyncStorage.setItem('fgf_reddit_token', token);
    await AsyncStorage.setItem('fgf_reddit_token_expiry', String(expiryTime));
  } catch (e) {
    console.error('Error saving Reddit access token:', e);
  }
}

// Gemini API storage functions removed
 
/**
 * APP SETTINGS
 */
export async function getAppSettings(): Promise<AppSettings> {
  try {
    const raw = await AsyncStorage.getItem(ASYNC_KEYS.SETTINGS);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw);
    
    let migrated = false;
    
    // Migration: Ensure all platforms and filters are checked for existing users upgrade
    if (!parsed.hasMigratedToAllEnabledV3) {
      parsed.notificationPlatforms = [...DEFAULT_SETTINGS.notificationPlatforms];
      parsed.notificationTypes = [...DEFAULT_SETTINGS.notificationTypes];
      parsed.hasMigratedToAllEnabledV3 = true;
      (parsed as any).hasAddedOthersPlatformV1 = true;
      migrated = true;
    } else if (!(parsed as any).hasAddedOthersPlatformV1) {
      if (Array.isArray(parsed.notificationPlatforms) && !parsed.notificationPlatforms.includes('Others') && !parsed.notificationPlatforms.includes('Other')) {
        parsed.notificationPlatforms = [...parsed.notificationPlatforms, 'Others'];
      }
      (parsed as any).hasAddedOthersPlatformV1 = true;
      migrated = true;
    }

    // Default notificationsEnabled to true only if unset
    if (parsed.notificationsEnabled === undefined || parsed.notificationsEnabled === null) {
      parsed.notificationsEnabled = true;
      migrated = true;
    }

    if (parsed.hapticsEnabled === undefined || parsed.hapticsEnabled === null) {
      parsed.hapticsEnabled = true;
      migrated = true;
    }
    
    // Fallback: only if notificationPlatforms was never initialized
    if (!parsed.hasOwnProperty('notificationPlatforms') || !Array.isArray(parsed.notificationPlatforms)) {
      parsed.notificationPlatforms = [...DEFAULT_SETTINGS.notificationPlatforms];
      migrated = true;
    }
    
    // Fallback: only if notificationTypes was never initialized
    if (!parsed.hasOwnProperty('notificationTypes') || !Array.isArray(parsed.notificationTypes)) {
      parsed.notificationTypes = [...DEFAULT_SETTINGS.notificationTypes];
      migrated = true;
    }
    
    const finalSettings = { ...DEFAULT_SETTINGS, ...parsed };
    if (migrated) {
      await saveAppSettings(finalSettings);
    }
    return finalSettings;
  } catch (e) {
    console.error('Error reading app settings:', e);
    return DEFAULT_SETTINGS;
  }
}

export async function saveAppSettings(settings: AppSettings): Promise<void> {
  try {
    await AsyncStorage.setItem(ASYNC_KEYS.SETTINGS, JSON.stringify(settings));
  } catch (e) {
    console.error('Error saving app settings:', e);
  }
}

/**
 * SEEN POSTS (For Background Notification deduplication)
 */
export async function getSeenPosts(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(ASYNC_KEYS.SEEN_POSTS);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    console.error('Error reading seen posts:', e);
    return [];
  }
}

export async function addSeenPosts(postIds: string[]): Promise<void> {
  try {
    const current = await getSeenPosts();
    const updated = Array.from(new Set([...current, ...postIds])).slice(-200); // keep last 200 posts
    await AsyncStorage.setItem(ASYNC_KEYS.SEEN_POSTS, JSON.stringify(updated));
  } catch (e) {
    console.error('Error adding seen posts:', e);
  }
}

import { cleanDisplayTitle, normalizeTitle, dealsMatchVaultEntry } from '../utils/dealUtils';

/**
 * CLAIMED AND TRACKED GAMES STORAGE (For Vault Screen)
 */
export async function getClaimedPosts(): Promise<RedditPost[]> {
  try {
    const raw = await AsyncStorage.getItem('fgf_claimed_posts');
    if (!raw) return [];
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];

    // Deduplicate using vault entry matching (preserves mobile vs PC variants while merging cross-source dupes)
    const deduped: any[] = [];
    for (const item of list) {
      if (!item) continue;
      const alreadyExists = deduped.some((existing) => dealsMatchVaultEntry(item, existing));
      if (!alreadyExists) {
        deduped.push(item);
      }
    }
    if (deduped.length !== list.length) {
      AsyncStorage.setItem('fgf_claimed_posts', JSON.stringify(deduped)).catch(() => {});
    }
    return deduped;
  } catch (e) {
    console.error('Error reading claimed posts:', e);
    return [];
  }
}

export async function addClaimedPost(post: RedditPost | any): Promise<void> {
  try {
    const current = await getClaimedPosts();
    const exists = current.some((p: any) => dealsMatchVaultEntry(post, p));
    if (exists) return;
    const updated = [post, ...current];
    await AsyncStorage.setItem('fgf_claimed_posts', JSON.stringify(updated));
  } catch (e) {
    console.error('Error adding claimed post:', e);
  }
}

export async function removeClaimedPost(postId: string, title?: string, platform?: string): Promise<void> {
  return removeClaimedPostsBatch([postId], title, platform);
}

export async function removeClaimedPostsBatch(postIds: string[], title?: string, platform?: string): Promise<void> {
  try {
    const idSet = new Set(postIds.filter(Boolean));
    const current = await getClaimedPosts();
    const dummyTarget: any = { id: postIds[0], title, platform };
    const updated = current.filter((p: any) => {
      if (p.id && idSet.has(p.id)) return false;
      if (title && dealsMatchVaultEntry(dummyTarget, p)) return false;
      return true;
    });
    if (updated.length !== current.length) {
      await AsyncStorage.setItem('fgf_claimed_posts', JSON.stringify(updated));
    }
  } catch (e) {
    console.error('Error removing claimed posts:', e);
  }
}

export async function updateClaimedPostDetails(postId: string, updates: { image?: string; worth?: string }): Promise<void> {
  try {
    const current = await getClaimedPosts();
    let hasChanges = false;
    const updated = current.map((p: any) => {
      if (p.id === postId) {
        hasChanges = true;
        return {
          ...p,
          ...(updates.image && updates.image !== 'placeholder' ? { image: updates.image, coverImage: updates.image } : {}),
          ...(updates.worth ? { worth: updates.worth } : {}),
        };
      }
      return p;
    });
    if (hasChanges) {
      await AsyncStorage.setItem('fgf_claimed_posts', JSON.stringify(updated));
    }
  } catch (e) {
    console.error('Error updating claimed post details:', e);
  }
}

export async function getTrackedPosts(): Promise<RedditPost[]> {
  try {
    const raw = await AsyncStorage.getItem('fgf_tracked_posts');
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    console.error('Error reading tracked posts:', e);
    return [];
  }
}

export async function toggleTrackPost(post: RedditPost): Promise<boolean> {
  try {
    const current = await getTrackedPosts();
    const exists = current.some(p => p.id === post.id);
    let updated;
    if (exists) {
      updated = current.filter(p => p.id !== post.id);
    } else {
      updated = [post, ...current];
    }
    await AsyncStorage.setItem('fgf_tracked_posts', JSON.stringify(updated));
    return !exists; // returns new tracking state
  } catch (e) {
    console.error('Error toggling track post:', e);
    return false;
  }
}

