import { Deal } from '../models/Deal';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetchWithProxy } from './redditService';
import { isFreeToPlayOrTrial } from '../utils/dealUtils';

const EPIC_PROMO_API = 'https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=US&allowCountries=US';
const EPIC_MOBILE_ANDROID_API = 'https://egs-platform-service.store.epicgames.com/api/v2/public/discover/home?platform=android&count=10&country=US&locale=en-US&start=0&store=EGS';
const EPIC_MOBILE_IOS_API = 'https://egs-platform-service.store.epicgames.com/api/v2/public/discover/home?platform=ios&count=10&country=US&locale=en-US&start=0&store=EGS';
const SHARED_CATALOG_CACHE_KEY = 'claimr_epic_promotions_cache_v3';
const SHARED_MOBILE_CACHE_KEY = 'claimr_epic_mobile_promotions_cache_v1';
const LEGACY_CATALOG_CACHE_KEY = 'lootquest_epic_promotions_cache_v3';
const CACHE_TTL = 15 * 60 * 1000; // 15 minutes

let lastMobileFetchWarnTime = 0;

// In-memory cache & in-flight deduplication promise
let inMemoryCatalog: any[] | null = null;
let inMemoryCatalogTimestamp = 0;
let inFlightCatalogPromise: Promise<any[]> | null = null;

/**
 * Shared singleton fetcher for Epic free games promotions catalog.
 * Shares ONE cache entry and ONE in-flight fetch across all consumers.
 */
export async function getEpicPromotionsCatalog(forceRefresh = false): Promise<any[]> {
  const now = Date.now();

  // 1. Check in-memory cache
  if (!forceRefresh && inMemoryCatalog && now - inMemoryCatalogTimestamp < CACHE_TTL) {
    return inMemoryCatalog;
  }

  // 2. Return in-flight promise if currently fetching
  if (inFlightCatalogPromise) {
    return inFlightCatalogPromise;
  }

  // 3. Check persistent AsyncStorage cache if not forcing refresh
  if (!forceRefresh) {
    try {
      let cached = await AsyncStorage.getItem(SHARED_CATALOG_CACHE_KEY);
      if (!cached) {
        cached = await AsyncStorage.getItem(LEGACY_CATALOG_CACHE_KEY);
      }
      if (cached) {
        const { timestamp, elements } = JSON.parse(cached);
        if (now - timestamp < CACHE_TTL && Array.isArray(elements) && elements.length > 0) {
          inMemoryCatalog = elements;
          inMemoryCatalogTimestamp = timestamp;
          return elements;
        }
      }
    } catch (_) { }
  }

  // 4. Fetch from network with in-flight deduplication
  inFlightCatalogPromise = (async () => {
    try {
      const res = await fetchWithProxy(EPIC_PROMO_API, 8000);

      if (!res.ok) {
        console.warn(`[EpicPromotionsService] Fetch failed with status ${res.status}`);
        return inMemoryCatalog || [];
      }

      let data: any = null;
      try {
        data = await res.json();
      } catch {
        return inMemoryCatalog || [];
      }
      const elements = data?.data?.Catalog?.searchStore?.elements;
      if (!Array.isArray(elements)) return inMemoryCatalog || [];

      inMemoryCatalog = elements;
      inMemoryCatalogTimestamp = Date.now();

      AsyncStorage.setItem(
        SHARED_CATALOG_CACHE_KEY,
        JSON.stringify({ timestamp: inMemoryCatalogTimestamp, elements })
      ).catch(() => { });

      return elements;
    } catch (err: any) {
      console.warn('[EpicPromotionsService] Catalog fetch error:', err.message || err);
      // Fallback to expired cache if available
      if (inMemoryCatalog) return inMemoryCatalog;
      try {
        const cached = await AsyncStorage.getItem(SHARED_CATALOG_CACHE_KEY);
        if (cached) {
          const { elements } = JSON.parse(cached);
          if (Array.isArray(elements)) return elements;
        }
      } catch (_) { }
      return [];
    } finally {
      inFlightCatalogPromise = null;
    }
  })();

  return inFlightCatalogPromise;
}

export interface EpicMobileDiscoverOffer {
  title: string;
  slug: string;
  platform: 'android' | 'ios';
  discountStartDate?: string;
  discountEndDate?: string;
  originalPrice?: string;
  coverImage?: string;
  tallImage?: string;
  appIcon?: string;
  offerId?: string;
  sandboxId?: string;
}

/**
 * Parses free game offers from Epic Games Mobile platform discover modules.
 * Exported for testing.
 */
export function extractEpicMobileOffersFromDiscover(data: any, platform: 'android' | 'ios'): EpicMobileDiscoverOffer[] {
  if (!data?.data || !Array.isArray(data.data)) return [];
  const freeMod = data.data.find(
    (m: any) => m.type === 'freeGame' || (m.title && m.title.toLowerCase().includes('free'))
  );
  if (!freeMod?.offers || !Array.isArray(freeMod.offers)) return [];

  const results: EpicMobileDiscoverOffer[] = [];
  for (const o of freeMod.offers) {
    const c = o.content || {};
    const claimPurchase = (c.purchase || []).find(
      (p: any) => p.purchaseType === 'Claim' && p.discount?.discountAmountDisplay === '-100%'
    );
    const slug = c.mapping?.slug;
    if (slug) {
      results.push({
        title: c.title || 'Free Mobile Game',
        slug,
        platform,
        discountStartDate: claimPurchase?.discount?.discountStartDate,
        discountEndDate: claimPurchase?.discount?.discountEndDate,
        originalPrice: claimPurchase?.discount?.originalPriceDisplay,
        coverImage: c.media?.coverImage?.imageSrc || c.media?.card16x9?.imageSrc,
        tallImage: c.media?.card3x4?.imageSrc,
        appIcon: c.media?.appIcon?.imageSrc,
        offerId: o.offerId,
        sandboxId: o.sandboxId,
      });
    }
  }
  return results;
}

/**
 * Fetches the live Epic Games Mobile store promotions directly from Epic's official mobile microservice.
 * Queries both Android and iOS endpoints in parallel and groups by title into unified Deal objects.
 */
export async function fetchEpicMobilePromotions(forceRefresh = false): Promise<Deal[]> {
  const fetchPlatform = async (url: string, platform: 'android' | 'ios'): Promise<EpicMobileDiscoverOffer[]> => {
    try {
      const isIos = platform === 'ios';
      const userAgent = isIos
        ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15'
        : 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36';

      const res = await fetchWithProxy(url, 8000, {
        headers: {
          'User-Agent': userAgent,
        },
      } as any);

      if (!res.ok) return [];
      const json = await res.json();
      return extractEpicMobileOffersFromDiscover(json, platform);
    } catch (err: any) {
      const now = Date.now();
      if (now - lastMobileFetchWarnTime > 60000) {
        lastMobileFetchWarnTime = now;
        console.warn(`[EpicPromotionsService] Mobile fetch for ${platform} error:`, err?.message || err);
      }
      return [];
    }
  };

  try {
    const [androidOffers, iosOffers] = await Promise.all([
      fetchPlatform(EPIC_MOBILE_ANDROID_API, 'android'),
      fetchPlatform(EPIC_MOBILE_IOS_API, 'ios'),
    ]);

    // Group offers by normalized title
    const grouped = new Map<string, { android?: EpicMobileDiscoverOffer; ios?: EpicMobileDiscoverOffer }>();

    for (const a of androidOffers) {
      const key = a.title.trim().toLowerCase();
      const g = grouped.get(key) || {};
      g.android = a;
      grouped.set(key, g);
    }

    for (const i of iosOffers) {
      const key = i.title.trim().toLowerCase();
      const g = grouped.get(key) || {};
      g.ios = i;
      grouped.set(key, g);
    }

    const deals: Deal[] = [];

    for (const [, g] of grouped) {
      const primary = g.android || g.ios!;
      const title = primary.title.trim();
      const androidUrl = g.android ? `https://store.epicgames.com/p/${g.android.slug}` : undefined;
      const iosUrl = g.ios ? `https://store.epicgames.com/p/${g.ios.slug}` : undefined;
      const primaryUrl = androidUrl || iosUrl || 'https://store.epicgames.com/mobile';
      const worth = primary.originalPrice || 'Free';
      const endDate = primary.discountEndDate;
      const image = primary.coverImage || primary.appIcon || '';
      const tallImage = primary.tallImage || image;

      const canonicalId = (g.android?.offerId || g.ios?.offerId || primary.slug).replace(/[^a-z0-9_-]/gi, '');

      const promoStart = primary.discountStartDate
        ? new Date(primary.discountStartDate).getTime()
        : (endDate ? new Date(new Date(endDate).getTime() - 7 * 24 * 60 * 60 * 1000).getTime() : Date.now());

      deals.push({
        id: `epic_mobile_${canonicalId}`,
        title,
        description: `Score ${title} for free via Epic Games Store Mobile! Tap your platform below to claim directly in the Epic Games app.`,
        aboutGame: `Score ${title} for free via Epic Games Store Mobile!`,
        instructions: 'Tap your platform link below to claim directly to your Epic Games account.',
        platform: 'Epic Games Mobile',
        platforms: ['Android', 'iOS', 'Epic Games Mobile'],
        type: 'mobile_game',
        worth,
        originalPrice: worth,
        currentPrice: 'Free',
        image,
        resolvedImage: image,
        resolvedPoster: tallImage,
        url: primaryUrl,
        giveawayUrl: primaryUrl,
        storeUrl: primaryUrl,
        androidUrl,
        iosUrl,
        claimMethod: 'one_click',
        isExpired: false,
        expiryStatus: 'ACTIVE',
        isHeldMobileDeal: false, // Verified from Epic's official mobile endpoint — never held!
        endDate,
        expiresAt: endDate,
        createdAt: promoStart,
        publishedAt: promoStart,
        source: 'epic_promotions',
      });
    }

    return deals;
  } catch (err: any) {
    console.warn('[EpicPromotionsService] fetchEpicMobilePromotions error:', err?.message || err);
    return [];
  }
}

/**
 * Extracts the best page slug from an Epic catalog element.
 * Exported for unit testing.
 */
export function getEpicPageSlug(item: any): string {
  const mappingSlug =
    item.offerMappings?.find((m: any) => m.pageType === 'productHome')?.pageSlug ||
    item.catalogNs?.mappings?.find((m: any) => m.pageType === 'productHome')?.pageSlug ||
    item.offerMappings?.[0]?.pageSlug ||
    item.catalogNs?.mappings?.[0]?.pageSlug;
  return item.productSlug || mappingSlug || (item.urlSlug && !/^[0-9a-f]{32}$/i.test(item.urlSlug) ? item.urlSlug : '') || '';
}

/**
 * Returns whether a catalog element slug is an Epic Mobile variant (Android or iOS).
 * Exported for unit testing.
 */
export function getEpicMobilePlatform(slug: string): 'android' | 'ios' | null {
  const s = slug.toLowerCase();
  if (/-android-[a-z0-9]+$/.test(s)) return 'android';
  if (/-ios-[a-z0-9]+$/.test(s)) return 'ios';
  return null;
}

/**
 * Strips the -android-<hash> or -ios-<hash> suffix from a slug to get the base game name key.
 * Exported for unit testing.
 */
export function getEpicMobileBaseKey(slug: string): string {
  return slug.toLowerCase().replace(/-(?:android|ios)-[a-z0-9]+$/, '');
}

export async function fetchEpicGamesPromotions(forceRefresh = false): Promise<Deal[]> {
  const elements = await getEpicPromotionsCatalog(forceRefresh);
  if (!Array.isArray(elements) || elements.length === 0) return [];

  const now = Date.now();

  // --- Pass 1: collect all active free items, separating mobile variants ---
  interface ActiveItem {
    item: any;
    slug: string;
    storeUrl: string;
    startDate: number;
    endDate: number;
    worth: string;
    wideImg: string;
    tallImg: string;
    bestImage: string;
  }

  const pcItems: ActiveItem[] = [];
  // Key: base slug → { android?: ActiveItem, ios?: ActiveItem }
  const mobileGroups = new Map<string, { android?: ActiveItem; ios?: ActiveItem }>();

  for (const item of elements) {
    const promoOffers = item?.promotions?.promotionalOffers?.[0]?.promotionalOffers || [];
    const freeOffer = promoOffers.find((offer: any) => offer?.discountSetting?.discountPercentage === 0);
    if (!freeOffer) continue;

    const startDate = freeOffer.startDate ? new Date(freeOffer.startDate).getTime() : 0;
    const endDate = freeOffer.endDate ? new Date(freeOffer.endDate).getTime() : 0;
    if (startDate > now) continue;
    if (endDate > 0 && endDate <= now) continue;

    const slug = getEpicPageSlug(item);
    const mobilePlatform = getEpicMobilePlatform(slug);

    const keyImages = item.keyImages || [];
    const wideImg = keyImages.find((k: any) => k.type === 'DieselStoreFrontWide' || k.type === 'OfferImageWide')?.url || '';
    const tallImg = keyImages.find((k: any) => k.type === 'Thumbnail' || k.type === 'OfferImageTall')?.url || '';
    const bestImage = wideImg || tallImg || keyImages[0]?.url || '';
    const originalPriceCents = item.price?.totalPrice?.originalPrice || 0;
    // Only keep real limited-time giveaways: must normally cost money
    // Exclude permanently free-to-play games (e.g. Fortnite, Trackmania)
    if (originalPriceCents <= 0) continue;
    if (isFreeToPlayOrTrial(item.title)) continue;

    const worth = `$${(originalPriceCents / 100).toFixed(2)}`;
    const storeUrl = slug ? `https://store.epicgames.com/p/${slug}` : 'https://store.epicgames.com';

    const entry: ActiveItem = { item, slug, storeUrl, startDate, endDate, worth, wideImg, tallImg, bestImage };

    if (mobilePlatform) {
      const baseKey = getEpicMobileBaseKey(slug);
      const group = mobileGroups.get(baseKey) || {};
      group[mobilePlatform] = entry;
      mobileGroups.set(baseKey, group);
    } else {
      pcItems.push(entry);
    }
  }

  const activeDeals: Deal[] = [];

  // --- Pass 2: emit PC deals ---
  for (const { item, slug, storeUrl, startDate, endDate, worth, wideImg, tallImg, bestImage } of pcItems) {
    activeDeals.push({
      id: `epic_${item.id}`,
      title: item.title,
      description: item.description || `Claim ${item.title} free on Epic Games Store.`,
      aboutGame: item.description || '',
      instructions: 'Click Claim Deal to visit Epic Games Store and claim directly to your account.',
      platform: 'Epic Games',
      platforms: ['Epic Games', 'PC'],
      type: 'full_game',
      worth,
      originalPrice: worth,
      currentPrice: 'Free',
      image: bestImage,
      resolvedImage: bestImage,
      resolvedPoster: tallImg || wideImg || bestImage,
      url: storeUrl,
      giveawayUrl: storeUrl,
      claimMethod: 'one_click',
      isExpired: false,
      expiryStatus: 'ACTIVE',
      endDate: endDate ? new Date(endDate).toISOString() : undefined,
      expiresAt: endDate ? new Date(endDate).toISOString() : undefined,
      createdAt: startDate || (endDate ? new Date(new Date(endDate).getTime() - 7 * 24 * 60 * 60 * 1000).getTime() : Date.now()),
      publishedAt: startDate || (endDate ? new Date(new Date(endDate).getTime() - 7 * 24 * 60 * 60 * 1000).getTime() : Date.now()),
      source: 'epic_promotions',
      developer: item.seller?.name || undefined,
      publisher: item.seller?.name || undefined,
    });
  }

  // --- Pass 3: emit mobile deals (one card per game, with both Android + iOS URLs) ---
  for (const [baseKey, group] of mobileGroups) {
    const primary = group.android || group.ios!;
    const { item, startDate, endDate, worth, wideImg, tallImg, bestImage } = primary;

    const androidUrl = group.android ? `https://store.epicgames.com/p/${group.android.slug}` : undefined;
    const iosUrl = group.ios ? `https://store.epicgames.com/p/${group.ios.slug}` : undefined;
    // Primary URL: prefer Android, then iOS
    const primaryUrl = androidUrl || iosUrl || `https://store.epicgames.com/p/${baseKey}`;

    // Use the Android entry's id as the canonical id if available, otherwise iOS
    const canonicalId = group.android?.item.id || group.ios?.item.id;

    // Prefer the PC (non-mobile) title if the same game appears in pcItems; otherwise strip suffix from title
    const gameTitle = item.title.replace(/\s*[-–]?\s*(?:Android|iOS)\s*$/i, '').trim() || item.title;

    activeDeals.push({
      id: `epic_mobile_${canonicalId}`,
      title: gameTitle,
      description: item.description || `Claim ${gameTitle} free on Epic Games Store Mobile.`,
      aboutGame: item.description || '',
      instructions: 'Tap your platform below to claim directly in the Epic Games app.',
      platform: 'Epic Games Mobile',
      platforms: ['Android', 'iOS', 'Epic Games Mobile'],
      type: 'mobile_game',
      worth,
      originalPrice: worth,
      currentPrice: 'Free',
      image: bestImage,
      resolvedImage: bestImage,
      resolvedPoster: tallImg || wideImg || bestImage,
      url: primaryUrl,
      giveawayUrl: primaryUrl,
      androidUrl,
      iosUrl,
      claimMethod: 'one_click',
      isExpired: false,
      expiryStatus: 'ACTIVE',
      isHeldMobileDeal: false, // Direct from Epic API — never held
      endDate: endDate ? new Date(endDate).toISOString() : undefined,
      expiresAt: endDate ? new Date(endDate).toISOString() : undefined,
      createdAt: startDate || (endDate ? new Date(new Date(endDate).getTime() - 7 * 24 * 60 * 60 * 1000).getTime() : Date.now()),
      publishedAt: startDate || (endDate ? new Date(new Date(endDate).getTime() - 7 * 24 * 60 * 60 * 1000).getTime() : Date.now()),
      source: 'epic_promotions',
      developer: item.seller?.name || undefined,
      publisher: item.seller?.name || undefined,
    });
  }

  // --- Pass 4: fetch mobile promotions directly from Epic's official mobile microservice ---
  try {
    const mobileDeals = await fetchEpicMobilePromotions(forceRefresh);
    for (const md of mobileDeals) {
      // If we don't already have this mobile deal in activeDeals, append it
      const alreadyExists = activeDeals.some(
        (d) => d.platform === 'Epic Games Mobile' && d.title.toLowerCase().trim() === md.title.toLowerCase().trim()
      );
      if (!alreadyExists) {
        activeDeals.push(md);
      }
    }
  } catch (err) {
    console.warn('[EpicPromotionsService] Mobile promotions append error:', err);
  }

  return activeDeals;
}

export interface UpcomingGameInfo {
  title: string;
  startDate: string;
  startTimeMs: number;
  timeRemainingText: string;
  image?: string;
  originalPrice?: string;
  store: string;
  url?: string;
  deal?: Deal;
}

export function mapUpcomingItemToInfo(item: any, offer: any, startMs: number, now: number): UpcomingGameInfo {
  const keyImages = item.keyImages || [];
  const wideImg = keyImages.find((k: any) => k.type === 'DieselStoreFrontWide' || k.type === 'OfferImageWide')?.url;
  const tallImg = keyImages.find((k: any) => k.type === 'Thumbnail' || k.type === 'OfferImageTall')?.url;
  const bestImage = wideImg || tallImg || keyImages[0]?.url || '';

  const originalPriceCents = item.price?.totalPrice?.originalPrice || 0;
  const originalPrice = originalPriceCents > 0 ? `$${(originalPriceCents / 100).toFixed(2)}` : undefined;

  const mappingSlug = item.offerMappings?.find((m: any) => m.pageType === 'productHome')?.pageSlug
    || item.catalogNs?.mappings?.find((m: any) => m.pageType === 'productHome')?.pageSlug
    || item.offerMappings?.[0]?.pageSlug
    || item.catalogNs?.mappings?.[0]?.pageSlug;
  const pageSlug = item.productSlug || mappingSlug || (item.urlSlug && !/^[0-9a-f]{32}$/i.test(item.urlSlug) ? item.urlSlug : '') || '';
  const storeUrl = pageSlug ? `https://store.epicgames.com/p/${pageSlug}` : 'https://store.epicgames.com/free-games';

  const diffMs = startMs - now;
  let timeRemainingText = '';
  const hours = Math.floor(diffMs / (1000 * 60 * 60));
  if (hours < 1) {
    const mins = Math.max(1, Math.floor(diffMs / (1000 * 60)));
    timeRemainingText = `Starts in ${mins}m`;
  } else if (hours < 24) {
    const remMins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
    timeRemainingText = remMins > 0 ? `Starts in ${hours}h ${remMins}m` : `Starts in ${hours}h`;
  } else {
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    timeRemainingText = remHours > 0 ? `Starts in ${days}d ${remHours}h` : `Starts in ${days} days`;
  }

  const screenshots = keyImages
    .filter((k: any) => k.type === 'featuredMedia' || k.type === 'OfferImageWide')
    .map((k: any, idx: number) => ({ id: idx, path_thumbnail: k.url, path_full: k.url }));

  const upcomingDeal: Deal = {
    id: `epic_upcoming_${item.id}`,
    title: item.title,
    description: item.description || `Upcoming free game on Epic Games Store.`,
    aboutGame: item.description || '',
    instructions: `This game will become 100% free to claim permanently on Epic Games Store when the promotion goes live.`,
    platform: 'Epic Games',
    platforms: ['Epic Games', 'PC'],
    type: 'full_game',
    worth: originalPrice || 'Free',
    originalPrice: originalPrice || 'Free',
    currentPrice: 'Free',
    image: bestImage,
    resolvedImage: bestImage,
    resolvedPoster: tallImg || wideImg || bestImage,
    url: storeUrl,
    giveawayUrl: storeUrl,
    claimMethod: 'one_click',
    isExpired: false,
    expiryStatus: 'ACTIVE',
    endDate: offer.endDate ? new Date(offer.endDate).toISOString() : undefined,
    expiresAt: offer.endDate ? new Date(offer.endDate).toISOString() : undefined,
    createdAt: startMs,
    source: 'epic_promotions',
    developer: item.seller?.name || undefined,
    publisher: item.seller?.name || undefined,
    screenshots,
  };

  return {
    title: item.title,
    startDate: offer.startDate,
    startTimeMs: startMs,
    timeRemainingText,
    image: bestImage,
    originalPrice,
    store: 'Epic Games',
    url: storeUrl,
    deal: upcomingDeal,
  };
}

const UPCOMING_MEMORY_CACHE_TTL_MS = 5 * 60 * 1000;
let cachedUpcomingGames: UpcomingGameInfo[] | null = null;
let cachedUpcomingTimestamp = 0;

/**
 * Hydrate the in-memory upcoming free games cache from the unified /api/feed backend response.
 */
export function hydrateUpcomingFreeGamesCache(items: UpcomingGameInfo[] | null | undefined): void {
  if (!Array.isArray(items)) return;
  cachedUpcomingGames = items.map((u, idx) => {
    if (u.deal) return u;
    const storeUrl = u.url || 'https://store.epicgames.com/free-games';
    const fallbackId = `epic_upcoming_${(u.title || 'game').toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${idx}`;
    return {
      ...u,
      deal: {
        id: fallbackId,
        title: u.title,
        description: 'Upcoming free game on Epic Games Store.',
        instructions: 'This game will become 100% free to claim permanently when the promotion goes live.',
        platform: u.store || 'Epic Games',
        platforms: [u.store || 'Epic Games', 'PC'],
        type: 'full_game',
        worth: u.originalPrice || 'Free',
        originalPrice: u.originalPrice || 'Free',
        currentPrice: 'Free',
        image: u.image,
        resolvedImage: u.image,
        url: storeUrl,
        giveawayUrl: storeUrl,
        storeUrl,
        claimMethod: 'one_click',
        isExpired: false,
        expiryStatus: 'ACTIVE',
        createdAt: u.startTimeMs,
        source: 'epic_promotions',
      },
    };
  });
  cachedUpcomingTimestamp = Date.now();
}

/**
 * Returns ALL upcoming free games grouped at the earliest upcoming promotion drop.
 * If 1 game is coming, returns [game1].
 * If 2 games are coming at that drop, returns [game1, game2].
 * If 3 games are coming, returns [game1, game2, game3].
 */
export async function fetchUpcomingFreeGames(forceRefresh = false): Promise<UpcomingGameInfo[]> {
  try {
    if (!forceRefresh && cachedUpcomingGames && Date.now() - cachedUpcomingTimestamp < UPCOMING_MEMORY_CACHE_TTL_MS) {
      return cachedUpcomingGames;
    }

    const elements = await getEpicPromotionsCatalog(forceRefresh);
    if (!Array.isArray(elements) || elements.length === 0) return [];

    const now = Date.now();
    const candidates: Array<{
      item: any;
      offer: any;
      startMs: number;
    }> = [];

    for (const item of elements) {
      const upcomingOffers = item?.promotions?.upcomingPromotionalOffers?.[0]?.promotionalOffers || [];
      const freeUpcoming = upcomingOffers.find((offer: any) => offer?.discountSetting?.discountPercentage === 0);
      if (freeUpcoming && freeUpcoming.startDate) {
        const startMs = new Date(freeUpcoming.startDate).getTime();
        if (startMs > now) {
          candidates.push({
            item,
            offer: freeUpcoming,
            startMs,
          });
        }
      }
    }

    if (candidates.length === 0) {
      cachedUpcomingGames = [];
      cachedUpcomingTimestamp = Date.now();
      return [];
    }

    // Sort by earliest start time
    candidates.sort((a, b) => a.startMs - b.startMs);
    const earliestTime = candidates[0].startMs;

    // Filter to all candidates launching at the earliest upcoming drop (within a 1-hour window for timezone/rounding tolerance)
    const nextBatch = candidates.filter((c) => Math.abs(c.startMs - earliestTime) <= 3600 * 1000);

    const mapped = nextBatch.map((c) => mapUpcomingItemToInfo(c.item, c.offer, c.startMs, now));
    cachedUpcomingGames = mapped;
    cachedUpcomingTimestamp = Date.now();
    return mapped;
  } catch {
    return cachedUpcomingGames || [];
  }
}

/**
 * Backward compatibility: returns the first upcoming free game.
 */
export async function fetchNextUpcomingFreeGame(forceRefresh = false): Promise<UpcomingGameInfo | null> {
  const games = await fetchUpcomingFreeGames(forceRefresh);
  return games.length > 0 ? games[0] : null;
}
