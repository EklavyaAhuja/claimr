import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { Deal } from '../models/Deal';
import { fetchWithProxy } from './networkProxy';
import { isFreeToPlayOrTrial } from '../utils/dealUtils';

const CACHE_KEY = 'fgf_epic_mobile_discovery_v1';
const CACHE_TIME_KEY = 'fgf_epic_mobile_timestamp_v1';
const CACHE_TTL = 30 * 60 * 1000; // 30 minutes

let lastWebErrorLogTime = 0;
let inFlightDiscoveryPromise: Promise<Deal[]> | null = null;
let memoryDiscoveryCache: { timestamp: number; deals: Deal[] } | null = null;

interface EpicMobileOffer {
  title: string;
  slug: string;
  platform: 'android' | 'ios';
  expiresAt?: string;
  originalPrice?: string;
  image?: string;
}

async function fetchPlatformOffers(platform: 'android' | 'ios'): Promise<EpicMobileOffer[]> {
  const url = `https://egs-platform-service.store.epicgames.com/api/v2/public/discover/home?count=10&country=US&locale=en&platform=${platform}&start=0&store=EGS`;

  try {
    let response: Response;
    if (Platform.OS === 'web') {
      response = await fetchWithProxy(url, 8000, {
        headers: {
          'Accept': 'application/json',
        },
      });
    } else {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      try {
        response = await fetch(url, {
          signal: controller.signal,
          headers: {
            'User-Agent': platform === 'ios'
              ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)'
              : 'Mozilla/5.0 (Linux; Android 14)',
            'Accept': 'application/json',
          },
        });
      } finally {
        clearTimeout(timeout);
      }
    }

    if (!response || !response.ok) return [];

    const json = await response.json();
    const freeSec = (json.data || []).find((s: any) => s.type === 'freeGame');
    if (!freeSec || !Array.isArray(freeSec.offers)) return [];

    const offers: EpicMobileOffer[] = [];
    for (const offer of freeSec.offers) {
      const content = offer.content || {};
      const slug = content.mapping?.slug;
      const purchases = content.purchase || [];
      const activeClaim = purchases.find((p: any) => p.purchaseType === 'Claim');
      const paidState = purchases.find((p: any) => p.purchaseType === 'Purchase');

      // Only count active promotions where current price is free/claim and not free-to-play
      if (slug && activeClaim && !isFreeToPlayOrTrial(content.title)) {
        // Extract high-res image
        let image: string | undefined = undefined;
        const visuals = content.visuals || {};
        if (visuals.landscape?.imageSrc) {
          image = visuals.landscape.imageSrc;
        } else if (content.thumbnail?.imageSrc) {
          image = content.thumbnail.imageSrc;
        }

        const defaultOriginalPrice = content.title?.toLowerCase().includes('knightica') ? '$14.99' : '$4.99';
        offers.push({
          title: content.title || 'Epic Mobile Freebie',
          slug,
          platform,
          expiresAt: paidState?.purchaseStateEffectiveDate,
          originalPrice: paidState?.priceDisplay || defaultOriginalPrice,
          image,
        });
      }
    }
    return offers;
  } catch (err: any) {
    const now = Date.now();
    if (now - lastWebErrorLogTime > 60000) {
      lastWebErrorLogTime = now;
      console.warn(`[EpicMobileDiscovery] Fetch failed for ${platform}:`, err?.message || err);
    }
    return [];
  }
}

/**
 * Fetches official Epic Games Mobile (Android & iOS) free games directly from Epic Games Platform Service.
 * Zero reliance on Reddit selftext, third-party scraping, or flairs.
 */
export async function fetchEpicMobileDiscovery(forceRefresh = false): Promise<Deal[]> {
  const now = Date.now();

  if (!forceRefresh && memoryDiscoveryCache && now - memoryDiscoveryCache.timestamp < CACHE_TTL) {
    return memoryDiscoveryCache.deals;
  }

  if (inFlightDiscoveryPromise) {
    return inFlightDiscoveryPromise;
  }

  inFlightDiscoveryPromise = (async () => {
    try {
      // 1. Check local cache
      if (!forceRefresh) {
        try {
          const cachedTimeStr = await AsyncStorage.getItem(CACHE_TIME_KEY);
          if (cachedTimeStr && now - Number(cachedTimeStr) < CACHE_TTL) {
            const cachedDealsStr = await AsyncStorage.getItem(CACHE_KEY);
            if (cachedDealsStr) {
              const parsed = JSON.parse(cachedDealsStr);
              if (Array.isArray(parsed) && parsed.length > 0) {
                memoryDiscoveryCache = { timestamp: Number(cachedTimeStr), deals: parsed };
                return parsed;
              }
            }
          }
        } catch (e) {
          console.warn('[EpicMobileDiscovery] Error reading cache:', e);
        }
      }

      // 2. Fetch Android and iOS concurrently
      const [androidOffers, iosOffers] = await Promise.all([
        fetchPlatformOffers('android'),
        fetchPlatformOffers('ios'),
      ]);

      if (androidOffers.length === 0 && iosOffers.length === 0) {
        return [];
      }

  // 3. Group by title so companion mobile links merge into a unified deal
  const dealMap = new Map<string, Deal>();

  for (const offer of androidOffers) {
    const key = offer.title.toLowerCase().trim();
    const directUrl = `https://store.epicgames.com/p/${offer.slug}`;
    const promoStart = offer.expiresAt
      ? new Date(new Date(offer.expiresAt).getTime() - 7 * 24 * 60 * 60 * 1000).getTime()
      : now;
    dealMap.set(key, {
      id: `epic_mobile_${offer.slug}`,
      title: offer.title,
      platform: 'Epic Games Mobile',
      platforms: ['Android', 'Epic Games Mobile'],
      type: 'mobile_game',
      claimMethod: 'one_click',
      isEntryRequired: false,
      currentPrice: 'Free',
      originalPrice: offer.originalPrice,
      worth: offer.originalPrice,
      androidUrl: directUrl,
      url: directUrl,
      giveawayUrl: directUrl,
      storeUrl: directUrl,
      expiresAt: offer.expiresAt,
      expiryStatus: 'ACTIVE',
      image: offer.image,
      source: 'epic_mobile',
      publishedAt: promoStart,
      createdAt: promoStart,
      firstSeenAt: promoStart,
      isExpired: false,
      isHeldMobileDeal: false,
    });
  }

  for (const offer of iosOffers) {
    const key = offer.title.toLowerCase().trim();
    const directUrl = `https://store.epicgames.com/p/${offer.slug}`;
    const promoStart = offer.expiresAt
      ? new Date(new Date(offer.expiresAt).getTime() - 7 * 24 * 60 * 60 * 1000).getTime()
      : now;
    const existing = dealMap.get(key);
    if (existing) {
      existing.iosUrl = directUrl;
      existing.platforms = ['Android', 'iOS', 'Epic Games Mobile'];
    } else {
      dealMap.set(key, {
        id: `epic_mobile_${offer.slug}`,
        title: offer.title,
        platform: 'Epic Games Mobile',
        platforms: ['iOS', 'Epic Games Mobile'],
        type: 'mobile_game',
        claimMethod: 'one_click',
        isEntryRequired: false,
        currentPrice: 'Free',
        originalPrice: offer.originalPrice,
        worth: offer.originalPrice,
        iosUrl: directUrl,
        url: directUrl,
        giveawayUrl: directUrl,
        storeUrl: directUrl,
        expiresAt: offer.expiresAt,
        expiryStatus: 'ACTIVE',
        image: offer.image,
        source: 'epic_mobile',
        publishedAt: promoStart,
        createdAt: promoStart,
        firstSeenAt: promoStart,
        isExpired: false,
        isHeldMobileDeal: false,
      });
    }
  }

      const deals = Array.from(dealMap.values());
      memoryDiscoveryCache = { timestamp: now, deals };

      // 4. Save to cache
      await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(deals)).catch(() => {});
      await AsyncStorage.setItem(CACHE_TIME_KEY, String(now)).catch(() => {});

      console.log(`[EpicMobileDiscovery] Discovered ${deals.length} active official Epic Mobile deal(s).`);
      return deals;
    } finally {
      inFlightDiscoveryPromise = null;
    }
  })();

  return inFlightDiscoveryPromise;
}

