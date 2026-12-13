/**
 * EpicMobileHelper.ts
 * Manages direct Android and iOS claim URLs for Epic Games Mobile giveaways,
 * bypassing generic landing pages like https://store.epicgames.com/mobile.
 */

import { Deal } from '../models/Deal';

export const KNOWN_EPIC_MOBILE_GAMES: Record<string, { androidUrl: string; iosUrl: string }> = {
  knightica: {
    androidUrl: 'https://store.epicgames.com/p/knightica-android-ad8285',
    iosUrl: 'https://store.epicgames.com/p/knightica-ios-b4550a',
  },
  'agent a': {
    androidUrl: 'https://store.epicgames.com/p/agent-a-a-puzzle-in-disguise-android-897342',
    iosUrl: 'https://store.epicgames.com/p/agent-a-a-puzzle-in-disguise-ios-d7a459',
  },
  'galaxy kart': {
    androidUrl: 'https://store.epicgames.com/p/galaxy-kart-android-135821',
    iosUrl: 'https://store.epicgames.com/p/galaxy-kart-ios-0cfcc7',
  },
};

/**
 * Checks if a deal represents an Epic Games Mobile giveaway.
 * Strictly distinguishes Epic Games (PC) from Epic Games Mobile.
 */
export function isEpicMobileDeal(deal?: Deal | null): boolean {
  if (!deal) return false;
  const plat = (deal.platform || '').toLowerCase().trim();
  const type = (deal.type || '').toLowerCase().trim();

  // If explicitly classified as PC Epic Games, it is strictly NOT a mobile deal
  if (plat === 'epic games' || plat === 'epic' || plat === 'epic games store') {
    return false;
  }

  // Explicit Epic Games Mobile platform
  if (plat === 'epic games mobile' || plat.includes('epic games mobile')) {
    return true;
  }

  // Mobile game type with epic store / android/ios platforms
  if (type === 'mobile_game' && (plat.includes('epic') || (deal.url || '').toLowerCase().includes('epicgames'))) {
    return true;
  }

  return false;
}

/**
 * Extracts direct Epic Games Mobile Android and iOS URLs from text, markdown, or HTML content.
 */
export function extractEpicMobileUrlsFromContent(rawText: string): { androidUrl?: string; iosUrl?: string } {
  if (!rawText) return {};
  let androidUrl: string | undefined;
  let iosUrl: string | undefined;

  // 1. Markdown link syntax: [Android...](url) or [iOS...](url)
  const androidMd = rawText.match(/\[[^\]]*(?:Android|Google\s*Play)[^\]]*\]\((https?:\/\/[^\s\)\>\]"']+)\)/i);
  if (androidMd) androidUrl = androidMd[1];

  const iosMd = rawText.match(/\[[^\]]*(?:iOS|App\s*Store|Apple)[^\]]*\]\((https?:\/\/[^\s\)\>\]"']+)\)/i);
  if (iosMd) iosUrl = iosMd[1];

  // 2. HTML link syntax: <a href="url">Android...</a> or Android... <a href="url">
  if (!androidUrl) {
    const androidHtml = rawText.match(/href=["']([^"']+)["'][^>]*>[^<]*(?:Android|Google\s*Play)/i) ||
                        rawText.match(/(?:Android|Google\s*Play)[^<]*<a[^>]*href=["']([^"']+)["']/i);
    if (androidHtml) androidUrl = androidHtml[1];
  }
  if (!iosUrl) {
    const iosHtml = rawText.match(/href=["']([^"']+)["'][^>]*>[^<]*(?:iOS|App\s*Store|Apple)/i) ||
                    rawText.match(/(?:iOS|App\s*Store|Apple)[^<]*<a[^>]*href=["']([^"']+)["']/i);
    if (iosHtml) iosUrl = iosHtml[1];
  }

  // 3. Direct Epic Store product slugs containing -android- and -ios-
  if (!androidUrl) {
    const epicAndroid =
      rawText.match(/https?:\/\/store\.epicgames\.com\/[^\s\)\>\]"']*-android-[a-z0-9]+/i) ||
      rawText.match(/https?:\/\/store\.epicgames\.com\/[^\s\)\>\]"']*android[^\s\)\>\]"']*/i);
    if (epicAndroid && !epicAndroid[0].replace(/\/+$/, '').endsWith('/mobile')) {
      androidUrl = epicAndroid[0];
    }
  }
  if (!iosUrl) {
    const epicIos =
      rawText.match(/https?:\/\/store\.epicgames\.com\/[^\s\)\>\]"']*-ios-[a-z0-9]+/i) ||
      rawText.match(/https?:\/\/store\.epicgames\.com\/[^\s\)\>\]"']*ios[^\s\)\>\]"']*/i);
    if (epicIos && !epicIos[0].replace(/\/+$/, '').endsWith('/mobile')) {
      iosUrl = epicIos[0];
    }
  }

  // 4. Standard app store links
  if (!androidUrl) {
    const playMatch = rawText.match(/https?:\/\/play\.google\.com\/store\/apps\/details\?[^\s\)\>\]"']+/i);
    if (playMatch) androidUrl = playMatch[0];
  }
  if (!iosUrl) {
    const appStoreMatch = rawText.match(/https?:\/\/apps\.apple\.com\/[^\s\)\>\]"']+/i);
    if (appStoreMatch) iosUrl = appStoreMatch[0];
  }

  // Never allow generic /mobile landing page as a valid direct claim URL
  if (androidUrl && androidUrl.replace(/\/+$/, '').endsWith('/mobile')) androidUrl = undefined;
  if (iosUrl && iosUrl.replace(/\/+$/, '').endsWith('/mobile')) iosUrl = undefined;

  return { androidUrl, iosUrl };
}

export function resolveEpicMobileUrls(
  title?: string,
  url?: string,
  text?: string,
  platform?: string
): { androidUrl?: string; iosUrl?: string } | null {
  const rawText = `${title || ''} ${url || ''} ${text || ''} ${platform || ''}`;
  const t = (title || '').toLowerCase();
  const lowerText = rawText.toLowerCase();

  // 1. Check known mapped Epic Games Mobile titles
  for (const [key, urls] of Object.entries(KNOWN_EPIC_MOBILE_GAMES)) {
    if (t.includes(key) || lowerText.includes(key)) {
      return urls;
    }
  }

  // 2. Extract from markdown, html, or explicit slugs
  const extracted = extractEpicMobileUrlsFromContent(rawText);
  if (extracted.androidUrl || extracted.iosUrl) {
    return extracted;
  }

  return null;
}

/**
 * Checks whether an Epic Mobile deal must be held (hidden) until direct links are available.
 * A mobile Epic deal is held if it lacks BOTH valid direct Android and iOS claim URLs.
 *
 * Deals sourced directly from the Epic Promotions API (source === 'epic_promotions') are
 * never held — their URLs come straight from Epic's catalog and are always valid.
 * Reddit-sourced deals are trusted once they carry a redditUrl.
 * GamerPower deals without direct links are held until Reddit posts proper claim URLs.
 */
export function isHeldEpicMobileDeal(deal?: Deal | null): boolean {
  if (!deal) return false;
  if (!isEpicMobileDeal(deal)) return false;

  // Deals from the official Epic Promotions API or Epic Mobile Discovery always have valid direct URLs — never hold them
  if (deal.source === 'epic_promotions' || deal.source === 'epic_mobile_promotions' || deal.isHeldMobileDeal === false) return false;

  // For Reddit-sourced deals: trusted if they have a redditUrl (even without direct store links,
  // Reddit posts typically include the store page links in body text which we extract)
  const isPostedOnReddit = deal.source === 'reddit' || Boolean(deal.redditUrl);
  if (!isPostedOnReddit) {
    return true; // Hold GamerPower deals until Reddit picks them up
  }

  // Attempt to resolve URLs if missing on the deal object
  if (!deal.androidUrl || !deal.iosUrl) {
    const resolved = resolveEpicMobileUrls(
      deal.title,
      deal.url || deal.giveawayUrl,
      `${deal.instructions || ''} ${deal.description || ''}`,
      deal.platform
    );
    if (resolved) {
      if (resolved.androidUrl && !deal.androidUrl) deal.androidUrl = resolved.androidUrl;
      if (resolved.iosUrl && !deal.iosUrl) deal.iosUrl = resolved.iosUrl;
    }
  }

  const validAndroid = deal.androidUrl && !deal.androidUrl.replace(/\/+$/, '').endsWith('/mobile');
  const validIos = deal.iosUrl && !deal.iosUrl.replace(/\/+$/, '').endsWith('/mobile');

  // Must have direct Android or iOS claim links from Reddit; otherwise hold
  if (!validAndroid && !validIos) {
    return true;
  }

  return false;
}
