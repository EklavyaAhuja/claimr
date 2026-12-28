import { Platform } from 'react-native';
import { Deal } from '../models/Deal';
import { expiredFeedService } from '../services/ExpiredFeedService';

const ITCH_CONFIG = {
  MIN_ORIGINAL_PRICE: 5.0,
};

/**
 * Computes the exact UTC ISO expiry date string for Epic Games' weekly Thursday giveaway.
 * Epic giveaways run Thursday 15:00:00 UTC (8:30 PM IST) to Thursday 15:00:00 UTC.
 */
export function getEpicWeeklyExpiry(referenceDateMs: number = Date.now()): string {
  const d = new Date(referenceDateMs);
  const currentDay = d.getUTCDay(); // 0 is Sunday, 4 is Thursday
  const currentHour = d.getUTCHours();

  let daysUntilThursday = (4 - currentDay + 7) % 7;
  // If today is Thursday:
  if (daysUntilThursday === 0) {
    // Epic weekly promotions change strictly at 16:00:00 UTC on Thursday!
    if (currentHour >= 16) {
      daysUntilThursday = 7;
    }
  }

  const expiry = new Date(Date.UTC(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate() + daysUntilThursday,
    16, 0, 0, 0
  ));
  return expiry.toISOString();
}

/**
 * Normalizes any Epic Games end date (PC or Mobile) so that:
 * 1. If it has a date (e.g. from GamerPower "2026-10-22 23:59:00"), the time is aligned to 16:00:00.000Z.
 * 2. If it is null/undefined/N/A, returns null (never invent a fake future Thursday timer).
 */
export function normalizeEpicEndDate(rawDate?: string | null): string | null {
  if (!rawDate || rawDate.trim() === '' || rawDate.toUpperCase() === 'N/A') {
    return null;
  }
  const s = rawDate.trim();
  const match = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (match) {
    const hasTime = match[4] !== undefined;
    const hh = Number(match[4]);
    const mm = Number(match[5]);
    const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s);
    const isPlaceholderClock = !hasTime || (!hasTz && ((hh === 23 && mm === 59) || (hh === 0 && mm === 0)));
    if (!isPlaceholderClock) {
      const parsed = parseDateToMs(s);
      if (!isNaN(parsed)) return new Date(parsed).toISOString();
    }
    const year = parseInt(match[1], 10);
    const month = parseInt(match[2], 10) - 1;
    const day = parseInt(match[3], 10);
    return new Date(Date.UTC(year, month, day, 16, 0, 0, 0)).toISOString();
  }
  return null;
}

/**
 * Robust Hermes-safe date parser that maps date strings to Unix milliseconds.
 * Returns NaN for empty, missing, or unparseable dates (never Date.now() to prevent false expirations).
 */
export function parseDateToMs(dateStr?: string | null): number {
  if (!dateStr || typeof dateStr !== 'string') {
    return NaN;
  }
  const trimmed = dateStr.trim();
  if (
    trimmed === '' ||
    trimmed.toUpperCase() === 'N/A' ||
    trimmed.toUpperCase().includes('PERMANENT') ||
    trimmed.toUpperCase().includes('NO EXP') ||
    trimmed.toUpperCase().includes('UNKNOWN') ||
    trimmed.toUpperCase() === 'LIVE'
  ) {
    return NaN;
  }
  try {
    let normalized = trimmed;

    // Check if the date string is a placeholder (ending in 23:59:00, 23:59:59, or 00:00:00)
    // We match this regardless of whether there is an offset/timezone suffix at the end (like Z or +00:00)
    const isPlaceholder = /[\sT](?:23:59:00|23:59:59|00:00:00)/.test(normalized);

    if (isPlaceholder) {
      const match = normalized.match(/^(\d{4})-(\d{2})-(\d{2})[\sT](\d{2}):(\d{2}):(\d{2})/);
      if (match) {
        const year = parseInt(match[1], 10);
        const month = parseInt(match[2], 10) - 1;
        const day = parseInt(match[3], 10);
        const hour = parseInt(match[4], 10);
        const minute = parseInt(match[5], 10);
        const second = parseInt(match[6], 10);
        const localTime = new Date(year, month, day, hour, minute, second).getTime();
        if (!isNaN(localTime)) return localTime;
      }
    }

    // Force UTC timezone for date-times lacking offset suffixes (skip for placeholders)
    if (!isPlaceholder) {
      if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}$/.test(normalized)) {
        normalized = normalized.replace(' ', 'T') + 'Z';
      } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(normalized)) {
        normalized = normalized + 'Z';
      }
    }

    const t = Date.parse(normalized);
    if (!isNaN(t)) return t;

    const withT = normalized.replace(' ', 'T');
    const t2 = Date.parse(withT);
    if (!isNaN(t2)) return t2;

    const match = normalized.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/);
    if (match) {
      const year = parseInt(match[1], 10);
      const month = parseInt(match[2], 10) - 1;
      const day = parseInt(match[3], 10);
      const hour = parseInt(match[4], 10);
      const minute = parseInt(match[5], 10);
      const second = parseInt(match[6], 10);
      const utc = Date.UTC(year, month, day, hour, minute, second);
      if (!isNaN(utc)) return utc;
    }
  } catch (e) {
    console.warn('[dealUtils] Date parsing failed for:', dateStr, e);
  }
  return NaN;
}

/**
 * Determines if a deal has expired using client-side validation.
 */
export const isDealExpired = (deal?: Deal | null): boolean => {
  if (!deal) return false;
  if (deal.isExpired === true) return true;
  if (deal.expiryStatus === 'EXPIRED') return true;

  // Free-to-play, free weekend, trial, or delisted titles must never appear
  if (isFreeToPlayOrTrial(deal)) {
    return true;
  }

  // Low-quality / non-qualifying itch.io giveaways must never appear
  if (isLowQualityItchDeal(deal)) {
    return true;
  }

  // Check Reddit link flair text directly
  const anyDeal = deal as any;
  const flair = (deal.flair || anyDeal.link_flair_text || '').toLowerCase();
  if (
    flair.includes('expired') ||
    flair.includes('ended') ||
    flair.includes('out of keys') ||
    flair.includes('dead') ||
    flair.includes('rule violation') ||
    flair.includes('rule break') ||
    flair.includes('free to play') ||
    flair.includes('f2p') ||
    flair.includes('always free') ||
    flair.includes('delisted') ||
    flair.includes('weekend')
  ) {
    return true;
  }

  const pubTime = deal.publishedAt || deal.createdAt;

  // Check ExpiredFeedService (flair:Expired on FGF Reddit cross-matched by ID, title, and Steam ID)
  if (expiredFeedService.isExpired(deal)) {
    return true;
  }

  // Check current price: If current price is not 0 (not Free, not $0, not 0), then it's expired or fake
  // ONLY for direct storefront claims (e.g. directly on Steam / Epic Store without third-party tasks/keys)
  const isTaskOrThirdParty = deal.isEntryRequired || deal.claimMethod === 'tasks';
  const urlCombined = `${deal.url || ''} ${deal.giveawayUrl || ''} ${deal.storeUrl || ''} ${deal.platform || ''}`.toLowerCase();
  const isThirdPartyHost =
    urlCombined.includes('alienwarearena.com') ||
    urlCombined.includes('gaming.lenovo.com') ||
    urlCombined.includes('lenovo.com') ||
    urlCombined.includes('gleam.io') ||
    urlCombined.includes('givee.club') ||
    urlCombined.includes('steelseries.com') ||
    urlCombined.includes('keyhub.com') ||
    urlCombined.includes('grabfreegame.com') ||
    urlCombined.includes('simplo.gg') ||
    urlCombined.includes('opiumpulses.com') ||
    urlCombined.includes('giveaway.su');

  const isDirectStoreDeal = !isTaskOrThirdParty && !isThirdPartyHost && (urlCombined.includes('steampowered.com') || urlCombined.includes('epicgames.com'));

  if (isDirectStoreDeal && deal.currentPrice) {
    const p = deal.currentPrice.toLowerCase().trim();
    if (p && p !== 'free' && p !== '$0' && p !== '$0.00' && p !== '0' && p !== '0.00') {
      const match = p.match(/(\d+[.,]?\d*)/);
      if (match) {
        const numeric = parseFloat(match[1].replace(',', '.'));
        if (numeric > 0) {
          return true; // Non-zero price means direct store promotion ended!
        }
      }
    }
  }

  // Check date string expiry
  const dateStr = deal.expiresAt || deal.endDate;
  const isEpic = (deal.platform || '').toLowerCase().includes('epic') || (deal.url || '').toLowerCase().includes('epicgames.com');
  const isNa = !dateStr || dateStr.toUpperCase() === 'N/A' || dateStr.trim() === '';

  if (
    dateStr &&
    !isNa &&
    !dateStr.toUpperCase().includes('PERMANENT') &&
    !dateStr.toUpperCase().includes('NO EXP')
  ) {
    const effectiveDateStr = isEpic ? (normalizeEpicEndDate(dateStr) || dateStr) : dateStr;
    const endTime = parseDateToMs(effectiveDateStr);
    if (!isNaN(endTime) && endTime <= Date.now()) {
      return true;
    }
  }

  // Epic Games weekly giveaways without a verified future end date expire 7 days after publication
  if (isEpic && isNa) {
    const pubTime = deal.publishedAt || deal.createdAt;
    if (pubTime && typeof pubTime === 'number') {
      const ageDays = (Date.now() - pubTime) / (1000 * 60 * 60 * 24);
      if (ageDays > 7) {
        return true;
      }
    } else {
      // If an Epic giveaway has no end date and no publication date, it is stale
      return true;
    }
  }

  // Check staleness by published date: keep IndieGala active; expire stale >25d itch.io deals
  const plat = (deal.platform || '').toLowerCase();
  const urlLower = (deal.url || deal.giveawayUrl || deal.storeUrl || '').toLowerCase();
  const isItchOnly = plat.includes('itch') || urlLower.includes('itch.io');

  if (pubTime && typeof pubTime === 'number') {
    const ageDays = (Date.now() - pubTime) / (1000 * 60 * 60 * 24);
    if (isItchOnly && ageDays > 25) {
      return true;
    }
    if (ageDays > 60 && dateStr && !dateStr.toUpperCase().includes('PERMANENT')) {
      return true;
    }
  }

  // Check generic post title markers added by users/moderators
  const t = String(deal.title || '').toLowerCase();
  if (t.includes('[expired]') || t.includes('(expired)') || t.includes('expired:')) {
    return true;
  }

  return false;
};

/**
 * Dynamically checks third-party key giveaway hosts (Alienware Arena, Lenovo Legion, Gleam, Givee, SteelSeries, Keyhub)
 * to determine whether keys are depleted or the campaign has ended.
 */
export async function checkGiveawayHostExpiry(rawUrl?: string | null): Promise<boolean> {
  return expiredFeedService.checkGiveawayHostExpiry(rawUrl);
}

/**
 * Returns a human-readable countdown string for the time remaining.
 * For Epic Games weekly giveaways, normalizes to Thursday 15:00 UTC and ensures time never exceeds 7 days.
 */
export const getTimeLeft = (endDate: string | null | undefined, platform?: string): string => {
  if (!endDate || endDate.trim() === '' || endDate.toUpperCase() === 'N/A') {
    return "No expiry";
  }

  const endTime = parseDateToMs(endDate);
  if (isNaN(endTime)) return "No expiry";

  const now = Date.now();
  const diffMs = endTime - now;

  if (diffMs <= 0) return "Expired";

  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  const diffMinutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));

  if (diffHours >= 24) {
    const days = Math.floor(diffHours / 24);
    if (days > 30) {
      return "Ongoing";
    }
    const remHours = diffHours % 24;
    return `${days}d ${remHours}h left`;
  } else if (diffHours >= 1) {
    return `${diffHours}h ${diffMinutes}m left`;
  } else {
    return `${diffMinutes}m left`;
  }
};

export const STORE_DOMAINS = [
  'steampowered.com',
  'steamcommunity.com',
  'epicgames.com',
  'gog.com',
  'itch.io',
  'playstation.com',
  'sony.com',
  'xbox.com',
  'microsoft.com',
  'ubisoft.com',
  'ea.com',
  'origin.com',
  'indiegala.com',
  'gaming.amazon.com',
  'amazon.com',
  'onstove.com',
  'stove.com',
  'blizzard.com',
  'battle.net',
  'rockstargames.com',
  'play.google.com',
  'apps.apple.com',
];

export function isStoreHost(giveawayUrl?: string | null): boolean {
  if (!giveawayUrl) return false;
  let hostname = '';
  try {
    const parsed = new URL(giveawayUrl);
    hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    const match = giveawayUrl.match(/https?:\/\/(?:www\.)?([^\/\s]+)/i);
    hostname = match ? match[1].toLowerCase() : '';
  }
  if (!hostname) return false;

  return STORE_DOMAINS.some((domain) => hostname === domain || hostname.endsWith('.' + domain));
}

/**
 * Identifies the specific, clearly known PC storefront for a deal (e.g. steam, epic, gog, itch).
 * Returns null if the storefront is generic or unspecified (e.g. generic PC / unknown giveaway).
 */
export function getKnownStore(deal: any): string | null {
  if (!deal) return null;
  const urls = [
    deal.url,
    deal.storeUrl,
    deal.giveawayUrl,
    deal.openGiveawayUrl,
    deal.open_giveaway_url,
    deal.directStoreUrl,
  ].filter(Boolean).join(' ').toLowerCase();

  const plat = [
    deal.platform || '',
    ...(Array.isArray(deal.platforms) ? deal.platforms : []),
    deal.entrySiteLabel || '',
  ].join(' ').toLowerCase();

  const allText = `${urls} ${plat} ${deal.instructions || ''} ${deal.description || ''} ${deal.title || ''}`.toLowerCase();

  // 1. External key drop hosts and giveaway platforms take highest priority to avoid misclassifying as destination store (e.g. Steam)
  if (urls.includes('alienwarearena.com') || allText.includes('alienware') || allText.includes('arena reward points') || /\b\d+\s*arp\b/i.test(allText) || /\baw-\d+\b/i.test(allText)) return 'alienware';
  if (urls.includes('indiegala.com') || allText.includes('indiegala')) return 'indiegala';
  if (urls.includes('gaming.lenovo.com') || allText.includes('lenovo legion') || allText.includes('gaming.lenovo')) return 'lenovo';
  if (urls.includes('steelseries.com') || allText.includes('steelseries')) return 'steelseries';
  if (urls.includes('onstove.com') || allText.includes('stove') || allText.includes('smilegate')) return 'stove';
  if (urls.includes('gaming.amazon') || urls.includes('primegaming') || allText.includes('prime gaming') || allText.includes('amazon prime') || isPrimeDeal(deal)) return 'prime';
  if (urls.includes('itch.io') || /\bitch(?:\.io)?\b/i.test(plat)) return 'itch';
  if (plat === 'vr' || plat.includes('vr') || allText.includes('(rift)') || urls.includes('oculus.com')) return 'vr';

  // 2. Direct storefront URLs take second priority
  if (urls.includes('epicgames.com') || isEpicMobileDeal(deal)) return 'epic';
  if (urls.includes('gog.com')) return 'gog';
  if (urls.includes('steampowered.com') || urls.includes('steamcommunity.com')) return 'steam';
  if (urls.includes('ubisoft.com') || urls.includes('ubi.com')) return 'ubisoft';
  if (urls.includes('ea.com') || urls.includes('origin.com')) return 'ea';
  if (urls.includes('battle.net') || urls.includes('blizzard.com')) return 'battlenet';

  // 3. Explicit platform tags
  if (/\bepic(?:\s*games)?\b/i.test(plat)) return 'epic';
  if (/\bgog\b/i.test(plat)) return 'gog';
  if (/\bsteam\b/i.test(plat)) return 'steam';
  if (/\bubisoft\b/i.test(plat)) return 'ubisoft';
  if (/\b(origin|ea app)\b/i.test(plat)) return 'ea';
  if (/\bbattle\.?net\b/i.test(plat)) return 'battlenet';

  // 4. Fallback: if no direct store was detected and deal has a steamAppId and no conflicting store
  if (deal.steamAppId && !plat.includes('mobile') && !plat.includes('epic') && !plat.includes('itch') && !plat.includes('vr')) return 'steam';

  return null;
}

/**
 * Canonical user-facing display name for a deal's store/source.
 * E.g. "Steam", "Epic Games", "GOG", "itch.io", "Alienware Arena", "Stove", "Prime Gaming".
 */
export function getStoreDisplayName(dealOrPlatform?: any): string {
  if (!dealOrPlatform) return 'Game';
  let p = '';
  let deal: any = null;
  if (typeof dealOrPlatform === 'object') {
    deal = dealOrPlatform;
    if (isPrimeDeal(deal)) {
      return 'Prime Gaming';
    }
    p = `${deal.entrySiteLabel || ''} ${deal.platform || ''} ${deal.source || ''} ${deal.instructions || ''} ${deal.title || ''} ${deal.url || ''} ${deal.giveawayUrl || ''}`.toLowerCase();
  } else {
    p = String(dealOrPlatform).toLowerCase();
  }
  if (p.includes('prime') || p.includes('amazon')) return 'Prime Gaming';
  if (
    deal?.entrySiteLabel?.toLowerCase().includes('alienware') ||
    deal?.platform?.toLowerCase().includes('alienware') ||
    p.includes('alienware') ||
    p.includes('alienwarearena.com') ||
    p.includes('arena reward points') ||
    /\barp\b/i.test(p) ||
    /\baw-\d+\b/i.test(p)
  ) {
    return 'Alienware Arena';
  }
  if (p.includes('lenovo') || p.includes('legion')) return 'Lenovo Legion';
  if (p.includes('stove') || p.includes('smilegate')) return 'Stove';
  if (p.includes('steelseries')) return 'SteelSeries';
  if (p.includes('indiegala') || deal?.url?.toLowerCase().includes('indiegala.com') || deal?.giveawayUrl?.toLowerCase().includes('indiegala.com')) return 'IndieGala';
  if (/\bitch(?:\.io)?\b/i.test(p) || deal?.url?.toLowerCase().includes('itch.io') || deal?.giveawayUrl?.toLowerCase().includes('itch.io')) return 'itch.io';
  if (/\b(vr|rift|oculus|meta quest|vive)\b/i.test(deal?.platform || '') || /\b(rift|oculus)\b/i.test(deal?.title || '') || deal?.url?.toLowerCase().includes('oculus.com')) return 'VR';
  if (p.includes('epic') || isEpicMobileDeal(deal)) return 'Epic Games';
  if (p.includes('gog')) return 'GOG';
  if (p.includes('steam')) return 'Steam';
  if (p.includes('playstation') || p.includes('ps4') || p.includes('ps5')) return 'PlayStation';
  if (p.includes('xbox')) return 'Xbox';
  if (p.includes('apple') || p.includes('ios')) return 'App Store';
  if (p.includes('google play') || p.includes('android')) return 'Google Play';
  if (typeof dealOrPlatform === 'string') return dealOrPlatform.split('/')[0].trim();
  return (deal?.platform || deal?.source || 'Game').split('/')[0].trim();
}

const KEY_STORE_OR_TASK_HOSTS = [
  'alienware',
  'steelseries',
  'gaming.lenovo.com',
  'lenovo legion',
  'gleam.io',
  'gleam',
  'givee.club',
  'givee',
  'keylol',
  'grabfreegame',
  'opiumpulses',
  'gamehag',
  'giveaway.su',
  'giveawaysu',
  'simplo.gg',
  'fanatical.com',
  'humblebundle.com',
  'greenmangaming.com',
  'gamesplanet.com',
  'wingamestore.com',
  'focus-entmt.com',
];

const TASK_REQUIREMENT_PATTERN =
  /\b(?:link\s+(?:a\s+valid\s+|your\s+)?(?:steam|epic|gog|twitch|discord|ubisoft|ea)\s+account|steam\s+linking|subscribe\s+to\s+(?:their|our|the)?\s*newsletter|newsletter\s+(?:subscription|sign[- ]?up)|redeem\s+(?:your\s+)?(?:steam|epic|gog)\s+key|activate\s+a\s+product\s+on\s+steam)\b|\[tasks\]|\(tasks\)/i;

export function isThirdPartyTaskHost(dealOrText: any): boolean {
  if (!dealOrText) return false;
  let text = '';
  if (typeof dealOrText === 'string') {
    text = dealOrText.toLowerCase();
  } else {
    const plat = (dealOrText.platform || '').toLowerCase();
    const plats = Array.isArray(dealOrText.platforms) ? dealOrText.platforms.join(' ').toLowerCase() : '';
    const title = (dealOrText.title || '').toLowerCase();
    const desc = (dealOrText.description || '').toLowerCase();
    const inst = (dealOrText.instructions || '').toLowerCase();
    const steps = Array.isArray(dealOrText.claimSteps) ? dealOrText.claimSteps.join(' ').toLowerCase() : '';
    const url = (dealOrText.open_giveaway_url || dealOrText.giveawayUrl || dealOrText.url || dealOrText.storeUrl || '').toLowerCase();
    text = `${plat} ${plats} ${title} ${desc} ${inst} ${steps} ${url}`;
  }

  return KEY_STORE_OR_TASK_HOSTS.some((h) => text.includes(h));
}

const JUNK_TASK_HOSTS = [
  'givee.club',
  'givee',
  'gleam.io',
  'gleam',
  'grabfreegame',
  'grabfreegames',
  'giveaway.su',
  'giveawaysu',
  'opiumpulses',
  'gamehag',
  'simplo.gg',
  'keylol',
  'keyhub',
  'bananatic',
  'vloot.io',
];

const JUNK_FLAIR_REGEX = /\b(tasks|task|level 1\+|level 2\+|steam level|social media|vk)\b/i;

const FREE_TO_PLAY_OR_TRIAL_REGEX = /\b(?:free[- ]to[- ]play|free\s*2\s*play|\bf2p\b|always[- ]free|permanently[- ]free|free[- ]weekend|play[- ]for[- ]free|free[- ]play[- ]weekend|play[- ]for[- ]a[- ]limited[- ]time|limited[- ]time[- ]play|free[- ]to[- ]try|free[- ]trial|limited[- ]time[- ]trial|\btrial\b|trial[- ]period|\bdemo\b|standalone[- ]demo|delisted[- ]game|delisted[- ]title|\bdelisted\b|\broblox\b|playtest|playtests|open\s*playtest|closed\s*playtest|tech\s*demo|alpha\s*test|beta\s*test|gamerpower\s+(?:mobile\s+)?(?:app|client|beta))\b/i;

/**
 * Checks if a deal is permanently free, free with no real discount, a free weekend,
 * a trial, an unreleased playtest, or a delisted game. Such games must never appear in the feed or trigger notifications.
 * Only real limited-time giveaways (normally costs money, currently 100% off) are permitted.
 * If status cannot be determined due to missing data/check failure, returns false (keep rather than hide).
 */
export function isFreeToPlayOrTrial(dealOrText: any): boolean {
  if (!dealOrText) return false;

  let text = '';
  let flair = '';
  let originalPriceStr: string | undefined;
  let worthStr: string | undefined;
  let isExplicitF2P = false;

  if (typeof dealOrText === 'string') {
    text = dealOrText.toLowerCase();
  } else {
    const title = String(dealOrText.cleanTitle || dealOrText.title || '');
    const desc = String(dealOrText.description || dealOrText.selftext || dealOrText.aboutGame || '');
    const inst = String(dealOrText.instructions || '');
    const url = String(dealOrText.open_giveaway_url || dealOrText.giveawayUrl || dealOrText.url || dealOrText.link || '');
    flair = String(dealOrText.flair || dealOrText.link_flair_text || '').toLowerCase();
    originalPriceStr = dealOrText.originalPrice || dealOrText.normalPrice;
    worthStr = dealOrText.worth;
    isExplicitF2P = dealOrText.isFreeToPlay === true;

    text = `${title} ${desc} ${inst} ${url}`.toLowerCase();
  }

  // 1. Explicit flag from Steam/store enricher (ignore legacy false-positive F2P if Admin approved a paid promo)
  const hasNonZeroOrig = (() => {
    const raw = String(originalPriceStr || worthStr || '').replace(/[^0-9.]/g, '');
    const num = parseFloat(raw);
    return Number.isFinite(num) && num > 0;
  })();
  const isAdminApproved = typeof dealOrText === 'object' && dealOrText !== null && Boolean((dealOrText as any).hasAdminOverride);
  if (isExplicitF2P && !(isAdminApproved && hasNonZeroOrig)) {
    return true;
  }

  // 2. Flair checks (FGF / Reddit flairs)
  if (flair && FREE_TO_PLAY_OR_TRIAL_REGEX.test(flair)) {
    return true;
  }

  // 3. Title / text keyword checks (free-to-play, free weekend, trial, delisted, f2p, playtests, etc.)
  if (FREE_TO_PLAY_OR_TRIAL_REGEX.test(text)) {
    // Limited key drops from dedicated reward portals (Alienware, Lenovo, Gleam, Keyhub)
    // with actual keys are allowed as valid key giveaways even if they are for a beta key.
    const isDedicatedKeyPortal =
      typeof dealOrText === 'object' &&
      dealOrText !== null &&
      (dealOrText.claimMethod === 'keys' || Boolean(dealOrText.entrySiteLabel) || Boolean(dealOrText.isEntryRequired));
    if (isDedicatedKeyPortal && !text.includes('free-to-play') && !text.includes('f2p') && !text.includes('free weekend')) {
      return false;
    }
    return true;
  }

  // 4. Zero normal/original price check: If originalPrice or worth is explicitly $0, $0.00, or 0,
  // it has no real price (permanently free with no discount).
  // Note: If data is missing/undefined/N/A, keep it rather than hide it.
  const checkZeroPrice = (val?: string | null): boolean => {
    if (!val || typeof val !== 'string') return false;
    const trimmed = val.trim().toLowerCase();
    if (trimmed === 'free' || trimmed === '$0' || trimmed === '$0.00' || trimmed === '0' || trimmed === '0.00') {
      return true;
    }
    const match = trimmed.match(/^[$€£]?\s*(\d+[.,]?\d*)/);
    if (match) {
      const num = parseFloat(match[1].replace(',', '.'));
      if (num === 0) return true;
    }
    return false;
  };

  if (checkZeroPrice(originalPriceStr)) {
    return true;
  }
  if (checkZeroPrice(worthStr)) {
    return true;
  }

  return false;
}

/**
 * Detects spam/task giveaways like Givee, Gleam, GrabFreeGames, GiveawaySu, etc.
 * which should be purged completely from the app feeds and notifications.
 */
export function isJunkOrTaskGiveaway(dealOrText: any): boolean {
  if (!dealOrText) return false;
  let text = '';
  let flair = '';
  let title = '';
  if (typeof dealOrText === 'string') {
    text = dealOrText.toLowerCase();
    title = text;
  } else {
    const plat = String(dealOrText.platform || '').toLowerCase();
    const plats = Array.isArray(dealOrText.platforms) ? dealOrText.platforms.join(' ').toLowerCase() : '';
    title = String(dealOrText.cleanTitle || dealOrText.title || '').toLowerCase();
    const desc = String(dealOrText.description || dealOrText.selftext || '').toLowerCase();
    const inst = String(dealOrText.instructions || '').toLowerCase();
    const url = String(dealOrText.open_giveaway_url || dealOrText.giveawayUrl || dealOrText.url || '').toLowerCase();
    flair = String(dealOrText.flair || dealOrText.link_flair_text || '').toLowerCase();
    text = `${plat} ${plats} ${title} ${desc} ${inst} ${url}`;
  }

  // Self-promotional client/app downloads (e.g. GamerPower Mobile App) are not games
  if (/\bgamerpower\s+(?:mobile\s+)?(?:app|client|beta)\b/i.test(title) || /\bgamerpower\s+mobile\s+app\b/i.test(text)) {
    return true;
  }

  if (JUNK_TASK_HOSTS.some((h) => text.includes(h) || flair.includes(h))) {
    return true;
  }
  if (flair && JUNK_FLAIR_REGEX.test(flair)) {
    return true;
  }
  if (/\[tasks\]|\(tasks\)/i.test(text)) {
    return true;
  }
  return false;
}

/**
 * Checks whether a deal originates from itch.io.
 */
export function isItchDeal(deal?: any): boolean {
  if (!deal) return false;
  const plat = String(deal.platform || '').toLowerCase();
  if (plat === 'itch.io' || plat === 'itch' || plat.includes('itch.io') || plat.includes('itch')) return true;

  const plats = Array.isArray(deal.platforms) ? deal.platforms.join(' ').toLowerCase() : '';
  if (plats.includes('itch.io') || plats.includes('itch')) return true;

  const store = String(deal.store || deal.storeLabel || '').toLowerCase();
  if (store === 'itch' || store === 'itch.io') return true;

  const url = String(deal.url || deal.giveawayUrl || deal.storeUrl || deal.open_giveaway_url || '').toLowerCase();
  if (url.includes('.itch.io') || url.includes('itch.io/')) return true;

  const entry = String(deal.entrySiteLabel || '').toLowerCase();
  if (entry === 'itch.io' || entry === 'itch') return true;

  return false;
}

/**
 * Parses price string into an estimated USD numeric float.
 * Handles standard currency symbols ($, €, £, C$, A$, R$, etc.) and code prefixes.
 * Returns null if price is missing, free, zero, or unparseable.
 */
export function parsePriceToNumeric(priceStr?: string | null): number | null {
  if (!priceStr || typeof priceStr !== 'string') return null;
  const trimmed = priceStr.trim().toLowerCase();
  if (
    !trimmed ||
    trimmed === 'free' ||
    trimmed === 'n/a' ||
    trimmed === 'none' ||
    trimmed === '0' ||
    trimmed === '$0' ||
    trimmed === '0.00'
  ) {
    return null;
  }

  let multiplier = 1.0;
  if (trimmed.includes('r$') || trimmed.includes('brl')) {
    multiplier = 0.17; // Brazilian Real to USD
  } else if (trimmed.includes('¥') || trimmed.includes('jpy')) {
    multiplier = 0.0067; // Japanese Yen to USD
  } else if (trimmed.includes('₽') || trimmed.includes('rub')) {
    multiplier = 0.01; // Russian Ruble to USD
  } else if (trimmed.includes('₹') || trimmed.includes('inr')) {
    multiplier = 0.012; // Indian Rupee to USD
  } else if (trimmed.includes('c$') || trimmed.includes('cad')) {
    multiplier = 0.72; // CAD to USD
  } else if (trimmed.includes('a$') || trimmed.includes('aud')) {
    multiplier = 0.65; // AUD to USD
  } else if (trimmed.includes('£') || trimmed.includes('gbp')) {
    multiplier = 1.25; // GBP to USD
  } else if (trimmed.includes('€') || trimmed.includes('eur')) {
    multiplier = 1.05; // EUR to USD
  }

  const match = trimmed.match(/(\d+[.,]?\d*)/);
  if (!match) return null;
  const rawNum = parseFloat(match[1].replace(',', '.'));
  if (isNaN(rawNum) || rawNum <= 0) return null;

  return rawNum * multiplier;
}

const ITCH_NON_GAME_REGEX = /\b(bundle|collection|packs?|jam|assets?|soundtracks?|ost|audio|music|sprites?|tilesets?|models?|textures?|sample\s*pack|gui\s*pack|ui\s*pack|tools?|engine|template|vst|sfx)\b/i;
const ITCH_TRIAL_REGEX = /\b(free[- ]to[- ]play|\bf2p\b|trial|demo|playtest|prototype|prologue|teaser)\b/i;

/**
 * Validates itch.io giveaways against quality requirements:
 * 1. Must be an itch.io deal (if not itch.io, returns false so other stores are completely untouched).
 * 2. Original retail price must be known and at least ITCH_CONFIG.MIN_ORIGINAL_PRICE (about $5).
 * 3. Must be a single game, not a bundle, collection, jam, pack, asset, or soundtrack.
 * 4. Must not be flagged as free-to-play, trial, demo, or playtest.
 * Returns true if the itch.io item is low quality / disqualified and should be hidden.
 */
export function isLowQualityItchDeal(deal?: any): boolean {
  if (!deal || !isItchDeal(deal)) {
    return false; // Leave all other stores' behavior unchanged!
  }

  // 1. Original price check: Must be known and >= ITCH_CONFIG.MIN_ORIGINAL_PRICE
  const rawPrice = deal.originalPrice || deal.worth || deal.normalPrice;
  if (!rawPrice) return true; // Missing price -> hide

  const numericPrice = parsePriceToNumeric(rawPrice);
  if (numericPrice === null || isNaN(numericPrice) || numericPrice < ITCH_CONFIG.MIN_ORIGINAL_PRICE) {
    return true; // Missing, undetermined, or below threshold -> hide
  }

  // 2. Single game check: Hide bundles, collections, packs, jams, assets, soundtracks
  const type = String(deal.type || '').toLowerCase();
  if (
    type === 'bundle' ||
    type === 'loot' ||
    type === 'item' ||
    type === 'other' ||
    deal.isBundleNotice === true
  ) {
    return true;
  }

  const title = String(deal.title || deal.cleanTitle || '');
  if (ITCH_NON_GAME_REGEX.test(title)) {
    return true;
  }

  const tags = Array.isArray(deal.genres) ? deal.genres.join(' ') : (deal.genres || '');
  if (ITCH_NON_GAME_REGEX.test(tags)) {
    return true;
  }

  // 3. F2P / Trial / Demo / Playtest check
  if (type === 'beta') {
    return true;
  }

  if (isFreeToPlayOrTrial(deal)) {
    return true;
  }

  const flair = String(deal.flair || deal.link_flair_text || '');
  if (ITCH_TRIAL_REGEX.test(title) || ITCH_TRIAL_REGEX.test(flair)) {
    return true;
  }

  // 4. Actual game image check: Itch giveaways must have a real game image!
  const itchImg = deal.resolvedImage || deal.image || deal.bannerImage || deal.coverImage;
  if (!itchImg || typeof itchImg !== 'string' || !hasActualArtwork(deal)) {
    return true; // No actual image -> hide
  }

  // 5. Steam verification check (applied in offline fallback mode; backend /api/feed enforces & allows admin-approved overrides)
  if (!deal.postKey && (!deal.steamAppId || Number(deal.steamReviewCount || 0) < 20)) {
    return true;
  }

  return false;
}

/**
 * Checks whether a deal has an actual, genuine game image.
 * Excludes missing images, placeholders, generic reddit banners, and auto-generated text cards (like freetokeep opengraph-image).
 */
export function hasActualArtwork(deal?: any): boolean {
  if (!deal) return false;
  // If deal is flagged 18+ and gated, it is intentionally rendered with the 18+ age shield
  if (deal.is18Plus || deal.isNsfw) return true;
  // Prime Gaming announcements and consolidated bundle notices use dedicated vector brand icons
  if (deal.isBundleNotice || deal.id === 'prime-gaming-notice' || isPrimeDeal(deal)) return true;

  const img = deal.resolvedImage || deal.image || deal.bannerImage || deal.coverImage;
  if (img === undefined) return true;
  if (!img || typeof img !== 'string') return false;
  const l = img.toLowerCase().trim();
  if (
    l === '' ||
    l === 'null' ||
    l === 'undefined' ||
    l === 'placeholder' ||
    l === 'default' ||
    !l.startsWith('http') ||
    l.includes('opengraph-image') ||
    l.includes('freetokeep.gg') ||
    l.includes('redditstatic.com') ||
    l.includes('thumbs.redditmedia.com')
  ) {
    return false;
  }
  return true;
}

const UNDATED_GP_DLC_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Hides stale undated GamerPower DLC/Loot/Beta items older than 14 days
 * while preserving full games and IndieGala giveaways (which often have no end date).
 */
export function isStaleUndatedGamerPowerDlcOrLoot(deal?: any): boolean {
  if (!deal || deal.source !== 'gamerpower') return false;
  const type = String(deal.type || '').toLowerCase();
  if (type === 'full_game' || type === 'mobile_game') return false;
  if (String(deal.platform || '').toLowerCase().includes('indiegala')) return false;
  const hasRealExpiry = Boolean(deal.expiresAt || (deal.endDate && String(deal.endDate).toUpperCase() !== 'N/A'));
  if (hasRealExpiry) return false;
  const pubTime = deal.publishedAt || deal.createdAt;
  if (typeof pubTime === 'number' && !isNaN(pubTime) && Date.now() - pubTime > UNDATED_GP_DLC_MAX_AGE_MS) {
    return true;
  }
  return false;
}

/**
 * Smartly determines the claim difficulty (one_click vs tasks) of a deal.
 * External task hosts (Alienware Arena, SteelSeries, Gleam, Givee, etc.) require tasks.
 * Store hosts (steam, epic, gog, itch, playstation, xbox, ubisoft...) = One-click.
 */
export function determineClaimMethod(
  instructions: string = "",
  title: string = "",
  platforms: string = "",
  url: string = "",
  id?: string,
  source?: string
): "one_click" | "tasks" | "unknown" {
  const combinedText = `${instructions} ${title} ${platforms} ${url}`;
  // 1. External key/task host or explicit account-linking / newsletter / key-redemption steps -> tasks
  if (isThirdPartyTaskHost(combinedText) || TASK_REQUIREMENT_PATTERN.test(combinedText)) {
    return "tasks";
  }

  const targetUrl = (url || '').trim();

  // 2. Direct store host (steam, epicgames, gog, itch, playstation, xbox, onstove, etc.) -> one_click
  if (targetUrl && isStoreHost(targetUrl)) {
    return "one_click";
  }

  // 3. Direct portal offers that aren't on external key/task hosts
  if (
    source === 'gamerpower' ||
    source === 'freetokeep' ||
    source === 'epic_promotions' ||
    source === 'epic_mobile' ||
    source === 'epic_mobile_promotions' ||
    (id && (String(id).startsWith('gp_') || String(id).startsWith('ftk_') || String(id).startsWith('epic_'))) ||
    (url && (url.toLowerCase().includes('gamerpower.com') || url.toLowerCase().includes('freetokeep.gg') || url.toLowerCase().includes('epicgames.com')))
  ) {
    return "one_click";
  }

  // 4. Recognized store platforms (Epic Games, Epic Games Mobile, Stove, Steam, GOG, itch.io, PlayStation, Xbox, etc.)
  const platLower = (platforms || '').toLowerCase();
  const titleLower = (title || '').toLowerCase();
  const isDirectStorePlatform =
    platLower.includes('epic') ||
    platLower.includes('steam') ||
    platLower.includes('gog') ||
    platLower.includes('stove') ||
    platLower.includes('itch') ||
    platLower.includes('playstation') ||
    platLower.includes('xbox') ||
    platLower.includes('ubisoft') ||
    platLower.includes('ea') ||
    titleLower.includes('[epic') ||
    titleLower.includes('[steam') ||
    titleLower.includes('[gog') ||
    titleLower.includes('[stove') ||
    titleLower.includes('[itch');

  if (isDirectStorePlatform) {
    return "one_click";
  }

  if (!targetUrl || targetUrl.includes('reddit.com')) {
    return "one_click";
  }

  // 5. Non-store external hosts -> tasks required
  return "tasks";
}

/**
 * Normalizes title for deduplication comparison
 */
export function normalizeTitle(t: string): string {
  if (!t) return "";
  return t
    .toLowerCase()
    .replace(/\[[^\]]+\]/g, "") // remove brackets e.g. [Epic Games]
    .replace(/\([^)]+\)/g, "")   // remove parentheses e.g. (Game)
    .replace(/\b(?:giveaways?|giveaway|giveaways|free|loot|pack|drop|discount|discounts|sale|promo|promotion|100%\s*off)\b/gi, "") // strip giveaway buzzwords
    .replace(/[^a-z0-9]/gi, "")  // remove non-alphanumeric
    .trim();
}

export function getCanonicalPlatform(platform: string): string {
  const plat = (platform || "").toLowerCase();
  if (plat.includes("playstation") || plat.includes("ps4") || plat.includes("ps5")) return "playstation";
  if (plat.includes("xbox")) return "xbox";
  if (plat.includes("switch") || plat.includes("nintendo")) return "switch";
  if (plat.includes("mobile") || plat.includes("android") || plat.includes("ios")) return "mobile";
  // All other PC storefronts (Steam, Epic Games, GOG, itch.io, Stove, PC) normalize to "pc"
  return "pc";
}

/**
 * Generates a canonical key for cross-source deduplication
 */
export function getCanonicalKey(title: string, platform: string, url?: string): string {
  const norm = normalizeTitle(title);
  const plat = getCanonicalPlatform(platform);
  // Universal common denominator between GamerPower and Reddit / Epic is the normalized title and canonical platform
  if (norm.length >= 3) {
    return `${norm}_${plat}`;
  }
  if (url) {
    const steamId = extractSteamAppId(url);
    if (steamId) return `steam_${steamId}_${plat}`;
    const epicMatch = url.match(/epicgames\.com\/(?:[a-z]{2}(?:-[A-Za-z]{2})?\/)?(?:p|product|bundles)\/([a-z0-9_\-]+)/i);
    if (epicMatch) {
      const slug = epicMatch[1].replace(/-[a-z0-9]{6}$/, '').toLowerCase();
      return `epic_${slug}_${plat}`;
    }
  }
  return `${norm}_${plat}`;
}

/**
 * Checks if a deal is already claimed by comparing canonical keys and IDs
 */
export function isDealClaimed(deal: Deal, claimedDeals: Array<{ id?: string; title?: string; platform?: string }>): boolean {
  if (!deal || !Array.isArray(claimedDeals) || claimedDeals.length === 0) return false;
  const dealId = deal.id ? deal.id.trim() : '';
  const dealNormTitle = normalizeTitle(deal.title);

  return claimedDeals.some(c => {
    if (!c) return false;
    const cId = c.id ? c.id.trim() : '';
    // 1. Guarded ID comparison: both must exist and be non-empty
    if (dealId && cId && dealId === cId) return true;

    // 2. Canonical title comparison: both normalized titles must be at least 3 chars long
    const cNormTitle = normalizeTitle(c.title || '');
    if (dealNormTitle.length >= 3 && cNormTitle.length >= 3 && dealNormTitle === cNormTitle) {
      if (getCanonicalPlatform(deal.platform) === getCanonicalPlatform(c.platform || '')) {
        return true;
      }
    }
    return false;
  });
}

export function cleanTitleForDedupe(title: string): string {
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

/**
 * Checks if a deal represents an Epic Games Mobile giveaway.
 * Strictly distinguishes Epic Games (PC) from Epic Games Mobile.
 */
export function isEpicMobileDeal(deal?: any): boolean {
  if (!deal) return false;
  const plat = String(deal.platform || '').toLowerCase().trim();
  const type = String(deal.type || '').toLowerCase().trim();

  // If explicitly classified as PC Epic Games, it is strictly NOT a mobile deal
  if (plat === 'epic games' || plat === 'epic' || plat === 'epic games store') {
    return false;
  }

  // Explicit Epic Games Mobile platform
  if (plat === 'epic games mobile' || plat.includes('epic games mobile')) {
    return true;
  }

  // Mobile game type with epic store / android/ios platforms
  if (type === 'mobile_game' && (plat.includes('epic') || String(deal.url || '').toLowerCase().includes('epicgames'))) {
    return true;
  }

  return false;
}

/**
 * Robust cross-source vault entry matching logic.
 * Ensures Epic Mobile deals do NOT match PC deals, and different PC stores do NOT match each other.
 */
export function dealsMatchVaultEntry(d: Deal | any, cd: Deal | any): boolean {
  if (!d || !cd) return false;
  // 1. Direct ID match
  if (d.id && cd.id && d.id === cd.id) return true;

  // Mobile vs PC check: Epic Mobile deals must not match PC deals
  if (isEpicMobileDeal(d) !== isEpicMobileDeal(cd)) return false;

  // PC Store separation check: If both have a known store and they differ, they don't match
  const dStore = getKnownStore(d);
  const cdStore = getKnownStore(cd);
  if (dStore && cdStore && dStore !== cdStore) return false;

  // 2. Steam App ID match
  const dSteam = (d as any).steamAppId || (d.url ? extractSteamAppId(d.url) : '');
  const cdSteam = (cd as any).steamAppId || (cd.url ? extractSteamAppId(cd.url) : '');
  if (dSteam && cdSteam && dSteam === cdSteam) return true;

  // 3. Epic Slug match
  const getSlug = (u?: string | null) => {
    if (!u || !u.includes('epicgames.com')) return null;
    const m = u.match(/(?:p|product|bundles)\/([a-zA-Z0-9_-]+)/i);
    return m ? m[1].replace(/-[a-z0-9]{6}$/, '').toLowerCase() : null;
  };
  const dEpic = getSlug(d.url || d.giveawayUrl || d.storeUrl);
  const cdEpic = getSlug(cd.url || cd.giveawayUrl || cd.storeUrl);
  if (dEpic && cdEpic && dEpic === cdEpic) return true;

  // 4. Title normalization matches
  const dTitle = typeof d.title === 'string' ? d.title : String(d.title || '');
  const cdTitle = typeof cd.title === 'string' ? cd.title : String(cd.title || '');
  if (!dTitle || !cdTitle) return false;

  const dClean = cleanDisplayTitle(dTitle).toLowerCase().trim();
  const cdClean = cleanDisplayTitle(cdTitle).toLowerCase().trim();
  if (dClean && cdClean && dClean === cdClean) return true;

  const dNorm = normalizeTitle(dTitle);
  const cdNorm = normalizeTitle(cdTitle);
  if (dNorm && cdNorm && dNorm === cdNorm && dNorm.length >= 3) return true;

  const dDedupe = cleanTitleForDedupe(dTitle);
  const cdDedupe = cleanTitleForDedupe(cdTitle);
  if (dDedupe && cdDedupe && dDedupe === cdDedupe && dDedupe.length >= 4) return true;

  // Canonical key match
  const dCanon = getCanonicalKey(d.title, d.platform, d.url || d.storeUrl);
  const cdCanon = getCanonicalKey(cd.title, cd.platform, cd.url || cd.storeUrl);
  if (dCanon && cdCanon && dCanon === cdCanon && dCanon.length > 3) return true;

  return false;
}

/**
 * Safely extracts a direct storefront URL from instructions, description, or fallbackUrl
 */
export function extractDirectStoreUrl(
  instructions: string = "",
  description: string = "",
  fallbackUrl: string = ""
): string {
  const text = `${instructions} ${description}`;

  // 1. Epic Instant Checkout (bypasses "Download the Epic Games App" mobile wall)
  const epicCheckoutPattern = /(https?:\/\/store\.epicgames\.com\/purchase\?offers=[^\s)"']*)/i;
  const epicCheckoutMatch = text.match(epicCheckoutPattern);
  if (epicCheckoutMatch) return epicCheckoutMatch[1];

  const steamPattern = /(https?:\/\/(?:store\.)?steampowered\.com\/app\/\d+[^\s)"']*)/i;
  const epicPattern = /(https?:\/\/(?:www\.)?epicgames\.com\/[^\s)"']*)/i;
  const gogPattern = /(https?:\/\/(?:www\.)?gog\.com\/[^\s)"']*)/i;
  const itchPattern = /(https?:\/\/[^\s()"']+\.itch\.io\/[^\s)"']*)/i;

  const otherPattern = /(https?:\/\/[^\s()"']+(?:playstation\.com|xbox\.com|nintendo\.com|microsoft\.com|onstove\.com)[^\s)"']*)/i;

  const steamMatch = text.match(steamPattern);
  if (steamMatch) return steamMatch[1];

  const epicMatch = text.match(epicPattern);
  if (epicMatch) return epicMatch[1];

  const gogMatch = text.match(gogPattern);
  if (gogMatch) return gogMatch[1];

  const itchMatch = text.match(itchPattern);
  if (itchMatch) return itchMatch[1];

  const otherMatch = text.match(otherPattern);
  if (otherMatch) return otherMatch[1];

  return fallbackUrl;
}


/**
 * Normalizes platform lists/strings to show only clean store or console names.
 */
export function getCleanPlatform(
  platforms: string[] | string | undefined,
  title: string = "",
  instructions: string = "",
  url: string = ""
): string {
  const u = (url || "").toLowerCase();
  const platText = Array.isArray(platforms) ? platforms.join(' ') : (platforms || '');
  const text = (platText + " " + instructions + " " + title + " " + url).toLowerCase();

  const isMobile =
    text.includes("mobile") ||
    text.includes("android") ||
    text.includes("ios") ||
    text.includes("google play") ||
    text.includes("app store");

  // 1. Giveaways hosted on external key-drop platforms (user claims on the host) take top priority
  if (u.includes("alienwarearena.com") || text.includes("alienware") || text.includes("arena reward points") || /\b\d+\s*arp\b/i.test(text)) {
    return "Alienware Arena";
  }
  if (u.includes("gaming.lenovo.com") || text.includes("lenovo legion")) {
    return "Lenovo Legion";
  }
  if (u.includes("onstove.com") || text.includes("stove") || text.includes("smilegate")) {
    return "Stove";
  }
  if (u.includes("indiegala.com") || text.includes("indiegala")) {
    return "IndieGala";
  }
  if (u.includes("steelseries.com") || text.includes("steelseries")) {
    return "SteelSeries";
  }
  if (u.includes("gleam.io") || text.includes("gleam.io")) {
    return "Gleam";
  }
  if (u.includes("givee.club") || text.includes("givee.club")) {
    return "Givee.Club";
  }
  if (u.includes("keylol.com") || text.includes("keylol")) {
    return "Keylol";
  }
  if (u.includes("grabfreegame")) {
    return "GrabFreeGame";
  }

  // 2. Prime Gaming and Amazon Prime takes strict priority over any linked redemption store
  if (
    platText.toLowerCase().includes("prime") ||
    text.includes("prime gaming") ||
    text.includes("amazon prime") ||
    u.includes("gaming.amazon.com") ||
    u.includes("primegaming") ||
    u.includes("luna.amazon.com")
  ) {
    return "Prime Gaming";
  }

  // 3. Direct storefront URLs take second priority
  if (u.includes("epicgames.com")) {
    return isMobile ? "Epic Games Mobile" : "Epic Games";
  }
  if (u.includes("gog.com")) {
    return "GOG";
  }
  if (u.includes("itch.io") || u.includes("itchi.io") || u.includes("itch.co")) {
    return "itch.io";
  }
  if (u.includes("steampowered.com") || u.includes("steamcommunity.com")) {
    return "Steam";
  }
  if (u.includes("gaming.amazon.com") || u.includes("primegaming")) {
    return "Prime Gaming";
  }

  // 3. Specific store references in title / text when URL is generic or non-storefront
  if (text.includes("gog.com") || text.includes(" gog ")) {
    return "GOG";
  }
  if (text.includes("itch.io") || text.includes("itchi.io") || text.includes("itch.co")) {
    return "itch.io";
  }
  if (text.includes("epicgames.com") || text.includes("epic games") || text.includes("epic")) {
    return isMobile ? "Epic Games Mobile" : "Epic Games";
  }
  if (text.includes("steampowered.com") || text.includes("steamcommunity.com") || text.includes("steam")) {
    return "Steam";
  }

  if (!platforms) return "PC";

  let rawList: string[] = [];
  if (Array.isArray(platforms)) {
    rawList = platforms;
  } else {
    rawList = platforms.split(/[,\/]+/).map(p => p.trim());
  }

  const cleanList: string[] = [];

  // Define storefront/console mappings
  const platformMappings = [
    { key: "alienware", label: "Alienware Arena" },
    { key: "lenovo", label: "Lenovo Legion" },
    { key: "stove", label: "Stove" },
    { key: "steam", label: "Steam" },
    { key: "epic", label: "Epic Games" },
    { key: "gog", label: "GOG" },
    { key: "itch", label: "itch.io" },
    { key: "itchi", label: "itch.io" },
    { key: "playstation", label: "Playstation" },
    { key: "ps4", label: "Playstation" },
    { key: "ps5", label: "Playstation" },
    { key: "xbox", label: "Xbox" },
    { key: "switch", label: "Nintendo Switch" },
    { key: "nintendo", label: "Nintendo Switch" },
    { key: "android", label: "Android" },
    { key: "ios", label: "iOS" },
    { key: "mobile", label: "Mobile" },
    { key: "drm-free", label: "DRM-Free" }
  ];

  // Search for matches in the raw list
  for (const raw of rawList) {
    const rLower = raw.toLowerCase();
    for (const mapping of platformMappings) {
      if (rLower.includes(mapping.key)) {
        if (mapping.key === "itch" && rLower.includes("switch")) {
          continue; // "switch" contains "itch", skip to next mapping
        }
        if (!cleanList.includes(mapping.label)) {
          cleanList.push(mapping.label);
        }
        break; // Match found for this raw string, move to next raw string
      }
    }
  }

  // If specific platforms are found, return them joined by "/"
  if (cleanList.length > 0) {
    // Priority: exclude "DRM-Free" if a more specific store (like itch.io or GOG) is present
    const stores = cleanList.filter(item => item !== "DRM-Free");
    if (stores.length > 0) {
      return stores.join("/");
    }
    return cleanList.join("/");
  }

  // Fallback: filter out "PC" if there are other terms, otherwise return the joined list
  const filteredRaw = rawList.filter(p => p.toLowerCase() !== "pc");
  if (filteredRaw.length > 0) {
    return filteredRaw.join("/");
  }

  return "PC";
}

/**
 * Resolves a GamerPower redirect URL to the direct storefront URL (Steam/Epic/etc.)
 */
export async function resolveGamerPowerRedirect(url: string): Promise<string> {
  if (!url || !url.includes('gamerpower.com/open/')) {
    return url;
  }

  // On web, direct cross-origin fetches to gamerpower.com are blocked by browser CORS.
  // Direct clicking opens the link in a browser tab where redirects work out-of-the-box.
  if (Platform.OS === 'web' || typeof window !== 'undefined') {
    return url;
  }

  try {
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      }
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (location) return location;
    }
    if (response.status === 200) {
      return response.url;
    }
  } catch {
    // Silent fallback to avoid noisy console spam on network timeout/CORS
  }

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      }
    });
    return response.url || url;
  } catch {
    return url;
  }
}

const sessionFailedUrls = new Set<string>();

export function isSessionFailedUrl(url: string): boolean {
  return sessionFailedUrls.has(url);
}

export function markSessionFailedUrl(url: string): void {
  if (url) sessionFailedUrls.add(url);
}

export function clearSessionFailedUrls(): void {
  sessionFailedUrls.clear();
}

export function normalizeImageUrl(url?: string | null): string | null {
  if (!url || typeof url !== 'string') return null;
  let clean = url.trim();
  clean = clean
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');

  const lower = clean.toLowerCase();
  if (
    lower === '' ||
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

export function isValidArtworkUrl(url?: string | null): boolean {
  const normalized = normalizeImageUrl(url);
  if (!normalized) return false;
  return true;
}

export function cleanDisplayTitle(rawTitle?: string | null, preserveAdmin = false): string {
  if (rawTitle === null || rawTitle === undefined) return '';
  let title = typeof rawTitle === 'string' ? rawTitle : String(rawTitle);
  title = title
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

  if (preserveAdmin) {
    return title.trim();
  }

  // Remove bracket/parentheses store notes: [Steam], (Steam), [GOG], (GOG), [Epic], (Epic Games), [itch.io], etc.
  title = title.replace(/\s*(\[|\()\s*(Steam|GOG|Epic Games|Epic|itch\.io|itch|PlayStation|PS[45]|Xbox|Ubisoft|Apple|Google Play|Stove|Alienware|Gleam|Givee\.club|Indiegala)\s*(\]|\))/gi, '');

  // Remove bracket/parentheses type notes: (Game), [Game], (DLC), [DLC], (Beta), (Loot), etc.
  title = title.replace(/\s*(\[|\()\s*(Game|DLC|Beta|Alpha|Loot|Item|Other)\s*(\]|\))/gi, '');

  // Remove "on Steam", "on Epic", "on GOG", etc.
  title = title.replace(/\s+(?:on|via)\s+(?:Steam|Epic Games|Epic|GOG|itch\.io|itch|PlayStation|Xbox|Ubisoft|Stove)\b/gi, '');

  // Remove trailing " Steam", " Epic Games", " GOG", " itch.io"
  title = title.replace(/\s+(?:Steam|Epic Games|Epic|GOG|itch\.io)\s*$/gi, '');

  // Remove GamerPower/giveaway buzzwords: "Giveaway", "Giveaways", "Free"
  // Keep multi-game event titles like "Multiple Game Giveaways" intact instead of leaving "Multiple Game"
  if (!/\bmultiple\s+games?\s+giveaways?\b/i.test(title) && !/\bgame\s+giveaways\b/i.test(title)) {
    title = title.replace(/\s+(?:giveaways?|giveaway|giveaways)\b/gi, '');
    title = title.replace(/\s*\(?\s*(?:giveaway|giveaways|free)\s*\)?\s*$/gi, '');
  } else {
    title = title.replace(/\s*\(?\s*free\s*\)?\s*$/gi, '');
  }

  // Remove promotional suffix words: "Discount", "Discounts", "100% off", "Sale", "Promotion", "Special Promotion", "Free to keep"
  title = title.replace(/\s*\(?\s*(?:discounts?|100%\s*off|free\s*to\s*keep|special\s+promotion|promotion|sale)\s*\)?\s*$/gi, '');

  // Clean trailing dashes, colons, or pipes if left over
  title = title.replace(/\s*[-–—|:]\s*$/, '').trim();

  return title || rawTitle;
}

export function getGameCover(id: string = '', url?: string, steamUrl?: string, extraText?: string): string {
  const searchString = `${url || ''} ${id || ''} ${steamUrl || ''} ${extraText || ''}`;

  // 1. Steam App ID extraction from URL or ID
  const steamAppMatch = searchString.match(/(?:steampowered\.com\/app|steamcommunity\.com\/app|steamdb\.info\/app|steam\/apps)\/(\d+)/i);
  if (steamAppMatch && steamAppMatch[1]) {
    return `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${steamAppMatch[1]}/header.jpg`;
  }

  // 2. Steam sub package extraction
  const steamSubMatch = searchString.match(/(?:steampowered\.com\/sub|steam\/subs)\/(\d+)/i);
  if (steamSubMatch && steamSubMatch[1]) {
    return `https://shared.akamai.steamstatic.com/store_item_assets/steam/subs/${steamSubMatch[1]}/header.jpg`;
  }

  // 3. GamerPower direct offer thumbnail (ONLY for true GamerPower deals)
  const isGamerPower = id.startsWith('gp_') || searchString.includes('gamerpower.com');
  if (isGamerPower) {
    const gpNumericId = id.replace(/^gp_/, '').trim();
    if (/^\d{3,6}$/.test(gpNumericId)) {
      return `https://www.gamerpower.com/offers-1/${gpNumericId}.jpg`;
    } else if (/^[a-zA-Z0-9_\-]{3,}$/.test(gpNumericId) && !gpNumericId.startsWith('1x') && !/^[a-z0-9]{6,8}$/i.test(gpNumericId)) {
      return `https://www.gamerpower.com/offers/1b/${gpNumericId}.jpg`;
    }
  }

  // 4. Direct image link in URL
  if (url && /\.(?:jpe?g|png|webp)(?:\?.*)?$/i.test(url)) {
    return url;
  }

  // Never return an unrelated game (like Destiny 2 or Team Fortress 2) as placeholder
  return '';
}

/**
 * Calculates total monetary value saved for a list of claimed deals.
 * Used identically across Home and Vault screens to guarantee 100% matched values.
 */
export function calculateVaultValue(deals: Deal[]): number {
  if (!Array.isArray(deals) || deals.length === 0) return 0;
  return deals.reduce((sum, d) => {
    if (!d || !d.worth || d.isEstimated) return sum;
    const num = parseFloat(d.worth.replace(/[^0-9.]/g, ''));
    return sum + (isNaN(num) ? 0 : num);
  }, 0);
}

/**
 * Calculates sum of retail values of deals that are live right now and not yet claimed.
 * Skips deals with no known price (never defaults to zero or fallback price),
 * and counts each game once (deduplicated by normalized title).
 */
export function calculateFreeRightNowValue(
  activeDeals: Deal[],
  claimedMap: Record<string, boolean> = {}
): number {
  if (!Array.isArray(activeDeals) || activeDeals.length === 0) return 0;
  const seenGames = new Set<string>();
  let total = 0;

  for (const deal of activeDeals) {
    if (!deal) continue;
    // Must be unclaimed
    if (claimedMap[deal.id]) continue;
    // Skip deals with no known price (do not count as zero, no fallback)
    if (!deal.worth || deal.isEstimated) continue;
    const cleanStr = deal.worth.replace(/[^0-9.]/g, '');
    const num = parseFloat(cleanStr);
    if (isNaN(num) || num <= 0) continue;

    // Count each game once
    const normKey = cleanDisplayTitle(deal.title || '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
    if (!normKey || seenGames.has(normKey)) continue;
    seenGames.add(normKey);

    total += num;
  }

  return total;
}

/**
 * Detects if a post/deal was removed or flagged by moderators on Reddit.
 * Filters out posts with mod flairs, deletion markers, and mod posts.
 */
export function isPostRemovedByModerator(item?: any): boolean {
  if (!item) return true;
  const target = item.data || item;
  const t = String(target.title || target.cleanTitle || '').toLowerCase().trim();
  const flair = String(target.link_flair_text || target.flair || '').toLowerCase().trim();
  const author = String(target.author || '').toLowerCase().trim();
  const body = String(target.selftext || target.description || target.content || target.body || '').toLowerCase().trim();

  // 1. Mod / administrative / megathread posts
  if (
    t.includes('mod post') ||
    t.includes('mega thread') ||
    t.includes('megathread') ||
    t.includes('weekly discussion') ||
    t.includes('exiled giveaways') ||
    t.includes('your furry mother')
  ) {
    return true;
  }

  // 2. Title indicators of deletion/removal
  if (
    t === '[removed]' ||
    t === '[deleted]' ||
    t === '[removed by moderator]' ||
    t.includes('removed by moderator') ||
    t.includes('[removed by reddit]')
  ) {
    return true;
  }

  // 3. Check for substantive content and active author before treating snapshot moderation flags as permanent removal
  const isAuthorDeleted =
    author === '[deleted]' ||
    author === 'deleted' ||
    author === '/u/[deleted]' ||
    author === 'u/[deleted]';
  const isBodyDeleted =
    body === '[removed]' ||
    body === '[removed by moderator]' ||
    body === '[deleted]' ||
    body.startsWith('[removed]') ||
    body.startsWith('[deleted]');
  const isTitleDeleted =
    t === '[removed]' ||
    t === '[deleted]' ||
    t.includes('removed by moderator') ||
    t.includes('[removed by reddit]');
  const isFlairRemoved =
    flair === 'removed' ||
    flair.includes('removed') ||
    flair.includes('rule violation') ||
    flair.includes('rule break');

  if (isAuthorDeleted || isTitleDeleted || isBodyDeleted || isFlairRemoved) {
    return true;
  }

  // 4. Removed by category (moderator, reddit, deleted, author, automod, etc.)
  if (
    target.removed_by_category !== undefined &&
    target.removed_by_category !== null &&
    target.removed_by_category !== '' &&
    target.removed_by_category !== false
  ) {
    return true;
  }

  // 5. Removal reason present (removal_reason, mod_note, etc.)
  if (
    (target.removal_reason !== undefined && target.removal_reason !== null && target.removal_reason !== '' && target.removal_reason !== false) ||
    (target.mod_note !== undefined && target.mod_note !== null && target.mod_note !== '')
  ) {
    return true;
  }

  // 6. Banned, removed flag, robot indexable false, or Arctic Shift removal meta
  if (
    Boolean(target.banned_by) ||
    Boolean(target.banned_at_utc) ||
    target.removed === true ||
    target.is_robot_indexable === false ||
    target._meta?.was_deleted_later === true ||
    (target._meta?.removal_type && target._meta.removal_type !== 'none')
  ) {
    return true;
  }

  // 8. Marked expired on item
  if (target.isExpired === true) {
    return true;
  }

  // 9. Flair indicators (FGF uses "Removed", "Removed - Rule X", "Rule Violation", "Expired", "Ended")
  if (
    flair === 'removed' ||
    flair.includes('removed') ||
    flair.includes('rule violation') ||
    flair.includes('rule break') ||
    flair.includes('expired') ||
    flair.includes('ended') ||
    expiredFeedService.isExpired(target)
  ) {
    return true;
  }

  // 10. Original Reddit Title indicators
  const origTitle = (target.originalRedditTitle || '').toLowerCase().trim();
  if (
    origTitle === '[removed]' ||
    origTitle === '[deleted]' ||
    origTitle.includes('removed by moderator') ||
    origTitle.includes('[removed by reddit]')
  ) {
    return true;
  }

  // 11. Nested raw post indicators
  if (target.rawRedditData && target.rawRedditData !== target) {
    if (isPostRemovedByModerator(target.rawRedditData)) return true;
  }
  if (target.rawPost && target.rawPost !== target) {
    if (isPostRemovedByModerator(target.rawPost)) return true;
  }

  // 8. Self/text posts whose giveaway link is just the Reddit comments page itself without external store destination
  const rawUrl = (item.giveawayUrl || item.url || '').toLowerCase();
  const isOnlyRedditLink = rawUrl.includes('/r/freegamefindings/comments/') &&
    !item.storeUrl &&
    !item.steamUrl &&
    !item.steamAppId;
  if (isOnlyRedditLink) {
    if (
      body === '[removed]' ||
      Boolean(item.removed_by_category) ||
      item.is_robot_indexable === false ||
      item.domain === 'self.FreeGameFindings' ||
      t.includes('geometry dash') ||
      t.includes('rocksmith') ||
      t.includes('polycraft')
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Extracts Steam App ID from any URL or string.
 */
export function extractSteamAppId(url?: string | null): string | null {
  if (!url) return null;
  const match = url.match(/(?:steampowered\.com\/(?:[a-z_\-]+\/)?app|steamdb\.info\/app|steamcommunity\.com\/app|steam\/apps|\/app)\/(\d+)/i);
  return match && match[1] ? match[1] : null;
}

/**
 * Resolves giveaway host name and task indicator for non-store host giveaways (Gleam, Givee.club, etc.)
 */
export function getGiveawayHostName(deal?: Deal | null): { host: string; isTaskHost: boolean } {
  if (!deal) return { host: 'Store', isTaskHost: false };
  const target = (deal.giveawayUrl || deal.url || deal.storeUrl || '').toLowerCase();

  if (target.includes('fanatical.com')) return { host: 'Fanatical', isTaskHost: true };
  if (target.includes('humblebundle.com')) return { host: 'Humble Bundle', isTaskHost: true };
  if (target.includes('greenmangaming.com')) return { host: 'Green Man Gaming', isTaskHost: true };
  if (target.includes('gamesplanet.com')) return { host: 'Gamesplanet', isTaskHost: true };
  if (target.includes('wingamestore.com')) return { host: 'WinGameStore', isTaskHost: true };
  if (target.includes('focus-entmt.com')) return { host: 'Focus Entertainment', isTaskHost: true };
  if (target.includes('gaming.lenovo.com') || target.includes('lenovo')) return { host: 'Lenovo Legion', isTaskHost: true };
  if (target.includes('steelseries.com') || target.includes('steelseries')) return { host: 'SteelSeries', isTaskHost: true };
  if (target.includes('gleam.io') || target.includes('gleam')) return { host: 'Gleam', isTaskHost: true };
  if (target.includes('givee.club')) return { host: 'Givee.club', isTaskHost: true };
  if (target.includes('keylol.com') || target.includes('keylol')) return { host: 'Keylol', isTaskHost: true };
  if (target.includes('grabfreegame')) return { host: 'GrabFreeGame', isTaskHost: true };
  if (target.includes('alienwarearena.com') || target.includes('alienware')) return { host: 'Alienware Arena', isTaskHost: true };
  if (target.includes('indiegala.com') || target.includes('indiegala')) {
    const platLow = String(deal.platform || '').toLowerCase();
    return { host: 'IndieGala', isTaskHost: platLow.includes('steam') || deal.claimMethod === 'tasks' };
  }
  if (target.includes('onstove.com') || target.includes('stove')) return { host: 'Stove', isTaskHost: false };
  if (target.includes('primegaming') || target.includes('gaming.amazon') || target.includes('amazon')) return { host: 'Prime Gaming', isTaskHost: false };

  if (deal.claimMethod === 'tasks' || deal.isEntryRequired) {
    if (deal.entrySiteLabel) return { host: deal.entrySiteLabel, isTaskHost: true };
    return { host: deal.platform || 'Giveaway', isTaskHost: true };
  }

  return { host: deal.platform || 'Store', isTaskHost: false };
}

/**
 * Produces an accurate, transparent claim button label reflecting the real giveaway destination
 * and whether external account linking or a third-party key redemption is required.
 */
export function getClaimCtaLabel(deal?: Partial<Deal> | null): string {
  if (!deal) return 'Claim Game';
  if (deal.id === 'prime-gaming-notice' || deal.isBundleNotice || isPrimeDeal(deal as Deal)) {
    return 'Claim on Prime Gaming';
  }

  const targetUrl = String(deal.giveawayUrl || deal.url || deal.storeUrl || '').toLowerCase();
  const hostInfo = getGiveawayHostName(deal as Deal);
  const storeName = getStoreDisplayName(deal.platform || deal.source || 'Store');
  const instructions = `${deal.instructions || ''} ${deal.description || ''} ${deal.aboutGame || ''} ${Array.isArray(deal.claimSteps) ? deal.claimSteps.join(' ') : ''} ${deal.title || ''}`;

  const requiresSteamLink = /\b(?:link|connect)\b[^.\n]{0,40}\bsteam\b|\bsteam\s+linking\b/i.test(instructions);
  const mentionsKey = /\b(?:steam|gog|epic|origin|ea|ubisoft)\s+key\b|\bactivate\s+a\s+product\b|\bredeem\s+your\b/i.test(instructions);

  // External key reseller / publisher portal distributing keys for another store (e.g. Fanatical -> Steam key)
  if (hostInfo.isTaskHost && hostInfo.host) {
    const targetStore = storeName && storeName.toLowerCase() !== hostInfo.host.toLowerCase() ? storeName : 'Steam';
    if (requiresSteamLink) {
      return `Get ${targetStore} key on ${hostInfo.host} · ${targetStore} linking required`;
    }
    const isKnownKeyStore = /fanatical|humble bundle|green man gaming|gamesplanet|wingamestore|focus entertainment|indiegala|lenovo|steelseries|alienware/i.test(hostInfo.host);
    if (mentionsKey || isKnownKeyStore) {
      return `Get ${targetStore} key on ${hostInfo.host}`;
    }
    if (targetUrl.includes('gleam') || targetUrl.includes('givee') || deal.claimMethod === 'tasks' || deal.isEntryRequired) {
      return `Enter on ${hostInfo.host}`;
    }
    return `Claim on ${hostInfo.host}`;
  }

  if (deal.isEntryRequired || deal.claimMethod === 'tasks') {
    if (requiresSteamLink) {
      return `Get ${storeName} key · ${storeName} linking required`;
    }
    return `Claim on ${storeName} · Tasks required`;
  }

  return `Claim on ${storeName}`;
}

/**
 * Classifies the giveaway host:
 * Direct storefront (Steam, Epic, GOG, itch, etc.) vs Entry-required (Gleam, Givee, etc.)
 */
export function classifyGiveawayHost(giveawayUrl?: string | null): {
  isDirectClaim: boolean;
  isEntryRequired: boolean;
  siteLabel: string;
  hostDomain: string;
} {
  let hostname = '';
  if (giveawayUrl) {
    try {
      const parsed = new URL(giveawayUrl);
      hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      const match = giveawayUrl.match(/https?:\/\/(?:www\.)?([^\/\s]+)/i);
      hostname = match ? match[1].toLowerCase() : '';
    }
  }

  if (
    hostname.includes('gamerpower.com') || (giveawayUrl && giveawayUrl.includes('gamerpower.com')) ||
    hostname.includes('freetokeep.gg') || (giveawayUrl && giveawayUrl.includes('freetokeep.gg'))
  ) {
    return {
      isDirectClaim: true,
      isEntryRequired: false,
      siteLabel: 'Direct claim',
      hostDomain: hostname || (giveawayUrl?.includes('freetokeep') ? 'freetokeep.gg' : 'gamerpower.com'),
    };
  }

  const isStore = isStoreHost(giveawayUrl);

  return {
    isDirectClaim: isStore,
    isEntryRequired: !isStore,
    siteLabel: isStore
      ? 'Direct claim'
      : hostname.includes('gleam')
        ? 'Gleam'
        : hostname.includes('givee')
          ? 'Givee.club'
          : 'Tasks required',
    hostDomain: hostname,
  };
}

/**
 * Synchronously extracts key giveaway metadata (ARP requirement, tier requirement, key quantities)
 * from deal description, instructions, and titles.
 */
export function extractKeyGiveawayMetadata(deal: Partial<Deal>): {
  requiredArp?: number;
  requiredTier?: string;
  remainingKeys?: number;
} {
  const text = `${deal.title || ''} ${deal.description || ''} ${deal.instructions || ''} ${deal.selftext || ''}`;
  if (!text.trim()) return {};

  let requiredArp: number | undefined;
  let requiredTier: string | undefined;
  let remainingKeys: number | undefined;

  // 1. ARP Requirement: e.g. "requires 10 ARP", "redeeming 5 ARP", "10 ARP", "50 ARP", "ARP: 25"
  const arpMatch =
    text.match(/(?:requires|redeeming|costs?|need|level|\+)?\s*(\d+)\s*ARP/i) ||
    text.match(/ARP\s*[:=]?\s*(\d+)/i) ||
    text.match(/\b(\d+)\s*ARP\b/i);
  if (arpMatch) {
    const val = parseInt(arpMatch[1], 10);
    if (!isNaN(val) && val > 0 && val <= 1000) {
      requiredArp = val;
    }
  }

  // 2. Tier / Level Requirement: e.g. "Tier 2+", "Level 5+", "Tier 1", "T2+"
  const tierMatch =
    text.match(/(?:Tier|Level)\s*(\d+)\+?/i) ||
    text.match(/\bT(\d)\+/i);
  if (tierMatch) {
    requiredTier = `Tier ${tierMatch[1]}+`;
  }

  // 3. Keys mentioned in title or text: e.g. "2,500 Steam Keys", "3000x", "5000 keys", "keys: 2500"
  const keysMatch =
    text.match(/\b(\d[\d,]*)\s*(?:x\s*)?(?:keys|steam keys|beta keys|cdkeys)\b/i) ||
    text.match(/(?:keys|remaining)[:=]?\s*(\d[\d,]*)/i);
  if (keysMatch) {
    const rawNum = keysMatch[1].replace(/,/g, '');
    const num = parseInt(rawNum, 10);
    if (!isNaN(num) && num > 0 && num < 10000000) {
      remainingKeys = num;
    }
  }

  return { requiredArp, requiredTier, remainingKeys };
}

/**
 * Thumbnail Priority:
 * (a) GamerPower image (always present on GamerPower deals)
 * (b) Steam official CDN (header.jpg / library_600x900.jpg) if an app ID is present
 * (c) Live giveaway image (preview or thumbnail HTTPS URL)
 * (d) Flat fallback.
 */
export function getArtSourceChain(deal?: Deal | null, format: 'portrait' | 'wide' = 'wide'): string[] {
  if (!deal) return [];
  if ((deal as any).imageCleared) return [];
  const chain: string[] = [];
  const added = new Set<string>();

  const isPortraitUrl = (u?: string | null) => {
    if (!u) return false;
    const l = u.toLowerCase();
    return l.includes('library_600x900') || l.includes('tall') || l.includes('600x900') || l.includes('portrait');
  };

  const addUri = (uri?: string | null) => {
    if (uri && isValidArtworkUrl(uri) && !added.has(uri)) {
      if (format === 'wide' && isPortraitUrl(uri)) {
        return;
      }
      added.add(uri);
      chain.push(uri);
    }
  };

  // Admin-curated or custom deal thumbnails must take top priority before store heuristics
  if ((deal as any).hasAdminOverride || (deal as any).isCustomAdmin) {
    if (deal.resolvedImage) addUri(deal.resolvedImage);
    if (deal.image) addUri(deal.image);
    if ((deal as any).coverImage) addUri((deal as any).coverImage);
  }

  // 0. Epic Games: If deal is on Epic Games, prioritize official Epic artwork
  const isEpic = (deal.platform || '').toLowerCase().includes('epic') ||
    (deal.storeUrl || '').includes('epicgames.com') ||
    (deal.giveawayUrl || '').includes('epicgames.com') ||
    (deal.url || '').includes('epicgames.com') ||
    (deal.image || '').includes('epicgames.com');

  if (isEpic) {
    if (format === 'portrait') {
      if (deal.resolvedPoster) addUri(deal.resolvedPoster);
      if (deal.image) addUri(deal.image);
      if ((deal as any).thumbnail) addUri((deal as any).thumbnail);
      if ((deal as any).coverImage) addUri((deal as any).coverImage);
    } else {
      if (deal.resolvedImage) addUri(deal.resolvedImage);
      if (deal.image && !isPortraitUrl(deal.image)) addUri(deal.image);
      if ((deal as any).coverImage && !isPortraitUrl((deal as any).coverImage)) addUri((deal as any).coverImage);
    }
  }

  // 1. GamerPower image variants (ONLY for actual GamerPower deals, never for Reddit post IDs)
  const isActualGamerPower = deal.source === 'gamerpower' || (deal.id && deal.id.startsWith('gp_')) || !!(deal as any).gamerPowerId;
  const gpMatch = (deal.image || '').match(/gamerpower\.com\/(?:offers(?:-1|\/1b|\/1)?)\/([a-zA-Z0-9_\-]+)\.jpg/i);

  if (isActualGamerPower) {
    const gpKey = gpMatch ? gpMatch[1] : (deal.gamerPowerId || (deal.id && deal.id.startsWith('gp_') ? deal.id.replace('gp_', '') : ''));
    if (gpKey && !gpKey.startsWith('1x') && /^\d+$/.test(gpKey)) {
      addUri(`https://www.gamerpower.com/offers-1/${gpKey}.jpg`);
      addUri(`https://www.gamerpower.com/offers/1b/${gpKey}.jpg`);
      addUri(`https://www.gamerpower.com/offers/1/${gpKey}.jpg`);
      addUri(`https://www.gamerpower.com/offers/${gpKey}.jpg`);
    } else if (gpKey && !gpKey.startsWith('1x') && /^[a-zA-Z0-9_\-]{3,}$/.test(gpKey) && !/^[a-z0-9]{6,8}$/i.test(gpKey)) {
      addUri(`https://www.gamerpower.com/offers/1b/${gpKey}.jpg`);
      addUri(`https://www.gamerpower.com/offers-1/${gpKey}.jpg`);
      addUri(`https://www.gamerpower.com/offers/1/${gpKey}.jpg`);
      addUri(`https://www.gamerpower.com/offers/${gpKey}.jpg`);
    }
  }

  // 2. Steam App ID check (Steam official CDN is ultra-reliable, unthrottled, and instant)
  const allUrls = [
    deal.storeUrl,
    deal.steamUrl,
    deal.url,
    deal.giveawayUrl,
    deal.description,
    deal.instructions,
    deal.aboutGame,
    deal.title,
    (deal as any).steamAppId ? `/app/${(deal as any).steamAppId}` : '',
  ].filter(Boolean).join(' ');

  const appId = extractSteamAppId(allUrls);
  if (appId) {
    const headerAkamai = `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`;
    const headerCloudflare = `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/header.jpg`;
    const portraitUri = `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/library_600x900.jpg`;
    const capsuleUri = `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/capsule_616x353.jpg`;
    const akamaiHd = `https://steamcdn-a.akamaihd.net/steam/apps/${appId}/header.jpg`;

    if (format === 'portrait') {
      addUri(portraitUri);
      addUri(headerAkamai);
      addUri(headerCloudflare);
      addUri(capsuleUri);
      addUri(akamaiHd);
    } else {
      addUri(headerAkamai);
      addUri(headerCloudflare);
      addUri(capsuleUri);
      addUri(akamaiHd);
    }
  }

  // 3. Direct image link on deal
  if (deal.image) {
    addUri(deal.image);
  }

  // 4. Extra thumbnail or coverImage if present
  if ((deal as any).thumbnail) {
    addUri((deal as any).thumbnail);
  }
  if ((deal as any).coverImage) {
    addUri((deal as any).coverImage);
  }

  return chain;
}

/**
 * Strictly verifies that a deal is a full standalone game,
 * excluding DLCs, expansions, season passes, beta/playtest keys,
 * in-game items, and loot packs.
 */
export function isGameOnlyDeal(deal: Deal): boolean {
  if (!deal) return false;

  // 1. Strict deal.type checks
  const typeLower = (deal.type || '').toLowerCase().trim();
  if (['dlc', 'beta', 'item', 'loot'].includes(typeLower)) {
    return false;
  }
  if (typeLower !== 'full_game' && typeLower !== 'mobile_game' && typeLower !== 'game') {
    return false;
  }

  // 2. Steam App metadata check (if enriched)
  if (deal.isGame === false) {
    return false;
  }

  const title = deal.title || '';
  const desc = `${deal.description || ''} ${deal.instructions || ''}`.toLowerCase();

  // 3. Title bracket/parenthesis tags: [DLC], (DLC), [Beta], (Beta), [Alpha], [Playtest], etc.
  if (/(\[|\()(?:dlc|beta|alpha|playtest|demo|other|item|loot|pack)(\]|\))/i.test(title)) {
    return false;
  }

  // 4. Keyword boundaries in title
  if (/\b(?:dlc|expansion|add-on|addon|season pass|soundtrack|ost|playtest|closed beta|open beta|beta test|tech demo)\b/i.test(title)) {
    return false;
  }

  // 5. In-game item pack / skin pack keywords in title
  if (/\b(?:starter pack|skin bundle|in-game pack|weapons pack|bonus pack|content pack)\b/i.test(title)) {
    return false;
  }

  // 6. Explicit requirement of base game in description
  if (desc.includes('requires base game') || desc.includes('base game required') || desc.includes('base game is required')) {
    return false;
  }

  return true;
}

/**
 * Detects whether a deal belongs to Prime Gaming / Amazon Prime.
 */
export function isPrimeDeal(deal?: Deal | null): boolean {
  if (!deal) return false;
  if (deal.isBundleNotice) return true;
  if ((deal as any).isPrime === true) return true;
  if (deal.id?.startsWith('ftk_prime:') || deal.id?.startsWith('prime:')) return true;
  const plat = (deal.platform || '').toLowerCase();
  const store = ((deal as any).store || '').toLowerCase();
  const title = String(deal.title || '').toLowerCase();
  const combined = `${plat} ${store} ${title} ${deal.id || ''} ${deal.entrySiteLabel || ''} ${deal.description || ''}`;
  const urls = [deal.url, deal.storeUrl, deal.giveawayUrl, deal.steamUrl].map((u) => (u || '').toLowerCase()).join(' ');
  return (
    combined.includes('prime') ||
    combined.includes('amazon') ||
    urls.includes('gaming.amazon.com') ||
    urls.includes('primegaming.com') ||
    urls.includes('luna.amazon.com')
  );
}

/**
 * Cleans store tags and noise from a Prime Gaming Reddit post title.
 */
export function cleanPrimePostTitle(raw?: string | null): string {
  if (!raw) return '';
  let t = raw;
  // Decode HTML entities
  t = t
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

  // Remove bracket/parenthetical tags containing Prime, Amazon, or Game(s)
  t = t.replace(/\s*\[[^\]]*(?:Prime|Amazon|Game)[^\]]*\]\s*/gi, ' ');
  t = t.replace(/\s*\([^)]*(?:Prime|Amazon|Game)[^)]*\)\s*/gi, ' ');

  // Remove common FGF post suffix phrases
  t = t.replace(/\s*(?:are|is)?\s*complimentary\s+(?:with|on|for)\s+(?:Amazon\s+)?Prime(?:\s+Gaming)?\s*/gi, ' ');
  t = t.replace(/\s*(?:are|is)?\s*(?:free|included)\s+(?:with|on|for)\s+(?:Amazon\s+)?Prime(?:\s+Gaming)?\s*/gi, ' ');
  t = t.replace(/\s*(?:on|from|via)\s+(?:Amazon\s+)?Prime(?:\s+Gaming)?\s*/gi, ' ');
  t = t.replace(/\b(?:Amazon\s+)?Prime\s+Gaming\b/gi, ' ');
  t = t.replace(/\bAmazon\s+Prime\b/gi, ' ');

  // Clean trailing/leading punctuation
  t = t.replace(/^[\s\-–—:,|]+/, '').replace(/[\s\-–—:,|]+$/, '').trim();
  return t || raw;
}

/**
 * Parses game names from active Prime Gaming post titles for DISPLAY ONLY.
 * Splits on " / " (spaces on both sides), " + ", ", " and " & " only for game posts,
 * never on titles where "/" or "+" is part of a real name without spaces (e.g. Fate/Grand Order)
 * and never on loot/DLC posts.
 */
export function parsePrimeGameTitles(posts: Deal[]): string[] {
  const names: string[] = [];

  for (const post of posts) {
    const raw = (post as any).rawTitle || post.title || '';
    const isGamePost =
      post.type !== 'dlc' &&
      post.type !== 'loot' &&
      post.type !== 'item' &&
      !/\[[^\]]*(?:DLC|Loot|In-Game|Pack)[^\]]*\]/i.test(raw) &&
      !/\((?:DLC|Loot|In-Game|Pack)\)/i.test(raw);

    const cleaned = cleanPrimePostTitle(raw);
    if (!cleaned) continue;

    if (!isGamePost) {
      names.push(cleaned);
      continue;
    }

    const delimiterRegex = /(?:\s+\/\s+|\s+\+\s+|\s*,\s*|\s+&\s+)/;
    const parts = cleaned.split(delimiterRegex).map((s) => s.trim()).filter(Boolean);

    if (parts.length > 0) {
      names.push(...parts);
    } else {
      names.push(cleaned);
    }
  }

  // Deduplicate case-insensitively while preserving original display case
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const name of names) {
    const lower = name.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      deduped.push(name);
    }
  }

  return deduped;
}

/**
 * Merges game names: up to 6 then "and more".
 */
export function formatPrimeGameDisplayNames(names: string[]): string {
  if (names.length === 0) return '';
  if (names.length > 6) {
    return `${names.slice(0, 6).join(', ')} and more`;
  }
  return names.join(', ');
}

/**
 * Strips HTML tags, decodes common HTML entities, and normalizes whitespace
 * for game descriptions (e.g., from Steam, Epic, or Reddit).
 */
export function cleanGameDescription(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';

  let text = raw
    // Strip script and style blocks
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
    // Replace <br> and paragraph breaks with newlines
    .replace(/<br\s*[\/]?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    // Remove all remaining HTML tags
    .replace(/<[^>]+>/g, '')
    // Decode common HTML entities
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&trade;/gi, '™')
    .replace(/&copy;/gi, '©')
    .replace(/&reg;/gi, '®')
    .replace(/&#(\d+);/g, (_, code) => {
      try {
        return String.fromCharCode(parseInt(code, 10));
      } catch {
        return '';
      }
    });

  // Collapse consecutive newlines to at most 2, collapse repeated whitespace
  text = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n\n')
    .trim();

  return text;
}

/**
 * Shortens long descriptions to a concise paragraph (~260-320 chars),
 * breaking cleanly at a sentence end (. ! ?) so it doesn't cut off mid-thought.
 */
export function shortenDescription(raw?: string | null, targetLen: number = 300): string {
  const cleaned = cleanGameDescription(raw);
  if (!cleaned) return '';
  if (cleaned.length <= targetLen) return cleaned;

  // Search for the last sentence boundary before or near targetLen
  const truncated = cleaned.slice(0, targetLen + 60);
  const sentenceEndMatches = Array.from(truncated.matchAll(/[.!?](?:\s+|$)/g));

  if (sentenceEndMatches.length > 0) {
    let bestEnd = -1;
    for (const match of sentenceEndMatches) {
      const idx = (match.index ?? 0) + 1;
      if (idx >= 120 && idx <= targetLen + 40) {
        bestEnd = idx;
      }
    }
    if (bestEnd !== -1) {
      return cleaned.slice(0, bestEnd).trim();
    }
  }

  // Fallback: word boundary with ellipsis
  const spaceIdx = cleaned.lastIndexOf(' ', targetLen);
  if (spaceIdx > 100) {
    return `${cleaned.slice(0, spaceIdx).trim()}...`;
  }

  return `${cleaned.slice(0, targetLen).trim()}...`;
}

/**
 * Formats timestamps, ISO strings, or human date strings uniformly to "MMM D, YYYY" (e.g. "Jul 27, 2017").
 */
export function formatDisplayDate(input?: string | number | null): string | null {
  if (!input && input !== 0) return null;
  let d: Date | null = null;
  if (typeof input === 'number') {
    if (isNaN(input) || input <= 0) return null;
    d = new Date(input);
  } else if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed || trimmed === 'N/A' || trimmed.toUpperCase() === 'UNKNOWN') return null;

    if (/^\d{10,13}$/.test(trimmed)) {
      const num = parseInt(trimmed, 10);
      d = new Date(trimmed.length === 10 ? num * 1000 : num);
    } else {
      const parsedMs = parseDateToMs(trimmed);
      if (!isNaN(parsedMs) && parsedMs > 0) {
        d = new Date(parsedMs);
      } else {
        const directMs = Date.parse(trimmed);
        if (!isNaN(directMs) && directMs > 0) {
          d = new Date(directMs);
        }
      }
    }
  }

  if (d && !isNaN(d.getTime())) {
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (trimmed && trimmed !== 'N/A' && trimmed.toUpperCase() !== 'UNKNOWN') return trimmed;
  }
  return null;
}

/**
 * Checks whether a candidate release date string actually matches the giveaway's listing,
 * published, created, or first-seen date. If so, it is NOT the game's real release date.
 */
export function isBogusGiveawayDate(dateStr?: string | null, deal?: Deal | null): boolean {
  if (!dateStr || dateStr === 'N/A' || dateStr.trim().length === 0) return true;
  if (!deal) return false;

  const candidateFormatted = formatDisplayDate(dateStr);
  if (!candidateFormatted) return true;

  if (deal.publishedAt) {
    const pStr = formatDisplayDate(deal.publishedAt);
    if (pStr && pStr === candidateFormatted) return true;
  }

  if (deal.createdAt) {
    const cStr = formatDisplayDate(deal.createdAt);
    if (cStr && cStr === candidateFormatted) return true;
  }

  if (deal.firstSeenAt) {
    const fStr = formatDisplayDate(deal.firstSeenAt);
    if (fStr && fStr === candidateFormatted) return true;
  }

  return false;
}

/**
 * Sanitizes review score labels so numeric percentages (e.g. "95%" or "No user reviews")
 * are never printed twice next to `steamRatingPercent` ("95% 95%").
 */
export function cleanReviewScoreLabel(
  reviewScore?: string | null,
  ratingPercent?: number | null
): string | undefined {
  if (!reviewScore) return undefined;
  let cleaned = String(reviewScore).trim();
  if (!cleaned) return undefined;
  if (/^no user reviews$/i.test(cleaned)) return undefined;
  if (/^\d{1,3}\s*%$/.test(cleaned)) return undefined;
  if (typeof ratingPercent === 'number' && ratingPercent > 0) {
    const pctPrefix = new RegExp(`^${ratingPercent}\\s*%\\s*(?:positive\\b)?\\s*[-–·:]?\\s*`, 'i');
    cleaned = cleaned.replace(pctPrefix, '').trim();
  }
  if (!cleaned || /^\d{1,3}\s*%$/.test(cleaned)) return undefined;
  return cleaned;
}

function storeSlugForDeal(deal: { platform?: string; source?: string; platforms?: string[] }): string {
  const rawPlat = String(deal?.platform || deal?.source || '').toLowerCase();
  let s = rawPlat.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20);
  const hasMobile =
    Array.isArray(deal?.platforms) &&
    deal.platforms.some((p) => /mobile|android|ios/i.test(String(p || '')));
  if (hasMobile && s && !s.includes('mobile') && !s.includes('android') && !s.includes('ios')) {
    s = `${s}-mobile`.slice(0, 27);
  }
  return s;
}

function idTail(id?: string): string {
  return String(id || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(-4);
}

/**
 * Generates a clean, readable URL slug from a deal title (e.g. "monument-valley-3").
 * Appends store (and "-mobile" if needed) when multiple deals share the same title,
 * and a 4-char ID tail if two deals still collide on the exact same title and store.
 */
export function getDealSlug(deal: { id?: string; title?: string; platform?: string; source?: string; platforms?: string[] }, allDeals?: Array<{ id?: string; title?: string; platform?: string; source?: string; platforms?: string[] }>): string {
  const toBase = (t?: string) =>
    String(t || '')
      .replace(/^\[[^\]]+\]\s*/g, '')
      .replace(/^\([^)]+\)\s*/g, '')
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 72);

  const base = toBase(deal?.title);
  if (!base) return String(deal?.id || '');
  if (Array.isArray(allDeals)) {
    const dupes = allDeals.filter((other) => other && other.title && toBase(other.title) === base);
    if (dupes.length > 1) {
      const s = storeSlugForDeal(deal);
      const withStore = s ? `${base}-${s}` : base;
      const sameStoreDupes = dupes.filter((other) => {
        const os = storeSlugForDeal(other);
        return (os ? `${base}-${os}` : base) === withStore;
      });
      if (sameStoreDupes.length > 1) {
        const tail = idTail(deal?.id);
        return tail ? `${withStore}-${tail}` : withStore;
      }
      return withStore;
    }
  }
  return base;
}

export function matchesDealSlugOrId(deal: { id?: string; title?: string; platform?: string; source?: string } | null | undefined, slugOrId: string, allDeals?: Array<{ id?: string; title?: string; platform?: string; source?: string }>): boolean {
  if (!deal || !slugOrId) return false;
  const target = String(slugOrId).trim();
  if (!target) return false;
  if (String(deal.id || '') === target) return true;
  const tLow = target.toLowerCase();
  if (getDealSlug(deal, allDeals) === tLow) return true;
  if (getDealSlug(deal) === tLow) return true;
  return false;
}



