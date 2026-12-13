import AsyncStorage from '@react-native-async-storage/async-storage';
import { Deal } from '../models/Deal';
import { getCleanPlatform, isJunkOrTaskGiveaway, isFreeToPlayOrTrial, cleanReviewScoreLabel } from '../utils/dealUtils';

const CACHE_KEY = 'fgf_cheapshark_deals_v1';
const CACHE_TIME_KEY = 'fgf_cheapshark_timestamp_v1';
const CACHE_TTL = 15 * 60 * 1000; // 15 minutes

const STORE_NAMES: Record<string, string> = {
  '1': 'Steam',
  '2': 'GamersGate',
  '3': 'GreenManGaming',
  '4': 'Amazon',
  '7': 'GOG',
  '8': 'EA / Origin',
  '11': 'Humble Store',
  '13': 'Uplay / Ubisoft',
  '15': 'Fanatical',
  '21': 'WinGameStore',
  '23': 'GameBillet',
  '24': 'Voidu',
  '25': 'Epic Games',
  '27': 'Gamesplanet',
  '29': '2Game',
  '30': 'IndieGala',
  '31': 'Blizzard',
  '34': 'Gamesplanet',
  '35': 'DLGamer',
};

export interface CheapSharkDeal {
  internalName: string;
  title: string;
  dealID: string;
  storeID: string;
  gameID: string;
  salePrice: string;
  normalPrice: string;
  isOnSale: string;
  savings: string;
  metacriticScore?: string;
  steamRatingText?: string;
  steamRatingPercent?: string;
  steamRatingCount?: string;
  steamAppID?: string;
  releaseDate?: number;
  lastChange?: number;
  dealRating?: string;
  thumb?: string;
}

/**
 * Fetches 100% off game and DLC deals directly from CheapShark REST API.
 * Covers 35+ verified PC digital storefronts (Steam, Epic, GOG, Humble, etc.) with zero tasks.
 */
export async function fetchCheapSharkDeals(forceRefresh = false): Promise<Deal[]> {
  const now = Date.now();

  // 1. Check local cache
  if (!forceRefresh) {
    try {
      const cachedTimeStr = await AsyncStorage.getItem(CACHE_TIME_KEY);
      if (cachedTimeStr && now - Number(cachedTimeStr) < CACHE_TTL) {
        const cachedDealsStr = await AsyncStorage.getItem(CACHE_KEY);
        if (cachedDealsStr) {
          const parsed = JSON.parse(cachedDealsStr);
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed;
          }
        }
      }
    } catch (e) {
      console.warn('[CheapSharkService] Error reading cache:', e);
    }
  }

  // 2. Fetch live deals
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);

    const response = await fetch('https://www.cheapshark.com/api/1.0/deals?upperPrice=0', {
      signal: controller.signal,
      headers: {
        'User-Agent': 'ClaimrApp/1.0 (lootquest@claimr.app)',
        'Accept': 'application/json',
      },
    });

    clearTimeout(timeout);

    if (!response.ok) {
      console.warn(`[CheapSharkService] Non-200 response: ${response.status}`);
      return [];
    }

    const data: CheapSharkDeal[] = await response.json();
    if (!Array.isArray(data)) {
      return [];
    }

    const deals: Deal[] = data
      .filter((d) => {
        if (!d || !d.title) return false;
        // Only keep real limited-time giveaways: normally costs money (normalPrice > 0) and currently 100% off
        const normalNum = parseFloat(d.normalPrice);
        const priceNum = parseFloat(d.salePrice);
        const savingsNum = parseFloat(d.savings);
        if (isNaN(normalNum) || normalNum <= 0) return false; // Exclude permanently free-to-play titles!
        if (priceNum > 0 || savingsNum < 100) return false;
        if (isFreeToPlayOrTrial(d.title)) return false;
        return !isJunkOrTaskGiveaway(d);
      })
      .map((d) => {
        const storeName = STORE_NAMES[d.storeID] || 'PC';
        const platform = getCleanPlatform(storeName, d.title, '', '');
        const isSteamDeal = d.storeID === '1' || platform.toLowerCase() === 'steam';
        const directSteamUrl = isSteamDeal && d.steamAppID && d.steamAppID !== '0'
          ? `https://store.steampowered.com/app/${d.steamAppID}`
          : undefined;
        const redirectUrl = `https://www.cheapshark.com/redirect?dealID=${encodeURIComponent(d.dealID)}`;
        const finalUrl = directSteamUrl || redirectUrl;
        const companionSteamUrl = d.steamAppID && d.steamAppID !== '0'
          ? `https://store.steampowered.com/app/${d.steamAppID}`
          : undefined;

        // Check if title or internalName indicates DLC
        const titleLower = (d.title || '').toLowerCase();
        const internalLower = (d.internalName || '').toLowerCase();
        const isDlc = titleLower.includes('dlc') ||
          titleLower.includes('expansion') ||
          titleLower.includes('season pass') ||
          titleLower.includes('content pack') ||
          internalLower.includes('dlc');

        const deal: Deal = {
          id: `cs_${d.dealID.replace(/[^a-zA-Z0-9]/g, '').slice(0, 24)}`,
          title: d.title,
          platform,
          platforms: [platform],
          type: isDlc ? 'dlc' : 'full_game',
          claimMethod: 'one_click',
          isEntryRequired: false,
          currentPrice: 'Free',
          originalPrice: d.normalPrice && parseFloat(d.normalPrice) > 0 ? `$${d.normalPrice}` : undefined,
          worth: d.normalPrice && parseFloat(d.normalPrice) > 0 ? `$${d.normalPrice}` : undefined,
          url: finalUrl,
          giveawayUrl: finalUrl,
          storeUrl: finalUrl,
          image: d.thumb || undefined,
          steamAppId: d.steamAppID && d.steamAppID !== '0' ? d.steamAppID : undefined,
          steamUrl: companionSteamUrl,
          steamRatingPercent: d.steamRatingPercent && parseInt(d.steamRatingPercent, 10) > 0 ? parseInt(d.steamRatingPercent, 10) : undefined,
          steamReviewCount: d.steamRatingCount && parseInt(d.steamRatingCount, 10) > 0 ? parseInt(d.steamRatingCount, 10) : undefined,
          reviewScore: cleanReviewScoreLabel(
            d.steamRatingText,
            d.steamRatingPercent ? parseInt(d.steamRatingPercent, 10) : undefined
          ),
          metacriticScore: d.metacriticScore && d.metacriticScore !== '0' ? Number(d.metacriticScore) : undefined,
          source: 'cheapshark',
          publishedAt: d.lastChange ? d.lastChange * 1000 : Date.now(),
          createdAt: d.lastChange ? d.lastChange * 1000 : Date.now(),
          firstSeenAt: Date.now(),
          isExpired: false,
          expiryStatus: 'ACTIVE',
        };

        return deal;
      });

    // 3. Save to cache
    await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(deals)).catch(() => {});
    await AsyncStorage.setItem(CACHE_TIME_KEY, String(now)).catch(() => {});

    console.log(`[CheapSharkService] Fetched ${deals.length} active 100% off deals.`);
    return deals;
  } catch (err: any) {
    console.warn('[CheapSharkService] Fetch failed:', err.message || err);
    return [];
  }
}

