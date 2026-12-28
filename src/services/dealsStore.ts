import { Image, Platform, AppState } from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Deal } from '../models/Deal';
import { fetchMergedGameFeed, getStoredMergedDeals, fetchWithProxy, checkRedditPostsStatus } from './redditService';
import { dealEnrichmentService } from './DealEnrichmentService';
import { syncWebPushPreferences } from './notificationService';
import {
  isDealExpired,
  parseDateToMs,
  isPostRemovedByModerator,
  cleanDisplayTitle,
  extractSteamAppId,
  isGameOnlyDeal,
  calculateVaultValue,
  calculateFreeRightNowValue,
  isSessionFailedUrl,
  markSessionFailedUrl,
  isPrimeDeal,
  parsePrimeGameTitles,
  cleanPrimePostTitle,
  formatPrimeGameDisplayNames,
  getTimeLeft,
  cleanGameDescription,
  determineClaimMethod,
  isThirdPartyTaskHost,
  isJunkOrTaskGiveaway,
  isFreeToPlayOrTrial,
  getCanonicalKey,
  normalizeTitle,
  getCanonicalPlatform,
  getKnownStore,
  getCleanPlatform,
  dealsMatchVaultEntry,
  isLowQualityItchDeal,
  isItchDeal,
  hasActualArtwork,
  extractKeyGiveawayMetadata,
  getStoreDisplayName,
  isStaleUndatedGamerPowerDlcOrLoot,
  cleanReviewScoreLabel,
  getDealSlug,
  matchesDealSlugOrId,
} from '../utils/dealUtils';
import { BACKEND_URL } from '../config/backend';
import { PRIME_GAMING_CONFIG } from '../config/primeGaming';
import { getClaimedPosts, addClaimedPost, removeClaimedPost, removeClaimedPostsBatch } from './storageService';
import { postToBasicDeal } from './DealClassifier';
import { searchSteamAppId } from './SteamGamesEnricher';
import { extractEpicSlug, fetchEpicProductContent } from './EpicGamesEnricher';
import { getEpicPromotionsCatalog, hydrateUpcomingFreeGamesCache } from './EpicPromotionsService';
import { keyDropEnrichmentService } from './KeyDropEnrichmentService';
import { fetchImageFromUrl } from '../utils/imageResolver';
import { expiredFeedService } from './ExpiredFeedService';
import { isHeldEpicMobileDeal, isEpicMobileDeal } from './EpicMobileHelper';
import { steamPriceService } from './SteamPriceService';


interface StoreClassification {
  storeDisplayName: string;
  knownStore: string | null;
  dealPlat: string;
  allPlats: string;
  entryLabel: string;
  inst: string;
  desc: string;
  title: string;
  url: string;
  combined: string;
  isAlienware: boolean;
  isIndiegala: boolean;
  isPrime: boolean;
  isStove: boolean;
  isLenovo: boolean;
  isSteelseries: boolean;
  isItch: boolean;
  isVR: boolean;
  isEpic: boolean;
  isGog: boolean;
  isMobile: boolean;
  androidUrl?: string;
  iosUrl?: string;
  type?: string;
}

// Storage Keys
const STORAGE_KEYS = {
  FEED_CACHE: 'fgf_merged_feed_cache_v9',
  PRIME_GAMES_CACHE: 'claimr_prime_games_v1',
  RESOLVED_IMAGES: 'claimr_resolved_images_v3',
  RESOLVED_POSTERS: 'claimr_resolved_posters_v3',
  RESOLVED_SOURCES: 'claimr_resolved_sources_v3',
  IMAGE_RETRY_MAP: 'claimr_image_retry_map_v3',
  ALWAYS_SHOW_18PLUS: 'claimr_always_show_18plus',
  STEAM_SCREENSHOTS_PREFIX: 'claimr_screenshots_',
  EPIC_PROMOTIONS_CACHE: 'claimr_epic_promotions_cache_v3',
};

/**
 * Universal cross-source deal deduplication function.
 * Matches across:
 * 1. Exact Deal ID
 * 2. Canonical key (Title + Platform)
 * 3. Normalized Title + Canonical Platform (e.g. "GMH - Good Morning Human" vs "GMH - Good Morning Human Giveaways")
 * 4. Clean Display Title + Canonical Platform
 * 5. Steam App ID + Canonical Platform
 * 6. Epic Product Slug + Canonical Platform
 */
function cleanTitleForDedupe(title: string): string {
  if (!title) return '';
  return title
    .replace(/^\[[^\]]+\]\s*/g, '')          // remove leading [Epic Games], [Steam]
    .replace(/\([^)]+\)\s*/g, '')            // remove leading (Game), (DLC), (Other)
    .replace(/\[[^\]]+\]/g, '')              // remove any inline brackets
    .replace(/\([^)]+\)/g, '')              // remove any inline parens (e.g. (Epic Games), (Mobile))
    .replace(/[:\-–—].*$/, '')              // remove subtitle after colon/dash
    .replace(/\b(giveaway|steam key|free key|key|drop|pack|edition|bundle|dlc|discount|discounts|sale|promo|promotion)\b/gi, '')
    .replace(/[^a-z0-9]/gi, '')             // alphanumeric only
    .toLowerCase()
    .trim();
}

export function deduplicateDealsList(deals: Deal[]): Deal[] {
  const result: Deal[] = [];
  const seenIds = new Set<string>();
  const seenCanonKeys = new Map<string, Deal>();
  const seenTitles = new Map<string, Deal>();
  const seenBaseTitles = new Map<string, Deal>();
  const seenCleans = new Map<string, Deal>();
  const seenCleanDedupes = new Map<string, Deal>();
  const seenSteam = new Map<string, Deal>();
  const seenEpic = new Map<string, Deal>();
  const seenEpicBase = new Map<string, Deal>();

  for (const d of deals) {
    if (!d) {
      continue;
    }

    if (isPrimeDeal(d)) {
      result.push(d);
      continue;
    }

    if (isPostRemovedByModerator(d) || isLowQualityItchDeal(d) || !hasActualArtwork(d)) {
      continue;
    }

    // Immediately purge legacy hardcoded mock IDs (e.g. LISA: The Definitive Edition which is no longer free)
    if (d.id === 'epic_lisa_definitive' || d.id === 'epic_sorry_were_closed' || d.id === 'steam_letter_quest' || d.id === 'steam_wild_eight' || d.id === 'epic_mobile_galaxy_kart') {
      continue;
    }

    const isMobileDeal = isEpicMobileDeal(d);
    if (isMobileDeal) {
      d.platform = 'Epic Games Mobile';
      d.type = 'mobile_game';
      if (!Array.isArray(d.platforms) || !d.platforms.includes('Epic Games Mobile')) {
        d.platforms = ['Android', 'iOS', 'Epic Games Mobile'];
      }
    }

    const plat = isMobileDeal ? 'mobile' : getCanonicalPlatform(d.platform);
    const norm = normalizeTitle(d.title);
    const withoutSubtitle = d.title.replace(/[:\-–—].*$/, '').replace(/\b(dlc|giveaway|pack|edition|bundle)\b.*$/i, '').trim();
    const baseNorm = normalizeTitle(withoutSubtitle);
    const clean = cleanDisplayTitle(d.title).toLowerCase().replace(/[^a-z0-9]/gi, '');
    const dedupeTitle = cleanTitleForDedupe(d.title);
    const steamId = d.steamAppId || (d.url ? extractSteamAppId(d.url) : '');
    const epicSlug = d.url && d.url.includes('epicgames.com') ? extractEpicSlug(d.url) : '';
    const baseEpicSlug = epicSlug ? epicSlug.split('--')[0] : '';
    const canonKey = getCanonicalKey(d.title, d.platform, d.url || d.storeUrl);
    const dStore = getKnownStore(d);

    let existing: Deal | undefined;
    if (d.id && seenIds.has(d.id)) {
      existing = result.find((x) => x.id === d.id);
    } else if (canonKey && canonKey.length > 3 && dStore && seenCanonKeys.has(`${canonKey}_${dStore}`)) {
      existing = seenCanonKeys.get(`${canonKey}_${dStore}`);
    } else if (canonKey && canonKey.length > 3 && seenCanonKeys.has(canonKey)) {
      existing = seenCanonKeys.get(canonKey);
    } else if (norm.length >= 3 && dStore && seenTitles.has(`${norm}_${plat}_${dStore}`)) {
      existing = seenTitles.get(`${norm}_${plat}_${dStore}`);
    } else if (norm.length >= 3 && seenTitles.has(`${norm}_${plat}`)) {
      existing = seenTitles.get(`${norm}_${plat}`);
    } else if (baseNorm.length >= 4 && dStore && seenBaseTitles.has(`${baseNorm}_${plat}_${dStore}`)) {
      existing = seenBaseTitles.get(`${baseNorm}_${plat}_${dStore}`);
    } else if (baseNorm.length >= 4 && seenBaseTitles.has(`${baseNorm}_${plat}`)) {
      existing = seenBaseTitles.get(`${baseNorm}_${plat}`);
    } else if (clean.length >= 3 && dStore && seenCleans.has(`${clean}_${plat}_${dStore}`)) {
      existing = seenCleans.get(`${clean}_${plat}_${dStore}`);
    } else if (clean.length >= 3 && seenCleans.has(`${clean}_${plat}`)) {
      existing = seenCleans.get(`${clean}_${plat}`);
    } else if (dedupeTitle.length >= 4 && dStore && seenCleanDedupes.has(`${dedupeTitle}_${plat}_${dStore}`)) {
      existing = seenCleanDedupes.get(`${dedupeTitle}_${plat}_${dStore}`);
    } else if (dedupeTitle.length >= 4 && seenCleanDedupes.has(`${dedupeTitle}_${plat}`)) {
      existing = seenCleanDedupes.get(`${dedupeTitle}_${plat}`);
    } else if (steamId && seenSteam.has(`${steamId}_${plat}`)) {
      existing = seenSteam.get(`${steamId}_${plat}`);
    } else if (epicSlug && seenEpic.has(`${epicSlug}_${plat}`)) {
      existing = seenEpic.get(`${epicSlug}_${plat}`);
    } else if (baseEpicSlug && seenEpicBase.has(`${baseEpicSlug}_${plat}`)) {
      existing = seenEpicBase.get(`${baseEpicSlug}_${plat}`);
    }

    if (existing && isEpicMobileDeal(existing) !== isMobileDeal) {
      // Epic PC and Epic Mobile MUST remain separate cards!
      existing = undefined;
    }

    if (existing) {
      const existingStore = getKnownStore(existing);
      if (existingStore && dStore && existingStore !== dStore) {
        // Giveaways for the same game from two different clearly known PC stores (e.g. Steam vs Epic) remain two separate cards!
        // But if both deals explicitly share the same platform (e.g. both are Epic Games), they are on the same store.
        const existingPlat = (existing.platform || '').toLowerCase().trim();
        const dPlat = (d.platform || '').toLowerCase().trim();
        const sameExplicitPlat = existingPlat.length > 0 && existingPlat === dPlat;
        if (!sameExplicitPlat) {
          existing = undefined;
        }
      }
    }

    if (existing) {
      // Preserve the more accurate/earlier end date if available
      const existingEndMs = parseDateToMs(existing.endDate || existing.expiresAt);
      const dEndMs = parseDateToMs(d.endDate || d.expiresAt);
      if (!isNaN(dEndMs) && dEndMs > 0) {
        if (isNaN(existingEndMs) || dEndMs < existingEndMs) {
          existing.endDate = d.endDate || undefined;
          existing.expiresAt = d.expiresAt || d.endDate || undefined;
        }
      }

      // Propagate expired status ONLY if the deal does not have a verified future active end date
      const finalEndMs = parseDateToMs(existing.endDate || existing.expiresAt);
      const isStillFuture = !isNaN(finalEndMs) && finalEndMs > Date.now();
      const isOfficialStoreActive = existing.source === 'epic_promotions' || d.source === 'epic_promotions';

      if (!isStillFuture && !isOfficialStoreActive) {
        if (d.isExpired || d.expiryStatus === 'EXPIRED' || isDealExpired(d)) {
          existing.isExpired = true;
          existing.expiryStatus = 'EXPIRED';
        }
      } else {
        existing.isExpired = false;
        existing.expiryStatus = 'ACTIVE';
      }

      const preferredImage = (!existing.image || existing.image.includes('default') || existing.image.includes('placeholder'))
        ? d.image
        : (d.image && !d.image.includes('default') && !d.image.includes('placeholder') ? d.image : existing.image);
      const preferredUrl = (d.url && (d.url.includes('epicgames.com') || d.url.includes('steampowered.com') || d.url.includes('gog.com') || d.url.includes('onstove.com') || d.url.includes('alienwarearena.com')))
        ? d.url
        : (existing.url || d.url);
      const preferredWorth = d.worth || existing.worth;

      const cleanedD = cleanDisplayTitle(d.title);
      const cleanedExisting = cleanDisplayTitle(existing.title);
      if (cleanedD && (!cleanedExisting || cleanedD.length <= cleanedExisting.length || /discount|giveaway|100%\s*off/i.test(existing.title))) {
        existing.title = cleanedD;
      } else if (cleanedExisting) {
        existing.title = cleanedExisting;
      }

      // Preserve Alienware / key drop host identity and metadata over generic Reddit Steam tags
      if ((d.platform?.toLowerCase().includes('alienware') || d.entrySiteLabel?.toLowerCase().includes('alienware') || /\baw-\d+\b/i.test(d.title || '')) && (!existing.platform || existing.platform.toLowerCase().includes('steam'))) {
        existing.platform = 'Alienware Arena';
        existing.entrySiteLabel = 'Alienware Arena';
        existing.isEntryRequired = true;
        existing.claimMethod = 'tasks';
      }
      if ((d.platform?.toLowerCase().includes('indiegala') || d.entrySiteLabel?.toLowerCase().includes('indiegala') || (d.url && d.url.includes('indiegala.com'))) && (!existing.platform || existing.platform.toLowerCase().includes('steam'))) {
        existing.platform = 'IndieGala';
        existing.entrySiteLabel = 'IndieGala';
      }

      existing.image = preferredImage;
      existing.url = preferredUrl;
      existing.worth = preferredWorth;
      existing.originalPrice = existing.originalPrice || d.originalPrice;
      existing.currentPrice = existing.currentPrice || d.currentPrice;
      existing.steamAppId = existing.steamAppId || d.steamAppId;
      existing.steamRatingPercent = existing.steamRatingPercent ?? d.steamRatingPercent;
      existing.metacriticScore = existing.metacriticScore ?? d.metacriticScore;
      existing.claimedUsers = Math.max(existing.claimedUsers || 0, d.claimedUsers || 0);
      existing.remainingKeys = existing.remainingKeys ?? d.remainingKeys;
      existing.requiredArp = existing.requiredArp ?? d.requiredArp;
      existing.requiredTier = existing.requiredTier || d.requiredTier;
      existing.instructions = existing.instructions || d.instructions;
      if (isMobileDeal && isEpicMobileDeal(existing)) {
        existing.androidUrl = existing.androidUrl || d.androidUrl;
        existing.iosUrl = existing.iosUrl || d.iosUrl;
      }
      if (d.id) seenIds.add(d.id);
      continue;
    }

    result.push(d);
    if (d.id) seenIds.add(d.id);
    if (dStore) {
      if (canonKey && canonKey.length > 3) seenCanonKeys.set(`${canonKey}_${dStore}`, d);
      if (norm.length >= 3) seenTitles.set(`${norm}_${plat}_${dStore}`, d);
      if (baseNorm.length >= 4) seenBaseTitles.set(`${baseNorm}_${plat}_${dStore}`, d);
      if (clean.length >= 3) seenCleans.set(`${clean}_${plat}_${dStore}`, d);
      if (dedupeTitle.length >= 4) seenCleanDedupes.set(`${dedupeTitle}_${plat}_${dStore}`, d);
    }
    if (canonKey && canonKey.length > 3 && !seenCanonKeys.has(canonKey)) seenCanonKeys.set(canonKey, d);
    if (norm.length >= 3 && !seenTitles.has(`${norm}_${plat}`)) seenTitles.set(`${norm}_${plat}`, d);
    if (baseNorm.length >= 4 && !seenBaseTitles.has(`${baseNorm}_${plat}`)) seenBaseTitles.set(`${baseNorm}_${plat}`, d);
    if (clean.length >= 3 && !seenCleans.has(`${clean}_${plat}`)) seenCleans.set(`${clean}_${plat}`, d);
    if (dedupeTitle.length >= 4 && !seenCleanDedupes.has(`${dedupeTitle}_${plat}`)) seenCleanDedupes.set(`${dedupeTitle}_${plat}`, d);
    if (steamId) seenSteam.set(`${steamId}_${plat}`, d);
    if (epicSlug) seenEpic.set(`${epicSlug}_${plat}`, d);
    if (baseEpicSlug) seenEpicBase.set(`${baseEpicSlug}_${plat}`, d);
  }

  // Filter out any deals that are expired, purged, flagged dead, junk/task giveaways, or free-to-play
  return result.filter(
    (d) => !isDealExpired(d) && !d.isExpired && d.expiryStatus !== 'EXPIRED' && !isPostRemovedByModerator(d) && !expiredFeedService.isExpired(d) && !isJunkOrTaskGiveaway(d) && !isFreeToPlayOrTrial(d)
  );
}

export interface FeedFilters {
  stores: string[]; // ['all'] or ['steam', 'epic']
  types: string[]; // ['all'] or ['game', 'dlc', 'beta']
  claimMethods: string[]; // ['any'] or ['one_click', 'tasks']
  sortId: 'new' | 'end' | 'val' | 'claims';
  search: string;
}

export interface StoreOption {
  id: string;
  label: string;
}

export interface TypeOption {
  id: string;
  label: string;
}

export interface ClaimMethodOption {
  id: string;
  label: string;
}

export interface PrimeNoticeData {
  deal: Deal;
  postIds: string[];
  gameNames: string[];
  displayNamesText: string;
  endDate?: string | null;
  timeLeft?: string;
}

export const STORE_OPTIONS: StoreOption[] = [
  { id: 'all', label: 'All stores' },
  { id: 'steam', label: 'Steam' },
  { id: 'epic', label: 'Epic' },
  { id: 'gog', label: 'GOG' },
  { id: 'prime', label: 'Prime Gaming' },
  { id: 'itch', label: 'itch.io' },
  { id: 'stove', label: 'Stove' },
  { id: 'alienware', label: 'Alienware Arena' },
  { id: 'indiegala', label: 'IndieGala' },
  { id: 'playstation', label: 'PlayStation' },
  { id: 'xbox', label: 'Xbox' },
  { id: 'mobile', label: 'Mobile' },
];

export const TYPE_OPTIONS: TypeOption[] = [
  { id: 'all', label: 'All' },
  { id: 'game', label: 'Game' },
  { id: 'dlc', label: 'DLC' },
  { id: 'beta', label: 'Beta' },
  { id: '18plus', label: '18+ / Mature' },
];

export const CLAIM_METHOD_OPTIONS: ClaimMethodOption[] = [
  { id: 'any', label: 'Any' },
  { id: 'one_click', label: 'One-click' },
  { id: 'tasks', label: 'Tasks required' },
];

// Helper: Normalize Candidate URL
export function normalizeCandidateUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  let clean = raw.trim()
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');

  const lower = clean.toLowerCase();
  if (
    !lower ||
    lower === 'self' ||
    lower === 'default' ||
    lower === 'nsfw' ||
    lower === 'spoiler' ||
    lower === 'placeholder' ||
    lower === 'null' ||
    lower === 'undefined' ||
    !lower.startsWith('http') ||
    lower.includes('library_hero') ||
    lower.includes('page_bg')
  ) {
    return null;
  }

  if (clean.startsWith('http://')) {
    clean = 'https://' + clean.slice(7);
  }
  return clean;
}

export function isBadArt(u?: string | null): boolean {
  return typeof u === 'string' && (u.includes('library_hero') || u.includes('page_bg'));
}

export interface ImageProbeResult {
  status: 'success' | 'timeout' | 'error';
  width: number;
  height: number;
}

// Helper: Probe image dimensions with Image.getSize and report status
export function probeImageDimensions(
  url: string,
  timeoutMs = 6000
): Promise<ImageProbeResult> {
  return new Promise((resolve) => {
    let resolved = false;
    const timer = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        resolve({ status: 'timeout', width: 0, height: 0 });
      }
    }, timeoutMs);

    Image.getSize(
      url,
      (width, height) => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timer);
          if (width > 1 && height > 1) {
            resolve({ status: 'success', width, height });
          } else {
            resolve({ status: 'error', width: 0, height: 0 });
          }
        }
      },
      () => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timer);
          resolve({ status: 'error', width: 0, height: 0 });
        }
      }
    );
  });
}

// Backward-compatible helper: Get image dimensions with Image.getSize
export async function getImageDimensions(
  url: string,
  timeoutMs = 6000
): Promise<{ width: number; height: number } | null> {
  const res = await probeImageDimensions(url, timeoutMs);
  return res.status === 'success' ? { width: res.width, height: res.height } : null;
}

// Backward-compatible helper: Verify image with Image.getSize
export async function verifyImageDimensions(url: string, timeoutMs = 6000, minWidth = 100): Promise<boolean> {
  const dims = await getImageDimensions(url, timeoutMs);
  return !!dims && dims.width >= minWidth;
}

// Extract Steam app ID from deal URLs, deal fields, or post description
export function extractSteamAppIdFromDealUrls(deal: Deal): string | null {
  if ((deal as any).steamAppId && /^\d+$/.test(String((deal as any).steamAppId))) {
    return String((deal as any).steamAppId);
  }
  const urlsToCheck = [deal.storeUrl, deal.giveawayUrl, deal.steamUrl, deal.url].filter(Boolean) as string[];
  for (const u of urlsToCheck) {
    if (u.includes('steampowered.com') || u.includes('steamcommunity.com') || u.includes('/app/')) {
      const match = u.match(/(?:store\.steampowered\.com\/app|steamcommunity\.com\/app)\/(\d+)/i) ||
        u.match(/\/app\/(\d+)/i);
      if (match && match[1] && /^\d+$/.test(match[1])) {
        return match[1];
      }
    }
  }
  // Check post body or instructions
  const textToCheck = [deal.description, deal.instructions].filter(Boolean) as string[];
  for (const text of textToCheck) {
    const match = text.match(/store\.steampowered\.com\/app\/(\d+)/i);
    if (match && match[1] && /^\d+$/.test(match[1])) {
      return match[1];
    }
  }
  // If GamerPower deal has an extracted storeUrl pointing to Steam
  if (deal.source === 'gamerpower' || deal.id.startsWith('gp_')) {
    if (deal.storeUrl && deal.storeUrl.includes('steampowered.com')) {
      const match = deal.storeUrl.match(/\/app\/(\d+)/i);
      if (match && match[1] && /^\d+$/.test(match[1])) {
        return match[1];
      }
    }
  }
  return null;
}

export interface CandidateItem {
  url: string;
  source: 'steam' | 'epic' | 'gamerpower' | 'reddit' | 'fallback';
}

export function buildCandidatesForDeal(
  deal: Deal,
  epicElements: any[] | null,
  slot: 'wide' | 'poster'
): CandidateItem[] {
  const candidates: CandidateItem[] = [];
  const addedUrls = new Set<string>();

  const isPortraitUrl = (u?: string | null) => {
    if (!u) return false;
    const l = u.toLowerCase();
    return l.includes('library_600x900') || l.includes('tall') || l.includes('600x900') || l.includes('gqv76.png') || l.includes('kcgyv.png');
  };

  const pushCandidate = (url?: string | null, source: 'steam' | 'epic' | 'gamerpower' | 'reddit' = 'gamerpower') => {
    const norm = normalizeCandidateUrl(url);
    if (norm && !addedUrls.has(norm)) {
      if (slot === 'wide' && isPortraitUrl(norm)) {
        return; // strictly exclude portrait URLs for wide slot
      }
      addedUrls.add(norm);
      candidates.push({ url: norm, source });
    }
  };

  if ((deal as any).imageCleared) {
    return candidates;
  }

  if (((deal as any).hasAdminOverride || (deal as any).isCustomAdmin) && (deal.resolvedImage || deal.image)) {
    pushCandidate(deal.resolvedImage || deal.image, deal.source === 'gamerpower' ? 'gamerpower' : 'reddit');
    if (deal.image && deal.image !== deal.resolvedImage) {
      pushCandidate(deal.image, deal.source === 'gamerpower' ? 'gamerpower' : 'reddit');
    }
    return candidates;
  }

  // 1. Detect if this is an Epic Games deal
  const isEpic = (deal.platform || '').toLowerCase().includes('epic') ||
    (deal.storeUrl || '').includes('epicgames.com') ||
    (deal.giveawayUrl || '').includes('epicgames.com') ||
    (deal.url || '').includes('epicgames.com') ||
    (deal.image || '').includes('epicgames.com') ||
    (deal.resolvedImage || '').includes('epicgames.com');

  const pushEpicCandidates = () => {
    if (slot === 'poster' && (deal as any).epicPosterImage) {
      pushCandidate((deal as any).epicPosterImage, 'epic');
    } else if (slot !== 'poster' && (deal as any).epicWideImage) {
      pushCandidate((deal as any).epicWideImage, 'epic');
    }

    if (Array.isArray(epicElements) && epicElements.length > 0) {
      const cleanTarget = cleanDisplayTitle(deal.title).trim().toLowerCase();
      const normTarget = cleanTarget.replace(/\b(?:giveaway|free)\b/gi, '').replace(/\s+/g, ' ').trim();

      const match = epicElements.find((el: any) => {
        if (!el.title) return false;
        const elTitle = cleanDisplayTitle(el.title).trim().toLowerCase();
        if (elTitle === cleanTarget || elTitle === normTarget) return true;
        const elNorm = elTitle.replace(/\b(?:giveaway|free)\b/gi, '').replace(/\s+/g, ' ').trim();
        return elNorm === normTarget || normTarget.includes(elNorm) || elNorm.includes(normTarget);
      });

      if (match && Array.isArray(match.keyImages)) {
        if (slot === 'poster') {
          const tall = match.keyImages.find((k: any) =>
            k.url && (k.type === 'OfferImageTall' || k.type === 'DieselStoreFrontTall' || k.type === 'Thumbnail')
          );
          if (tall?.url) pushCandidate(tall.url, 'epic');
          const wide = match.keyImages.find((k: any) =>
            k.url && (k.type === 'OfferImageWide' || k.type === 'DieselStoreFrontWide' || k.type === 'featuredMedia')
          );
          if (wide?.url) pushCandidate(wide.url, 'epic');
        } else {
          // STRICTLY WIDE: ONLY OfferImageWide, DieselStoreFrontWide, or featuredMedia
          // Never push tall images into wide slot!
          const wide = match.keyImages.find((k: any) =>
            k.url && (k.type === 'OfferImageWide' || k.type === 'DieselStoreFrontWide' || k.type === 'featuredMedia')
          );
          if (wide?.url) pushCandidate(wide.url, 'epic');
        }
      }
    }

    if (deal.resolvedImage && deal.resolvedImage.includes('epicgames.com') && slot === 'wide') {
      pushCandidate(deal.resolvedImage, 'epic');
    }
    if (deal.image && deal.image.includes('epicgames.com')) {
      pushCandidate(deal.image, 'epic');
    }
  };

  const pushSteamCandidates = () => {
    const steamAppId = extractSteamAppIdFromDealUrls(deal);
    if (steamAppId && /^\d+$/.test(steamAppId)) {
      if (slot === 'poster') {
        pushCandidate(`https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${steamAppId}/library_600x900.jpg`, 'steam');
        pushCandidate(`https://cdn.cloudflare.steamstatic.com/steam/apps/${steamAppId}/library_600x900.jpg`, 'steam');
        pushCandidate(`https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${steamAppId}/header.jpg`, 'steam');
        pushCandidate(`https://cdn.cloudflare.steamstatic.com/steam/apps/${steamAppId}/header.jpg`, 'steam');
      } else {
        // ALWAYS choose images with title text (header.jpg, capsule) instead of textless library_hero.jpg
        pushCandidate(`https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${steamAppId}/header.jpg`, 'steam');
        pushCandidate(`https://cdn.cloudflare.steamstatic.com/steam/apps/${steamAppId}/header.jpg`, 'steam');
        pushCandidate(`https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${steamAppId}/capsule_616x353.jpg`, 'steam');
        pushCandidate(`https://cdn.cloudflare.steamstatic.com/steam/apps/${steamAppId}/capsule_616x353.jpg`, 'steam');
      }
    }
  };

  // For Epic Games: Epic official high-res art takes top priority, Steam serves as fallback
  // For Steam/Others: Steam official art with title text takes top priority, Epic serves as fallback
  if (isEpic) {
    pushEpicCandidates();
    pushSteamCandidates();
  } else {
    pushSteamCandidates();
    pushEpicCandidates();
  }

  // 3. GamerPower: use the largest field available (the full "image", not "thumbnail")
  if (deal.image && (deal.image.includes('gamerpower.com') || deal.source === 'gamerpower' || deal.id.startsWith('gp_'))) {
    pushCandidate(deal.image, 'gamerpower');
  } else if (deal.gamerPowerId || deal.id.startsWith('gp_')) {
    const gpId = deal.gamerPowerId || deal.id.replace('gp_', '');
    pushCandidate(`https://www.gamerpower.com/offers-1/${gpId}.jpg`, 'gamerpower');
    pushCandidate(`https://www.gamerpower.com/offers/1b/${gpId}.jpg`, 'gamerpower');
  }

  // 4. Reddit: use the ORIGINAL image (preview.images[0].source.url).
  // For third-party key giveaway hosts (Legion Gaming, Alienware, Gleam, Steelseries),
  // Reddit link preview is almost always the host community's generic logo/banner.
  // Don't push host logos if we already have official Steam/Epic game art candidates!
  const isThirdPartyHost = (deal.url || '').includes('gaming.lenovo.com') ||
    (deal.url || '').includes('alienwarearena.com') ||
    (deal.url || '').includes('steelseries.com') ||
    (deal.url || '').includes('gleam.io') ||
    (deal.url || '').includes('givee.club');

  if (!isThirdPartyHost || candidates.length === 0) {
    if (deal.redditOriginalImage) {
      pushCandidate(deal.redditOriginalImage, 'reddit');
    }
    if ((deal as any).coverImage) {
      pushCandidate((deal as any).coverImage, 'reddit');
    }
    if (deal.image && !addedUrls.has(normalizeCandidateUrl(deal.image) || '')) {
      pushCandidate(deal.image, deal.source === 'gamerpower' ? 'gamerpower' : 'reddit');
    }
  }

  return candidates;
}

export async function resolveCandidateItem(
  candidates: CandidateItem[],
  minWidth: number,
  slot: 'wide' | 'poster' = 'wide'
): Promise<{
  winner: { url: string; source: 'steam' | 'epic' | 'gamerpower' | 'reddit' | 'fallback'; width: number; height: number } | null;
  hadTimeout: boolean;
}> {
  if (!candidates || candidates.length === 0) return { winner: null, hadTimeout: false };

  // Filter valid, non-failed candidates
  const validCandidates: Array<{ c: CandidateItem; norm: string; index: number }> = [];
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const norm = normalizeCandidateUrl(c.url);
    if (norm && !isSessionFailedUrl(norm)) {
      validCandidates.push({ c, norm, index: i });
    }
  }

  if (validCandidates.length === 0) return { winner: null, hadTimeout: false };

  let hadTimeout = false;

  // Probe all candidates concurrently with 6000ms timeout (Follow-up A)
  const probeResults = await Promise.all(
    validCandidates.map(async ({ c, norm, index }) => {
      const res = await probeImageDimensions(norm, 6000);
      if (res.status === 'success') {
        return { url: norm, source: c.source, width: res.width, height: res.height, index };
      }
      if (res.status === 'timeout') {
        hadTimeout = true;
        // Do NOT markSessionFailedUrl on timeout (soft failure, retry on next sync/launch)
        return null;
      }
      // Hard failure (404, bad dimensions, corrupted image)
      markSessionFailedUrl(norm);
      return null;
    })
  );

  const passedCandidates = probeResults.filter((r): r is NonNullable<typeof r> => r !== null);
  if (passedCandidates.length === 0) return { winner: null, hadTimeout };

  // Aspect ratio gating:
  // For wide slot: Strictly reject portrait images (height > width) so text is never cropped!
  let eligibleCandidates = passedCandidates;
  if (slot === 'wide') {
    const wideOnly = passedCandidates.filter((p) => p.width >= p.height);
    if (wideOnly.length > 0) {
      eligibleCandidates = wideOnly;
    } else {
      // No true wide image passed probe; return null to preserve fallback text layout rather than a cropped portrait
      return { winner: null, hadTimeout };
    }
  } else if (slot === 'poster') {
    const posterOnly = passedCandidates.filter((p) => p.height >= p.width);
    if (posterOnly.length > 0) {
      eligibleCandidates = posterOnly;
    }
  }

  // Pick the highest-priority candidate that passed the minWidth check (lowest index in candidates array)
  const qualifying = eligibleCandidates
    .filter((p) => p.width >= minWidth)
    .sort((a, b) => a.index - b.index);

  if (qualifying.length > 0) {
    const winner = qualifying[0];
    return { winner: { url: winner.url, source: winner.source, width: winner.width, height: winner.height }, hadTimeout };
  }

  // If none met minWidth, fall back to the largest width among eligible candidates
  eligibleCandidates.sort((a, b) => b.width - a.width);
  const fallback = eligibleCandidates[0];
  return { winner: { url: fallback.url, source: fallback.source, width: fallback.width, height: fallback.height }, hadTimeout };
}

// Concurrency limiter for background og:image scrape (max 2 at a time, Follow-up B)
let activeScrapesCount = 0;
const scrapeWaitQueue: Array<() => void> = [];

function acquireScrapeSlot(): Promise<() => void> {
  if (activeScrapesCount < 2) {
    activeScrapesCount++;
    return Promise.resolve(() => releaseScrapeSlot());
  }
  return new Promise((resolve) => {
    scrapeWaitQueue.push(() => {
      activeScrapesCount++;
      resolve(() => releaseScrapeSlot());
    });
  });
}

function releaseScrapeSlot() {
  activeScrapesCount--;
  if (scrapeWaitQueue.length > 0) {
    const next = scrapeWaitQueue.shift();
    if (next) next();
  }
}

// 24-hour cache for failed page scrapes (Follow-up B)
const SCRAPE_NONE_FOUND_KEY = '@claimr_scrape_none_found_v2';
const LEGACY_SCRAPE_NONE_FOUND_KEY = '@lootquest_scrape_none_found_v2';
let scrapeNoneFoundCache: Record<string, number> | null = null;

async function loadScrapeNoneFoundCache(): Promise<Record<string, number>> {
  if (scrapeNoneFoundCache) return scrapeNoneFoundCache;
  try {
    let raw = await AsyncStorage.getItem(SCRAPE_NONE_FOUND_KEY);
    if (!raw) {
      raw = await AsyncStorage.getItem(LEGACY_SCRAPE_NONE_FOUND_KEY);
    }
    scrapeNoneFoundCache = raw ? JSON.parse(raw) : {};
  } catch {
    scrapeNoneFoundCache = {};
  }
  return scrapeNoneFoundCache || {};
}

function saveScrapeNoneFoundCache() {
  if (scrapeNoneFoundCache) {
    AsyncStorage.setItem(SCRAPE_NONE_FOUND_KEY, JSON.stringify(scrapeNoneFoundCache)).catch(() => { });
  }
}

export async function scrapeOgImageFallback(deal: Deal): Promise<string | null> {
  const targetUrl = deal.storeUrl || deal.giveawayUrl || deal.url;
  if (!targetUrl || isSessionFailedUrl(targetUrl)) return null;

  const cache = await loadScrapeNoneFoundCache();
  const lastFailed = cache[targetUrl];
  const now = Date.now();
  if (lastFailed && now - lastFailed < 24 * 3600 * 1000) {
    return null; // Cached "none found" for 24 hours
  }

  const release = await acquireScrapeSlot();
  try {
    const scraped = await fetchImageFromUrl(targetUrl, deal.title, 4000);
    if (scraped) {
      const probe = await probeImageDimensions(scraped, 6000);
      if (probe.status === 'success' && probe.width >= 200) {
        return scraped;
      }
    }
    // Record none found for 24h
    cache[targetUrl] = now;
    saveScrapeNoneFoundCache();
    return null;
  } catch {
    cache[targetUrl] = now;
    saveScrapeNoneFoundCache();
    return null;
  } finally {
    release();
  }
}

// Seeded Random / Hash for Top Rated daily shuffle
function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (Math.imul(31, hash) + str.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

function getDailyTopRatedSet(pool: Deal[]): Deal[] {
  if (pool.length <= 10) return pool;

  const currentDay = Math.floor(Date.now() / 86400000);
  const prevDay = currentDay - 1;

  function seededRandom(seed: number) {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  const prevPickedIds = new Set<string>();
  const prevScored = pool.map((deal) => {
    const idHash = hashString(deal.id || deal.title || '');
    return {
      deal,
      score: seededRandom(prevDay * 10007 + (idHash % 100003)),
    };
  });
  prevScored.sort((a, b) => b.score - a.score);
  prevScored.slice(0, 10).forEach((x) => prevPickedIds.add(x.deal.id));

  const canAvoidPrev = pool.length >= 15;
  const currScored = pool.map((deal) => {
    const idHash = hashString(deal.id || deal.title || '');
    const baseR = seededRandom(currentDay * 10007 + (idHash % 100003));
    const wasInPrev = prevPickedIds.has(deal.id);
    const score = canAvoidPrev && wasInPrev ? baseR * 0.15 : baseR;
    return { deal, score };
  });

  currScored.sort((a, b) => b.score - a.score);
  return currScored.slice(0, 10).map((x) => x.deal);
}

// Parse price numeric from worth or originalPrice
function parseNumericPrice(deal: Deal): number {
  if (deal.isEstimated) return 0;
  const raw = deal.worth || deal.originalPrice || '';
  const num = parseFloat(raw.replace(/[^0-9.]/g, ''));
  return isNaN(num) ? 0 : num;
}

// ─────────────────────────────────────────────────────────────────────────────
// CENTRAL DEALS STORE CLASS
// ─────────────────────────────────────────────────────────────────────────────

export { dealsMatchVaultEntry } from '../utils/dealUtils';

class DealsStore {
  private deals: Deal[] = [];
  private primeGames: Deal[] = [];
  private claimedMap: Record<string, boolean> = {};
  private claimedDeals: Deal[] = [];
  private resolvedImages: Record<string, string> = {}; // dealId -> verified wide/banner URL
  private resolvedPosters: Record<string, string> = {}; // dealId -> verified poster URL
  private resolvedSources: Record<string, 'steam' | 'epic' | 'gamerpower' | 'reddit' | 'fallback'> = {};
  private retryMap: Record<string, { nextRetry: number; attempt: number }> = {};
  private alwaysShow18Plus: boolean = false;
  private revealed18PlusIds: Set<string> = new Set();
  private syncState: 'idle' | 'syncing' | 'synced_just_now' = 'idle';
  private initialized: boolean = false;
  private initPromise: Promise<void> | null = null;
  private hasSyncedOnce: boolean = false;
  private enrichedCacheSaveTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners: Set<() => void> = new Set();
  private epicPromotionsCache: any[] | null = null;
  private upgradeRunning: boolean = false;
  private hasUpgradedOnce: boolean = false;
  private syncGeneration: number = 0;
  private isBackgroundWorkRunning: boolean = false;
  private lastSyncTimestamp: number = 0;
  private lastSyncedFromBackend: boolean = false;
  private feedEtag: string | null = null;
  private isOfflineState: boolean = false;
  private currentHeroId: string | null = null;
  private steamDescriptionsCache = new Map<string, string>();
  private inFlightSteamDetails = new Map<string, Promise<any | null>>();
  private firstSeenMap: Record<string, number> = {};
  private firstSeenSaveTimer: ReturnType<typeof setTimeout> | null = null;

  // ─── Active Deals Cache (Performance Item 1) ──────────────────────────────
  // getActiveDeals() rebuilds the full deduplicated list on every call and is
  // invoked by every selector (feed results, filter counts, top-rated, hero,
  // ending-soon, stats). Cache the result and invalidate only when the source
  // `this.deals` array actually changes, so a single store notify reuses one
  // traversal instead of 3-5.
  private cachedActiveDeals: Deal[] | null = null;
  private activeDealsDirty = true;
  private cachedTopRated: { dayKey: string; deals: Deal[] } | null = null;

  private markActiveDealsDirty() {
    this.activeDealsDirty = true;
    this.cachedActiveDeals = null;
    this.storeClassCache.clear();
    this.cachedTopRated = null;
  }

  // ─── Store Classification Cache (Performance Item 2) ─────────────────────
  // matchStoreFilter() recomputes ~12 boolean flags per deal, and is invoked
  // once per store option per deal inside getFilterCounts() (≈30× per deal).
  // Classify each deal once, cache it, and reuse the flags everywhere.
  private storeClassCache = new Map<string, StoreClassification>();

  private classifyStore(deal: Deal): StoreClassification {
    const cached = this.storeClassCache.get(deal.id);
    if (cached) return cached;

    const storeDisplayName = getStoreDisplayName(deal).toLowerCase();
    const knownStore = getKnownStore(deal);
    const dealPlat = (deal.platform || '').toLowerCase();
    const allPlats = Array.isArray(deal.platforms) ? deal.platforms.join(' ').toLowerCase() : dealPlat;
    const entryLabel = (deal.entrySiteLabel || '').toLowerCase();
    const inst = (deal.instructions || '').toLowerCase();
    const desc = (deal.description || '').toLowerCase();
    const title = (deal.title || '').toLowerCase();
    const url = (deal.storeUrl || deal.giveawayUrl || deal.url || '').toLowerCase();
    const combined = `${dealPlat} ${allPlats} ${entryLabel} ${inst} ${desc} ${title} ${url}`;

    const isAlienware =
      knownStore === 'alienware' ||
      storeDisplayName.includes('alienware') ||
      combined.includes('alienware') ||
      combined.includes('arena reward points') ||
      /\b\d+\s*arp\b/i.test(combined) ||
      /\baw-\d+\b/i.test(combined) ||
      url.includes('alienwarearena.com');

    const isIndiegala =
      knownStore === 'indiegala' ||
      storeDisplayName.includes('indiegala') ||
      dealPlat.includes('indiegala') ||
      allPlats.includes('indiegala') ||
      title.includes('indiegala') ||
      url.includes('indiegala.com');

    const isPrime =
      isPrimeDeal(deal) ||
      knownStore === 'prime' ||
      storeDisplayName.includes('prime') ||
      dealPlat.includes('prime') ||
      entryLabel.includes('prime') ||
      title.includes('prime gaming') ||
      title.includes('amazon prime') ||
      url.includes('gaming.amazon') ||
      url.includes('primegaming') ||
      url.includes('luna.amazon');

    const isStove =
      knownStore === 'stove' ||
      storeDisplayName.includes('stove') ||
      dealPlat.includes('stove') ||
      entryLabel.includes('stove') ||
      url.includes('onstove.com');

    const isLenovo =
      knownStore === 'lenovo' ||
      storeDisplayName.includes('lenovo') ||
      dealPlat.includes('lenovo') ||
      entryLabel.includes('lenovo') ||
      url.includes('gaming.lenovo.com') ||
      inst.includes('lenovo');

    const isSteelseries =
      knownStore === 'steelseries' ||
      storeDisplayName.includes('steelseries') ||
      dealPlat.includes('steelseries') ||
      entryLabel.includes('steelseries') ||
      url.includes('steelseries.com');

    const isItch =
      knownStore === 'itch' ||
      storeDisplayName.includes('itch') ||
      dealPlat.includes('itch') ||
      allPlats.includes('itch') ||
      title.includes('[itch') ||
      title.includes('itch.io') ||
      url.includes('itch.io');

    const isVR =
      dealPlat === 'vr' ||
      dealPlat.includes('vr') ||
      allPlats.includes('vr') ||
      title.includes('(rift)') ||
      title.includes('(vr)') ||
      url.includes('oculus.com');

    const isEpic =
      !isAlienware &&
      !isPrime &&
      !isStove &&
      !isLenovo &&
      !isSteelseries &&
      (knownStore === 'epic' ||
        storeDisplayName.includes('epic') ||
        dealPlat.includes('epic') ||
        allPlats.includes('epic') ||
        isEpicMobileDeal(deal) ||
        url.includes('epicgames.com'));

    const isGog =
      !isAlienware &&
      !isIndiegala &&
      !isPrime &&
      !isStove &&
      !isLenovo &&
      !isSteelseries &&
      (knownStore === 'gog' ||
        storeDisplayName.includes('gog') ||
        dealPlat.includes('gog') ||
        allPlats.includes('gog') ||
        url.includes('gog.com'));

    const result: StoreClassification = {
      storeDisplayName,
      knownStore,
      dealPlat,
      allPlats,
      entryLabel,
      inst,
      desc,
      title,
      url,
      combined,
      isAlienware,
      isIndiegala,
      isPrime,
      isStove,
      isLenovo,
      isSteelseries,
      isItch,
      isVR,
      isEpic,
      isGog,
      isMobile: isEpicMobileDeal(deal),
      androidUrl: deal.androidUrl,
      iosUrl: deal.iosUrl,
      type: deal.type,
    };
    this.storeClassCache.set(deal.id, result);
    return result;
  }

  constructor() {
    (globalThis as any).__DEALS_STORE__ = this;
  }

  public subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    this.listeners.forEach((l) => l());
  }

  public getSyncState() {
    return this.syncState;
  }

  public hasCompletedSync(): boolean {
    return this.hasSyncedOnce;
  }

  public getLastSyncTimestamp(): number {
    return this.lastSyncTimestamp;
  }

  public isOffline(): boolean {
    return this.isOfflineState;
  }

  // ─── Throttled Feed Cache Save (Item 9) ──────────────────────────────────
  private feedCacheSaveTimer: any = null;
  private lastFeedCacheSaveTime = 0;
  private hasPendingFeedCacheWrite = false;

  public scheduleThrottledFeedCacheSave(): void {
    this.hasPendingFeedCacheWrite = true;
    const now = Date.now();
    const elapsed = now - this.lastFeedCacheSaveTime;
    if (elapsed >= 5000) {
      this.flushFeedCache();
    } else if (!this.feedCacheSaveTimer) {
      this.feedCacheSaveTimer = setTimeout(() => {
        this.flushFeedCache();
      }, 5000 - elapsed);
    }
  }

  public async trimStorageCache(): Promise<void> {
    try {
      // 1. Trim in-memory resolved image and poster maps to keep only recent entries
      const imageKeys = Object.keys(this.resolvedImages);
      if (imageKeys.length > 50) {
        const keepKeys = imageKeys.slice(-30);
        const trimmedImages: Record<string, string> = {};
        const trimmedPosters: Record<string, string> = {};
        const trimmedSources: Record<string, any> = {};
        for (const k of keepKeys) {
          if (this.resolvedImages[k]) trimmedImages[k] = this.resolvedImages[k];
          if (this.resolvedPosters[k]) trimmedPosters[k] = this.resolvedPosters[k];
          if (this.resolvedSources[k]) trimmedSources[k] = this.resolvedSources[k];
        }
        this.resolvedImages = trimmedImages;
        this.resolvedPosters = trimmedPosters;
        this.resolvedSources = trimmedSources;
      }

      // 2. Remove stale deal caches and screenshots from AsyncStorage
      const allKeys = await AsyncStorage.getAllKeys();
      const nonCriticalPrefixes = [
        'fgf_deal_cache_',
        'claimr_screenshots_',
        'lootquest_screenshots_',
        '@claimr_steam_desc_',
        '@claimr_trailer_',
        '@lootquest_trailer_',
        'fgf_custom_filters_',
      ];
      const keysToRemove = allKeys.filter((k) =>
        nonCriticalPrefixes.some((p) => k.startsWith(p))
      );
      if (keysToRemove.length > 0) {
        await AsyncStorage.multiRemove(keysToRemove.slice(0, 50));
      }
    } catch (e) {
      console.warn('[DealsStore] Error during storage trim:', e);
    }
  }

  public async safeSaveFeedCache(): Promise<void> {
    try {
      await Promise.all([
        AsyncStorage.setItem(STORAGE_KEYS.FEED_CACHE, JSON.stringify(this.deals)),
        AsyncStorage.setItem(STORAGE_KEYS.PRIME_GAMES_CACHE, JSON.stringify(this.primeGames)),
      ]);
    } catch (err: any) {
      console.warn('[DealsStore] Feed cache save failed (storage may be full). Trimming cache...', err);
      try {
        await this.trimStorageCache();
        // Retry once
        await Promise.all([
          AsyncStorage.setItem(STORAGE_KEYS.FEED_CACHE, JSON.stringify(this.deals)),
          AsyncStorage.setItem(STORAGE_KEYS.PRIME_GAMES_CACHE, JSON.stringify(this.primeGames)),
        ]);
      } catch (retryErr) {
        console.warn('[DealsStore] Feed cache save retry failed. Carrying on without saving to storage.', retryErr);
        // Do not crash, do not lose feed: this.deals is safely kept in memory
      }
    }
  }

  public flushFeedCache(): void {
    if (this.feedCacheSaveTimer) {
      clearTimeout(this.feedCacheSaveTimer);
      this.feedCacheSaveTimer = null;
    }
    this.hasPendingFeedCacheWrite = false;
    this.lastFeedCacheSaveTime = Date.now();
    this.safeSaveFeedCache().catch(() => { });
  }

  private scheduleFirstSeenSave(): void {
    if (this.firstSeenSaveTimer) return;
    this.firstSeenSaveTimer = setTimeout(() => {
      this.firstSeenSaveTimer = null;
      this.flushFirstSeenMap();
    }, 2000);
  }

  private flushFirstSeenMap(): void {
    const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
    const now = Date.now();
    const activeIds = new Set(this.deals.map((d) => d.id));
    const pruned: Record<string, number> = {};
    for (const [id, timestamp] of Object.entries(this.firstSeenMap)) {
      if (activeIds.has(id) || (now - timestamp < THIRTY_DAYS_MS)) {
        pruned[id] = timestamp;
      }
    }
    this.firstSeenMap = pruned;
    AsyncStorage.setItem('claimr_first_seen_v1', JSON.stringify(pruned)).catch(() => { });
  }

  private scheduleEnrichedCacheSave() {
    this.scheduleThrottledFeedCacheSave();
  }

  // ─── Storage Cleanup (Item 10) ───────────────────────────────────────────
  public async runStorageCleanup(): Promise<void> {
    try {
      const allKeys = await AsyncStorage.getAllKeys();
      const now = Date.now();
      const ONE_DAY_MS = 24 * 3600 * 1000;
      const SEVEN_DAYS_MS = 7 * 24 * 3600 * 1000;

      // Whitelist of critical keys that must NEVER be deleted
      const PROTECTED_PREFIXES = [
        'fgf_claimed_',
        'claimr_vault_',
        'lootquest_vault_',
        'app_settings',
        'claimr_install_id',
        'lootquest_install_id',
        'claimr_resolved_images_v3',
        'lootquest_resolved_images_v3',
        'claimr_resolved_posters_v3',
        'lootquest_resolved_posters_v3',
        'claimr_resolved_sources_v3',
        'lootquest_resolved_sources_v3',
        'claimr_image_retry_map_v3',
        'lootquest_image_retry_map_v3',
        'fgf_custom_filters_',
        'fgf_merged_feed_cache_v3',
      ];

      const isProtected = (k: string) => PROTECTED_PREFIXES.some((p) => k.startsWith(p));

      const dealCacheKeys = allKeys.filter((k) => k.startsWith('fgf_deal_cache_') && !isProtected(k));
      const screenshotKeys = allKeys.filter(
        (k) => (k.startsWith('claimr_screenshots_') || k.startsWith('lootquest_screenshots_')) && !isProtected(k)
      );

      const keysToDelete: string[] = [];

      // Check deal caches in batches of 15
      const BATCH_SIZE = 15;
      for (let i = 0; i < dealCacheKeys.length; i += BATCH_SIZE) {
        const batch = dealCacheKeys.slice(i, i + BATCH_SIZE);
        const pairs = await AsyncStorage.multiGet(batch);
        for (const [key, val] of pairs) {
          if (val) {
            try {
              const parsed = JSON.parse(val);
              if (parsed.timestamp && now - parsed.timestamp > ONE_DAY_MS) {
                keysToDelete.push(key);
              }
            } catch {
              keysToDelete.push(key);
            }
          }
        }
        await new Promise((r) => setTimeout(r, 40));
      }

      // Check screenshot caches in batches of 15
      for (let i = 0; i < screenshotKeys.length; i += BATCH_SIZE) {
        const batch = screenshotKeys.slice(i, i + BATCH_SIZE);
        const pairs = await AsyncStorage.multiGet(batch);
        for (const [key, val] of pairs) {
          if (val) {
            try {
              const parsed = JSON.parse(val);
              if (parsed.timestamp && now - parsed.timestamp > SEVEN_DAYS_MS) {
                keysToDelete.push(key);
              }
            } catch {
              keysToDelete.push(key);
            }
          }
        }
        await new Promise((r) => setTimeout(r, 40));
      }

      // Check lootquest_resolved_images_v2: delete only if v3 exists and has keys
      if (allKeys.includes('lootquest_resolved_images_v2') && allKeys.includes('lootquest_resolved_images_v3')) {
        keysToDelete.push('lootquest_resolved_images_v2');
      }

      // Delete any leftover RAWG caches
      const rawgKeys = allKeys.filter((k) => k.toLowerCase().includes('rawg') && !isProtected(k));
      if (rawgKeys.length > 0) {
        keysToDelete.push(...rawgKeys);
      }

      // Delete in batches of 20 with yields
      for (let i = 0; i < keysToDelete.length; i += 20) {
        const delBatch = keysToDelete.slice(i, i + 20);
        await AsyncStorage.multiRemove(delBatch);
        await new Promise((r) => setTimeout(r, 40));
      }
    } catch (e) {
      console.warn('[DealsStore] Storage cleanup warning:', e);
    }
  }

  public getAlwaysShow18Plus() {
    return this.alwaysShow18Plus;
  }

  public is18PlusRevealed(dealId: string) {
    return this.alwaysShow18Plus || this.revealed18PlusIds.has(dealId);
  }

  public async setAlwaysShow18Plus(value: boolean) {
    this.alwaysShow18Plus = value;
    await AsyncStorage.setItem(STORAGE_KEYS.ALWAYS_SHOW_18PLUS, JSON.stringify(value));
    if (Platform.OS === 'web') {
      syncWebPushPreferences({ alwaysShow18Plus: value }).catch(() => {});
    }
    this.notify();
  }

  public reveal18PlusDeal(dealId: string) {
    this.revealed18PlusIds.add(dealId);
    this.notify();
  }

  // Helper: Get Epic promotions catalog via shared service (single cache and in-flight fetch)
  public async getEpicPromotionsElements(): Promise<any[]> {
    return getEpicPromotionsCatalog();
  }

  // ─── Initialization ────────────────────────────────────────────────────────
  public init(): Promise<void> {
    if (this.initialized) return Promise.resolve();
    if (this.initPromise) return this.initPromise;
    this.initPromise = this._doInit();
    return this.initPromise;
  }

  private async _doInit(): Promise<void> {
    if (this.initialized) return;

    // Load persisted settings & caches concurrently
    try {
      // Clear legacy cache from older versions to prevent resurrecting old caches
      AsyncStorage.removeItem('fgf_merged_feed_cache').catch(() => { });
      AsyncStorage.removeItem('fgf_merged_feed_cache_v4').catch(() => { });
      AsyncStorage.removeItem('fgf_merged_feed_cache_v5').catch(() => { });

      let [
        directFeedCacheRaw,
        savedDeals,
        savedClaimed,
        savedImages,
        savedPosters,
        savedSources,
        savedRetries,
        saved18Plus,
        savedFirstSeen,
        savedBackendMode,
        savedPrimeRaw,
      ] = await Promise.all([
        AsyncStorage.getItem(STORAGE_KEYS.FEED_CACHE),
        getStoredMergedDeals(),
        getClaimedPosts(),
        AsyncStorage.getItem(STORAGE_KEYS.RESOLVED_IMAGES),
        AsyncStorage.getItem(STORAGE_KEYS.RESOLVED_POSTERS),
        AsyncStorage.getItem(STORAGE_KEYS.RESOLVED_SOURCES),
        AsyncStorage.getItem(STORAGE_KEYS.IMAGE_RETRY_MAP),
        AsyncStorage.getItem(STORAGE_KEYS.ALWAYS_SHOW_18PLUS),
        AsyncStorage.getItem('claimr_first_seen_v1'),
        AsyncStorage.getItem('claimr_unified_backend_mode_v1'),
        AsyncStorage.getItem(STORAGE_KEYS.PRIME_GAMES_CACHE),
      ]);
      this.lastSyncedFromBackend = savedBackendMode === 'true';

      if (savedPrimeRaw) {
        try {
          const parsedPrime = JSON.parse(savedPrimeRaw);
          if (Array.isArray(parsedPrime)) {
            this.primeGames = parsedPrime.filter((d: Deal) => d && d.id && d.title && !isDealExpired(d));
          }
        } catch { }
      }

      if (directFeedCacheRaw) {
        try {
          const directParsed = JSON.parse(directFeedCacheRaw);
          if (Array.isArray(directParsed) && directParsed.length > 0) {
            savedDeals = directParsed;
          }
        } catch { }
      }

      if (!savedFirstSeen) {
        savedFirstSeen = await AsyncStorage.getItem('lootquest_first_seen_v1').catch(() => null);
      }

      if (savedFirstSeen) {
        try {
          this.firstSeenMap = JSON.parse(savedFirstSeen);
        } catch { }
      }

      if (savedImages) {
        try {
          this.resolvedImages = JSON.parse(savedImages);
          // Purge any stale generic host logos, textless library_hero images, or portrait images so wide slot gets true landscape artwork
          let purged = false;
          const isStaleOrPortraitWide = (u: string) =>
            u.includes('gaming.lenovo.com') ||
            u.includes('alienwarearena.com') ||
            u.includes('steelseries.com') ||
            u.includes('gleam.io') ||
            u.includes('redditstatic.com') ||
            u.includes('thumbs.redditmedia.com') ||
            u.includes('library_hero') ||
            u.includes('page_bg') ||
            u.includes('library_600x900') ||
            u.includes('OfferImageTall') ||
            u.includes('DieselStoreFrontTall') ||
            u.includes('tall') ||
            u.includes('600x900') ||
            u.includes('gqv76.png') ||
            u.includes('kcgyv.png');

          for (const [id, imgUrl] of Object.entries(this.resolvedImages)) {
            if (typeof imgUrl === 'string' && isStaleOrPortraitWide(imgUrl)) {
              delete this.resolvedImages[id];
              delete this.resolvedPosters[id];
              delete this.resolvedSources[id];
              purged = true;
            }
          }
          if (purged) {
            AsyncStorage.setItem(STORAGE_KEYS.RESOLVED_IMAGES, JSON.stringify(this.resolvedImages)).catch(() => { });
            AsyncStorage.setItem(STORAGE_KEYS.RESOLVED_POSTERS, JSON.stringify(this.resolvedPosters)).catch(() => { });
            AsyncStorage.setItem(STORAGE_KEYS.RESOLVED_SOURCES, JSON.stringify(this.resolvedSources)).catch(() => { });
          }
        } catch { }
      } else {
        try {
          const oldV3 = await AsyncStorage.getItem('lootquest_resolved_images_v3');
          if (oldV3) {
            this.resolvedImages = JSON.parse(oldV3);
          } else {
            const oldV2 = await AsyncStorage.getItem('lootquest_resolved_images_v2');
            if (oldV2) this.resolvedImages = JSON.parse(oldV2);
          }
        } catch { }
      }

      if (savedPosters) {
        try {
          this.resolvedPosters = JSON.parse(savedPosters);
          let posterPurged = false;
          for (const [id, posterUrl] of Object.entries(this.resolvedPosters)) {
            if (
              typeof posterUrl === 'string' &&
              (posterUrl.includes('gaming.lenovo.com') ||
                posterUrl.includes('alienwarearena.com') ||
                posterUrl.includes('steelseries.com') ||
                posterUrl.includes('gleam.io') ||
                posterUrl.includes('redditstatic.com') ||
                posterUrl.includes('thumbs.redditmedia.com') ||
                posterUrl.includes('library_hero') ||
                posterUrl.includes('page_bg'))
            ) {
              delete this.resolvedPosters[id];
              posterPurged = true;
            }
          }
          if (posterPurged) {
            AsyncStorage.setItem(STORAGE_KEYS.RESOLVED_POSTERS, JSON.stringify(this.resolvedPosters)).catch(() => { });
          }
        } catch { }
      } else {
        try {
          const oldPosters = await AsyncStorage.getItem('lootquest_resolved_posters_v3');
          if (oldPosters) this.resolvedPosters = JSON.parse(oldPosters);
        } catch { }
      }

      if (savedSources) {
        try {
          this.resolvedSources = JSON.parse(savedSources);
        } catch { }
      } else {
        try {
          const oldSources = await AsyncStorage.getItem('lootquest_resolved_sources_v3');
          if (oldSources) this.resolvedSources = JSON.parse(oldSources);
        } catch { }
      }

      if (savedRetries) {
        try {
          this.retryMap = JSON.parse(savedRetries);
        } catch { }
      }

      if (saved18Plus) {
        try {
          this.alwaysShow18Plus = JSON.parse(saved18Plus);
        } catch { }
      }

      // Build claimed map with deduplication using dealsMatchVaultEntry so PC & Mobile variants both survive
      const dedupedClaimed: Deal[] = [];

      for (const rawP of (savedClaimed || [])) {
        if (!rawP) continue;
        const p: any = rawP;
        const basic = postToBasicDeal(p);
        const b: Deal = {
          ...basic,
          ...p, // preserve existing deal fields like worth, originalPrice, currentPrice, platform, platforms, etc.
          platform: p.platform || basic.platform,
          platforms: Array.isArray(p.platforms) && p.platforms.length > 0 ? p.platforms : basic.platforms,
          type: p.type || basic.type,
          worth: p.worth || basic.worth,
          originalPrice: p.originalPrice || basic.originalPrice,
          currentPrice: p.currentPrice || basic.currentPrice,
        };
        const isBadArt = (u?: string) => typeof u === 'string' && (u.includes('library_hero') || u.includes('page_bg'));
        const isPortraitUrl = (u?: string) => typeof u === 'string' && (u.includes('library_600x900') || u.includes('tall') || u.includes('600x900') || u.includes('gqv76.png') || u.includes('kcgyv.png'));
        if (p.resolvedImage && !isBadArt(p.resolvedImage) && !isPortraitUrl(p.resolvedImage)) b.resolvedImage = p.resolvedImage;
        if (!b.resolvedImage && this.resolvedImages[b.id] && !isBadArt(this.resolvedImages[b.id]) && !isPortraitUrl(this.resolvedImages[b.id])) {
          b.resolvedImage = this.resolvedImages[b.id];
        }
        if (p.resolvedPoster && !isBadArt(p.resolvedPoster)) b.resolvedPoster = p.resolvedPoster;
        if (!b.resolvedPoster && this.resolvedPosters[b.id] && !isBadArt(this.resolvedPosters[b.id])) {
          b.resolvedPoster = this.resolvedPosters[b.id];
        }
        if (this.resolvedSources[b.id]) {
          b.resolvedSource = this.resolvedSources[b.id];
        }
        if (typeof p.steamRatingPercent === 'number') b.steamRatingPercent = p.steamRatingPercent;
        if (typeof p.steamReviewCount === 'number') b.steamReviewCount = p.steamReviewCount;

        const alreadyClaimed = dedupedClaimed.some((existing) => dealsMatchVaultEntry(b, existing));
        if (alreadyClaimed) {
          continue;
        }

        const effectiveGiveawayUrl = b.giveawayUrl || (b.url && !b.url.includes('reddit.com') ? b.url : undefined);
        b.claimMethod = determineClaimMethod(
          b.instructions || '',
          b.title || '',
          b.platform || '',
          effectiveGiveawayUrl || b.url,
          b.id,
          b.source
        );
        dedupedClaimed.push(b);
      }

      this.claimedDeals = dedupedClaimed;

      this.claimedMap = {};
      for (const d of this.claimedDeals) {
        if (d.id) this.claimedMap[d.id] = true;
      }

      if (savedDeals && savedDeals.length > 0) {
        const mapped = savedDeals.map((d) => this.applyClassifications(d));
        const filteredHydrated = this.lastSyncedFromBackend
          ? mapped.filter((d) => !this.isBackendDealClockExpired(d))
          : deduplicateDealsList(
              mapped.filter((d) => !isDealExpired(d) && !isPostRemovedByModerator(d) && !expiredFeedService.isExpired(d) && !isJunkOrTaskGiveaway(d) && hasActualArtwork(d) && !isLowQualityItchDeal(d))
            );
        this.deals = filteredHydrated.sort((a, b) => {
          const aTime = a.publishedAt ?? a.createdAt ?? a.firstSeenAt ?? 0;
          const bTime = b.publishedAt ?? b.createdAt ?? b.firstSeenAt ?? 0;
          if (bTime !== aTime) return bTime - aTime;
          return (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' });
        });
      }
      this.markActiveDealsDirty();

      this.syncVaultClaimedMap();
      this.notify();

      // On app open: delay heavy background recheck by 1.8s so initial UI paint & tab animations run at full 60fps
      // Skip legacy client Reddit purge when unified backend /api/feed is active so App matches Admin Live Feed 1:1
      setTimeout(() => {
        if (!this.lastSyncedFromBackend) {
          this.recheckCachedRedditDeals();
        }
      }, 1800);
    } catch (e) {
      console.warn('[DealsStore] Initialization hydration warning:', e);
    }

    // Subscribe to continuous expired flair feed updates to purge ended games immediately
    expiredFeedService.subscribe(() => {
      this.purgeExpiredDeals();
    });

    // Start continuous fetching of expired flairs in client-fallback mode only
    expiredFeedService.startContinuousPolling(5 * 60 * 1000, () =>
      this.lastSyncedFromBackend ? Date.now() : this.lastSyncTimestamp
    );

    // Start continuous Steam price & discount freshness polling in client-fallback mode only
    steamPriceService.startPeriodicPriceRecheck(
      () => (this.lastSyncedFromBackend ? [] : this.deals),
      () => this.purgeExpiredDeals()
    );

    // Subscribe to key drop enrichment updates (live keys, ARP, tier)
    keyDropEnrichmentService.subscribe(() => {
      let hasChanges = false;
      this.deals = this.deals.map((deal) => {
        const enriched = keyDropEnrichmentService.enrichSynchronously(deal);
        if (
          enriched.remainingKeys !== deal.remainingKeys ||
          enriched.requiredArp !== deal.requiredArp ||
          enriched.requiredTier !== deal.requiredTier ||
          enriched.platform !== deal.platform
        ) {
          hasChanges = true;
          return enriched;
        }
        return deal;
      });
      if (hasChanges) {
        this.markActiveDealsDirty();
        this.notify();
      }
    });

    // Subscribe to deal enrichment service updates
    dealEnrichmentService.subscribeBatch((batch) => {
      if (!batch || batch.length === 0) return;
      const batchMap = new Map(batch.map((d) => [d.id, d]));
      let hasChanges = false;
      this.deals = this.deals.map((p) => {
        const updated = batchMap.get(p.id);
        if (!updated) return p;
        hasChanges = true;
        const isMobile = isEpicMobileDeal(p);
        const merged = {
          ...p,
          ...updated,
          // Preserve immutable publication and discovery timestamps
          publishedAt: p.publishedAt || updated.publishedAt,
          createdAt: p.createdAt || updated.createdAt,
          firstSeenAt: p.firstSeenAt || updated.firstSeenAt,
          // Preserve admin-curated or backend-resolved artwork and Steam overrides
          image: (p as any).imageCleared ? '' : (((p as any).hasAdminOverride || (this.lastSyncedFromBackend && p.image && !isBadArt(p.image))) ? p.image : (updated.image || p.image)),
          resolvedImage: (p as any).imageCleared ? undefined : (((p as any).hasAdminOverride || (this.lastSyncedFromBackend && p.resolvedImage && !isBadArt(p.resolvedImage))) ? p.resolvedImage : (p.resolvedImage || updated.resolvedImage)),
          steamAppId: (p as any).steamLinkCleared ? undefined : (p.steamAppId || updated.steamAppId),
          steamUrl: (p as any).steamLinkCleared ? undefined : (p.steamUrl || updated.steamUrl),
          // Preserve classification, type, and claimed state so filter counts & categories never jump
          type: p.type,
          platform: p.platform,
          claimMethod: p.claimMethod,
          is18Plus: p.is18Plus,
          isNsfw: p.isNsfw,
          claimedUsers: p.claimedUsers ?? updated.claimedUsers,
          worth: p.worth ?? updated.worth,
          endDate: p.endDate !== undefined ? p.endDate : updated.endDate,
          isExpired: this.lastSyncedFromBackend ? p.isExpired : (p.isExpired !== undefined ? p.isExpired : updated.isExpired),
          expiryStatus: this.lastSyncedFromBackend ? (p.expiryStatus || 'ACTIVE') : (p.expiryStatus !== undefined ? p.expiryStatus : updated.expiryStatus),
          androidUrl: isMobile ? (updated.androidUrl || p.androidUrl) : undefined,
          iosUrl: isMobile ? (updated.iosUrl || p.iosUrl) : undefined,
        };
        return this.applyClassifications(merged);
      });
      if (hasChanges) {
        this.markActiveDealsDirty();
        this.notify();
        this.scheduleEnrichedCacheSave();
      }
    });

    // Start background sync & vault image backfill
    this.resolveVaultImages();
    this.sync(false);

    // Re-resolve existing deals and Vault items once in the background
    this.reResolveExistingDealsAndVaultOnce();

    // Storage cleanup once per launch in background (Item 10)
    setTimeout(() => {
      this.runStorageCleanup();
    }, 4000);

    // Flush feed cache when app goes to background (Item 9)
    AppState.addEventListener('change', (nextState) => {
      if (nextState === 'background' || nextState === 'inactive') {
        if (this.hasPendingFeedCacheWrite) {
          this.flushFeedCache();
        }
      }
    });

    this.initialized = true;
  }

  private isBackendDealClockExpired(d?: Deal | null): boolean {
    if (!d) return true;
    if (d.isExpired === true || d.expiryStatus === 'EXPIRED') return true;
    const rawEnd = d.expiresAt || d.endDate;
    if (!rawEnd) return false;
    const u = String(rawEnd).toUpperCase().trim();
    if (!u || u === 'N/A' || u.includes('PERMANENT') || u.includes('NO EXP')) return false;
    const ms = parseDateToMs(rawEnd);
    return !isNaN(ms) && ms > 0 && ms <= Date.now();
  }

  public isDealExpiredForView(d?: Deal | null): boolean {
    if (this.lastSyncedFromBackend) {
      return this.isBackendDealClockExpired(d);
    }
    return isDealExpired(d);
  }

  /**
   * Purges newly expired deals from live feed and saves updated cache.
   */
  public purgeExpiredDeals(): boolean {
    const beforeCount = this.deals.length;
    this.deals = this.lastSyncedFromBackend
      ? this.deals.filter((d) => !this.isBackendDealClockExpired(d))
      : this.deals.filter((d) => !isDealExpired(d) && !isPostRemovedByModerator(d) && !expiredFeedService.isExpired(d) && !isJunkOrTaskGiveaway(d) && !isFreeToPlayOrTrial(d));
    const purged = beforeCount - this.deals.length;
    if (purged > 0) {
      console.log(`[DealsStore] Purged ${purged} newly expired or removed deal(s) from live feed.`);
      this.markActiveDealsDirty();
      this.safeSaveFeedCache().catch(() => { });
      this.notify();
      return true;
    }
    return false;
  }

  /**
   * Re-checks price and discount status of Steam deals currently in the feed.
   * Runs in non-blocking batches every 10-15 minutes.
   */
  public async recheckSteamPrices(force = false): Promise<{ checkedCount: number; expiredCount: number }> {
    const res = await steamPriceService.recheckSteamDealsFreshness(this.deals, force);
    if (res.expiredCount > 0) {
      this.purgeExpiredDeals();
    }
    return res;
  }

  /**
   * Re-checks cached Reddit deals by post ID against Reddit / Arctic Shift on app launch.
   * Purges any removed or deleted posts from memory and storage caches, while keeping user's vault intact.
   */
  public async recheckCachedRedditDeals(): Promise<void> {
    if (this.lastSyncedFromBackend) return;
    try {
      const redditDeals = this.deals.filter((d) => d.source === 'reddit' || Boolean(d.redditUrl));
      if (redditDeals.length === 0) return;

      const ids = redditDeals.map((d) => d.id);
      const statusMap = await checkRedditPostsStatus(ids);

      const beforeCount = this.deals.length;

      // Verify active third-party key giveaway hosts concurrently in small pools of 4
      const thirdPartyDeals = this.deals.filter((d) => {
        const u = (d.url || d.giveawayUrl || '').toLowerCase();
        return (
          u.includes('alienwarearena.com') ||
          u.includes('gaming.lenovo.com') ||
          u.includes('gleam.io') ||
          u.includes('givee.club') ||
          u.includes('steelseries.com') ||
          u.includes('keyhub.com')
        );
      });
      for (let i = 0; i < thirdPartyDeals.length; i += 4) {
        const pool = thirdPartyDeals.slice(i, i + 4);
        await Promise.all(
          pool.map(async (tpd) => {
            const url = tpd.url || tpd.giveawayUrl;
            if (!url) return;
            const isExp = await expiredFeedService.checkGiveawayHostExpiry(url);
            if (isExp) {
              await expiredFeedService.recordExpired(tpd.id, tpd.title, url);
            }
          })
        );
      }

      this.deals = this.deals.filter((d) => {
        if (d.source === 'reddit' || Boolean(d.redditUrl)) {
          const status = statusMap.get(d.id);
          if (status === 'removed' || isPostRemovedByModerator(d) || expiredFeedService.isExpired(d)) {
            console.log(`[DealsStore] App-open recheck purged removed post: ${d.id} (${d.title})`);
            return false;
          }
        }
        if (expiredFeedService.isExpired(d) || isDealExpired(d) || isJunkOrTaskGiveaway(d) || isFreeToPlayOrTrial(d)) {
          return false;
        }
        return true;
      });

      if (this.deals.length < beforeCount) {
        this.markActiveDealsDirty();
        this.safeSaveFeedCache().catch(() => { });
        this.notify();
      }
    } catch (e) {
      console.warn('[DealsStore] App-open Reddit recheck error:', e);
    }
  }

  public updateDeal(id: string, patch: Partial<Deal>, notify = true): void {
    let changed = false;
    const patchItem = (d: Deal): Deal => {
      if (d.id !== id) return d;
      changed = true;
      return {
        ...d,
        ...patch,
        publishedAt: d.publishedAt || patch.publishedAt,
        createdAt: d.createdAt || patch.createdAt,
        firstSeenAt: d.firstSeenAt || patch.firstSeenAt,
      };
    };
    this.deals = this.deals.map(patchItem);
    this.primeGames = this.primeGames.map(patchItem);
    if (changed) {
      this.markActiveDealsDirty();
      if (notify) {
        this.notify();
      }
    }
  }

  // ─── Classification Helper ──────────────────────────────────────────────────
  private applyClassifications(deal: Deal): Deal {
    // 18+ / NSFW detection
    const isReddit18 = deal.isNsfw === true;
    const isSteamAdult = (deal as any).isAdult === true; // set by SteamGamesEnricher from required_age >= 18
    const titleLower = (deal.title || '').toLowerCase();
    const descLower = (deal.description || '').toLowerCase();
    const textHasMature =
      titleLower.includes('nsfw') ||
      titleLower.includes('18+') ||
      titleLower.includes('[18+]') ||
      descLower.includes('nsfw') ||
      descLower.includes('18+') ||
      // Explicit sexual keywords in the title itself are a reliable 18+ signal
      /\b(sex|porn|hentai|eroge|adult.?only|xxx)\b/i.test(deal.title || '');
    const is18Plus = isReddit18 || isSteamAdult || textHasMature;

    // Attach resolvedImage, resolvedPoster, resolvedSource if present in memory map
    const isPortraitUrl = (u?: string | null) =>
      typeof u === 'string' && (u.includes('library_600x900') || u.includes('tall') || u.includes('600x900') || u.includes('gqv76.png') || u.includes('kcgyv.png'));
    const hasAdminArtOverride = Boolean((deal as any).hasAdminOverride || (deal as any).isCustomAdmin);
    const isImgCleared = Boolean((deal as any).imageCleared);
    if (isImgCleared) {
      delete this.resolvedImages[deal.id];
      delete this.resolvedPosters[deal.id];
      delete this.resolvedSources[deal.id];
    }
    const backendWide = deal.resolvedImage || deal.image;
    const rawWinnerImage = isImgCleared
      ? undefined
      : (hasAdminArtOverride || (this.lastSyncedFromBackend && backendWide && !isBadArt(backendWide) && !isPortraitUrl(backendWide))
        ? (backendWide || this.resolvedImages[deal.id])
        : (deal.resolvedImage || this.resolvedImages[deal.id] || deal.image));
    const rawWinnerPoster = isImgCleared ? undefined : (deal.resolvedPoster || this.resolvedPosters[deal.id]);
    const winnerImage = !isBadArt(rawWinnerImage) && !isPortraitUrl(rawWinnerImage) ? rawWinnerImage : undefined;
    const winnerPoster = !isBadArt(rawWinnerPoster) ? rawWinnerPoster : undefined;
    const winnerSource = isImgCleared ? undefined : (deal.resolvedSource || this.resolvedSources[deal.id]);
    if (!isImgCleared && winnerImage && (hasAdminArtOverride || (this.lastSyncedFromBackend && deal.resolvedImage === winnerImage)) && this.resolvedImages[deal.id] !== winnerImage) {
      this.resolvedImages[deal.id] = winnerImage;
    }

    if (!this.firstSeenMap[deal.id]) {
      this.firstSeenMap[deal.id] = deal.firstSeenAt || deal.publishedAt || deal.createdAt || (Date.now() - 86400000);
      this.scheduleFirstSeenSave();
    }
    const firstSeenAt = deal.firstSeenAt || this.firstSeenMap[deal.id];
    const publishedAt = deal.publishedAt || deal.createdAt || Date.now();

    const effectiveGiveawayUrl =
      deal.giveawayUrl ||
      deal.storeUrl ||
      deal.iosUrl ||
      deal.androidUrl ||
      (deal.url && !deal.url.includes('reddit.com') ? deal.url : undefined);
    const stepText = Array.isArray(deal.claimSteps) ? deal.claimSteps.join(' ') : '';
    const updatedClaimMethod = deal.claimMethod === 'tasks'
      ? 'tasks'
      : determineClaimMethod(
          `${deal.instructions || ''} ${deal.description || ''} ${stepText}`,
          deal.title || '',
          deal.platform || '',
          effectiveGiveawayUrl || deal.url,
          deal.id,
          deal.source
        );

    const dealWithKeyMeta = keyDropEnrichmentService.enrichSynchronously(deal);
    const keyMeta = extractKeyGiveawayMetadata(deal);
    const correctedPlatform = getCleanPlatform(
      dealWithKeyMeta.platform,
      dealWithKeyMeta.title,
      dealWithKeyMeta.instructions,
      effectiveGiveawayUrl || dealWithKeyMeta.url
    );

    const isAlienware =
      correctedPlatform.toLowerCase().includes('alienware') ||
      (deal.entrySiteLabel || '').toLowerCase().includes('alienware') ||
      /\baw-\d+\b/i.test(deal.title || '') ||
      (deal.instructions || '').toLowerCase().includes('alienware') ||
      (deal.description || '').toLowerCase().includes('alienware');

    const finalPlatform = isAlienware ? 'Alienware Arena' : correctedPlatform;
    const finalEntrySiteLabel = isAlienware ? 'Alienware Arena' : (deal.entrySiteLabel || undefined);
    const finalClaimMethod = (isAlienware || deal.isEntryRequired || updatedClaimMethod === 'tasks') ? 'tasks' : updatedClaimMethod;
    const finalIsEntryRequired = (isAlienware || finalClaimMethod === 'tasks') ? true : (deal.isEntryRequired ?? false);

    return {
      ...dealWithKeyMeta,
      platform: finalPlatform,
      entrySiteLabel: finalEntrySiteLabel,
      isEntryRequired: finalIsEntryRequired,
      claimMethod: finalClaimMethod,
      remainingKeys: dealWithKeyMeta.remainingKeys ?? keyMeta.remainingKeys,
      requiredArp: dealWithKeyMeta.requiredArp ?? keyMeta.requiredArp,
      requiredTier: dealWithKeyMeta.requiredTier || keyMeta.requiredTier,
      firstSeenAt,
      publishedAt,
      is18Plus,
      isNsfw: is18Plus,
      resolvedImage: winnerImage,
      resolvedPoster: winnerPoster,
      resolvedSource: winnerSource,
    };
  }

  // ─── Thumbnail Resolution Pipeline (Items 5, 7, 8) ──────────────────────────
  private async resolveImagesForDeals(dealsList: Deal[], generation?: number): Promise<Deal[]> {
    const now = Date.now();
    let cacheUpdated = false;
    const epicElements = await this.getEpicPromotionsElements();

    const processSingleDeal = async (deal: Deal) => {
      if (generation !== undefined && this.syncGeneration !== generation) return;

      const isImgCleared = Boolean((deal as any).imageCleared);
      const hasAdminArtOverride = Boolean((deal as any).hasAdminOverride || (deal as any).isCustomAdmin);
      if (isImgCleared) {
        delete this.resolvedImages[deal.id];
        delete this.resolvedPosters[deal.id];
        delete this.resolvedSources[deal.id];
        deal.resolvedImage = undefined;
        deal.resolvedPoster = undefined;
        deal.image = '';
        cacheUpdated = true;
        return;
      }

      if (hasAdminArtOverride && (deal.resolvedImage || deal.image)) {
        const adminArt = (deal.resolvedImage || deal.image) as string;
        deal.resolvedImage = adminArt;
        this.resolvedImages[deal.id] = adminArt;
        if (!deal.resolvedPoster && this.resolvedPosters[deal.id] !== adminArt) {
          deal.resolvedPoster = adminArt;
          this.resolvedPosters[deal.id] = adminArt;
        }
        deal.resolvedSource = 'fallback';
        this.resolvedSources[deal.id] = 'fallback';
        cacheUpdated = true;
        return;
      }

      const backendWideArt = deal.resolvedImage || deal.image;
      if (this.lastSyncedFromBackend && backendWideArt && !isBadArt(backendWideArt) && !/library_600x900|600x900|tall|portrait/i.test(backendWideArt)) {
        deal.resolvedImage = backendWideArt;
        if (this.resolvedImages[deal.id] !== backendWideArt) {
          this.resolvedImages[deal.id] = backendWideArt;
          cacheUpdated = true;
        }
        deal.resolvedSource = deal.resolvedSource || (deal.source === 'gamerpower' ? 'gamerpower' : 'fallback');
        this.resolvedSources[deal.id] = deal.resolvedSource;
        return;
      }

      // Direct Steam app ID from URL or title search for non-Epic games
      if (!deal.steamAppId && !(deal as any).steamLinkCleared && !hasAdminArtOverride) {
        const directAppId = extractSteamAppIdFromDealUrls(deal);
        if (directAppId) {
          deal.steamAppId = directAppId;
          deal.steamUrl = `https://store.steampowered.com/app/${directAppId}/`;
        } else {
          const isEpicDeal =
            (deal.platform || '').toLowerCase().includes('epic') ||
            (deal.url || '').toLowerCase().includes('epicgames.com') ||
            (deal.storeUrl || '').toLowerCase().includes('epicgames.com');
          if (!isEpicDeal) {
            const foundId = await searchSteamAppId(deal.title);
            if (foundId && /^\d+$/.test(foundId)) {
              deal.steamAppId = foundId;
              deal.steamUrl = `https://store.steampowered.com/app/${foundId}/`;
            }
          }
        }
      }

      // Check retry map: if backoff active, keep existing resolved image
      const retryInfo = this.retryMap[deal.id];
      if (retryInfo && now < retryInfo.nextRetry) {
        if (this.resolvedImages[deal.id] && !isBadArt(this.resolvedImages[deal.id])) deal.resolvedImage = this.resolvedImages[deal.id];
        if (this.resolvedPosters[deal.id] && !isBadArt(this.resolvedPosters[deal.id])) deal.resolvedPoster = this.resolvedPosters[deal.id];
        deal.resolvedSource = this.resolvedSources[deal.id] || 'fallback';
        return;
      }

      // Skip deals that already have a verified resolved image (Item 8)
      const currentImg = deal.resolvedImage || this.resolvedImages[deal.id] || '';
      const isStaleHostLogo =
        typeof currentImg === 'string' &&
        (currentImg.includes('gaming.lenovo.com') ||
          currentImg.includes('alienwarearena.com') ||
          currentImg.includes('steelseries.com') ||
          currentImg.includes('gleam.io') ||
          currentImg.includes('redditstatic.com') ||
          currentImg.includes('thumbs.redditmedia.com') ||
          currentImg.includes('library_hero') ||
          currentImg.includes('page_bg') ||
          currentImg.includes('library_600x900') ||
          currentImg.includes('tall') ||
          currentImg.includes('gqv76.png') ||
          currentImg.includes('kcgyv.png'));

      if (isStaleHostLogo) {
        delete this.resolvedImages[deal.id];
        delete this.resolvedPosters[deal.id];
        delete this.resolvedSources[deal.id];
        deal.resolvedImage = undefined;
        deal.resolvedPoster = undefined;
      } else if (deal.resolvedImage && this.resolvedImages[deal.id] && this.resolvedSources[deal.id]) {
        deal.resolvedPoster = deal.resolvedPoster || this.resolvedPosters[deal.id];
        deal.resolvedSource = this.resolvedSources[deal.id];
        return;
      }

      // Build candidates per slot type (Item 7: uses keyImages from promotions catalog)
      const wideCandidates = buildCandidatesForDeal(deal, epicElements, 'wide');
      const posterCandidates = buildCandidatesForDeal(deal, epicElements, 'poster');

      // Probe candidates concurrently with 6000ms timeout (Follow-up A)
      const [wideRes, posterRes] = await Promise.all([
        resolveCandidateItem(wideCandidates, 300, 'wide'),
        resolveCandidateItem(posterCandidates, 200, 'poster'),
      ]);

      let wideWinner = wideRes.winner;
      let posterWinner = posterRes.winner;
      let winnerSource: 'steam' | 'epic' | 'gamerpower' | 'reddit' | 'fallback' =
        wideWinner?.source || posterWinner?.source || 'fallback';

      // Follow-up B: If every candidate failed, run background og:image scrape (max 2 at a time, 4000ms timeout)
      if (!wideWinner && !posterWinner) {
        const scraped = await scrapeOgImageFallback(deal);
        if (scraped) {
          wideWinner = { url: scraped, source: 'fallback', width: 300, height: 180 };
          posterWinner = { url: scraped, source: 'fallback', width: 300, height: 180 };
          winnerSource = 'fallback';
        }
      }

      if (wideWinner || posterWinner) {
        if (wideWinner) {
          deal.resolvedImage = wideWinner.url;
          this.resolvedImages[deal.id] = wideWinner.url;
        }
        if (posterWinner) {
          deal.resolvedPoster = posterWinner.url;
          this.resolvedPosters[deal.id] = posterWinner.url;
        }
        deal.resolvedSource = winnerSource;
        this.resolvedSources[deal.id] = winnerSource;
        delete this.retryMap[deal.id];
        cacheUpdated = true;

        if (Platform.OS !== 'web') {
          if (wideWinner?.url) ExpoImage.prefetch(wideWinner.url).catch(() => { });
          if (posterWinner?.url && posterWinner.url !== wideWinner?.url) ExpoImage.prefetch(posterWinner.url).catch(() => { });
        }
      } else {
        const hadTimeout = wideRes.hadTimeout || posterRes.hadTimeout;
        if (hadTimeout) {
          // Soft failure due to timeout: DO NOT apply 1-hour backoff!
          // Leave retryMap unblocked so next launch/sync retries
          deal.resolvedImage = undefined;
          deal.resolvedPoster = undefined;
          deal.resolvedSource = 'fallback';
          this.resolvedSources[deal.id] = 'fallback';
        } else {
          // Hard failure (404, invalid image, tiny placeholder): apply backoff
          const attempt = (retryInfo?.attempt || 0) + 1;
          const delayMs = attempt === 1 ? 3600 * 1000 : attempt === 2 ? 6 * 3600 * 1000 : 24 * 3600 * 1000;
          this.retryMap[deal.id] = { nextRetry: now + delayMs, attempt };
          deal.resolvedImage = undefined;
          deal.resolvedPoster = undefined;
          deal.resolvedSource = 'fallback';
          this.resolvedSources[deal.id] = 'fallback';
        }
      }
    };

    // Process deals in pools of 4 (Item 8)
    const POOL_SIZE = 4;
    for (let i = 0; i < dealsList.length; i += POOL_SIZE) {
      if (generation !== undefined && this.syncGeneration !== generation) {
        return dealsList;
      }
      const pool = dealsList.slice(i, i + POOL_SIZE);
      await Promise.all(pool.map((deal) => processSingleDeal(deal)));
    }

    if (cacheUpdated) {
      AsyncStorage.setItem(STORAGE_KEYS.RESOLVED_IMAGES, JSON.stringify(this.resolvedImages)).catch(() => { });
      AsyncStorage.setItem(STORAGE_KEYS.RESOLVED_POSTERS, JSON.stringify(this.resolvedPosters)).catch(() => { });
      AsyncStorage.setItem(STORAGE_KEYS.RESOLVED_SOURCES, JSON.stringify(this.resolvedSources)).catch(() => { });
      AsyncStorage.setItem(STORAGE_KEYS.IMAGE_RETRY_MAP, JSON.stringify(this.retryMap)).catch(() => { });
    }

    return dealsList;
  }

  private async fetchBackendUnifiedFeed(forceRefresh = false): Promise<{
    deals: Deal[];
    primeGames?: Deal[];
    notModified?: boolean;
  } | null> {
    if (!BACKEND_URL) return null;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (!forceRefresh && this.feedEtag && this.deals.length > 0) {
        headers['If-None-Match'] = this.feedEtag;
      }
      const url = forceRefresh ? `${BACKEND_URL}/api/feed?refresh=1&t=${Date.now()}` : `${BACKEND_URL}/api/feed`;
      const res = await fetch(url, {
        headers,
        signal: controller.signal,
        ...(forceRefresh ? { cache: 'no-store' as RequestCache } : {}),
      });
      clearTimeout(timer);

      if (res.status === 304) {
        return { deals: this.deals, primeGames: this.primeGames, notModified: true };
      }
      if (!res.ok) return null;

      const nextEtag = res.headers.get('etag');
      if (nextEtag) this.feedEtag = nextEtag;

      const json = await res.json();
      if (!json || !Array.isArray(json.deals)) return null;
      if (Array.isArray(json.upcoming)) {
        hydrateUpcomingFreeGamesCache(json.upcoming);
      }
      return {
        deals: json.deals,
        primeGames: Array.isArray(json.primeGames) ? json.primeGames : [],
      };
    } catch {
      return null;
    }
  }

  // ─── Sync Pipeline (Item 1) ────────────────────────────────────────────────
  public async sync(forceRefresh = false) {
    if (this.syncState === 'syncing') return;
      const rawAgeOk = Date.now() - this.lastSyncTimestamp < (this.lastSyncedFromBackend ? 2 * 60 * 1000 : 30 * 1000);
      if (
        !forceRefresh &&
        this.hasSyncedOnce &&
        this.lastSyncTimestamp > 0 &&
        rawAgeOk
      ) {
        return;
      }
    this.syncState = 'syncing';
    this.notify();

    const currentGeneration = ++this.syncGeneration;
    expiredFeedService.resetWebKeyCheckAttempts();

    try {
      const passesClientSafety = (d: Deal): boolean => {
        const isBypassCustom = Boolean((d as any).isCustomAdmin && (d as any).bypassFilters);
        if (isDealExpired(d) || d.isExpired || d.expiryStatus === 'EXPIRED') return false;
        if (isBypassCustom) return Boolean(d.title && (d.url || d.giveawayUrl));
        return (
          !isPostRemovedByModerator(d) &&
          !expiredFeedService.isExpired(d) &&
          !isJunkOrTaskGiveaway(d) &&
          !isFreeToPlayOrTrial(d) &&
          hasActualArtwork(d) &&
          !isLowQualityItchDeal(d) &&
          !isStaleUndatedGamerPowerDlcOrLoot(d)
        );
      };

      // 1. Prefer unified backend /api/feed when configured; fall back cleanly to client-side sources
      let usedUnifiedBackend = false;
      let rawDeals: Deal[] = [];
      let rawPrimeDeals: Deal[] = [];
      const backendFeed = await this.fetchBackendUnifiedFeed(forceRefresh);

      if (this.syncGeneration !== currentGeneration) return;

      if (backendFeed) {
        usedUnifiedBackend = true;
        this.lastSyncedFromBackend = true;
        AsyncStorage.setItem('claimr_unified_backend_mode_v1', 'true').catch(() => { });
        rawDeals = (backendFeed.deals || []).filter((d) => !this.isBackendDealClockExpired(d));
        rawPrimeDeals = (backendFeed.primeGames || []).filter((d) => !this.isBackendDealClockExpired(d));
        expiredFeedService.unrecordExpiredBatch(rawDeals.map((d) => d.id).filter(Boolean));
      } else {
        this.lastSyncedFromBackend = false;
        AsyncStorage.setItem('claimr_unified_backend_mode_v1', 'false').catch(() => { });
        const [, result] = await Promise.all([
          expiredFeedService.getExpiredPostIds(forceRefresh).catch(() => { }),
          fetchMergedGameFeed('new', 100, undefined, forceRefresh),
        ]);
        if (this.syncGeneration !== currentGeneration) return;
        rawDeals = (result.deals || []).filter(passesClientSafety);
      }

      let survivingMissingDeals: Deal[] = [];
      if (!usedUnifiedBackend) {
        // Identify older Reddit deals in this.deals that are truly missing from the fresh fetch (never duplicate a game already in fresh deals)
        const freshDealIds = new Set(rawDeals.map((d) => d.id));
        const freshCanonKeys = new Set<string>();
        for (const d of rawDeals) {
          const canon = getCanonicalKey(d.title, d.platform, d.url || d.storeUrl);
          if (canon) freshCanonKeys.add(canon);
          const dedupe = cleanTitleForDedupe(d.title);
          const plat = isEpicMobileDeal(d) ? 'mobile' : getCanonicalPlatform(d.platform);
          if (dedupe) freshCanonKeys.add(`${dedupe}_${plat}`);
          const store = getKnownStore(d);
          if (dedupe && store) freshCanonKeys.add(`${dedupe}_${plat}_${store}`);
        }

        const missingRedditDeals = this.deals.filter((d) => {
          if (d.source !== 'reddit' && !d.redditUrl && !d.isFromNotification) return false;
          if (freshDealIds.has(d.id)) return false;
          const canon = getCanonicalKey(d.title, d.platform, d.url || d.storeUrl);
          if (canon && freshCanonKeys.has(canon)) return false;
          const dedupe = cleanTitleForDedupe(d.title);
          const plat = isEpicMobileDeal(d) ? 'mobile' : getCanonicalPlatform(d.platform);
          if (dedupe && freshCanonKeys.has(`${dedupe}_${plat}`)) return false;
          const store = getKnownStore(d);
          if (dedupe && store && freshCanonKeys.has(`${dedupe}_${plat}_${store}`)) return false;
          return true;
        });

        // Re-check missing Reddit posts individually by ID against Reddit / Arctic Shift
        if (missingRedditDeals.length > 0) {
          const missingIds = missingRedditDeals.map((d) => d.id);
          const statusMap = await checkRedditPostsStatus(missingIds);

          survivingMissingDeals = missingRedditDeals.filter((d) => {
            const status = statusMap.get(d.id);
            const isEpic = (d.platform || '').toLowerCase().includes('epic') || (d.url || '').toLowerCase().includes('epicgames.com');
            // Epic promotions rotate on Thursdays; if dropped from fresh fetch, it has ended
            if (isEpic) {
              console.log(`[DealsStore] Purging missing Epic deal not in fresh feed: ${d.id} (${d.title})`);
              return false;
            }
            // If explicitly marked removed or deleted, or flagged by moderator/expired or junk/task giveaway, purge!
            if (
              status === 'removed' ||
              isPostRemovedByModerator(d) ||
              expiredFeedService.isExpired(d) ||
              isDealExpired(d) ||
              d.isExpired ||
              d.expiryStatus === 'EXPIRED' ||
              isJunkOrTaskGiveaway(d) ||
              isFreeToPlayOrTrial(d)
            ) {
              console.log(`[DealsStore] Purging removed/deleted/expired Reddit post: ${d.id} (${d.title})`);
              return false;
            }

            // Automated Self-Sustaining Purge:
            // A fresh Reddit fetch queries the newest 30-50 posts. Since r/FreeGameFindings averages only 5-10 posts/day,
            // any post submitted in the last 3 days would be present in the fresh feed if it were still alive.
            // If a post is missing from the fresh feed and not explicitly confirmed active, it was deleted or removed by moderators!
            const ageDays = (Date.now() - (d.publishedAt || d.createdAt || 0)) / (1000 * 60 * 60 * 24);
            if (status !== 'active') {
              if (ageDays < 3) {
                console.log(`[DealsStore] Auto-purging recent Reddit post missing from live feed (removed by mod/user): ${d.id} (${d.title})`);
                expiredFeedService.recordExpired(d.id, d.title, d.url || d.giveawayUrl);
                return false;
              }
              const hasFutureExpiry = Boolean(d.expiresAt && Date.parse(d.expiresAt) > Date.now());
              if (!hasFutureExpiry) {
                console.log(`[DealsStore] Auto-purging stale unconfirmed Reddit deal: ${d.id} (${d.title})`);
                return false;
              }
            }
            // Still active on Reddit, retain it
            return true;
          });
        }
      }

      // Trust backend /api/feed directly when unified backend succeeded (no silent client-side purging)
      const allDeals = usedUnifiedBackend
        ? rawDeals
        : [...rawDeals, ...survivingMissingDeals].filter(
            (d) => Boolean((d as any).isCustomAdmin && (d as any).bypassFilters) || !isJunkOrTaskGiveaway(d)
          );

      // 2. Normalize, dedupe, classify (type, claimMethod, 18+ flag)
      let classified = allDeals.map((d) => this.applyClassifications(d));

      // 3. Build map of existing deals to preserve enriched ratings & metadata across reloads
      const existingDealMap = new Map<string, Deal>();
      for (const d of this.deals) {
        if (d && d.id && !isPostRemovedByModerator(d)) existingDealMap.set(d.id, d);
      }
      for (const pd of this.primeGames) {
        if (pd && pd.id && !existingDealMap.has(pd.id)) existingDealMap.set(pd.id, pd);
      }
      for (const cd of this.claimedDeals) {
        if (cd && cd.id && !existingDealMap.has(cd.id)) existingDealMap.set(cd.id, cd);
      }

      const mergeWithExisting = (d: Deal): Deal | null => {
        const prev = existingDealMap.get(d.id) || dealEnrichmentService.getEnrichedDeal(d.id);
        if (!prev) return d;
        // Ensure a removed post never survives in client-fallback mode; unified backend already removed any dead posts
        if (!usedUnifiedBackend && (isPostRemovedByModerator(prev) || isPostRemovedByModerator(d))) {
          return null;
        }
        const steamChanged = Boolean(
          (prev.steamAppId && d.steamAppId && String(prev.steamAppId) !== String(d.steamAppId)) ||
          (d as any).steamLinkCleared
        );
        return {
          ...prev,
          ...d, // fresh feed parameters (timeLeft, claims, etc.)
          // Trust backend timestamps in unified mode so Admin order matches App 1:1; preserve discovery timestamps in client-fallback mode
          publishedAt: usedUnifiedBackend ? (d.publishedAt || prev.publishedAt) : (prev.publishedAt || d.publishedAt),
          createdAt: usedUnifiedBackend ? (d.createdAt || prev.createdAt) : (prev.createdAt || d.createdAt),
          firstSeenAt: prev.firstSeenAt || d.firstSeenAt,
          steamRatingPercent: d.steamRatingPercent ?? (steamChanged ? undefined : prev.steamRatingPercent),
          steamReviewCount: d.steamReviewCount ?? (steamChanged ? undefined : prev.steamReviewCount),
          steamDbRating: d.steamDbRating ?? (steamChanged ? undefined : prev.steamDbRating),
          reviewScore: cleanReviewScoreLabel(
            d.reviewScore ?? (steamChanged ? undefined : prev.reviewScore),
            d.steamRatingPercent ?? (steamChanged ? undefined : prev.steamRatingPercent)
          ),
          developer: d.developer ?? prev.developer,
          publisher: d.publisher ?? prev.publisher,
          releaseDate: (d.releaseDate && d.releaseDate !== 'N/A') ? d.releaseDate : prev.releaseDate,
          genres: (d.genres && d.genres.length > 0) ? d.genres : prev.genres,
          achievements: d.achievements ?? prev.achievements,
          tradingCards: d.tradingCards ?? prev.tradingCards,
          aboutGame: d.aboutGame || prev.aboutGame,
          fullDescription: d.fullDescription || prev.fullDescription,
          instructions: d.instructions || prev.instructions,
          quickTake: d.quickTake || prev.quickTake,
          claimSteps: (d.claimSteps && d.claimSteps.length > 0) ? d.claimSteps : prev.claimSteps,
          screenshots: (d.screenshots && d.screenshots.length > 0) ? d.screenshots : (steamChanged ? undefined : prev.screenshots),
          bannerImage: d.bannerImage || prev.bannerImage,
          image: (d as any).imageCleared ? '' : (d.image || prev.image),
          steamAppId: (d as any).steamLinkCleared ? undefined : (d.steamAppId || prev.steamAppId),
          steamUrl: (d as any).steamLinkCleared ? undefined : (d.steamUrl || prev.steamUrl),
          resolvedPoster: (d as any).imageCleared ? undefined : ((d as any).hasAdminOverride && (d.resolvedImage || d.image) ? (d.resolvedPoster || d.resolvedImage || d.image) : (d.resolvedPoster || prev.resolvedPoster)),
          resolvedImage: (d as any).imageCleared ? undefined : ((d as any).hasAdminOverride ? (d.resolvedImage || d.image) : (d.resolvedImage || prev.resolvedImage)),
          resolvedSource: (d as any).imageCleared ? undefined : (d.resolvedSource || prev.resolvedSource),
          currentPrice: d.currentPrice || prev.currentPrice,
          originalPrice: d.originalPrice || prev.originalPrice,
          worth: d.worth || prev.worth,
          claimedUsers: d.claimedUsers ?? prev.claimedUsers,
          isFreeToPlay: usedUnifiedBackend ? Boolean(d.isFreeToPlay) : (d.isFreeToPlay ?? prev.isFreeToPlay),
          playtimeHours: d.playtimeHours ?? prev.playtimeHours,
          metacriticScore: d.metacriticScore ?? (steamChanged ? undefined : prev.metacriticScore),
          trailerUrl: d.trailerUrl || (steamChanged ? undefined : prev.trailerUrl),
          trailerThumbnail: d.trailerThumbnail || (steamChanged ? undefined : prev.trailerThumbnail),
          remainingKeys: d.remainingKeys ?? prev.remainingKeys,
          requiredArp: d.requiredArp ?? prev.requiredArp,
          requiredTier: d.requiredTier ?? prev.requiredTier,
          androidUrl: isEpicMobileDeal(d) ? (d.androidUrl || prev.androidUrl) : undefined,
          iosUrl: isEpicMobileDeal(d) ? (d.iosUrl || prev.iosUrl) : undefined,
        };
      };

      // Merge enriched metadata from existing deals into classified deals before resolution
      const preservedDeals = classified.map(mergeWithExisting).filter(Boolean) as Deal[];
      if (usedUnifiedBackend) {
        this.primeGames = rawPrimeDeals
          .map((d) => this.applyClassifications(d))
          .map(mergeWithExisting)
          .filter(Boolean) as Deal[];
      } else {
        this.primeGames = preservedDeals.filter((d) => isPrimeDeal(d));
      }

      // Trust unified backend /api/feed ordering & dedup directly; only dedupe locally on client-fallback syncs
      const finalSyncList = usedUnifiedBackend ? preservedDeals : deduplicateDealsList(preservedDeals);
      this.deals = finalSyncList.sort((a, b) => {
        if (Boolean((a as any).isCustomAdmin) !== Boolean((b as any).isCustomAdmin)) {
          return (a as any).isCustomAdmin ? -1 : 1;
        }
        const aTime = a.publishedAt ?? a.createdAt ?? a.firstSeenAt ?? 0;
        const bTime = b.publishedAt ?? b.createdAt ?? b.firstSeenAt ?? 0;
        if (bTime !== aTime) return bTime - aTime;
        return (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' });
      });
      this.syncVaultClaimedMap();
      this.markActiveDealsDirty();
      this.hasSyncedOnce = true;
      this.lastSyncTimestamp = Date.now();
      this.isOfflineState = false;

      // Pin current hero deal to keep hero ordering rock-solid stable during background work
      this.currentHeroId = this.computeHero()?.id || null;

      // Publish fresh deals and mark sync as synced_just_now right away!
      this.syncState = 'synced_just_now';
      this.notify();
      setTimeout(() => {
        if (this.syncState === 'synced_just_now') {
          this.syncState = 'idle';
          this.notify();
        }
      }, 2200);

      // Save initial merged feed cache immediately after publish
      this.safeSaveFeedCache().catch(() => { });

      // Staggered background enrichment of key drop remaining keys & ARP requirements
      keyDropEnrichmentService.enrichDealsBatch(this.deals);

      // Launch background image resolution and deal enrichment (generation-guarded)
      this.runBackgroundSyncWork(currentGeneration, [...this.deals]);
    } catch (e) {
      console.warn('[DealsStore] Sync error:', e);
      this.syncState = 'idle';
      this.isOfflineState = true;
      this.notify();
    }
  }

  private async runBackgroundSyncWork(generation: number, dealsToProcess: Deal[]): Promise<void> {
    // If background work is already running, wait for it to cleanly abort due to generation change
    while (this.isBackgroundWorkRunning) {
      if (this.syncGeneration !== generation) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    if (this.syncGeneration !== generation) return;

    this.isBackgroundWorkRunning = true;
    try {
      // 1. Resolve images for deals in background
      const resolvedDeals = await this.resolveImagesForDeals(dealsToProcess, generation);
      if (this.syncGeneration !== generation) return;

      // Update deals in store with newly resolved images through the same notify path
      const resolvedMap = new Map(resolvedDeals.map((d) => [d.id, d]));
      let hasImageChanges = false;
      this.deals = this.deals.map((deal) => {
        const resolved = resolvedMap.get(deal.id);
        if (!resolved) return deal;
        if (
          deal.resolvedImage !== resolved.resolvedImage ||
          deal.resolvedPoster !== resolved.resolvedPoster ||
          deal.resolvedSource !== resolved.resolvedSource
        ) {
          hasImageChanges = true;
          return {
            ...deal,
            resolvedImage: resolved.resolvedImage,
            resolvedPoster: resolved.resolvedPoster,
            resolvedSource: resolved.resolvedSource,
            bannerImage: resolved.bannerImage || deal.bannerImage,
            steamAppId: resolved.steamAppId || deal.steamAppId,
            steamUrl: resolved.steamUrl || deal.steamUrl,
          };
        }
        return deal;
      });

      if (hasImageChanges) {
        this.markActiveDealsDirty();
        this.notify();
      }

      if (this.syncGeneration !== generation) return;

      // 2. Deal enrichment in background (Steam appreviews/appdetails, Epic).
      // Enriched deals merge into this.deals via the subscribeBatch listener
      dealEnrichmentService.enrichDeals(this.deals, undefined, () => {
        if (this.syncGeneration === generation) {
          this.currentHeroId = this.computeHero()?.id || null;
          this.notify();
        }
      });

      if (!this.lastSyncedFromBackend) {
        // 3. Expired-flair & third-party host verification per sync (client-fallback mode only)
        const thirdPartyDeals = this.deals.filter((d) => {
          const u = (d.url || d.giveawayUrl || '').toLowerCase();
          return (
            u.includes('alienwarearena.com') ||
            u.includes('gaming.lenovo.com') ||
            u.includes('gleam.io') ||
            u.includes('givee.club') ||
            u.includes('steelseries.com') ||
            u.includes('keyhub.com')
          );
        });
        for (let i = 0; i < thirdPartyDeals.length; i += 4) {
          if (this.syncGeneration !== generation) break;
          const pool = thirdPartyDeals.slice(i, i + 4);
          await Promise.all(
            pool.map(async (tpd) => {
              if (this.syncGeneration !== generation) return;
              const url = tpd.url || tpd.giveawayUrl;
              if (!url) return;
              const isExp = await expiredFeedService.checkGiveawayHostExpiry(url);
              if (isExp) {
                await expiredFeedService.recordExpired(tpd.id, tpd.title, url);
              }
            })
          );
        }

        const hasExpired = this.deals.some((d) => isDealExpired(d) || isPostRemovedByModerator(d) || expiredFeedService.isExpired(d) || isJunkOrTaskGiveaway(d));
        if (hasExpired) {
          this.deals = this.deals.filter((d) => !isDealExpired(d) && !isPostRemovedByModerator(d) && !expiredFeedService.isExpired(d) && !isJunkOrTaskGiveaway(d));
          this.markActiveDealsDirty();
          this.notify();
        }

        // 3b. Steam price & discount freshness re-check (client-fallback mode only)
        if (this.syncGeneration === generation) {
          const steamPriceResult = await steamPriceService.recheckSteamDealsFreshness(this.deals);
          if (steamPriceResult.expiredCount > 0) {
            this.purgeExpiredDeals();
          }
        }
      }

      if (this.syncGeneration !== generation) return;

      // 4. Vault images & cleanup
      this.resolveVaultImages();
      this.cleanupEndedDealImages();
    } finally {
      this.isBackgroundWorkRunning = false;
    }
  }

  // ─── Vault Images Backfill & Resolution ────────────────────────────────────
  private vaultCheckedIds = new Set<string>();

  public async resolveVaultImages() {
    let modified = false;
    const epicElements = await this.getEpicPromotionsElements();
    const activeById = new Map(this.deals.map((ad) => [ad.id, ad]));
    const pendingResolutions: Deal[] = [];

    for (const d of this.claimedDeals) {
      if (this.vaultCheckedIds.has(d.id)) continue;
      this.vaultCheckedIds.add(d.id);

      if (d.resolvedImage && this.resolvedImages[d.id] && this.resolvedSources[d.id]) {
        d.resolvedPoster = d.resolvedPoster || this.resolvedPosters[d.id];
        d.resolvedSource = this.resolvedSources[d.id];
        continue;
      }

      if (this.resolvedImages[d.id]) {
        d.resolvedImage = this.resolvedImages[d.id];
        d.resolvedPoster = this.resolvedPosters[d.id];
        d.resolvedSource = this.resolvedSources[d.id] || 'fallback';
        continue;
      }

      const activeMatch = activeById.get(d.id);
      if (activeMatch?.resolvedImage) {
        d.resolvedImage = activeMatch.resolvedImage;
        this.resolvedImages[d.id] = activeMatch.resolvedImage;
        if (activeMatch.resolvedPoster) {
          d.resolvedPoster = activeMatch.resolvedPoster;
          this.resolvedPosters[d.id] = activeMatch.resolvedPoster;
        }
        if (activeMatch.resolvedSource) {
          d.resolvedSource = activeMatch.resolvedSource;
          this.resolvedSources[d.id] = activeMatch.resolvedSource;
        }
        modified = true;
        continue;
      }

      pendingResolutions.push(d);
    }

    const POOL_SIZE = 3;
    for (let i = 0; i < pendingResolutions.length; i += POOL_SIZE) {
      const pool = pendingResolutions.slice(i, i + POOL_SIZE);
      await Promise.all(
        pool.map(async (d) => {
          const [wideRes, posterRes] = await Promise.all([
            resolveCandidateItem(buildCandidatesForDeal(d, epicElements, 'wide'), 300, 'wide'),
            resolveCandidateItem(buildCandidatesForDeal(d, epicElements, 'poster'), 200, 'poster'),
          ]);
          const wideWinner = wideRes.winner;
          const posterWinner = posterRes.winner;
          const winnerSource: 'steam' | 'epic' | 'gamerpower' | 'reddit' | 'fallback' =
            wideWinner?.source || posterWinner?.source || 'fallback';

          if (wideWinner || posterWinner) {
            if (wideWinner) {
              d.resolvedImage = wideWinner.url;
              this.resolvedImages[d.id] = wideWinner.url;
            }
            if (posterWinner) {
              d.resolvedPoster = posterWinner.url;
              this.resolvedPosters[d.id] = posterWinner.url;
            }
            d.resolvedSource = winnerSource;
            this.resolvedSources[d.id] = winnerSource;
            modified = true;

            if (Platform.OS !== 'web') {
              if (wideWinner?.url) ExpoImage.prefetch(wideWinner.url).catch(() => { });
              if (posterWinner?.url && posterWinner.url !== wideWinner?.url) ExpoImage.prefetch(posterWinner.url).catch(() => { });
            }
          }
        })
      );
    }

    if (modified) {
      await Promise.all([
        AsyncStorage.setItem(STORAGE_KEYS.RESOLVED_IMAGES, JSON.stringify(this.resolvedImages)).catch(() => { }),
        AsyncStorage.setItem(STORAGE_KEYS.RESOLVED_POSTERS, JSON.stringify(this.resolvedPosters)).catch(() => { }),
        AsyncStorage.setItem(STORAGE_KEYS.RESOLVED_SOURCES, JSON.stringify(this.resolvedSources)).catch(() => { }),
      ]);
      this.notify();
    }
  }

  // ─── Background Quality Upgrade for Missing / Fallback Items Only ──────────
  public async reResolveExistingDealsAndVaultOnce() {
    if (this.upgradeRunning || this.hasUpgradedOnce) return;
    try {
      this.upgradeRunning = true;
      const epicElements = await this.getEpicPromotionsElements();

      const seenIds = new Set<string>();
      const allItems: Deal[] = [];
      for (const deal of [...this.deals, ...this.claimedDeals]) {
        if (!deal?.id || seenIds.has(deal.id)) continue;
        seenIds.add(deal.id);
        if ((deal as any).imageCleared || (deal as any).hasAdminOverride || (deal as any).isCustomAdmin) continue;
        if (this.lastSyncedFromBackend && (deal.resolvedImage || deal.image) && !isBadArt(deal.resolvedImage || deal.image)) continue;
        const src = this.resolvedSources[deal.id] || deal.resolvedSource;
        const hasVerifiedBoth = Boolean(
          (this.resolvedImages[deal.id] || deal.resolvedImage) &&
          (this.resolvedPosters[deal.id] || deal.resolvedPoster) &&
          src &&
          src !== 'fallback'
        );
        if (!hasVerifiedBoth) {
          allItems.push(deal);
        }
      }

      let modified = false;
      const BATCH_SIZE = 4;

      for (let i = 0; i < allItems.length; i += BATCH_SIZE) {
        const batch = allItems.slice(i, i + BATCH_SIZE);
        await Promise.all(
          batch.map(async (deal) => {
            const [wideRes, posterRes] = await Promise.all([
              resolveCandidateItem(buildCandidatesForDeal(deal, epicElements, 'wide'), 300, 'wide'),
              resolveCandidateItem(buildCandidatesForDeal(deal, epicElements, 'poster'), 200, 'poster'),
            ]);
            const wideWinner = wideRes.winner;
            const posterWinner = posterRes.winner;

            if (wideWinner) {
              deal.resolvedImage = wideWinner.url;
              this.resolvedImages[deal.id] = wideWinner.url;
              modified = true;
            }
            if (posterWinner) {
              deal.resolvedPoster = posterWinner.url;
              this.resolvedPosters[deal.id] = posterWinner.url;
              modified = true;
            }
            const src = wideWinner?.source || posterWinner?.source || 'fallback';
            deal.resolvedSource = src;
            this.resolvedSources[deal.id] = src;
          })
        );
        if (i + BATCH_SIZE < allItems.length) {
          await new Promise((r) => setTimeout(r, 80));
        }
      }

      if (modified) {
        await Promise.all([
          AsyncStorage.setItem(STORAGE_KEYS.RESOLVED_IMAGES, JSON.stringify(this.resolvedImages)).catch(() => { }),
          AsyncStorage.setItem(STORAGE_KEYS.RESOLVED_POSTERS, JSON.stringify(this.resolvedPosters)).catch(() => { }),
          AsyncStorage.setItem(STORAGE_KEYS.RESOLVED_SOURCES, JSON.stringify(this.resolvedSources)).catch(() => { }),
        ]);
      }
      this.hasUpgradedOnce = true;

      this.upgradeRunning = false;
      if (modified) {
        this.markActiveDealsDirty();
        this.notify();
      }
    } catch (e) {
      console.warn('[DealsStore] Background thumbnail upgrade error:', e);
      this.upgradeRunning = false;
    }
  }

  // ─── Image Source Statistics Selector ──────────────────────────────────────
  public getImageSourceStats() {
    const counts = {
      steam: 0,
      epic: 0,
      gamerpower: 0,
      reddit: 0,
      fallback: 0,
    };

    const feedItems = this.getActiveDeals();
    const details: Array<{ id: string; title: string; source: string; url?: string }> = [];

    for (const deal of feedItems) {
      const src = deal.resolvedSource || this.resolvedSources[deal.id] || (deal.resolvedImage ? 'gamerpower' : 'fallback');
      if (src in counts) {
        counts[src as keyof typeof counts]++;
      } else {
        counts.fallback++;
      }
      details.push({
        id: deal.id,
        title: deal.title,
        source: src,
        url: deal.resolvedImage || deal.image,
      });
    }

    return { counts, total: feedItems.length, details };
  }

  // ─── Image Cache Cleanup (Item 5) ──────────────────────────────────────────
  private cleanupEndedDealImages() {
    const now = Date.now();
    const SEVEN_DAYS_MS = 7 * 86400 * 1000;
    let modified = false;

    for (const deal of this.deals) {
      if (deal.isExpired || deal.expiryStatus === 'EXPIRED') {
        // Never delete images for Vault items
        if (this.claimedMap[deal.id] || this.claimedDeals.some((c) => c.id === deal.id)) continue;

        const endMs = parseDateToMs(deal.endDate || deal.expiresAt);
        if (endMs && now - endMs > SEVEN_DAYS_MS) {
          if (this.resolvedImages[deal.id]) {
            delete this.resolvedImages[deal.id];
            modified = true;
          }
        }
      }
    }

    if (modified) {
      AsyncStorage.setItem(STORAGE_KEYS.RESOLVED_IMAGES, JSON.stringify(this.resolvedImages)).catch(() => { });
    }
  }

  // ─── Claim Actions (Item 1 & 5) ────────────────────────────────────────────
  public async claimDeal(deal: Deal) {
    if (this.claimedMap[deal.id]) return;

    // Ensure winner image is resolved
    let imageToSave = deal.resolvedImage || this.resolvedImages[deal.id];
    if (!imageToSave) {
      const candidates = [deal.image, (deal as any).coverImage].filter(Boolean) as string[];
      for (const c of candidates) {
        const norm = normalizeCandidateUrl(c);
        if (norm) {
          imageToSave = norm;
          break;
        }
      }
      if (!imageToSave) {
        const urls = [deal.storeUrl, deal.steamUrl, deal.giveawayUrl, deal.url].filter(Boolean).join(' ');
        const steamId = extractSteamAppId(urls);
        if (steamId && /^\d+$/.test(steamId)) {
          imageToSave = `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${steamId}/header.jpg`;
        }
      }
    }

    const isPortrait = (u?: string | null) =>
      typeof u === 'string' && (u.includes('library_600x900') || u.includes('tall') || u.includes('600x900') || u.includes('gqv76.png') || u.includes('kcgyv.png'));

    const posterToSave = deal.resolvedPoster || this.resolvedPosters[deal.id];
    const finalWide = imageToSave && !isPortrait(imageToSave) ? imageToSave : undefined;
    const finalPoster = posterToSave || (imageToSave ? imageToSave : undefined);

    const claimRecord = {
      id: deal.id,
      title: deal.title,
      cleanTitle: cleanDisplayTitle(deal.title),
      url: deal.giveawayUrl || deal.url,
      giveawayUrl: deal.giveawayUrl || deal.url,
      storeUrl: deal.storeUrl || deal.steamUrl,
      platform: deal.platform,
      worth: deal.worth || deal.originalPrice || undefined,
      image: finalWide || finalPoster,
      resolvedImage: finalWide,
      resolvedPoster: finalPoster,
      type: deal.type,
      claimedAt: Date.now(),
      is18Plus: deal.is18Plus,
      steamRatingPercent: deal.steamRatingPercent,
      steamReviewCount: deal.steamReviewCount,
      developer: deal.developer,
      publisher: deal.publisher,
      releaseDate: deal.releaseDate,
    };

    await addClaimedPost(claimRecord);

    this.claimedMap[deal.id] = true;
    this.claimedDeals = [
      this.applyClassifications(claimRecord as any),
      ...this.claimedDeals.filter(
        (d) => d.id !== deal.id && !dealsMatchVaultEntry(d, deal)
      ),
    ];
    this.syncVaultClaimedMap();

    if (imageToSave) {
      this.resolvedImages[deal.id] = imageToSave;
      AsyncStorage.setItem(STORAGE_KEYS.RESOLVED_IMAGES, JSON.stringify(this.resolvedImages)).catch(() => { });
    }
    if (posterToSave) {
      this.resolvedPosters[deal.id] = posterToSave;
      AsyncStorage.setItem(STORAGE_KEYS.RESOLVED_POSTERS, JSON.stringify(this.resolvedPosters)).catch(() => { });
    }

    if (this.currentHeroId === deal.id) {
      this.currentHeroId = null;
    }

    this.notify();
  }

  public async unclaimDeal(dealId: string, title?: string) {
    const feedDeal = this.deals.find((d) => d.id === dealId);
    const vaultDeal = this.claimedDeals.find((d) => d.id === dealId);
    const targetDeal = feedDeal || vaultDeal;
    const dummyDeal: any = {
      id: dealId,
      title,
      platform: targetDeal?.platform,
      type: targetDeal?.type,
      url: targetDeal?.url,
    };

    const toRemoveIds = new Set<string>();
    if (dealId) toRemoveIds.add(dealId);

    for (const cd of this.claimedDeals) {
      if (cd.id === dealId) {
        toRemoveIds.add(cd.id);
      } else if (targetDeal && dealsMatchVaultEntry(targetDeal, cd)) {
        toRemoveIds.add(cd.id);
      } else if (title && dealsMatchVaultEntry(dummyDeal, cd)) {
        toRemoveIds.add(cd.id);
      }
    }

    const removedDeals = this.claimedDeals.filter((d) => toRemoveIds.has(d.id));
    this.claimedDeals = this.claimedDeals.filter((d) => !toRemoveIds.has(d.id));

    // Clear and rebuild claimedMap completely from remaining claimedDeals
    const newClaimedMap: Record<string, boolean> = {};
    for (const d of this.claimedDeals) {
      if (d.id) newClaimedMap[d.id] = true;
    }
    this.claimedMap = newClaimedMap;
    this.syncVaultClaimedMap();

    this.currentHeroId = null;
    this.notify();

    const targetTitle = title || removedDeals[0]?.title || targetDeal?.title;
    const batchIds = [dealId, ...removedDeals.map((r) => r.id).filter(Boolean)];
    await removeClaimedPostsBatch(batchIds, targetTitle, targetDeal?.platform);
  }

  public syncVaultClaimedMap(): void {
    const newMap: Record<string, boolean> = {};
    if (this.claimedDeals && this.claimedDeals.length > 0) {
      for (const cd of this.claimedDeals) {
        if (cd && cd.id) newMap[cd.id] = true;
      }
      for (const d of this.deals) {
        if (!d || !d.id || newMap[d.id]) continue;
        for (const cd of this.claimedDeals) {
          if (dealsMatchVaultEntry(d, cd)) {
            newMap[d.id] = true;
            break;
          }
        }
      }
    }
    this.claimedMap = newMap;
  }

  public isClaimed(dealId: string, title?: string): boolean {
    if (!dealId) return false;
    if (this.claimedMap[dealId] !== undefined) {
      return this.claimedMap[dealId];
    }
    // Fast O(1) fallback check with instant memoization
    for (const cd of this.claimedDeals) {
      if (cd.id === dealId) {
        this.claimedMap[dealId] = true;
        return true;
      }
    }
    if (title) {
      const deal = this.deals.find((d) => d.id === dealId);
      const dummy: any = { id: dealId, title, platform: deal?.platform, type: deal?.type, url: deal?.url };
      for (const cd of this.claimedDeals) {
        if (dealsMatchVaultEntry(dummy, cd)) {
          this.claimedMap[dealId] = true;
          return true;
        }
      }
    }
    this.claimedMap[dealId] = false;
    return false;
  }


  // ─── Deduplicated Steam AppDetails Fetcher ────────────────────────────────
  public async fetchSteamAppDetails(appId: string): Promise<any | null> {
    if (!appId || !/^\d+$/.test(appId)) return null;
    if (this.inFlightSteamDetails.has(appId)) {
      return this.inFlightSteamDetails.get(appId)!;
    }

    const promise = (async () => {
      try {
        const url = `https://store.steampowered.com/api/appdetails?appids=${appId}`;
        let resp: Response;
        if (Platform.OS === 'web') {
          resp = await fetchWithProxy(url, 6000);
        } else {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 6000);
          resp = await fetch(url, {
            signal: controller.signal,
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            },
          });
          clearTimeout(timer);
        }

        if (!resp.ok) return null;
        const json = await resp.json();
        return json[appId]?.data || null;
      } catch {
        return null;
      } finally {
        this.inFlightSteamDetails.delete(appId);
      }
    })();

    this.inFlightSteamDetails.set(appId, promise);
    return promise;
  }

  // ─── Steam Screenshots Central Service (Item 8) ───────────────────────────
  public async getSteamScreenshots(
    appId: string
  ): Promise<Array<{ id: number; path_thumbnail: string; path_full: string }>> {
    if (!appId || !/^\d+$/.test(appId)) return [];

    const cacheKey = `${STORAGE_KEYS.STEAM_SCREENSHOTS_PREFIX}${appId}`;
    const SEVEN_DAYS_MS = 7 * 86400 * 1000;

    try {
      const cached = await AsyncStorage.getItem(cacheKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed && typeof parsed.timestamp === 'number' && Date.now() - parsed.timestamp < SEVEN_DAYS_MS) {
          return parsed.screenshots || [];
        }
      }
    } catch { }

    try {
      const appData = await this.fetchSteamAppDetails(appId);
      if (!appData) return [];

      // Extract and cache Steam game description simultaneously with screenshots
      const descText = cleanGameDescription(appData.short_description || appData.about_the_game);
      if (descText) {
        this.steamDescriptionsCache.set(appId, descText);
        AsyncStorage.setItem(`@claimr_steam_desc_${appId}`, descText).catch(() => { });
      }

      // Also extract and cache trailer simultaneously to avoid redundant second fetch
      if (Array.isArray(appData.movies) && appData.movies.length > 0) {
        const m = appData.movies[0];
        const trailerUrl = m.mp4?.['480'] || m.mp4?.max || m.hls_h264 || undefined;
        if (trailerUrl) {
          const trailerResult = { url: trailerUrl, thumbnail: m.thumbnail || undefined };
          AsyncStorage.setItem(
            `@claimr_trailer_${appId}`,
            JSON.stringify({ timestamp: Date.now(), trailer: trailerResult })
          ).catch(() => { });
        }
      }

      const rawScreenshots: any[] = appData?.screenshots || [];
      const normalizedScreenshots = rawScreenshots.map((s) => ({
        id: s.id,
        path_thumbnail: normalizeCandidateUrl(s.path_thumbnail) || s.path_thumbnail,
        path_full: normalizeCandidateUrl(s.path_full) || s.path_full,
      }));

      // Cache the result (including empty list) for 7 days
      await AsyncStorage.setItem(
        cacheKey,
        JSON.stringify({
          timestamp: Date.now(),
          screenshots: normalizedScreenshots,
        })
      );

      return normalizedScreenshots;
    } catch {
      return [];
    }
  }

  // ─── Epic Games Screenshots Central Service ──────────────────────────────
  public async getEpicScreenshots(
    title: string,
    url?: string
  ): Promise<Array<{ id: number; path_thumbnail: string; path_full: string }>> {
    // 1. If an Epic store URL with a slug is present, fetch screenshots from Epic's official product content API
    const epicSlug = extractEpicSlug(url);
    if (epicSlug) {
      try {
        const content = await fetchEpicProductContent(epicSlug);
        if (content && Array.isArray(content.screenshots) && content.screenshots.length > 0) {
          return content.screenshots;
        }
      } catch (err) {
        console.warn(`[dealsStore] Epic content API screenshots fetch failed for ${epicSlug}:`, err);
      }
    }

    const cleanTarget = cleanDisplayTitle(title).trim().toLowerCase();
    if (!cleanTarget) return [];

    const cacheKey = `claimr_epic_screenshots_${cleanTarget.replace(/[^a-z0-9]/g, '')}`;
    const legacyCacheKey = `lootquest_epic_screenshots_${cleanTarget.replace(/[^a-z0-9]/g, '')}`;
    const SEVEN_DAYS_MS = 7 * 86400 * 1000;

    try {
      let cached = await AsyncStorage.getItem(cacheKey);
      if (!cached) {
        cached = await AsyncStorage.getItem(legacyCacheKey);
      }
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed && typeof parsed.timestamp === 'number' && Date.now() - parsed.timestamp < SEVEN_DAYS_MS) {
          return parsed.screenshots || [];
        }
      }
    } catch { }

    try {
      const promoUrl = 'https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions';
      let resp: Response;
      if (Platform.OS === 'web') {
        resp = await fetchWithProxy(promoUrl, 6000);
      } else {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        resp = await fetch(promoUrl, {
          signal: controller.signal,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          },
        });
        clearTimeout(timer);
      }

      if (!resp.ok) {
        return [];
      }

      const json = await resp.json();
      const elements: any[] = json.data?.Catalog?.searchStore?.elements || [];

      // EXACT TITLE MATCH inside Epic's promotional catalogue
      const match = elements.find((el: any) => {
        if (!el.title) return false;
        const elClean = cleanDisplayTitle(el.title).trim().toLowerCase();
        return elClean === cleanTarget;
      });

      if (!match || !Array.isArray(match.keyImages)) {
        return [];
      }

      const screenshotTypes = ['featuredMedia', 'GalleryImage', 'Screenshot', 'DieselStoreFrontWide'];
      const rawImages = match.keyImages.filter((k: any) => k.url && screenshotTypes.includes(k.type));

      const screenshots = rawImages.map((k: any, idx: number) => ({
        id: idx + 1,
        path_thumbnail: normalizeCandidateUrl(k.url) || k.url,
        path_full: normalizeCandidateUrl(k.url) || k.url,
      }));

      // Cache result for 7 days
      await AsyncStorage.setItem(cacheKey, JSON.stringify({ timestamp: Date.now(), screenshots })).catch(() => { });
      return screenshots;
    } catch {
      return [];
    }
  }

  // Unified Screenshots Selector for Any Deal (Steam or Epic)
  public async getScreenshotsForDeal(
    deal: Deal
  ): Promise<Array<{ id: number; path_thumbnail: string; path_full: string }>> {
    // Never fetch screenshots for 18+ gated deals before user reveals them
    if (deal.is18Plus && !this.is18PlusRevealed(deal.id)) {
      return [];
    }

    // 1. Check Steam App ID directly from deal URLs or deal.steamAppId
    const urls = [deal.storeUrl, deal.steamUrl, deal.giveawayUrl, deal.url].filter(Boolean).join(' ');
    const steamAppId = extractSteamAppId(urls) || deal.steamAppId;

    if (
      steamAppId &&
      Array.isArray(deal.screenshots) &&
      deal.screenshots.length > 0 &&
      deal.screenshots.some((s) => String(s.path_full || s.path_thumbnail || '').includes(`/apps/${steamAppId}/`))
    ) {
      return deal.screenshots;
    }

    if (steamAppId && /^\d+$/.test(steamAppId)) {
      const steamScreenshots = await this.getSteamScreenshots(steamAppId);
      if (steamScreenshots && steamScreenshots.length > 0) {
        return steamScreenshots;
      }
    }

    // 2. Epic Games Store screenshots: check Epic product content API by slug or promotional feed by title
    const isEpic =
      (deal.platform || '').toLowerCase().includes('epic') ||
      (deal.url || '').toLowerCase().includes('epicgames.com') ||
      (deal.storeUrl || '').toLowerCase().includes('epicgames.com');

    if (isEpic) {
      const epicScreenshots = await this.getEpicScreenshots(deal.title, deal.url || deal.storeUrl || deal.giveawayUrl);
      if (epicScreenshots && epicScreenshots.length > 0) {
        return epicScreenshots;
      }
    }

    // 3. Steam title search: for third-party giveaways (key sites, Legion Gaming)
    //    and multi-platform games (e.g. Voidtrain on Epic whose screenshots exist on Steam)
    const foundAppId = await searchSteamAppId(deal.title);
    if (foundAppId && /^\d+$/.test(foundAppId)) {
      this.updateDeal(deal.id, {
        steamAppId: foundAppId,
        steamUrl: `https://store.steampowered.com/app/${foundAppId}/`,
      }, false);
      const steamScreenshots = await this.getSteamScreenshots(foundAppId);
      if (steamScreenshots && steamScreenshots.length > 0) {
        return steamScreenshots;
      }
    }

    return [];
  }

  public getCachedSteamDescription(appId: string): string | undefined {
    return this.steamDescriptionsCache.get(appId);
  }

  public async fetchSteamDescription(appId: string): Promise<string | null> {
    if (this.steamDescriptionsCache.has(appId)) {
      return this.steamDescriptionsCache.get(appId) || null;
    }
    try {
      let stored = await AsyncStorage.getItem(`@claimr_steam_desc_${appId}`);
      if (!stored) {
        stored = await AsyncStorage.getItem(`@lootquest_steam_desc_${appId}`);
      }
      if (stored) {
        this.steamDescriptionsCache.set(appId, stored);
        return stored;
      }
    } catch { }
    return null;
  }

  // Unified Trailer Selector for Any Deal
  public async getTrailerForDeal(
    deal: Deal
  ): Promise<{ url: string; thumbnail?: string } | null> {
    if (deal.trailerUrl) {
      return { url: deal.trailerUrl, thumbnail: deal.trailerThumbnail };
    }
    const urls = [deal.storeUrl, deal.steamUrl, deal.giveawayUrl, deal.url].filter(Boolean).join(' ');
    let steamAppId = extractSteamAppId(urls) || deal.steamAppId;
    if (!steamAppId && deal.title) {
      steamAppId = (await searchSteamAppId(deal.title)) || undefined;
    }
    if (steamAppId && /^\d+$/.test(steamAppId)) {
      const cacheKey = `@claimr_trailer_${steamAppId}`;
      const legacyCacheKey = `@lootquest_trailer_${steamAppId}`;
      const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
      try {
        let cached = await AsyncStorage.getItem(cacheKey);
        if (!cached) {
          cached = await AsyncStorage.getItem(legacyCacheKey);
        }
        if (cached) {
          const parsed = JSON.parse(cached);
          if (parsed && parsed.timestamp && Date.now() - parsed.timestamp < SEVEN_DAYS_MS && parsed.trailer) {
            this.updateDeal(deal.id, {
              trailerUrl: parsed.trailer.url,
              trailerThumbnail: parsed.trailer.thumbnail,
            }, false);
            return parsed.trailer;
          }
        }
      } catch { }

      try {
        const appData = await this.fetchSteamAppDetails(steamAppId);
        if (appData) {
          // Cache trailer if available
          const movies = appData.movies;
          if (Array.isArray(movies) && movies.length > 0) {
            const m = movies[0];
            const trailerUrl = m.mp4?.['480'] || m.mp4?.max || m.hls_h264 || undefined;
            if (trailerUrl) {
              const result = { url: trailerUrl, thumbnail: m.thumbnail || undefined };
              this.updateDeal(deal.id, {
                trailerUrl: result.url,
                trailerThumbnail: result.thumbnail,
              }, false);
              await AsyncStorage.setItem(
                cacheKey,
                JSON.stringify({ timestamp: Date.now(), trailer: result })
              ).catch(() => { });
              return result;
            }
          }
        }
      } catch { }
    }
    return null;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // SELECTORS (Only ways to read data, no screen calculations)
  // ─────────────────────────────────────────────────────────────────────────

  public getPrimeGames(): Deal[] {
    const sourcePool = this.primeGames.length > 0
      ? this.primeGames
      : this.deals.filter((d) => isPrimeDeal(d));
    return sourcePool.filter((d) =>
      d &&
      (this.lastSyncedFromBackend
        ? !this.isBackendDealClockExpired(d)
        : !isDealExpired(d) && !isPostRemovedByModerator(d) && !expiredFeedService.isExpired(d))
    );
  }

  // Selector: Prime Gaming Consolidated Notice
  public getPrimeNotice(): PrimeNoticeData | null {
    const activePrimePosts = this.getPrimeGames();
    if (activePrimePosts.length === 0) {
      return null;
    }

    const postIds = activePrimePosts.map((d) => d.id);
    const gameNames = activePrimePosts.every((p) => p.source === 'prime_gaming')
      ? activePrimePosts.map((p) => cleanDisplayTitle(p.title)).filter(Boolean)
      : parsePrimeGameTitles(activePrimePosts);
    const displayNamesText =
      formatPrimeGameDisplayNames(gameNames) ||
      activePrimePosts.map((p) => cleanPrimePostTitle(p.title)).join(', ');

    // Consolidated Prime Gaming hub stays evergreen while individual Prime game cards inside show their own deadlines
    const newestPrimePost = activePrimePosts.reduce((latest, p) =>
      (p.createdAt || 0) > (latest.createdAt || 0) ? p : latest,
      activePrimePosts[0]
    );

    const noticeDeal: Deal = {
      id: 'prime-gaming-notice',
      title: 'Prime Gaming',
      platform: 'Prime Gaming',
      type: 'full_game',
      claimMethod: 'one_click',
      url: PRIME_GAMING_CONFIG.PRIMARY_URL,
      giveawayUrl: PRIME_GAMING_CONFIG.PRIMARY_URL,
      storeUrl: PRIME_GAMING_CONFIG.PRIMARY_URL,
      image: PRIME_GAMING_CONFIG.THUMBNAIL_URL,
      resolvedImage: PRIME_GAMING_CONFIG.THUMBNAIL_URL,
      isBundleNotice: true,
      bundleGamesText: displayNamesText,
      createdAt: newestPrimePost?.createdAt,
      publishedAt: newestPrimePost?.publishedAt || newestPrimePost?.createdAt,
      firstSeenAt: newestPrimePost?.firstSeenAt,
      redditUrl: newestPrimePost?.redditUrl || (newestPrimePost?.source === 'reddit' ? newestPrimePost?.url : undefined),
      endDate: null,
      expiresAt: undefined,
      timeLeft: undefined,
    };

    return {
      deal: noticeDeal,
      postIds,
      gameNames,
      displayNamesText,
      endDate: null,
      timeLeft: undefined,
    };
  }

  public getPrimeNoticeDeal(): Deal {
    const notice = this.getPrimeNotice();
    if (notice) return notice.deal;
    return {
      id: 'prime-gaming-notice',
      title: 'Prime Gaming',
      platform: 'Prime Gaming',
      type: 'full_game',
      claimMethod: 'one_click',
      url: PRIME_GAMING_CONFIG.PRIMARY_URL,
      giveawayUrl: PRIME_GAMING_CONFIG.PRIMARY_URL,
      storeUrl: PRIME_GAMING_CONFIG.PRIMARY_URL,
      image: PRIME_GAMING_CONFIG.THUMBNAIL_URL,
      resolvedImage: PRIME_GAMING_CONFIG.THUMBNAIL_URL,
      isBundleNotice: true,
      bundleGamesText: '',
      endDate: null,
    };
  }

  // Selector: Get Deal By ID
  public getDealById(id: string): Deal | null {
    if (!id) return null;
    if (id === 'prime-gaming-notice') {
      return this.getPrimeNoticeDeal();
    }
    const primeMatch = this.primeGames.find((d) => matchesDealSlugOrId(d, id, this.primeGames));
    if (primeMatch) {
      return primeMatch;
    }
    const found = this.deals.find((d) => matchesDealSlugOrId(d, id, this.deals));
    if (found) {
      return found;
    }
    const claimed = this.claimedDeals.find((d) => matchesDealSlugOrId(d, id, this.claimedDeals));
    if (claimed) return claimed;

    // Check claimedDeals by clean title / normalized title fallback
    const idClean = cleanDisplayTitle(id).toLowerCase().trim();
    const idNorm = normalizeTitle(id);
    const claimedByTitle = this.claimedDeals.find((d) => {
      if (!d.title) return false;
      const tClean = cleanDisplayTitle(d.title).toLowerCase().trim();
      const tNorm = normalizeTitle(d.title);
      return tClean === idClean || (idNorm.length >= 3 && tNorm === idNorm);
    });
    if (claimedByTitle) return claimedByTitle;

    // Check all deals in memory by title fallback
    const dealByTitle = this.deals.find((d) => {
      if (!d.title) return false;
      const tClean = cleanDisplayTitle(d.title).toLowerCase().trim();
      const tNorm = normalizeTitle(d.title);
      return tClean === idClean || (idNorm.length >= 3 && tNorm === idNorm);
    });
    if (dealByTitle) return dealByTitle;

    return null;
  }

  // Selector: Find Deal by URL or Title (fallback for notification taps with synthetic/legacy IDs)
  public findDealByTitleOrUrl(title?: string | null, url?: string | null): Deal | null {
    const cleanUrl = String(url || '').trim().toLowerCase().replace(/\/+$/, '');
    if (cleanUrl && cleanUrl !== 'https://claimr-app.vercel.app' && cleanUrl !== 'https://store.steampowered.com') {
      const urlMatch = this.deals.find((d) => {
        const candidates = [d.url, d.storeUrl, d.giveawayUrl]
          .filter(Boolean)
          .map((u) => String(u).trim().toLowerCase().replace(/\/+$/, ''));
        return candidates.includes(cleanUrl);
      });
      if (urlMatch) return urlMatch;
      const ftkSlugMatch = cleanUrl.match(/freetokeep\.gg\/game\/([^/?#]+)/i);
      if (ftkSlugMatch && ftkSlugMatch[1]) {
        const slugNorm = normalizeTitle(ftkSlugMatch[1].replace(/[-_]+/g, ' '));
        if (slugNorm.length >= 3) {
          const slugDeal =
            this.deals.find((d) => d.title && normalizeTitle(d.title) === slugNorm) ||
            this.claimedDeals.find((d) => d.title && normalizeTitle(d.title) === slugNorm);
          if (slugDeal) return slugDeal;
        }
      }
    }

    const rawTitle = String(title || '').trim();
    if (!rawTitle || /^normally\s+/i.test(rawTitle) || /^free\s+on\s+/i.test(rawTitle)) {
      return null;
    }
    const cleanTarget = cleanDisplayTitle(rawTitle).toLowerCase().trim();
    const normTarget = normalizeTitle(rawTitle);
    const matchesTitle = (d: Deal) => {
      if (!d.title) return false;
      const dClean = cleanDisplayTitle(d.title).toLowerCase().trim();
      const dNorm = normalizeTitle(d.title);
      return (cleanTarget.length >= 2 && dClean === cleanTarget) || (normTarget.length >= 3 && dNorm === normTarget);
    };
    return this.deals.find(matchesTitle) || this.claimedDeals.find(matchesTitle) || null;
  }

  // Upsert a deal (e.g. from a push notification or deep link) so it immediately exists in the store
  public upsertDeal(deal: Deal) {
    if (!deal || !deal.id) return;
    const idx = this.deals.findIndex((d) => d.id === deal.id);
    if (idx >= 0) {
      this.deals[idx] = {
        ...this.deals[idx],
        ...deal,
        publishedAt: this.deals[idx].publishedAt || deal.publishedAt,
        createdAt: this.deals[idx].createdAt || deal.createdAt,
        firstSeenAt: this.deals[idx].firstSeenAt || deal.firstSeenAt,
      };
    } else {
      this.deals.unshift(deal);
    }
    this.notify();
  }

  // Selector: Active Deals (non-expired, non-moderator-removed, includes both claimed and unclaimed, consolidated Prime Gaming deal at its real post position)
  public getActiveDeals(): Deal[] {
    if (!this.activeDealsDirty && this.cachedActiveDeals) {
      return this.cachedActiveDeals;
    }

    const rawList: Deal[] = [];
    let purgedAny = false;
    for (const d of this.deals) {
      const isHeld = isHeldEpicMobileDeal(d) || d.isHeldMobileDeal === true;
      const passes = this.lastSyncedFromBackend
        ? (!this.isBackendDealClockExpired(d) && !isHeld)
        : (!isDealExpired(d) && !d.isExpired && d.expiryStatus !== 'EXPIRED' && !isPostRemovedByModerator(d) && !expiredFeedService.isExpired(d) && !isHeld && !isJunkOrTaskGiveaway(d) && hasActualArtwork(d) && !isLowQualityItchDeal(d));
      if (passes) {
        rawList.push(d);
      } else {
        if (!isHeld) {
          purgedAny = true;
        }
      }
    }

    const deduped = this.lastSyncedFromBackend ? rawList : deduplicateDealsList(rawList);
    const map = new Map<string, Deal>();
    for (const d of deduped) {
      if (!isPrimeDeal(d) && d.id !== 'prime-gaming-notice') {
        map.set(d.id, d);
      }
    }

    const primeNotice = this.getPrimeNotice();
    if (primeNotice && primeNotice.deal) {
      map.set(primeNotice.deal.id, primeNotice.deal);
    }

    if (purgedAny) {
      this.deals = this.lastSyncedFromBackend
        ? this.deals.filter((d) => !this.isBackendDealClockExpired(d))
        : this.deals.filter(
            (d) => !isDealExpired(d) && !d.isExpired && d.expiryStatus !== 'EXPIRED' && !isPostRemovedByModerator(d) && !expiredFeedService.isExpired(d) && !isJunkOrTaskGiveaway(d) && hasActualArtwork(d) && !isLowQualityItchDeal(d)
          );
      this.safeSaveFeedCache().catch(() => { });
    }
    this.cachedActiveDeals = Array.from(map.values());
    this.activeDealsDirty = false;
    return this.cachedActiveDeals;
  }

  // Selector: Unclaimed Deals
  public getUnclaimedDeals(): Deal[] {
    return this.getActiveDeals().filter((d) => !this.claimedMap[d.id]);
  }

  // Selector: Home Hero
  // Candidates: active, UNCLAIMED deals that have an expiry date. Deals with no expiry are never the hero while any deal with an expiry exists.
  // Among candidates, prefer ones worth showing: real retail price of $10 or more (isEstimated prices don't count) OR a real Steam rating of 80%+ with at least 25 reviews.
  // Pick the one with the least time left; ties alphabetical (localeCompare, case-insensitive).
  // If none pass the check, use the least-time candidate.
  // If there are no candidates with an expiry, show "All caught up" (returns null). Do NOT fall back to a no-expiry deal.
  // No rotation, deterministic and stable.
  public computeHero(): Deal | null {
    const unclaimed = this.getUnclaimedDeals();
    if (unclaimed.length === 0) return null;

    // Filter out hidden 18+ deals AND non-game deals (no DLCs, betas, items, loot) AND bundle notices AND prime deals
    const visibleUnclaimed = unclaimed.filter(
      (d) =>
        (!d.is18Plus || this.is18PlusRevealed(d.id)) &&
        isGameOnlyDeal(d) &&
        !d.isBundleNotice &&
        !isPrimeDeal(d) &&
        d.id !== 'prime-gaming-notice'
    );
    if (visibleUnclaimed.length === 0) return null;

    const now = Date.now();

    const getValidExpiryMs = (d: Deal): number | null => {
      const rawEnd = d.endDate || d.expiresAt;
      if (!rawEnd) return null;
      const upper = String(rawEnd).toUpperCase().trim();
      if (
        upper === 'N/A' ||
        upper.includes('PERMANENT') ||
        upper.includes('NO EXP') ||
        upper.includes('UNKNOWN') ||
        upper === 'LIVE'
      ) {
        return null;
      }
      const endMs = parseDateToMs(rawEnd);
      if (isNaN(endMs) || endMs <= now) return null;
      return endMs;
    };

    // Tier 1: game-only deals with a real expiry date
    const candidatesWithExpiry = visibleUnclaimed.filter((d) => getValidExpiryMs(d) !== null);

    if (candidatesWithExpiry.length > 0) {
      // Prefer high-value ($10+, non-estimated) OR high-rated (≥80% Steam, ≥25 reviews)
      const worthShowing = candidatesWithExpiry.filter((d) => {
        const price = parseNumericPrice(d);
        const isHighValue = !d.isEstimated && price >= 10;
        const isHighRated =
          typeof d.steamRatingPercent === 'number' &&
          d.steamRatingPercent >= 80 &&
          typeof d.steamReviewCount === 'number' &&
          d.steamReviewCount >= 25;
        return isHighValue || isHighRated;
      });

      const pool = worthShowing.length > 0 ? worthShowing : candidatesWithExpiry;

      const sorted = [...pool].sort((a, b) => {
        const aMs = getValidExpiryMs(a)!;
        const bMs = getValidExpiryMs(b)!;
        if (aMs !== bMs) return aMs - bMs; // Least time left
        return (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' });
      });

      return sorted[0];
    }

    // Tier 2 (big if): no expiring games at all → top-rated game with no expiry (best Steam rating, ≥25 reviews)
    const noExpiryGames = visibleUnclaimed; // all are already game-only, all have no expiry here
    const rated = noExpiryGames
      .filter(
        (d) =>
          typeof d.steamRatingPercent === 'number' &&
          d.steamRatingPercent >= 60 &&
          typeof d.steamReviewCount === 'number' &&
          d.steamReviewCount >= 25
      )
      .sort((a, b) => (b.steamRatingPercent || 0) - (a.steamRatingPercent || 0));

    if (rated.length > 0) return rated[0];

    // Tier 3 (big if): no rated no-expiry games either → null (All caught up)
    return null;
  }

  public getHero(): Deal | null {
    const unclaimed = this.getUnclaimedDeals();
    if (unclaimed.length === 0) return null;

    const visibleUnclaimed = unclaimed.filter(
      (d) => (!d.is18Plus || this.is18PlusRevealed(d.id)) && isGameOnlyDeal(d) && !d.isBundleNotice
    );
    if (visibleUnclaimed.length === 0) return null;

    if (this.currentHeroId) {
      const pinned = visibleUnclaimed.find((d) => d.id === this.currentHeroId);
      if (pinned && !isDealExpired(pinned) && !expiredFeedService.isExpired(pinned)) {
        return pinned;
      }
    }

    const hero = this.computeHero();
    this.currentHeroId = hero ? hero.id : null;
    return hero;
  }

  // Selector: Ending Soon (Active unclaimed drops with deadline, least time first, no no-expiry deals)
  public getEndingSoon(excludeId?: string): Deal[] {
    const unclaimed = this.getUnclaimedDeals();
    const now = Date.now();

    const getValidExpiryMs = (d: Deal): number | null => {
      const rawEnd = d.endDate || d.expiresAt;
      if (!rawEnd) return null;
      const upper = String(rawEnd).toUpperCase().trim();
      if (
        upper === 'N/A' ||
        upper.includes('PERMANENT') ||
        upper.includes('NO EXP') ||
        upper.includes('UNKNOWN') ||
        upper === 'LIVE'
      ) {
        return null;
      }
      const endMs = parseDateToMs(rawEnd);
      if (isNaN(endMs) || endMs <= now) return null;
      return endMs;
    };

    return unclaimed
      .filter((d) => {
        if (excludeId && d.id === excludeId) return false;
        if (d.isBundleNotice) return false;
        return getValidExpiryMs(d) !== null;
      })
      .sort((a, b) => {
        const aMs = getValidExpiryMs(a)!;
        const bMs = getValidExpiryMs(b)!;
        if (aMs !== bMs) return aMs - bMs;
        return (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' });
      });
  }

  // Selector: Top Rated (Pool >= 80% and >= 25 reviews, seeded daily shuffle)
  // Hidden 18+ deals are never used while hidden. If fewer than 3 qualify, hide section.
  public getTopRated(): Deal[] {
    const todayKey = new Date().toISOString().slice(0, 10);
    if (this.cachedTopRated && this.cachedTopRated.dayKey === todayKey) {
      return this.cachedTopRated.deals;
    }

    const active = this.getActiveDeals().filter(
      (d) => !this.isClaimed(d.id) && (!d.is18Plus || this.is18PlusRevealed(d.id))
    );

    // Only real Steam rating >= 80% and >= 25 reviews
    const list = active.filter((d) => {
      const pct = d.steamRatingPercent;
      const count = d.steamReviewCount;
      if (typeof pct !== 'number' || pct < 80 || typeof count !== 'number' || count < 25) return false;
      return isGameOnlyDeal(d);
    });

    // If fewer than 3 qualify, hide the section
    if (list.length < 3) {
      this.cachedTopRated = { dayKey: todayKey, deals: [] };
      return [];
    }

    list.sort((a, b) => {
      const diffPct = (b.steamRatingPercent || 0) - (a.steamRatingPercent || 0);
      if (diffPct !== 0) return diffPct;
      return (b.steamReviewCount || 0) - (a.steamReviewCount || 0);
    });

    const result = getDailyTopRatedSet(list);
    this.cachedTopRated = { dayKey: todayKey, deals: result };
    return result;
  }

  // Helper: Matches Store Multi-select
  public matchStoreFilter(deal: Deal, stores: string[]): boolean {
    if (!stores || stores.length === 0 || stores.some((s) => (s || '').trim().toLowerCase() === 'all')) return true;

    const c = this.classifyStore(deal);

    return stores.some((s) => {
      const storeId = (s || '').trim().toLowerCase();
      if (storeId === 'all') return true;

      if (storeId === 'alienware') {
        return c.isAlienware;
      }

      if (storeId === 'indiegala') {
        return c.isIndiegala;
      }

      if (storeId === 'prime') {
        return c.isPrime;
      }

      if (storeId === 'stove') {
        return c.isStove;
      }

      if (storeId === 'mobile') {
        return (
          c.isMobile ||
          c.type === 'mobile_game' ||
          ['mobile', 'android', 'ios', 'google play', 'app store'].some((kw) => c.combined.includes(kw)) ||
          c.url.includes('play.google.com') ||
          c.url.includes('apps.apple.com') ||
          !!c.androidUrl ||
          !!c.iosUrl
        );
      }

      if (storeId === 'itch') {
        return c.isItch;
      }

      if (storeId === 'playstation') {
        return (
          !c.isAlienware &&
          !c.isIndiegala &&
          !c.isPrime &&
          (c.storeDisplayName.includes('playstation') ||
            c.dealPlat.includes('playstation') ||
            c.allPlats.includes('playstation') ||
            c.allPlats.includes('ps4') ||
            c.allPlats.includes('ps5') ||
            c.url.includes('playstation.com'))
        );
      }

      if (storeId === 'xbox') {
        return (
          !c.isAlienware &&
          !c.isIndiegala &&
          !c.isPrime &&
          (c.storeDisplayName.includes('xbox') ||
            c.dealPlat.includes('xbox') ||
            c.allPlats.includes('xbox') ||
            c.url.includes('xbox.com') ||
            c.url.includes('microsoft.com'))
        );
      }

      if (storeId === 'epic') {
        return c.isEpic;
      }

      if (storeId === 'gog') {
        return c.isGog;
      }

      if (storeId === 'steam') {
        // Strictly exclude external giveaway hosts/platforms and non-Steam stores
        // (Epic, itch.io, VR/Rift, Alienware, IndieGala, Prime, Stove, Lenovo, SteelSeries, GOG)
        // even if they link to Steam store or have SteamAppId for ratings!
        if (c.isEpic || c.isItch || c.isVR || c.isAlienware || c.isIndiegala || c.isPrime || c.isStove || c.isLenovo || c.isSteelseries || c.isGog) {
          return false;
        }

        return (
          c.knownStore === 'steam' ||
          c.storeDisplayName.includes('steam') ||
          c.dealPlat.includes('steam') ||
          c.allPlats.includes('steam') ||
          c.url.includes('steampowered.com') ||
          c.url.includes('steamcommunity.com')
        );
      }

      return c.combined.includes(storeId);
    });
  }

  // Helper: Matches Type Multi-select (treats "all" identically regardless of capitalization)
  private matchTypeFilter(deal: Deal, types: string[]): boolean {
    if (!types || types.length === 0 || types.some((t) => (t || '').trim().toLowerCase() === 'all')) return true;

    return types.some((t) => {
      const typeId = (t || '').trim().toLowerCase();
      if (typeId === 'all') return true;
      if (typeId === 'game') {
        return deal.type === 'full_game' || deal.type === 'mobile_game';
      }
      if (typeId === 'dlc') {
        return deal.type === 'dlc' || deal.type === 'item' || deal.type === 'loot';
      }
      if (typeId === 'beta') {
        return deal.type === 'beta';
      }
      if (typeId === '18plus' || typeId === '18+') {
        return deal.is18Plus === true || deal.isNsfw === true;
      }
      return false;
    });
  }

  // Helper: Matches Claim Method Multi-select (treats "any" / "all" identically regardless of capitalization)
  private matchClaimMethodFilter(deal: Deal, claimMethods: string[]): boolean {
    if (!claimMethods || claimMethods.length === 0 || claimMethods.some((cm) => (cm || '').trim().toLowerCase() === 'any' || (cm || '').trim().toLowerCase() === 'all')) return true;

    const isTask = deal.claimMethod === 'tasks' || isThirdPartyTaskHost(deal);

    return claimMethods.some((cm) => {
      const methodId = (cm || '').trim().toLowerCase();
      if (methodId === 'any' || methodId === 'all') return true;
      if (methodId === 'one_click') return !isTask;
      if (methodId === 'tasks') return isTask;
      return false;
    });
  }

  // Selector: Feed Results (Item 3)
  // Multi-select OR within group, AND across groups. Sort single.
  public getFeedResults(filters: FeedFilters): Deal[] {
    const active = this.getActiveDeals();
    const searchLower = (filters.search || '').trim().toLowerCase();

    const filtered = active.filter((deal) => {
      // Search query (title, platform, description, bundle games)
      if (searchLower.length > 0) {
        const titleMatch = (deal.title || '').toLowerCase().includes(searchLower);
        const descMatch = (deal.description || '').toLowerCase().includes(searchLower);
        const platMatch = (deal.platform || '').toLowerCase().includes(searchLower);
        const bundleMatch = deal.isBundleNotice && (deal.bundleGamesText || '').toLowerCase().includes(searchLower);
        if (!titleMatch && !descMatch && !platMatch && !bundleMatch) return false;
      }

      // Group filters (AND across groups)
      if (!this.matchStoreFilter(deal, filters.stores)) return false;
      if (!this.matchTypeFilter(deal, filters.types)) return false;
      if (!this.matchClaimMethodFilter(deal, filters.claimMethods)) return false;

      return true;
    });

    // Single Sort
    const now = Date.now();
    filtered.sort((a, b) => {
      if (filters.sortId === 'end') {
        const aMs = parseDateToMs(a.endDate || a.expiresAt);
        const bMs = parseDateToMs(b.endDate || b.expiresAt);
        const aRem = aMs > now ? aMs - now : Infinity;
        const bRem = bMs > now ? bMs - now : Infinity;
        return aRem - bRem;
      }
      if (filters.sortId === 'val') {
        const aVal = parseNumericPrice(a);
        const bVal = parseNumericPrice(b);
        return bVal - aVal;
      }
      if (filters.sortId === 'claims') {
        return (b.claimedUsers || 0) - (a.claimedUsers || 0);
      }
      // 'new' order: publishedAt descending, then firstSeenAt descending, then title (localeCompare, case-insensitive)
      const aPub = a.publishedAt ?? a.createdAt ?? 0;
      const bPub = b.publishedAt ?? b.createdAt ?? 0;
      if (bPub !== aPub) {
        return bPub - aPub;
      }
      const aFirst = a.firstSeenAt ?? 0;
      const bFirst = b.firstSeenAt ?? 0;
      if (bFirst !== aFirst) {
        return bFirst - aFirst;
      }
      return (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' });
    });

    return filtered;
  }

  // Selector: Filter Counts (Item 3)
  // Dynamic count for each chip given other active filters
  public getFilterCounts(filters: FeedFilters): {
    stores: Record<string, number>;
    types: Record<string, number>;
    claimMethods: Record<string, number>;
  } {
    const active = this.getActiveDeals();
    const searchLower = (filters.search || '').trim().toLowerCase();

    // Base list matching search query
    const baseList = active.filter((deal) => {
      if (searchLower.length > 0) {
        const titleMatch = (deal.title || '').toLowerCase().includes(searchLower);
        const descMatch = (deal.description || '').toLowerCase().includes(searchLower);
        const platMatch = (deal.platform || '').toLowerCase().includes(searchLower);
        const bundleMatch = deal.isBundleNotice && (deal.bundleGamesText || '').toLowerCase().includes(searchLower);
        if (!titleMatch && !descMatch && !platMatch && !bundleMatch) return false;
      }
      return true;
    });

    const storeCounts: Record<string, number> = {};
    const primeNotice = this.getPrimeNotice();
    for (const opt of STORE_OPTIONS) {
      if (opt.id === 'all') {
        // Count matching types and claimMethods
        storeCounts['all'] = baseList.filter(
          (d) => this.matchTypeFilter(d, filters.types) && this.matchClaimMethodFilter(d, filters.claimMethods)
        ).length;
      } else if (opt.id === 'prime') {
        storeCounts['prime'] = primeNotice ? 1 : 0;
      } else {
        storeCounts[opt.id] = baseList.filter(
          (d) =>
            this.matchStoreFilter(d, [opt.id]) &&
            this.matchTypeFilter(d, filters.types) &&
            this.matchClaimMethodFilter(d, filters.claimMethods)
        ).length;
      }
    }

    const typeCounts: Record<string, number> = {};
    for (const opt of TYPE_OPTIONS) {
      if (opt.id === 'all') {
        typeCounts['all'] = baseList.filter(
          (d) => this.matchStoreFilter(d, filters.stores) && this.matchClaimMethodFilter(d, filters.claimMethods)
        ).length;
      } else {
        typeCounts[opt.id] = baseList.filter(
          (d) =>
            this.matchTypeFilter(d, [opt.id]) &&
            this.matchStoreFilter(d, filters.stores) &&
            this.matchClaimMethodFilter(d, filters.claimMethods)
        ).length;
      }
    }

    const claimMethodCounts: Record<string, number> = {};
    for (const opt of CLAIM_METHOD_OPTIONS) {
      if (opt.id === 'any') {
        claimMethodCounts['any'] = baseList.filter(
          (d) => this.matchStoreFilter(d, filters.stores) && this.matchTypeFilter(d, filters.types)
        ).length;
      } else {
        claimMethodCounts[opt.id] = baseList.filter(
          (d) =>
            this.matchClaimMethodFilter(d, [opt.id]) &&
            this.matchStoreFilter(d, filters.stores) &&
            this.matchTypeFilter(d, filters.types)
        ).length;
      }
    }

    return {
      stores: storeCounts,
      types: typeCounts,
      claimMethods: claimMethodCounts,
    };
  }

  // Selector: Vault Items (Deduplicated with dealsMatchVaultEntry so Mobile & PC variants both appear, but true duplicates never appear twice)
  public getVaultItems(filter: string = 'All'): Deal[] {
    const deduped: Deal[] = [];

    for (const d of this.claimedDeals) {
      if (!d) continue;
      const alreadyInVault = deduped.some((existing) => dealsMatchVaultEntry(d, existing));
      if (!alreadyInVault) {
        deduped.push(d);
      }
    }

    if (!filter || filter.trim().toLowerCase() === 'all') return deduped;
    const f = filter.trim().toLowerCase();

    return deduped.filter((d) => {
      const plat = (d.platform || '').toLowerCase();
      if (f === 'pc') {
        return plat.includes('pc') || plat.includes('steam') || plat.includes('epic') || plat.includes('gog');
      }
      if (f === 'console') {
        return plat.includes('playstation') || plat.includes('xbox') || plat.includes('switch');
      }
      return plat.includes(f);
    });
  }

  // Selector: Stats (Item 2: Counts that agree)
  // Live right now = activeDeals.length
  // To claim = unclaimed active deals
  // Live - Claimed = To Claim
  public getStats() {
    const active = this.getActiveDeals();
    const liveCount = active.length;
    const now = Date.now();
    let claimedCount = 0;
    let endingSoonCount = 0;

    for (const d of active) {
      if (this.claimedMap[d.id]) {
        claimedCount++;
      } else {
        if (!d.isBundleNotice) {
          const rawEnd = d.endDate || d.expiresAt;
          if (rawEnd) {
            const upper = String(rawEnd).toUpperCase().trim();
            if (
              upper !== 'N/A' &&
              !upper.includes('PERMANENT') &&
              !upper.includes('NO EXP') &&
              !upper.includes('UNKNOWN') &&
              upper !== 'LIVE'
            ) {
              const endMs = parseDateToMs(rawEnd);
              if (!isNaN(endMs) && endMs > now) {
                endingSoonCount++;
              }
            }
          }
        }
      }
    }

    const toClaimCount = liveCount - claimedCount;
    const freeRightNowValue = calculateFreeRightNowValue(active, this.claimedMap);

    return {
      liveCount,
      claimedCount,
      toClaimCount,
      endingSoonCount,
      totalClaimedVault: this.claimedDeals.length,
      vaultValueSaved: calculateVaultValue(this.claimedDeals),
      freeRightNowValue,
    };
  }
}

export const dealsStore = new DealsStore();
