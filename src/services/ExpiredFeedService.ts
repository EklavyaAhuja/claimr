import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, Platform } from 'react-native';
import { redditFetch } from './redditFetch';
import { fetchWithProxy } from './networkProxy';

const CACHE_KEY_IDS = 'fgf_expired_post_ids_v6';
const CACHE_KEY_TITLES = 'fgf_expired_titles_v6';
const CACHE_KEY_STEAM_IDS = 'fgf_expired_steam_ids_v6';
const CACHE_TIME_KEY = 'fgf_expired_post_ids_timestamp_v4';
const CACHE_TTL = 15 * 60 * 1000; // 15-minute standard rate limit cooldown
export const RECENT_EXPIRY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000; // 7-day window for title / Steam ID match

export function normalizeGameTitle(title: any): string {
  if (title === null || title === undefined) return '';
  const str = typeof title === 'string' ? title : String(title);
  if (!str.trim()) return '';
  return str
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, '') // remove [Steam], [Epic], etc.
    .replace(/\([^)]*\)/g, '')   // remove (Game), (DLC), etc.
    .replace(/[^a-z0-9]/g, '')   // keep only alphanumeric
    .trim();
}

export function extractSteamAppIdFromString(text?: string | null): string | null {
  if (!text) return null;
  const match = text.match(/(?:steampowered\.com\/app|steam\/apps)\/(\d+)/i);
  return match && match[1] ? match[1] : null;
}

/**
 * Parses both Atom (<entry>) and RSS 2.0 (<item>) feed formats
 * so XML parser never returns 0 entries just because format differs.
 */
export function parseRedditFeedXml(xml: string): Array<{ id: string; title: string; timestamp: number; steamAppId?: string | null }> {
  const results: Array<{ id: string; title: string; timestamp: number; steamAppId?: string | null }> = [];
  if (!xml) return results;

  const itemRegex = /<(?:entry|item)[\s>]([\s\S]*?)<\/(?:entry|item)>/gi;
  let match: RegExpExecArray | null;

  while ((match = itemRegex.exec(xml)) !== null) {
    const block = match[1];

    // 1. Post ID (Atom <id>, RSS <guid>, or comment URL)
    const idMatch =
      block.match(/<id[^>]*>([^<]+)<\/id>/i) ||
      block.match(/<guid[^>]*>([^<]+)<\/guid>/i) ||
      block.match(/\/comments\/([a-z0-9]+)/i);

    let cleanId = '';
    if (idMatch && idMatch[1]) {
      cleanId = idMatch[1].replace(/^t3_/, '').trim();
      if (cleanId.includes('/comments/')) {
        const m = cleanId.match(/\/comments\/([a-z0-9]+)/i);
        if (m && m[1]) cleanId = m[1];
      }
    }

    // 2. Title
    const titleMatch = block.match(/<title[^>]*>([^<]+)<\/title>/i);
    let title = '';
    if (titleMatch && titleMatch[1]) {
      title = titleMatch[1]
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .trim();
    }

    // 3. Timestamp (<updated>, <published>, or <pubDate>)
    const timeMatch = block.match(/<(?:updated|published|pubDate)[^>]*>([^<]+)<\/(?:updated|published|pubDate)>/i);
    let timestamp = Date.now();
    if (timeMatch && timeMatch[1]) {
      const parsed = Date.parse(timeMatch[1]);
      if (!isNaN(parsed)) {
        timestamp = parsed;
      }
    }

    // 4. Steam App ID
    const steamMatch = block.match(/(?:steampowered\.com\/app|steam\/apps)\/(\d+)/i);
    const steamAppId = steamMatch && steamMatch[1] ? steamMatch[1] : null;

    if (cleanId || title) {
      results.push({ id: cleanId, title, timestamp, steamAppId });
    }
  }

  return results;
}

export const HARDCODED_EXPIRED_IDS: string[] = [];

export const HARDCODED_EXPIRED_TITLES: string[] = [];

export class ExpiredFeedService {
  private expiredIds: Set<string> = new Set();

  // Timestamps for expired titles (normalizedTitle -> timestampMs)
  // Ensures games that become free again months later are not permanently hidden by old posts
  private expiredTitlesWithTime: Map<string, number> = new Map();

  // Timestamps for expired Steam App IDs (steamAppId -> timestampMs)
  private expiredSteamAppIdsWithTime: Map<string, number> = new Map();

  private lastFetched = 0;
  private isFetching = false;
  private fetchPromise: Promise<Set<string>> | null = null;
  private isInitialized = false;
  private pollingTimer: any = null;
  private listeners: Set<(hasNewExpired: boolean) => void> = new Set();
  private webKeyCheckAttemptedUrls: Set<string> = new Set();
  private lastWebKeyCheckLogTime = 0;

  constructor() {
    this.seedHardcodedExpired();
  }

  private seedHardcodedExpired(): void {
    const now = Date.now();
    for (const id of HARDCODED_EXPIRED_IDS) {
      this.expiredIds.add(id);
    }
    for (const title of HARDCODED_EXPIRED_TITLES) {
      if (!this.expiredTitlesWithTime.has(title)) {
        this.expiredTitlesWithTime.set(title, now);
      }
    }
  }

  public resetWebKeyCheckAttempts(): void {
    this.webKeyCheckAttemptedUrls.clear();
  }

  /**
   * Subscribes a listener to be notified immediately when newly expired deals/flairs are discovered.
   */
  public subscribe(listener: (hasNewExpired: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyListeners(hasNewExpired: boolean): void {
    for (const listener of this.listeners) {
      try {
        listener(hasNewExpired);
      } catch (err) {
        console.warn('[ExpiredFeedService] Listener notification error:', err);
      }
    }
  }

  /**
   * Starts continuous background polling for Reddit Expired flair updates.
   * Default interval: 5 minutes (300,000ms).
   * Runs only while the app is in the foreground, without blocking the UI.
   */
  public startContinuousPolling(
    intervalMs = 5 * 60 * 1000,
    getLastSyncTime?: () => number
  ): void {
    if (this.pollingTimer) return;
    // Initial fetch in background
    this.getExpiredPostIds(false).catch(() => {});

    // Periodic check every intervalMs (default 5 min)
    this.pollingTimer = setInterval(() => {
      // 1. Only while app is in foreground
      if (AppState.currentState !== 'active') {
        return;
      }

      // 2. Skip a tick if a sync ran recently (within 2 minutes)
      if (getLastSyncTime) {
        const lastSync = getLastSyncTime();
        if (lastSync > 0 && Date.now() - lastSync < 2 * 60 * 1000) {
          return;
        }
      }

      // Non-blocking background re-check
      this.getExpiredPostIds(false).catch(() => {});
    }, intervalMs);
    console.log(`[ExpiredFeedService] Expired flair polling started (interval: ${intervalMs}ms, foreground-only)`);
  }

  /**
   * Stops continuous background polling.
   */
  public stopContinuousPolling(): void {
    if (this.pollingTimer) {
      clearInterval(this.pollingTimer);
      this.pollingTimer = null;
      console.log('[ExpiredFeedService] Continuous polling stopped');
    }
  }

  /**
   * Directly records a newly discovered expired deal or post into the live expired set and storage.
   */
  public async recordExpired(id?: string | null, title?: string | null, urlOrSteamId?: string | null, timestamp = Date.now()): Promise<void> {
    let hasNew = false;
    const urlLower = (urlOrSteamId || '').toLowerCase();
    const isThirdPartyHost =
      urlLower.includes('alienwarearena.com') ||
      urlLower.includes('gaming.lenovo.com') ||
      urlLower.includes('lenovo.com') ||
      urlLower.includes('gleam.io') ||
      urlLower.includes('givee.club') ||
      urlLower.includes('steelseries.com') ||
      urlLower.includes('keyhub.com') ||
      urlLower.includes('grabfreegame.com') ||
      urlLower.includes('simplo.gg') ||
      urlLower.includes('opiumpulses.com') ||
      urlLower.includes('giveaway.su');

    if (id) {
      const cleanId = String(id).replace(/^t3_/, '').trim();
      if (cleanId && !this.expiredIds.has(cleanId)) {
        this.expiredIds.add(cleanId);
        this.expiredIds.add(`t3_${cleanId}`);
        hasNew = true;
      }
    }
    // Only register title and steam App ID expiration for direct storefront promotions.
    // Third-party key drops (Alienware, Lenovo, Gleam) only expire by post ID or host stock,
    // so games that cost money on Steam are never wrongly classified as expired.
    if (title && !isThirdPartyHost) {
      const norm = normalizeGameTitle(title);
      if (norm && norm.length >= 3) {
        this.expiredTitlesWithTime.set(norm, timestamp);
        hasNew = true;
      }
    }
    if (urlOrSteamId && !isThirdPartyHost) {
      const steamId = /^\d+$/.test(urlOrSteamId) ? urlOrSteamId : extractSteamAppIdFromString(urlOrSteamId);
      if (steamId) {
        this.expiredSteamAppIdsWithTime.set(steamId, timestamp);
        hasNew = true;
      }
    }

    if (hasNew) {
      this.saveToStorage().catch(() => {});
      this.notifyListeners(true);
    }
  }

  /**
   * Explicitly clears an ID from the expired sets and storage.
   */
  public async unrecordExpired(id?: string | null): Promise<void> {
    if (!id) return;
    const cleanId = String(id).replace(/^t3_/, '').trim();
    this.expiredIds.delete(cleanId);
    this.expiredIds.delete(`t3_${cleanId}`);
    this.saveToStorage().catch(() => {});
  }

  /**
   * Clears any stale client-side expired marks for IDs actively returned by unified /api/feed.
   */
  public unrecordExpiredBatch(ids: string[]): void {
    let changed = false;
    for (const rawId of ids || []) {
      if (!rawId) continue;
      const cleanId = String(rawId).replace(/^t3_/, '').trim();
      if (this.expiredIds.delete(cleanId)) changed = true;
      if (this.expiredIds.delete(`t3_${cleanId}`)) changed = true;
    }
    if (changed) {
      this.saveToStorage().catch(() => {});
    }
  }

  /**
   * Dynamically verifies third-party key giveaway hosts (Alienware Arena, Lenovo Legion, Gleam, Givee, SteelSeries, etc.)
   * to check if keys are depleted, the promotion is closed, or the campaign has ended.
   */
  public async checkGiveawayHostExpiry(rawUrl?: string | null): Promise<boolean> {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    const urlLower = rawUrl.toLowerCase();

    const isTargetHost =
      urlLower.includes('alienwarearena.com') ||
      urlLower.includes('gaming.lenovo.com') ||
      urlLower.includes('gleam.io') ||
      urlLower.includes('givee.club') ||
      urlLower.includes('keyhub.com') ||
      urlLower.includes('steelseries.com') ||
      urlLower.includes('simplo.gg') ||
      urlLower.includes('opiumpulses.com') ||
      urlLower.includes('grabfreegame.com');

    if (!isTargetHost) return false;

    try {
      if (Platform.OS === 'web') {
      if (this.webKeyCheckAttemptedUrls.has(rawUrl)) {
        return false; // Don't retry more than once per sync! Treat as unknown
      }
      this.webKeyCheckAttemptedUrls.add(rawUrl);

      let res: Response;
      try {
        res = await fetchWithProxy(rawUrl, 6000);
      } catch (err: any) {
        const now = Date.now();
        if (now - this.lastWebKeyCheckLogTime > 60000) {
          this.lastWebKeyCheckLogTime = now;
          console.warn('[ExpiredFeedService] Web key availability check unavailable/blocked (keeping giveaway visible):', err?.message || err);
        }
        return false; // Treat as unknown, keep in feed
      }

      if (!res || !res.ok) {
        return false; // Treat as unknown, keep in feed
      }

      const html = await res.text();

      // 1. Alienware Arena: countryKeys check
      if (urlLower.includes('alienwarearena.com')) {
        const match = html.match(/var\s+countryKeys\s*=\s*(\{[\s\S]*?\});/);
        if (match) {
          try {
            const data = JSON.parse(match[1]);
            let totalKeys = 0;
            for (const country in data) {
              const val = data[country];
              if (typeof val === 'number') {
                totalKeys += val;
              } else if (typeof val === 'object' && val !== null && !Array.isArray(val)) {
                for (const tier in val) {
                  totalKeys += Number(val[tier]) || 0;
                }
              }
            }
            if (totalKeys === 0) {
              return true; // Completely out of keys across all tiers and regions
            }
          } catch {
            // Fall through to regex checks
          }
        }
      }

      // 2. Generic key exhaustion and ended giveaway signals
      const lower = html.toLowerCase();
      if (
        lower.includes('giveaway has ended') ||
        lower.includes('this giveaway has ended') ||
        lower.includes('giveaway is over') ||
        lower.includes('giveaway closed') ||
        lower.includes('this reward has ended') ||
        lower.includes('this competition has ended') ||
        lower.includes('this promotion has ended') ||
        lower.includes('keys are now depleted') ||
        lower.includes('keys are exhausted') ||
        lower.includes('all keys claimed') ||
        lower.includes('all keys have been claimed') ||
        lower.includes('no keys remaining') ||
        lower.includes('0 keys remaining') ||
        lower.includes('no keys left') ||
        lower.includes('0 keys left')
      ) {
        return true;
      }

      return false;
    } else {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      let res: Response;
      try {
        res = await fetch(rawUrl, {
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          },
        });
      } finally {
        clearTimeout(timer);
      }

      if (!res || res.status === 403 || res.status === 429) {
        return false;
      }

      if (res.status === 404 || res.status === 410) {
        return true;
      }

      if (!res.ok) {
        return false;
      }

      const html = await res.text();

      // 1. Alienware Arena: countryKeys check
      if (urlLower.includes('alienwarearena.com')) {
        const match = html.match(/var\s+countryKeys\s*=\s*(\{[\s\S]*?\});/);
        if (match) {
          try {
            const data = JSON.parse(match[1]);
            let totalKeys = 0;
            for (const country in data) {
              const val = data[country];
              if (typeof val === 'number') {
                totalKeys += val;
              } else if (typeof val === 'object' && val !== null && !Array.isArray(val)) {
                for (const tier in val) {
                  totalKeys += Number(val[tier]) || 0;
                }
              }
            }
            if (totalKeys === 0) {
              return true; // Completely out of keys across all tiers and regions
            }
          } catch {
            // Fall through to regex checks
          }
        }
      }

      // 2. Generic key exhaustion and ended giveaway signals
      const lower = html.toLowerCase();
      if (
        lower.includes('giveaway has ended') ||
        lower.includes('this giveaway has ended') ||
        lower.includes('giveaway is over') ||
        lower.includes('giveaway closed') ||
        lower.includes('this reward has ended') ||
        lower.includes('this competition has ended') ||
        lower.includes('this promotion has ended') ||
        lower.includes('keys are now depleted') ||
        lower.includes('keys are exhausted') ||
        lower.includes('all keys claimed') ||
        lower.includes('all keys have been claimed') ||
        lower.includes('no keys remaining') ||
        lower.includes('0 keys remaining') ||
        lower.includes('no keys left') ||
        lower.includes('0 keys left')
      ) {
        return true;
      }

      return false;
    }
    } catch {
      return false;
    }
  }

  private async saveToStorage(): Promise<void> {
    try {
      const titlesArray = Array.from(this.expiredTitlesWithTime.entries());
      const steamArray = Array.from(this.expiredSteamAppIdsWithTime.entries());
      await Promise.all([
        AsyncStorage.setItem(CACHE_KEY_IDS, JSON.stringify(Array.from(this.expiredIds))),
        AsyncStorage.setItem(CACHE_KEY_TITLES, JSON.stringify(titlesArray)),
        AsyncStorage.setItem(CACHE_KEY_STEAM_IDS, JSON.stringify(steamArray)),
        AsyncStorage.setItem(CACHE_TIME_KEY, String(this.lastFetched || Date.now())),
      ]);
    } catch (e) {
      console.warn('[ExpiredFeedService] Failed to persist expired data:', e);
    }
  }

  /**
   * Initializes the service by reading cached IDs, titles, and Steam App IDs from storage.
   */
  public async initialize(): Promise<void> {
    if (this.isInitialized) return;
    try {
      // Clear legacy cache keys
      AsyncStorage.removeItem('fgf_expired_titles_v2').catch(() => {});
      AsyncStorage.removeItem('fgf_expired_post_ids_v2').catch(() => {});
      AsyncStorage.removeItem('fgf_expired_steam_ids_v2').catch(() => {});
      AsyncStorage.removeItem('fgf_expired_titles_v3').catch(() => {});
      AsyncStorage.removeItem('fgf_expired_post_ids_v3').catch(() => {});
      AsyncStorage.removeItem('fgf_expired_steam_ids_v3').catch(() => {});

      const [storedIds, storedTitles, storedSteam, storedTime] = await Promise.all([
        AsyncStorage.getItem(CACHE_KEY_IDS),
        AsyncStorage.getItem(CACHE_KEY_TITLES),
        AsyncStorage.getItem(CACHE_KEY_STEAM_IDS),
        AsyncStorage.getItem(CACHE_TIME_KEY),
      ]);

      if (storedIds) {
        const parsed = JSON.parse(storedIds);
        if (Array.isArray(parsed)) parsed.forEach((id: string) => this.expiredIds.add(id));
      }

      const now = Date.now();
      if (storedTitles) {
        const parsed = JSON.parse(storedTitles);
        if (Array.isArray(parsed)) {
          parsed.forEach((item: any) => {
            if (Array.isArray(item) && typeof item[0] === 'string') {
              this.expiredTitlesWithTime.set(item[0], Number(item[1]) || now);
            } else if (typeof item === 'string') {
              this.expiredTitlesWithTime.set(item, now);
            }
          });
        }
      }

      if (storedSteam) {
        const parsed = JSON.parse(storedSteam);
        if (Array.isArray(parsed)) {
          parsed.forEach((item: any) => {
            if (Array.isArray(item) && typeof item[0] === 'string') {
              this.expiredSteamAppIdsWithTime.set(item[0], Number(item[1]) || now);
            } else if (typeof item === 'string') {
              this.expiredSteamAppIdsWithTime.set(item, now);
            }
          });
        }
      }

      if (storedTime) {
        this.lastFetched = Number(storedTime);
      }
    } catch (e) {
      console.warn('[ExpiredFeedService] Failed to load stored expired data:', e);
    } finally {
      this.seedHardcodedExpired();
      this.isInitialized = true;
    }
  }

  /**
   * Fetches the expired list from Reddit search and Arctic Shift mirror in parallel,
   * combining whatever succeeds. If one fails, uses the other. If both fail, keeps last saved list.
   */
  public async getExpiredPostIds(forceRefresh = false): Promise<Set<string>> {
    await this.initialize();

    const now = Date.now();
    const minCooldown = 3 * 60 * 1000; // minimum 3-minute throttle between live network queries
    if (this.lastFetched > 0 && now - this.lastFetched < (forceRefresh ? minCooldown : CACHE_TTL)) {
      return this.expiredIds;
    }

    if (this.fetchPromise) {
      return this.fetchPromise;
    }

    this.isFetching = true;
    this.fetchPromise = this._fetchExpiredPostIdsInternal(now).finally(() => {
      this.isFetching = false;
      this.fetchPromise = null;
    });
    return this.fetchPromise;
  }

  private async _fetchExpiredPostIdsInternal(now: number): Promise<Set<string>> {
    let hasNew = false;

    // Track 1: Reddit search RSS (flair:Expired, restricted to subreddit, newest first)
    const redditRssPromise = (async () => {
      try {
        const rssUrl = 'https://www.reddit.com/r/FreeGameFindings/search.rss?q=flair%3AExpired&sort=new&restrict_sr=on';
        const res = await (Platform.OS === 'web' ? fetchWithProxy(rssUrl, 5000) : redditFetch(rssUrl));
        if (res && res.ok) {
          const xml = await res.text();
          const items = parseRedditFeedXml(xml);
          if (items.length > 0) return items;
        }
      } catch (err) {
        // Fallback to old.reddit if www had network issue
        try {
          const oldUrl = 'https://old.reddit.com/r/FreeGameFindings/search.rss?q=flair:Expired&sort=new&restrict_sr=on';
          const oldRes = await (Platform.OS === 'web' ? fetchWithProxy(oldUrl, 5000) : redditFetch(oldUrl));
          if (oldRes && oldRes.ok) {
            const xml = await oldRes.text();
            const items = parseRedditFeedXml(xml);
            if (items.length > 0) return items;
          }
        } catch {}
      }
      return null;
    })();

    // Track 2: Arctic Shift link_flair_text=Expired (mirror)
    const arcticExpiredPromise = (async () => {
      try {
        const arcticUrl = 'https://arctic-shift.photon-reddit.com/api/posts/search?subreddit=FreeGameFindings&link_flair_text=Expired&limit=50';
        const c = new AbortController();
        const t = setTimeout(() => c.abort(), 6000);
        const res = await fetch(arcticUrl, {
          signal: c.signal,
          headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' },
        });
        clearTimeout(t);
        if (res.ok) {
          const json = await res.json();
          if (json && Array.isArray(json.data)) {
            return json.data;
          }
        }
      } catch {}
      return null;
    })();

    // Track 3: Arctic Shift latest 30 posts (inspect live flair & status)
    const arcticLatestPromise = (async () => {
      try {
        const latestUrl = 'https://arctic-shift.photon-reddit.com/api/posts/search?subreddit=FreeGameFindings&limit=30';
        const c = new AbortController();
        const t = setTimeout(() => c.abort(), 6000);
        const res = await fetch(latestUrl, {
          signal: c.signal,
          headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' },
        });
        clearTimeout(t);
        if (res.ok) {
          const json = await res.json();
          if (json && Array.isArray(json.data)) {
            return json.data;
          }
        }
      } catch {}
      return null;
    })();

    const [rssRes, arcticExpRes, arcticLatestRes] = await Promise.allSettled([
      redditRssPromise,
      arcticExpiredPromise,
      arcticLatestPromise,
    ]);

    // Combine results from Reddit search RSS
    if (rssRes.status === 'fulfilled' && Array.isArray(rssRes.value)) {
      for (const item of rssRes.value) {
        if (item.id && !this.expiredIds.has(item.id)) {
          this.expiredIds.add(item.id);
          this.expiredIds.add(`t3_${item.id}`);
          hasNew = true;
        }
        if (item.title) {
          const norm = normalizeGameTitle(item.title);
          if (norm && norm.length >= 3) {
            const prev = this.expiredTitlesWithTime.get(norm);
            if (!prev || item.timestamp > prev) {
              this.expiredTitlesWithTime.set(norm, item.timestamp);
              hasNew = true;
            }
          }
        }
        if (item.steamAppId) {
          const prev = this.expiredSteamAppIdsWithTime.get(item.steamAppId);
          if (!prev || item.timestamp > prev) {
            this.expiredSteamAppIdsWithTime.set(item.steamAppId, item.timestamp);
            hasNew = true;
          }
        }
      }
    }

    // Combine results from Arctic Shift link_flair_text=Expired
    if (arcticExpRes.status === 'fulfilled' && Array.isArray(arcticExpRes.value)) {
      for (const post of arcticExpRes.value) {
        if (post.id) {
          const cleanId = String(post.id).replace(/^t3_/, '').trim();
          if (cleanId && !this.expiredIds.has(cleanId)) {
            this.expiredIds.add(cleanId);
            this.expiredIds.add(`t3_${cleanId}`);
            hasNew = true;
          }
        }
        const postTime = post.created_utc ? post.created_utc * 1000 : now;
        const postUrl = (post.url || '').toLowerCase();
        const isThirdParty =
          postUrl.includes('alienwarearena.com') ||
          postUrl.includes('gaming.lenovo.com') ||
          postUrl.includes('lenovo.com') ||
          postUrl.includes('gleam.io') ||
          postUrl.includes('givee.club') ||
          postUrl.includes('steelseries.com') ||
          postUrl.includes('keyhub.com') ||
          postUrl.includes('grabfreegame.com') ||
          postUrl.includes('simplo.gg') ||
          postUrl.includes('opiumpulses.com') ||
          postUrl.includes('giveaway.su');

        if (!isThirdParty && post.title) {
          const norm = normalizeGameTitle(post.title);
          if (norm && norm.length >= 3) {
            const prev = this.expiredTitlesWithTime.get(norm);
            if (!prev || postTime > prev) {
              this.expiredTitlesWithTime.set(norm, postTime);
              hasNew = true;
            }
          }
        }
        if (!isThirdParty && postUrl) {
          const steamId = extractSteamAppIdFromString(postUrl);
          if (steamId) {
            const prev = this.expiredSteamAppIdsWithTime.get(steamId);
            if (!prev || postTime > prev) {
              this.expiredSteamAppIdsWithTime.set(steamId, postTime);
              hasNew = true;
            }
          }
        }
      }
    }

    // Inspect latest 30 posts from Arctic Shift for live flair or mod deletion
    if (arcticLatestRes.status === 'fulfilled' && Array.isArray(arcticLatestRes.value)) {
      for (const item of arcticLatestRes.value) {
        const isExpiredFlair = Boolean(
          (item.link_flair_text && /expired|ended/i.test(item.link_flair_text)) ||
          /\[expired\]|\[ended\]/i.test(item.title || '')
        );

        const isModRemoved =
          Boolean(item.removed_by_category) ||
          Boolean(item.banned_by) ||
          item.is_robot_indexable === false ||
          item.selftext === '[removed]' ||
          item.selftext === '[deleted]' ||
          item.title === '[ Removed by moderator ]' ||
          (item.link_flair_text && /removed|rule violation|rule break/i.test(item.link_flair_text));

        const isRemovedOrExpired = isExpiredFlair || isModRemoved;

        if (isRemovedOrExpired) {
          const cleanId = String(item.id || '').replace(/^t3_/, '').trim();
          if (cleanId && !this.expiredIds.has(cleanId)) {
            this.expiredIds.add(cleanId);
            this.expiredIds.add(`t3_${cleanId}`);
            hasNew = true;
          }
          const postTime = item.created_utc ? item.created_utc * 1000 : now;
          const postUrl = (item.url || '').toLowerCase();
          const isThirdParty =
            postUrl.includes('alienwarearena.com') ||
            postUrl.includes('gaming.lenovo.com') ||
            postUrl.includes('lenovo.com') ||
            postUrl.includes('gleam.io') ||
            postUrl.includes('givee.club') ||
            postUrl.includes('steelseries.com') ||
            postUrl.includes('keyhub.com') ||
            postUrl.includes('grabfreegame.com') ||
            postUrl.includes('simplo.gg') ||
            postUrl.includes('opiumpulses.com') ||
            postUrl.includes('giveaway.su');

          // ONLY propagate title and Steam App ID expiry when the giveaway is ACTUALLY EXPIRED (flair Expired/Ended).
          // If a post was merely removed by moderators (e.g. duplicate mobile post removal like Knightica 1xugop9),
          // only that duplicate post ID is hidden, NEVER the entire game title or Steam App ID.
          if (isExpiredFlair && !isThirdParty && item.title) {
            const norm = normalizeGameTitle(item.title);
            if (norm && norm.length >= 3) {
              const prev = this.expiredTitlesWithTime.get(norm);
              if (!prev || postTime > prev) {
                this.expiredTitlesWithTime.set(norm, postTime);
                hasNew = true;
              }
            }
          }
          if (isExpiredFlair && !isThirdParty && postUrl) {
            const steamId = extractSteamAppIdFromString(postUrl);
            if (steamId) {
              const prev = this.expiredSteamAppIdsWithTime.get(steamId);
              if (!prev || postTime > prev) {
                this.expiredSteamAppIdsWithTime.set(steamId, postTime);
                hasNew = true;
              }
            }
          }
        }
      }
    }

    this.lastFetched = Date.now();

    if (hasNew) {
      this.saveToStorage().catch(() => {});
      this.notifyListeners(true);
    }

    return this.expiredIds;
  }

  /**
   * Checks if a post ID or Deal object is marked expired.
   * - Hides immediately if exact post ID matches.
   * - Hides if Steam App ID or normalized title matches, but ONLY when that expired post
   *   is from the last few days (RECENT_EXPIRY_WINDOW_MS = 7 days).
   * - NEVER applies title or Steam App ID match to third-party key giveaways.
   */
  public isExpired(target: any): boolean {
    if (!target) return false;
    const now = Date.now();

    // String check (ID, Steam App ID, or raw Title)
    if (typeof target === 'string') {
      const trimmed = target.trim();
      const cleanId = trimmed.replace(/^t3_/, '');
      if (this.expiredIds.has(trimmed) || this.expiredIds.has(cleanId)) return true;

      // Check Steam App ID with 7-day recency window
      const steamTime = this.expiredSteamAppIdsWithTime.get(trimmed);
      if (steamTime && (now - steamTime < RECENT_EXPIRY_WINDOW_MS)) {
        return true;
      }

      // Check Normalized Title with recency or permanent match
      const norm = normalizeGameTitle(trimmed);
      if (norm && norm.length >= 3) {
        if (this.expiredTitlesWithTime.has(norm)) {
          return true;
        }
        for (const [expTitle] of this.expiredTitlesWithTime.entries()) {
          if (expTitle.length >= 6) {
            if (norm.includes(expTitle) || expTitle.includes(norm)) {
              return true;
            }
          }
        }
      }
      return false;
    }

    // Deal object check
    const deal = target;

    // Rule 0: Free-to-play, delisted, trial, and free weekend titles are always expired/hidden
    if (deal.isFreeToPlay === true) {
      return true;
    }
    const flairLower = String(deal.link_flair_text || deal.flair || '').toLowerCase();
    const titleLower = String(deal.title || deal.cleanTitle || '').toLowerCase();
    if (
      flairLower.includes('free to play') ||
      flairLower.includes('f2p') ||
      flairLower.includes('free weekend') ||
      flairLower.includes('trial') ||
      flairLower.includes('delisted') ||
      /\b(free to play|f2p|free-to-play|free weekend|free trial|play for free|trial period|timed trial)\b/i.test(titleLower) ||
      /\b(free to play|f2p|free-to-play|free weekend|free trial|play for free|trial period|timed trial)\b/i.test(flairLower)
    ) {
      return true;
    }
    if (deal.originalPrice !== undefined) {
      const orig = String(deal.originalPrice).replace(/[^0-9.]/g, '');
      const origNum = parseFloat(orig);
      if (origNum === 0 || String(deal.originalPrice).trim().toLowerCase() === 'free') {
        return true;
      }
    }

    // Official active store promotions are authoritative and never marked expired by title/SteamID heuristics
    if (deal.source === 'epic_promotions' || deal.source === 'steam_store') {
      const storeEnd = deal.expiresAt || deal.endDate;
      const storeEndMs = storeEnd ? Date.parse(String(storeEnd)) : NaN;
      if (!Number.isFinite(storeEndMs) || storeEndMs > now) {
        return false;
      }
      return true;
    }

    // 1. Direct ID match (always hides instance)
    if (deal.id) {
      const cleanId = String(deal.id).replace(/^t3_/, '').trim();
      if (this.expiredIds.has(cleanId) || this.expiredIds.has(deal.id)) return true;
    }

    // 2. Reddit URL / Permalink comment ID match
    const commentMatch = (deal.permalink || deal.redditUrl || deal.url || '').match(/\/comments\/([a-z0-9]+)/i);
    if (commentMatch && commentMatch[1]) {
      const commentId = commentMatch[1].trim();
      if (this.expiredIds.has(commentId)) return true;
    }

    // 3. Store promotion end date that has already passed
    const dateStr = deal.expiresAt || deal.endDate;
    if (dateStr && typeof dateStr === 'string') {
      const endMs = Date.parse(dateStr);
      if (!isNaN(endMs) && endMs > 0 && endMs <= now) {
        return true;
      }
    }

    // 4. Third-party key drop classification
    // Key giveaways (Alienware, Lenovo, Gleam) provide keys independently of storefront price tags.
    // They MUST NEVER be expired by Steam App ID or title matching, only by their specific post ID, host stock, or post flair.
    const dealUrlCombined = `${deal.url || ''} ${deal.giveawayUrl || ''} ${deal.storeUrl || ''}`.toLowerCase();
    const isThirdPartyKeyDrop =
      deal.isEntryRequired ||
      deal.claimMethod === 'tasks' ||
      dealUrlCombined.includes('alienwarearena.com') ||
      dealUrlCombined.includes('gaming.lenovo.com') ||
      dealUrlCombined.includes('lenovo.com') ||
      dealUrlCombined.includes('gleam.io') ||
      dealUrlCombined.includes('givee.club') ||
      dealUrlCombined.includes('steelseries.com') ||
      dealUrlCombined.includes('keyhub.com') ||
      dealUrlCombined.includes('grabfreegame.com') ||
      dealUrlCombined.includes('simplo.gg') ||
      dealUrlCombined.includes('opiumpulses.com') ||
      dealUrlCombined.includes('giveaway.su');

    // Rule 5: Match title and Steam App ID for direct storefront giveaways across all sources
    if (!isThirdPartyKeyDrop) {
      // Steam App ID match
      const steamId =
        deal.steamAppId ||
        extractSteamAppIdFromString(deal.url) ||
        extractSteamAppIdFromString(deal.giveawayUrl) ||
        extractSteamAppIdFromString(deal.storeUrl) ||
        extractSteamAppIdFromString(deal.steamUrl);
      if (steamId) {
        const steamTime = this.expiredSteamAppIdsWithTime.get(String(steamId).trim());
        if (steamTime !== undefined && (steamTime === 0 || (now - steamTime < RECENT_EXPIRY_WINDOW_MS))) {
          return true;
        }
      }

      // Normalized title match
      const normTitle = normalizeGameTitle(deal.title || deal.cleanTitle || '');
      if (normTitle && normTitle.length >= 3) {
        const titleTime = this.expiredTitlesWithTime.get(normTitle);
        if (titleTime !== undefined && (titleTime === 0 || (now - titleTime < RECENT_EXPIRY_WINDOW_MS))) {
          return true;
        }
        for (const [expTitle, expTime] of this.expiredTitlesWithTime.entries()) {
          if (expTitle.length >= 6) {
            if (normTitle.includes(expTitle) || expTitle.includes(normTitle)) {
              if (expTime === 0 || (now - expTime < RECENT_EXPIRY_WINDOW_MS)) {
                return true;
              }
            }
          }
        }
      }
    }

    // 6. Direct flags present on deal object
    if (
      deal.isExpired === true ||
      deal.expiryStatus === 'EXPIRED' ||
      deal.removed === true ||
      Boolean(deal.removed_by_category) ||
      Boolean(deal.banned_by) ||
      deal.is_robot_indexable === false
    ) {
      return true;
    }
    const flair = String(deal.link_flair_text || deal.flair || '').toLowerCase();
    if (
      flair.includes('expired') ||
      flair.includes('ended') ||
      flair.includes('removed') ||
      flair.includes('rule violation') ||
      flair.includes('rule break')
    ) {
      return true;
    }

    return false;
  }
}

export const expiredFeedService = new ExpiredFeedService();
