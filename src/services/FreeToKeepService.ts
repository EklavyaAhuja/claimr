import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { Deal } from '../models/Deal';
import {
  getCleanPlatform,
  getTimeLeft,
  parseDateToMs,
  isDealExpired,
  isJunkOrTaskGiveaway,
  isFreeToPlayOrTrial,
  isLowQualityItchDeal,
  hasActualArtwork,
  cleanDisplayTitle,
} from '../utils/dealUtils';
import { fetchWithProxy } from './networkProxy';

const CACHE_KEY = 'fgf_freetokeep_deals_v3';
const CACHE_TIME_KEY = 'fgf_freetokeep_timestamp_v3';
const DIRECT_URLS_CACHE_KEY = 'ftk_direct_urls_v1';
const DIRECT_ARTWORK_CACHE_KEY = 'ftk_direct_artwork_v1';
const CACHE_TTL = 15 * 60 * 1000; // 15 minutes TTL

export interface FreeToKeepItem {
  id: string;
  title: string;
  store: string;
  storeLabel?: string;
  url: string;
  imageUrl?: string;
  originalPrice?: string;
  publishedAt?: string;
  startsAt?: string;
  endsAt?: string;
  tags?: string[];
}

export interface FreeToKeepResponse {
  generatedAt: string;
  count: number;
  items: FreeToKeepItem[];
}

// In-memory cache for resolved direct URLs and artwork
export const directUrlMap = new Map<string, string>();
let directUrlsLoaded = false;
export const directArtworkMap = new Map<string, string>();
let directArtworkLoaded = false;

async function loadDirectUrlCache(): Promise<void> {
  if (directUrlsLoaded) return;
  try {
    const raw = await AsyncStorage.getItem(DIRECT_URLS_CACHE_KEY);
    if (raw) {
      const parsed: Record<string, string> = JSON.parse(raw);
      for (const [k, v] of Object.entries(parsed)) {
        directUrlMap.set(k, v);
      }
    }
  } catch {}
  directUrlsLoaded = true;
}

let saveDirectUrlTimer: ReturnType<typeof setTimeout> | null = null;
let saveDirectArtworkTimer: ReturnType<typeof setTimeout> | null = null;
const inFlightUrlLookups = new Map<string, Promise<string | null>>();

function saveDirectUrlCache(): void {
  if (saveDirectUrlTimer) return;
  saveDirectUrlTimer = setTimeout(() => {
    saveDirectUrlTimer = null;
    const obj: Record<string, string> = {};
    for (const [k, v] of directUrlMap.entries()) {
      obj[k] = v;
    }
    AsyncStorage.setItem(DIRECT_URLS_CACHE_KEY, JSON.stringify(obj)).catch(() => {});
  }, 1000);
}

async function loadDirectArtworkCache(): Promise<void> {
  if (directArtworkLoaded) return;
  try {
    const raw = await AsyncStorage.getItem(DIRECT_ARTWORK_CACHE_KEY);
    if (raw) {
      const parsed: Record<string, string> = JSON.parse(raw);
      for (const [k, v] of Object.entries(parsed)) {
        directArtworkMap.set(k, v);
      }
    }
  } catch {}
  directArtworkLoaded = true;
}

function saveDirectArtworkCache(): void {
  if (saveDirectArtworkTimer) return;
  saveDirectArtworkTimer = setTimeout(() => {
    saveDirectArtworkTimer = null;
    const obj: Record<string, string> = {};
    for (const [k, v] of directArtworkMap.entries()) {
      obj[k] = v;
    }
    AsyncStorage.setItem(DIRECT_ARTWORK_CACHE_KEY, JSON.stringify(obj)).catch(() => {});
  }, 1000);
}

/**
 * Resolves a direct store link (e.g. https://store.onstove.com/en/games/106287)
 * and authentic game artwork (e.g. from https://img.itch.zone/...) from a FreeToKeep
 * game detail page in the background.
 */
export async function resolveDirectStoreUrl(gamePageUrl: string): Promise<string | null> {
  if (!gamePageUrl || !gamePageUrl.includes('freetokeep.gg/game/')) return null;
  await loadDirectUrlCache();
  await loadDirectArtworkCache();

  if (directUrlMap.has(gamePageUrl)) {
    return directUrlMap.get(gamePageUrl)!;
  }
  const existingInFlight = inFlightUrlLookups.get(gamePageUrl);
  if (existingInFlight) return existingInFlight;

  const lookupPromise = (async (): Promise<string | null> => {
    try {
      const res = await (Platform.OS === 'web'
        ? fetchWithProxy(gamePageUrl, 6000)
        : fetch(gamePageUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
              Accept: 'text/html,application/xhtml+xml',
            },
          }));

      if (res.ok) {
        const html = await res.text();
        // Match direct storefront links on the page (e.g. store.onstove.com, amazon / luna, epicgames.com, itch.io, steam, etc.)
        const match =
          html.match(/href=["'](https?:\/\/(?:store\.onstove\.com|onstove\.com)\/[^"'<>\s]+)["']/i) ||
          html.match(/href=["'](https?:\/\/(?:gaming\.amazon\.com|luna\.amazon\.com\/claims)\/[^"'<>\s]+)["']/i) ||
          html.match(/href=["'](https?:\/\/(?:store\.epicgames\.com|store\.steampowered\.com|gog\.com|[a-z0-9_\-.]+\.itch\.io)\/[^"'<>\s]+)["']/i);

        if (match && match[1]) {
          let direct = match[1].replace(/&amp;/g, '&');
          // Clean off any affiliate / tracking query params to point directly to storefront
          direct = direct.replace(/([?&])(?:epic_creator_id|affid|tag|utm_[^&]+)=[^&]*/g, '').replace(/[?&]$/, '');
          directUrlMap.set(gamePageUrl, direct);
          saveDirectUrlCache();
        }

        // Extract high-res in-game itch.zone screenshot/artwork (exclude generic text cards)
        const zoneMatch = html.match(/https%3A%2F%2Fimg\.itch\.zone[^&"']+/i) || html.match(/https:\/\/img\.itch\.zone[^"'\s<>]+/i);
        const resolvedArt = zoneMatch ? decodeURIComponent(zoneMatch[0]) : null;

        if (resolvedArt) {
          directArtworkMap.set(gamePageUrl, resolvedArt);
          saveDirectArtworkCache();
        }

        return directUrlMap.get(gamePageUrl) || null;
      }
    } catch {
      // Non-fatal, caller will use freetokeep.gg game page as fallback
    } finally {
      inFlightUrlLookups.delete(gamePageUrl);
    }

    return directUrlMap.get(gamePageUrl) || null;
  })();

  inFlightUrlLookups.set(gamePageUrl, lookupPromise);
  return lookupPromise;
}

/**
 * Maps a single FreeToKeepItem to a LootQuest Deal object.
 */
export function mapFreeToKeepItemToDeal(item: FreeToKeepItem, resolvedDirectUrl?: string, resolvedArtworkUrl?: string): Deal {
  const storeLower = (item.store || '').toLowerCase();
  const isPrime = storeLower === 'prime' || (Array.isArray(item.tags) && item.tags.some((t) => /amazon|prime/i.test(t)));
  let platform = 'PC';
  let platforms = ['PC'];
  let dealType: Deal['type'] = 'full_game';

  if (isPrime) {
    platform = 'Prime Gaming';
    platforms = ['PC', 'Prime Gaming'];
  } else if (storeLower === 'stove') {
    platform = 'Stove';
    platforms = ['PC', 'Stove'];
  } else if (storeLower === 'epic_android') {
    platform = 'Epic Games Mobile';
    platforms = ['Android', 'Epic Games Mobile'];
    dealType = 'mobile_game';
  } else if (storeLower === 'epic_ios') {
    platform = 'Epic Games Mobile';
    platforms = ['iOS', 'Epic Games Mobile'];
    dealType = 'mobile_game';
  } else if (storeLower === 'epic_pc' || storeLower === 'epic') {
    platform = 'Epic Games';
    platforms = ['PC', 'Epic Games'];
  } else if (storeLower === 'steam') {
    platform = 'Steam';
    platforms = ['PC', 'Steam'];
  } else if (storeLower === 'gog') {
    platform = 'GOG';
    platforms = ['PC', 'GOG'];
  } else if (storeLower === 'ubisoft') {
    platform = 'Ubisoft';
    platforms = ['PC', 'Ubisoft'];
  } else if (storeLower === 'itch') {
    platform = 'itch.io';
    platforms = ['PC', 'itch.io'];
  } else {
    platform = item.storeLabel || getCleanPlatform(undefined, item.title, '', item.url);
    platforms = ['PC', platform];
  }

  // Type detection from tags
  if (dealType !== 'mobile_game' && Array.isArray(item.tags)) {
    const isDlc = item.tags.some((t) => /dlc|pack|expansion|add-on/i.test(t));
    const isBeta = item.tags.some((t) => /beta|playtest|alpha/i.test(t));
    if (isDlc) dealType = 'dlc';
    else if (isBeta) dealType = 'beta';
  }

  const directUrl = resolvedDirectUrl || (directUrlMap.get(item.url) || undefined);
  const primaryUrl = directUrl || item.url;
  const publishedMs = parseDateToMs(item.publishedAt || item.startsAt) || Date.now();
  const endsAt = item.endsAt || undefined;
  const isExpired = Boolean(endsAt && parseDateToMs(endsAt) < Date.now());

  const cleanPrice = item.originalPrice ? item.originalPrice.replace(/\s*USD|\s*EUR/i, '').trim() : undefined;
  const originalPrice = cleanPrice && cleanPrice !== '$0' && cleanPrice !== '0' ? cleanPrice : undefined;

  // Only use actual game artwork (e.g. from CloudFront CDN, img.itch.zone, or developer image; no text cards)
  const candidateArt = resolvedArtworkUrl || item.imageUrl || directArtworkMap.get(item.url);
  const actualImage = candidateArt && !candidateArt.includes('opengraph-image') && !candidateArt.includes('freetokeep.gg')
    ? candidateArt
    : undefined;

  const deal: Deal = {
    id: `ftk_${item.id.replace(/[:/]/g, '_')}`,
    title: item.title.trim(),
    platform,
    platforms,
    type: dealType,
    claimMethod: 'one_click',
    isEntryRequired: false,
    url: primaryUrl,
    giveawayUrl: primaryUrl,
    storeUrl: isPrime ? primaryUrl : (directUrl || (platform === 'Stove' ? primaryUrl : primaryUrl)),
    entrySiteLabel: isPrime ? 'Prime Gaming' : undefined,
    isPrime,
    isBundleItem: isPrime,
    image: actualImage,
    resolvedImage: actualImage,
    description: `${item.title} is currently available for free claim on ${platform}. Add it to your collection before the promotion concludes.`,
    aboutGame: `${item.title} is currently available for free claim on ${platform}.`,
    currentPrice: 'Free',
    originalPrice: originalPrice ? (originalPrice.startsWith('$') || originalPrice.startsWith('€') ? originalPrice : `$${originalPrice}`) : undefined,
    worth: originalPrice ? (originalPrice.startsWith('$') || originalPrice.startsWith('€') ? originalPrice : `$${originalPrice}`) : undefined,
    expiresAt: endsAt,
    endDate: endsAt,
    expiryStatus: isExpired ? 'EXPIRED' : (endsAt ? 'ACTIVE' : 'UNKNOWN'),
    isExpired,
    timeLeft: getTimeLeft(endsAt, platform),
    publishedAt: publishedMs,
    createdAt: publishedMs,
    source: 'freetokeep',
    genres: item.tags || [],
  };

  return deal;
}

/**
 * Fallback parser for FreeToKeep RSS XML (e.g. /feed/stove.xml or /feed.xml).
 */
export function parseFreeToKeepXml(xml: string, defaultStore = 'Stove'): FreeToKeepItem[] {
  const items: FreeToKeepItem[] = [];
  if (!xml) return items;

  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;

  while ((match = itemRegex.exec(xml)) !== null) {
    const block = match[1];
    const titleMatch = block.match(/<title[^>]*>([^<]+)<\/title>/i);
    const linkMatch = block.match(/<link[^>]*>([^<]+)<\/link>/i);
    const guidMatch = block.match(/<guid[^>]*>([^<]+)<\/guid>/i);
    const pubDateMatch = block.match(/<pubDate[^>]*>([^<]+)<\/pubDate>/i);
    const descMatch = block.match(/<description[^>]*>([^<]+)<\/description>/i);
    const enclosureMatch = block.match(/<enclosure[^>]*url=["']([^"']+)["']/i);

    if (titleMatch && linkMatch) {
      const title = titleMatch[1].trim();
      const url = linkMatch[1].trim();
      const guid = guidMatch ? guidMatch[1].trim() : `xml_${Date.now()}_${Math.random()}`;
      const desc = descMatch ? descMatch[1] : '';

      // Extract original price from description e.g. "Normally 0.99 USD" or "$14.99"
      const priceMatch = desc.match(/Normally\s+([0-9.,]+\s*[A-Z]{3}|\$[0-9.,]+)/i);
      const originalPrice = priceMatch ? priceMatch[1] : undefined;

      // Extract expiry date e.g. "Free until Sat, 21 Nov 2026 16:28:59 GMT"
      const untilMatch = desc.match(/Free until\s+([A-Za-z0-9, :]+GMT)/i);
      let endsAt: string | undefined = undefined;
      if (untilMatch) {
        try {
          const d = new Date(untilMatch[1]);
          if (!isNaN(d.getTime())) endsAt = d.toISOString();
        } catch {}
      }

      // Extract categories/tags
      const tags: string[] = [];
      const catRegex = /<category[^>]*>([^<]+)<\/category>/gi;
      let catMatch: RegExpExecArray | null;
      while ((catMatch = catRegex.exec(block)) !== null) {
        tags.push(catMatch[1].trim());
      }

      const store = guid.startsWith('stove:') ? 'stove' : defaultStore.toLowerCase();

      items.push({
        id: guid,
        title,
        store,
        storeLabel: defaultStore,
        url,
        imageUrl: enclosureMatch ? enclosureMatch[1] : undefined,
        originalPrice,
        publishedAt: pubDateMatch ? pubDateMatch[1] : undefined,
        endsAt,
        tags,
      });
    }
  }

  return items;
}

/**
 * Fetches free-to-keep promotions from FreeToKeep.gg REST API (and fallback RSS feeds).
 * Provides dedicated, Reddit-independent coverage for Stove, Epic, Steam, GOG, Prime, and itch.
 */
export async function fetchFreeToKeepDeals(forceRefresh = false): Promise<Deal[]> {
  const now = Date.now();
  await loadDirectUrlCache();
  await loadDirectArtworkCache();

  // 1. Try local cache
  if (!forceRefresh) {
    try {
      const cachedTimeStr = await AsyncStorage.getItem(CACHE_TIME_KEY);
      if (cachedTimeStr && now - Number(cachedTimeStr) < CACHE_TTL) {
        const cachedDealsStr = await AsyncStorage.getItem(CACHE_KEY);
        if (cachedDealsStr) {
          const parsed = JSON.parse(cachedDealsStr);
          if (Array.isArray(parsed) && parsed.length > 0) {
            console.log(`[FreeToKeepService] Loaded ${parsed.length} deals from local cache.`);
            return parsed;
          }
        }
      }
    } catch (e) {
      console.warn('[FreeToKeepService] Error reading cache:', e);
    }
  }

  let items: FreeToKeepItem[] = [];

  // 2. Fetch live offers from FreeToKeep JSON API (main offers + dedicated itch.io section)
  try {
    const mainApiUrl = 'https://freetokeep.gg/api/v1/offers';
    const itchApiUrl = 'https://freetokeep.gg/api/v1/offers?store=itch';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);

    const [mainRes, itchRes] = await Promise.allSettled([
      Platform.OS === 'web'
        ? fetchWithProxy(mainApiUrl, 9000)
        : fetch(mainApiUrl, {
            signal: controller.signal,
            headers: {
              Accept: 'application/json',
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 LootQuest/1.0',
            },
          }),
      Platform.OS === 'web'
        ? fetchWithProxy(itchApiUrl, 9000)
        : fetch(itchApiUrl, {
            signal: controller.signal,
            headers: {
              Accept: 'application/json',
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 LootQuest/1.0',
            },
          }),
    ]);

    clearTimeout(timer);

    const combinedItems: FreeToKeepItem[] = [];
    const seenItemIds = new Set<string>();

    if (mainRes.status === 'fulfilled' && mainRes.value.ok) {
      try {
        const data: FreeToKeepResponse = await mainRes.value.json();
        if (data && Array.isArray(data.items)) {
          for (const it of data.items) {
            if (!seenItemIds.has(it.id)) {
              seenItemIds.add(it.id);
              combinedItems.push(it);
            }
          }
        }
      } catch {}
    }

    if (itchRes.status === 'fulfilled' && itchRes.value.ok) {
      try {
        const itchData: FreeToKeepResponse = await itchRes.value.json();
        if (itchData && Array.isArray(itchData.items)) {
          for (const it of itchData.items) {
            if (!seenItemIds.has(it.id)) {
              seenItemIds.add(it.id);
              combinedItems.push(it);
            }
          }
        }
      } catch {}
    }

    items = combinedItems;
  } catch (err) {
    console.warn('[FreeToKeepService] Live JSON API fetch failed, trying RSS fallback:', err);
  }

  // 3. Fallback to Stove RSS feed and itch RSS feed if items empty
  if (items.length === 0) {
    try {
      const rssUrl = 'https://freetokeep.gg/feed/stove.xml';
      const itchRssUrl = 'https://freetokeep.gg/feed/itch.xml';
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);

      const [stoveRssRes, itchRssRes] = await Promise.allSettled([
        Platform.OS === 'web'
          ? fetchWithProxy(rssUrl, 8000)
          : fetch(rssUrl, {
              signal: controller.signal,
              headers: {
                Accept: 'application/xml, text/xml',
                'User-Agent': 'Mozilla/5.0',
              },
            }),
        Platform.OS === 'web'
          ? fetchWithProxy(itchRssUrl, 8000)
          : fetch(itchRssUrl, {
              signal: controller.signal,
              headers: {
                Accept: 'application/xml, text/xml',
                'User-Agent': 'Mozilla/5.0',
              },
            }),
      ]);

      clearTimeout(timer);

      if (stoveRssRes.status === 'fulfilled' && stoveRssRes.value.ok) {
        const xml = await stoveRssRes.value.text();
        const parsed = parseFreeToKeepXml(xml, 'Stove');
        items.push(...parsed);
      }
      if (itchRssRes.status === 'fulfilled' && itchRssRes.value.ok) {
        const xml = await itchRssRes.value.text();
        const parsed = parseFreeToKeepXml(xml, 'itch.io');
        items.push(...parsed);
      }
    } catch (rssErr) {
      console.warn('[FreeToKeepService] RSS fallback failed:', rssErr);
    }
  }

  // 4. Resolve direct storefront URLs in parallel so users go directly to the giveaway instead of freetokeep.gg
  await Promise.all(
    items.map(async (item) => {
      if (!directUrlMap.has(item.url) && item.url) {
        await resolveDirectStoreUrl(item.url);
      }
    })
  );

  // 5. Map to Deal models and filter (strictly require actual game artwork)
  const deals: Deal[] = items
    .map((item) => {
      const cachedDirectUrl = directUrlMap.get(item.url);
      const cachedArtwork = directArtworkMap.get(item.url);
      return mapFreeToKeepItemToDeal(item, cachedDirectUrl, cachedArtwork);
    })
    .filter(
      (d) =>
        !isJunkOrTaskGiveaway(d) &&
        !isFreeToPlayOrTrial(d) &&
        !isDealExpired(d) &&
        !d.isExpired &&
        !isLowQualityItchDeal(d) &&
        hasActualArtwork(d)
    );

  // 5. Cache results
  if (deals.length > 0) {
    try {
      await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(deals));
      await AsyncStorage.setItem(CACHE_TIME_KEY, String(Date.now()));
    } catch (e) {
      console.warn('[FreeToKeepService] Error writing cache:', e);
    }
  }

  console.log(`[FreeToKeepService] Successfully fetched and parsed ${deals.length} active deals.`);
  return deals;
}

