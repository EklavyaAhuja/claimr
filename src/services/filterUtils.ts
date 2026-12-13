import { Deal } from '../models/Deal';
import { isDealExpired, isThirdPartyTaskHost, extractSteamAppId, getCanonicalPlatform, isPostRemovedByModerator, parseDateToMs, isFreeToPlayOrTrial, getKnownStore, isLowQualityItchDeal, hasActualArtwork, cleanReviewScoreLabel } from '../utils/dealUtils';
import { expiredFeedService } from './ExpiredFeedService';
import { isEpicMobileDeal } from './EpicMobileHelper';

/**
 * Normalizes title for comparing duplicates
 */
// === TITLE NORMALIZATION (More Aggressive & Accurate) ===
export const normalizeTitle = (title: any): string => {
  if (title === null || title === undefined) return '';
  const str = typeof title === 'string' ? title : String(title);
  if (!str.trim()) return '';
  return str
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, ' ')                        // remove bracket contents (e.g. [Steam])
    .replace(/\([^)]*\)/g, ' ')                          // remove parenthesis contents (e.g. (Game))
    .replace(/\{[^}]*\}/g, ' ')                          // remove curly brace contents
    .replace(/[^a-z0-9]/gi, ' ')                         // replace non-alphanumeric with space
    .replace(/\b(free|giveaways?|giveaway|key|loot|pc|steam|epic|indiegala|gog|itch|stove|alienware|steelseries|100%\s*off|now|available|on reddit|reddit|other|dlc|beta|alpha|game|playtest|starter edition|starter pack|discount|discounts|sale|promo|promotion)\b/gi, ' ')
    .replace(/\s+/g, ' ')                                // collapse multiple spaces
    .trim();
};

// === CLEAN URL ===
export const cleanUrlForKey = (url: string): string => {
  if (!url) return '';
  try {
    const u = new URL(url);
    return (u.hostname + u.pathname).toLowerCase().replace(/\/$/, '');
  } catch {
    return url.toLowerCase().replace(/https?:\/\//, '').replace(/[?#].*$/, '').replace(/\/$/, '');
  }
};

// === PRIMARY PLATFORM (Fixed) ===
export const getPrimaryPlatform = (platforms: string[] | string | undefined): string => {
  let platStr = '';

  if (Array.isArray(platforms)) {
    platStr = platforms.join(' ');
  } else if (typeof platforms === 'string') {
    platStr = platforms;
  }

  const p = platStr.toLowerCase();
  if (p.includes('android') || p.includes('ios') || p.includes('mobile')) return 'mobile';
  if (p.includes('steam')) return 'steam';
  if (p.includes('epic')) return 'epic';
  if (p.includes('gog')) return 'gog';
  if (/\bitch(?:\.io)?\b/i.test(p)) return 'itch';
  if (p.includes('indiegala')) return 'indiegala';
  if (p.includes('stove')) return 'stove';
  if (p.includes('alienware')) return 'alienware';
  if (p.includes('playstation') || p.includes('ps4') || p.includes('ps5')) return 'playstation';
  if (p.includes('xbox')) return 'xbox';

  return p.replace(/[^a-z0-9]/g, '').trim() || 'pc';
};

// All PC storefronts and variants
const PC_STOREFRONTS = new Set([
  'steam', 'epic', 'gog', 'itch', 'indiegala', 'stove', 'alienware', 'steelseries',
  'pc', 'drm-free', 'prime', 'prime gaming', 'amazon', 'ubisoft', 'ea', 'battlenet'
]);

// === UNIQUE KEY GENERATOR (Improved) ===
export const getDealUniqueKey = (deal: Deal): string[] => {
  const keys: string[] = [];
  const rawTitle = deal && deal.title !== undefined && deal.title !== null ? String(deal.title) : '';
  const normTitle = normalizeTitle(rawTitle);
  const isEpicMobile = isEpicMobileDeal(deal);
  const knownStore = getKnownStore(deal);

  // 1. Strongest: GamerPower ID
  if (deal.gamerPowerId) keys.push(isEpicMobile ? `gp_mobile_${deal.gamerPowerId}` : `gp_${deal.gamerPowerId}`);

  // 2. Steam App ID (Universal matching between GamerPower and Reddit)
  const candidateUrls = [
    deal.url,
    deal.storeUrl,
    deal.giveawayUrl,
    (deal as any).openGiveawayUrl,
    (deal as any).open_giveaway_url,
    (deal as any).directStoreUrl,
  ].filter(Boolean) as string[];

  for (const u of candidateUrls) {
    const steamId = extractSteamAppId(u);
    if (steamId) {
      keys.push(`steam_app_${steamId}`);
    }
  }

  // 3. Clean direct store URLs and Epic product slugs
  for (const u of candidateUrls) {
    if (!u.includes('gamerpower.com') && !u.includes('reddit.com') && !u.includes('redd.it')) {
      const cleanUrl = cleanUrlForKey(u);
      if (cleanUrl.length > 5) {
        keys.push(isEpicMobile ? `url_mobile_${cleanUrl}` : `url_${cleanUrl}`);
      }
    }
    if (u.includes('epicgames.com')) {
      const match = u.match(/(?:p|product)\/([a-zA-Z0-9_-]+)/i);
      if (match && match[1]) {
        const rawSlug = match[1].toLowerCase();
        const slugPrefix = isEpicMobile ? 'epic_mobile_slug_' : 'epic_slug_';
        keys.push(`${slugPrefix}${rawSlug}`);
        const baseSlug = rawSlug.split('--')[0];
        if (baseSlug && baseSlug !== rawSlug) {
          keys.push(`${slugPrefix}${baseSlug}`);
        }
      }
    }
  }

  // 4. Collect all canonical platform groups across platforms array and deal.platform
  const platGroups = new Set<string>();
  const specificPlats = new Set<string>();

  if (isEpicMobile) {
    platGroups.add('mobile');
    specificPlats.add('epic_mobile');
  } else {
    const rawPlats = Array.isArray(deal.platforms) ? deal.platforms : (deal.platform ? [deal.platform] : ['PC']);
    for (const p of rawPlats) {
      const canon = getCanonicalPlatform(p);
      platGroups.add(canon);
      specificPlats.add(getPrimaryPlatform(p));
    }
    if (deal.platform) {
      platGroups.add(getCanonicalPlatform(deal.platform));
      specificPlats.add(getPrimaryPlatform(deal.platform));
    }
    if (knownStore) {
      specificPlats.add(knownStore);
    }
  }

  // 5. Core Name + Platform Group combinations
  const words = normTitle.split(' ').filter(w => w.length >= 1);
  const coreName = words.slice(0, 6).join(' ');

  // Base title without subtitle/DLC/Giveaway suffixes (e.g. "Idle Champions of the Forgotten Realms: Morte's Renown Pack Giveaway" -> "idle champion of the forgotten realm")
  const baseTitle = rawTitle.replace(/[:\-–—].*$/, '').replace(/\b(dlc|giveaway|pack|edition|bundle)\b.*$/i, '').trim();
  const baseNorm = normalizeTitle(baseTitle);
  const baseWords = baseNorm.split(' ').filter(w => w.length >= 1);
  const baseCore = baseWords.slice(0, 6).join(' ');

  const titleCores = [coreName];
  if (baseCore.length >= 3 && baseCore !== coreName) {
    titleCores.push(baseCore);
  }

  for (const cName of titleCores) {
    if (cName.length >= 2) {
      // Platform-group keys (e.g. core_voidtrain big catch_xbox, core_voidtrain big catch_pc)
      for (const group of platGroups) {
        keys.push(`core_${cName}_${group}`);
        keys.push(`combo_${cName}_${group}`);
      }

      // Specific store keys (e.g. combo_voidtrain big catch_steam, combo_voidtrain big catch_epic)
      for (const sp of specificPlats) {
        keys.push(`combo_${cName}_${sp}`);
      }
      if (knownStore) {
        const storePrefix = isEpicMobile ? `store_mobile_${cName}_${knownStore}` : `store_${cName}_${knownStore}`;
        const comboPrefix = isEpicMobile ? `combo_mobile_${cName}_${knownStore}` : `combo_${cName}_${knownStore}`;
        keys.push(storePrefix);
        keys.push(comboPrefix);
      }

      // Generic PC fallback for cross-store PC matchups ONLY for non-mobile deals
      const hasPc = !isEpicMobile && (Array.from(platGroups).includes('pc') || Array.from(specificPlats).some(s => PC_STOREFRONTS.has(s)));
      if (hasPc) {
        keys.push(`combo_${cName}_pc_generic`);
      }
    }
  }

  const uniqueKeys = [...new Set(keys)];
  return uniqueKeys;
};

/**
 * Filter deals based on category, platform, claimMethod, showExpired, and text search query.
 */
export function filterDeals(
  deals: Deal[],
  filters: {
    category: string;
    platform: string;
    claimMethod: string;
    showExpired: boolean;
    search: string;
  }
): Deal[] {
  const { category, platform, claimMethod, showExpired, search } = filters;
  const searchLower = (search || '').trim().toLowerCase();

  return (deals || []).filter((deal) => {
    if (!deal) return false;
    // Safely treat title as text. Skip only that one deal if unusable (empty or missing)
    const titleStr = deal.title !== undefined && deal.title !== null ? String(deal.title).trim() : '';
    if (!titleStr) return false;

    // 1. Text Search Heuristics
    if (searchLower.length > 0) {
      const titleMatches = titleStr.toLowerCase().includes(searchLower);
      const descMatches = deal.description ? String(deal.description).toLowerCase().includes(searchLower) : false;
      const platformMatches = deal.platform ? String(deal.platform).toLowerCase().includes(searchLower) : false;

      if (!titleMatches && !descMatches && !platformMatches) {
        return false;
      }
    }

    // 2. Platform Filter (Supports partial matching like Mobile -> Android, iOS)
    if (platform && platform.trim().toLowerCase() !== 'all') {
      const filterPlat = platform.trim().toLowerCase();

      const dealPlats = [
        (deal.platform || '').toLowerCase(),
        ...(Array.isArray(deal.platforms) ? deal.platforms.map((p) => (p || '').toLowerCase()) : []),
        (deal.entrySiteLabel || '').toLowerCase(),
      ];
      const url = (deal.storeUrl || deal.giveawayUrl || deal.url || '').toLowerCase();

      const inst = ((deal as any).instructions || '').toLowerCase();
      const desc = ((deal as any).description || '').toLowerCase();
      const title = (deal.title || '').toLowerCase();
      const allText = `${dealPlats.join(' ')} ${inst} ${desc} ${title} ${url}`;

      const isAlienware =
        dealPlats.some((p) => p.includes('alienware')) ||
        allText.includes('alienware') ||
        allText.includes('arena reward points') ||
        /\b\d+\s*arp\b/i.test(allText) ||
        /\baw-\d+\b/i.test(allText) ||
        url.includes('alienwarearena.com');

      const isIndiegala =
        dealPlats.some((p) => p.includes('indiegala')) ||
        title.includes('indiegala') ||
        url.includes('indiegala.com');

      const isPrime =
        dealPlats.some((p) => p.includes('prime') || p.includes('amazon')) ||
        title.includes('prime gaming') ||
        title.includes('amazon prime') ||
        url.includes('gaming.amazon') ||
        url.includes('primegaming') ||
        url.includes('luna.amazon');

      const isStove =
        dealPlats.some((p) => p.includes('stove')) ||
        url.includes('onstove.com');

      const isLenovo =
        dealPlats.some((p) => p.includes('lenovo')) ||
        url.includes('gaming.lenovo.com') ||
        inst.includes('lenovo');

      const isSteelseries =
        dealPlats.some((p) => p.includes('steelseries')) ||
        url.includes('steelseries.com');

      const isItch =
        dealPlats.some((p) => p.includes('itch')) ||
        title.includes('[itch') ||
        title.includes('itch.io') ||
        url.includes('itch.io');

      const isVR =
        dealPlats.some((p) => p === 'vr' || p.includes('vr')) ||
        title.includes('(rift)') ||
        title.includes('(vr)') ||
        url.includes('oculus.com');

      const isEpic =
        !isAlienware &&
        !isPrime &&
        !isStove &&
        !isLenovo &&
        !isSteelseries &&
        (dealPlats.some((p) => p.includes('epic')) ||
          isEpicMobileDeal(deal) ||
          url.includes('epicgames.com'));

      const isGog =
        !isAlienware &&
        !isIndiegala &&
        !isPrime &&
        !isStove &&
        !isLenovo &&
        !isSteelseries &&
        (dealPlats.some((p) => p.includes('gog')) || url.includes('gog.com'));

      let matchesPlatform = false;
      if (filterPlat === 'mobile') {
        matchesPlatform =
          isEpicMobileDeal(deal) ||
          deal.type === 'mobile_game' ||
          dealPlats.some((p) => ['mobile', 'android', 'ios', 'google play', 'app store'].some((kw) => p.includes(kw))) ||
          url.includes('play.google.com') ||
          url.includes('apps.apple.com');
      } else if (filterPlat === 'itch.io' || filterPlat === 'itch') {
        matchesPlatform = isItch;
      } else if (filterPlat === 'alienware' || filterPlat === 'alienware arena') {
        matchesPlatform = isAlienware;
      } else if (filterPlat === 'indiegala') {
        matchesPlatform = isIndiegala;
      } else if (filterPlat === 'prime' || filterPlat === 'prime gaming') {
        matchesPlatform = isPrime;
      } else if (filterPlat === 'stove') {
        matchesPlatform = isStove;
      } else if (filterPlat === 'steam') {
        if (isEpic || isItch || isVR || isAlienware || isIndiegala || isPrime || isStove || isLenovo || isSteelseries || isGog) {
          matchesPlatform = false;
        } else {
          matchesPlatform = dealPlats.some((p) => p.includes('steam')) || url.includes('steampowered.com') || url.includes('steamcommunity.com');
        }
      } else if (filterPlat === 'epic' || filterPlat === 'epic games') {
        matchesPlatform = isEpic;
      } else if (filterPlat === 'gog') {
        matchesPlatform = isGog;
      } else {
        matchesPlatform = dealPlats.some((p) => p.includes(filterPlat)) || url.includes(filterPlat);
      }

      if (!matchesPlatform) return false;
    }

    // 3. Category/Type Filter (treats "all" identically regardless of capitalization)
    if (category && category.trim().toLowerCase() !== 'all') {
      let matchesCategory = false;
      const catLower = category.trim().toLowerCase();
      if (catLower === 'game') {
        matchesCategory = deal.type === 'full_game' || deal.type === 'mobile_game';
      } else if (catLower === 'dlc') {
        matchesCategory = deal.type === 'dlc' || deal.type === 'item' || deal.type === 'loot';
      } else if (catLower === 'beta') {
        matchesCategory = deal.type === 'beta';
      } else if (catLower === 'mobile game' || catLower === 'mobile') {
        matchesCategory = deal.type === 'mobile_game';
      }

      if (!matchesCategory) return false;
    }

    // 4. Claim Method Filter (treats "all" / "any" identically regardless of capitalization)
    if (claimMethod && claimMethod.trim().toLowerCase() !== 'all' && claimMethod.trim().toLowerCase() !== 'any') {
      const isTask = deal.claimMethod === 'tasks' || isThirdPartyTaskHost(deal);
      let matchesClaim = false;
      const cmLower = claimMethod.trim().toLowerCase();
      if (cmLower === 'one-click' || cmLower === 'one_click') {
        matchesClaim = !isTask;
      } else if (cmLower === 'tasks required' || cmLower === 'tasks') {
        matchesClaim = isTask;
      }

      if (!matchesClaim) return false;
    }

    // 5. Expiry Status Filter
    if (!showExpired) {
      if (deal.expiryStatus === 'EXPIRED' || deal.isExpired) {
        return false;
      }
    }

    return true;
  });
}

// Helper to combine best data from both versions
const enrichDeal = (base: Deal, extra: Deal): Deal => {
  if (isEpicMobileDeal(base) !== isEpicMobileDeal(extra)) {
    return base; // Never merge Epic PC with Epic Mobile!
  }
  // Prefer exact ISO timestamp (e.g. from official Epic API) over placeholder midnight dates (e.g. 23:59:00)
  const isPlaceholder = (s?: string | null) => !s || /(?:23:59:00|23:59:59|00:00:00)/.test(s);
  const candidates = [base.expiresAt, base.endDate, extra.expiresAt, extra.endDate].filter(Boolean) as string[];
  const accurateTimestamp = candidates.find((ts) => !isPlaceholder(ts));
  const fallbackTimestamp = candidates[0];
  const finalExpiry = accurateTimestamp || fallbackTimestamp;

  const mergedExpiresAt = finalExpiry;
  const mergedEndDate = finalExpiry;

  const hasActiveFutureExpiry = Boolean(mergedEndDate && parseDateToMs(mergedEndDate) > Date.now());
  const isPastEndDate = Boolean(mergedEndDate && parseDateToMs(mergedEndDate) <= Date.now());
  const isDirectActiveStore = (base.source === 'epic_promotions' || extra.source === 'epic_promotions') && hasActiveFutureExpiry;

  const isKnownExpired =
    isPastEndDate ||
    base.isExpired === true ||
    base.expiryStatus === 'EXPIRED' ||
    extra.isExpired === true ||
    extra.expiryStatus === 'EXPIRED' ||
    isDealExpired(base) ||
    isDealExpired(extra) ||
    expiredFeedService.isExpired(base) ||
    expiredFeedService.isExpired(extra) ||
    isFreeToPlayOrTrial(base) ||
    isFreeToPlayOrTrial(extra) ||
    isLowQualityItchDeal(base) ||
    isLowQualityItchDeal(extra);

  const expired = isDirectActiveStore ? false : isKnownExpired;

  // Title preference: prefer title without promotional buzzwords like "Discount"
  const preferredTitle =
    (extra.title && !/discount|giveaway|100%\s*off/i.test(extra.title) && /discount|giveaway|100%\s*off/i.test(base.title))
      ? extra.title
      : base.title;

  return {
    ...base,
    title: preferredTitle,
    // Preserve pricing and identifiers
    steamAppId: base.steamAppId || extra.steamAppId,
    originalPrice: base.originalPrice || extra.originalPrice,
    worth: base.worth || extra.worth,
    currentPrice: base.currentPrice || extra.currentPrice,
    // Take better data from Reddit if missing in GamerPower
    description: base.description || extra.description,
    aboutGame: base.aboutGame || extra.aboutGame,
    instructions: base.instructions || extra.instructions,
    developer: base.developer || extra.developer,
    releaseDate: base.releaseDate || extra.releaseDate,
    genres: base.genres || extra.genres,
    achievements: base.achievements || extra.achievements,
    tradingCards: base.tradingCards || extra.tradingCards,
    reviewScore: cleanReviewScoreLabel(
      base.reviewScore || extra.reviewScore,
      base.steamRatingPercent ?? extra.steamRatingPercent
    ),
    steamDbRating: base.steamDbRating || extra.steamDbRating,
    endDate: mergedEndDate,
    expiresAt: mergedExpiresAt,
    isExpired: expired,
    expiryStatus: expired ? 'EXPIRED' : ((base.expiryStatus && base.expiryStatus !== 'UNKNOWN') ? base.expiryStatus : extra.expiryStatus),
    image: base.image || extra.image,
    remainingKeys: base.remainingKeys ?? extra.remainingKeys,
    requiredArp: base.requiredArp ?? extra.requiredArp,
    requiredTier: base.requiredTier || extra.requiredTier,
    entrySiteLabel: base.entrySiteLabel || extra.entrySiteLabel,
    isEntryRequired: base.isEntryRequired || extra.isEntryRequired,
    platform: (extra.platform?.toLowerCase().includes('alienware') || extra.entrySiteLabel?.toLowerCase().includes('alienware'))
      ? 'Alienware Arena'
      : (base.platform?.toLowerCase().includes('alienware') || base.entrySiteLabel?.toLowerCase().includes('alienware'))
        ? 'Alienware Arena'
        : base.platform,
    createdAt: base.createdAt || extra.createdAt,
    publishedAt: base.publishedAt || extra.publishedAt,
    firstSeenAt: base.firstSeenAt || extra.firstSeenAt,
    redditUrl: base.redditUrl || extra.redditUrl || extra.url,
    androidUrl: base.androidUrl || extra.androidUrl,
    iosUrl: base.iosUrl || extra.iosUrl,
  };
};

/**
 * Full merge & enrichment of GamerPower and Reddit deals.
 */
export const mergeAndEnrichDeals = (gpDeals: Deal[], redditDeals: Deal[]): Deal[] => {
  const dealMap = new Map<string, Deal>();
  const keyToPrimaryKeyMap = new Map<string, string>();

  const isUsableDeal = (deal: any): boolean => {
    if (!deal) return false;
    const t = deal.title !== undefined && deal.title !== null ? String(deal.title).trim() : '';
    return t.length > 0;
  };

  // Filter out any removed or unusable deals upfront
  const cleanGpDeals = (gpDeals || []).filter(deal => isUsableDeal(deal) && !isPostRemovedByModerator(deal));
  const cleanRedditDeals = (redditDeals || []).filter(deal => isUsableDeal(deal) && !isPostRemovedByModerator(deal));

  // GamerPower and Epic Official deals first (with intra-feed deduplication)
  cleanGpDeals.forEach(deal => {
    const keys = getDealUniqueKey(deal);
    const isDealMobile = isEpicMobileDeal(deal);
    const dealStore = getKnownStore(deal);
    let matchedPrimaryKey: string | null = null;
    for (const key of keys) {
      if (keyToPrimaryKeyMap.has(key)) {
        const potentialPrimaryKey = keyToPrimaryKeyMap.get(key)!;
        const existing = dealMap.get(potentialPrimaryKey);
        if (existing) {
          if (isEpicMobileDeal(existing) !== isDealMobile) {
            continue; // Don't merge across PC & Mobile!
          }
          const existingStore = getKnownStore(existing);
          if (existingStore && dealStore && existingStore !== dealStore) {
            const existingPlat = (existing.platform || '').toLowerCase().trim();
            const dPlat = (deal.platform || '').toLowerCase().trim();
            const sameExplicitPlat = existingPlat.length > 0 && existingPlat === dPlat;
            if (!sameExplicitPlat) {
              continue; // Two different, clearly known PC stores: treat as separate cards!
            }
          }
        }
        matchedPrimaryKey = potentialPrimaryKey;
        break;
      }
    }

    if (matchedPrimaryKey && dealMap.has(matchedPrimaryKey)) {
      // Intra-feed duplicate found (e.g. GamerPower deal matching Epic official promo)
      const existing = dealMap.get(matchedPrimaryKey)!;
      const merged = enrichDeal(existing, deal);
      dealMap.set(matchedPrimaryKey, merged);
      keys.forEach(k => keyToPrimaryKeyMap.set(k, matchedPrimaryKey!));
    } else {
      const primaryKey = keys[0] || `gp_${deal.gamerPowerId || Date.now()}`;
      dealMap.set(primaryKey, { ...deal, source: deal.source || 'gamerpower' });
      keys.forEach(k => keyToPrimaryKeyMap.set(k, primaryKey));
    }
  });

  // Reddit enrichment / addition
  cleanRedditDeals.forEach(redditDeal => {
    if (isPostRemovedByModerator(redditDeal)) {
      return;
    }

    const keys = getDealUniqueKey(redditDeal);
    const isRedditMobile = isEpicMobileDeal(redditDeal);
    const redditStore = getKnownStore(redditDeal);
    let matchedPrimaryKey: string | null = null;

    for (const key of keys) {
      if (keyToPrimaryKeyMap.has(key)) {
        const potentialPrimaryKey = keyToPrimaryKeyMap.get(key)!;
        const existing = dealMap.get(potentialPrimaryKey);
        if (existing) {
          if (isEpicMobileDeal(existing) !== isRedditMobile) {
            continue; // Don't merge across PC & Mobile!
          }
          const existingStore = getKnownStore(existing);
          if (existingStore && redditStore && existingStore !== redditStore) {
            const existingPlat = (existing.platform || '').toLowerCase().trim();
            const rPlat = (redditDeal.platform || '').toLowerCase().trim();
            const sameExplicitPlat = existingPlat.length > 0 && existingPlat === rPlat;
            if (!sameExplicitPlat) {
              continue; // Two different, clearly known PC stores: treat as separate cards!
            }
          }
        }
        matchedPrimaryKey = potentialPrimaryKey;
        break;
      }
    }

    // Dynamic token containment fallback for multi-DLC, multi-game bundle or subtitle variants (e.g. Voidtrain Big Catch)
    if (!matchedPrimaryKey) {
      const redditCanonPlat = isRedditMobile ? 'mobile' : getCanonicalPlatform(redditDeal.platforms ? redditDeal.platforms[0] : (redditDeal.platform || ''));
      const redditNorm = normalizeTitle(redditDeal.title);
      const redditWords = redditNorm.split(' ').filter(w => w.length >= 1);

      if (redditWords.length >= 2 || redditNorm.length >= 3) {
        for (const [primaryKey, existing] of dealMap.entries()) {
          if (isEpicMobileDeal(existing) !== isRedditMobile) continue; // Never match PC with Mobile

          const existingStore = getKnownStore(existing);
          if (existingStore && redditStore && existingStore !== redditStore) {
            const existingPlat = (existing.platform || '').toLowerCase().trim();
            const rPlat = (redditDeal.platform || '').toLowerCase().trim();
            const sameExplicitPlat = existingPlat.length > 0 && existingPlat === rPlat;
            if (!sameExplicitPlat) {
              continue; // Two different, clearly known PC stores: treat as separate cards!
            }
          }

          const existingPlats = Array.isArray(existing.platforms) ? existing.platforms : [existing.platform || ''];
          const existingCanonPlats = existingPlats.map(getCanonicalPlatform);
          const platMatch = existingCanonPlats.includes(redditCanonPlat);

          if (!platMatch) continue;

          const existingNorm = normalizeTitle(existing.title);
          if (existingNorm.length < 3) continue;

          // 1. Direct title containment (e.g. "The Green Light & The Black Within" contains "The Black Within")
          if (redditNorm.includes(existingNorm) || existingNorm.includes(redditNorm)) {
            matchedPrimaryKey = primaryKey;
            break;
          }

          // 2. High token overlap
          const existingWords = existingNorm.split(' ').filter(w => w.length >= 1);
          if (existingWords.length < 2) continue;

          const shorter = existingWords.length <= redditWords.length ? existingWords : redditWords;
          const longer = existingWords.length <= redditWords.length ? redditWords : existingWords;

          const matchCount = shorter.filter(w => longer.includes(w)).length;
          if (shorter[0] === longer[0] && matchCount >= shorter.length) {
            matchedPrimaryKey = primaryKey;
            break;
          }
        }
      }
    }

    if (matchedPrimaryKey) {
      const existing = dealMap.get(matchedPrimaryKey)!;
      if (isPostRemovedByModerator(existing) || isPostRemovedByModerator(redditDeal)) {
        dealMap.delete(matchedPrimaryKey);
      } else {
        const enriched = enrichDeal(existing, redditDeal);
        if (isPostRemovedByModerator(enriched)) {
          dealMap.delete(matchedPrimaryKey);
        } else {
          dealMap.set(matchedPrimaryKey, enriched);
        }
      }
    } else {
      const primaryKey = keys[0] || `reddit_${Date.now()}`;
      dealMap.set(primaryKey, { ...redditDeal, source: 'reddit' });
      keys.forEach(k => keyToPrimaryKeyMap.set(k, primaryKey));
    }
  });

  return Array.from(dealMap.values())
    .filter(deal => !isPostRemovedByModerator(deal) && !isDealExpired(deal) && !deal.isExpired && deal.expiryStatus !== 'EXPIRED' && !expiredFeedService.isExpired(deal) && !isFreeToPlayOrTrial(deal) && !isLowQualityItchDeal(deal))
    .sort((a, b) => {
      const aTime = a.publishedAt ?? a.createdAt ?? a.firstSeenAt ?? 0;
      const bTime = b.publishedAt ?? b.createdAt ?? b.firstSeenAt ?? 0;
      if (bTime !== aTime) return bTime - aTime;
      return String(a?.title || '').localeCompare(String(b?.title || ''), undefined, { sensitivity: 'base' });
    });
};

/**
 * Merges existing deals with incoming new deals and deduplicates/enriches them.
 */
export const mergeAndDeduplicateDeals = (existing: Deal[], incoming: Deal[]): Deal[] => {
  return mergeAndEnrichDeals(existing, incoming);
};
