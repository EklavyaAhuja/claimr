import { resolveEpicMobileUrls, isEpicMobileDeal } from './EpicMobileHelper';
import { RedditPost } from './redditService';
import { Deal } from '../models/Deal';
import { expiredFeedService } from './ExpiredFeedService';
import { tasksFeedService } from './TasksFeedService';
import { parseExpiryFromPostBody, getExpiryStatus, checkIsFullyFree } from './FGFBotParser';
import {
  isDealExpired,
  getTimeLeft,
  determineClaimMethod,
  getCleanPlatform,
  classifyGiveawayHost,
  getGameCover,
  normalizeEpicEndDate,
  isThirdPartyTaskHost,
  isPostRemovedByModerator,
  isJunkOrTaskGiveaway,
  isLowQualityItchDeal,
} from '../utils/dealUtils';

export function classifyDeal(title: string, description: string, platform?: string, url?: string, rawType?: string): {
  type: Deal['type'];
  claimMethod: Deal['claimMethod'];
} {
  const text = `${title} ${description} ${url || ''}`.toLowerCase();
  const plat = (platform || '').toLowerCase();
  const rawTypeLower = (rawType || '').toLowerCase().trim();

  // 1. Detect Type
  let type: Deal['type'] = 'full_game';
  
  const isMobile =
    plat.includes('android') ||
    plat.includes('ios') ||
    plat.includes('mobile') ||
    plat.includes('google play') ||
    plat.includes('app store') ||
    /\b(android|apk|google play|app store)\b/i.test(title);

  const titleLower = title.toLowerCase();

  // Explicit Reddit tags like [Steam] (Game) or [Epic] (DLC)
  const hasGameTag =
    rawTypeLower === 'game' ||
    rawTypeLower === 'full_game' ||
    /\((?:game|full game)\)/i.test(title);

  const hasDlcTag =
    rawTypeLower === 'dlc' ||
    /\((?:dlc|expansion|add-on|addon)\)/i.test(title);

  const hasBetaTag =
    rawTypeLower === 'beta' ||
    rawTypeLower === 'alpha' ||
    rawTypeLower === 'playtest' ||
    rawTypeLower === 'early access' ||
    /\((?:beta|alpha|playtest)\)/i.test(title);

  const hasItemTag =
    rawTypeLower === 'other' ||
    rawTypeLower === 'loot' ||
    rawTypeLower === 'item' ||
    /\((?:other|loot|item)\)/i.test(title);

  // Beta / Playtest detection takes precedence over a mislabeled (Game) tag
  // (e.g. Reddit users tagging Steam playtests as "[Steam] (Game) ... OPEN PLAYTEST")
  const isPlaytestOrBeta =
    hasBetaTag ||
    /\b(closed beta|open beta|playtest|open playtest|alpha test|beta test|play-test)\b/i.test(titleLower);

  const isDlc =
    hasDlcTag ||
    /\b(dlc|expansion|add-on|addon|season pass)\b/i.test(titleLower);

  const isItem =
    hasItemTag ||
    /\b(skin|in-game item|currency pack|starter pack)\b/i.test(titleLower);

  if (isPlaytestOrBeta) {
    type = 'beta';
  } else if (isDlc) {
    type = 'dlc';
  } else if (isItem) {
    type = 'item';
  } else if (hasGameTag) {
    type = isMobile ? 'mobile_game' : 'full_game';
  } else if (isMobile) {
    type = 'mobile_game';
  } else {
    type = 'full_game';
  }

  // 2. Detect Claim Method
  const claimMethod = determineClaimMethod(description, title, platform, url);
  
  return { type, claimMethod };
}

/**
 * Maps a RedditPost to a basic Deal object instantly.
 */
export function postToBasicDeal(post: RedditPost): Deal {
  const anyPost = post as any;
  const selftext = post.selftext || anyPost.description || '';
  const title = post.title || anyPost.title || '';
  const platform = post.platform || anyPost.platform || '';
  const url = post.url || anyPost.url || '';
  
  const { type, claimMethod } = classifyDeal(title, selftext, platform, url, post.type || anyPost.type);
  const flairText = (post.flair || anyPost.link_flair_text || anyPost.flair || '').toLowerCase();
  const isExpiredFromPost = post.isExpired === true || flairText.includes('expired') || flairText.includes('ended');
  const isExpiredFromFlair = isExpiredFromPost || expiredFeedService.isExpired(post.id) || expiredFeedService.isExpired(post);
  const isTaskFromFlair = tasksFeedService.isTask(post.id);
  const isFree = checkIsFullyFree(title, selftext);
  const postBodyExpiry = isFree ? (parseExpiryFromPostBody(selftext) || undefined) : undefined;

  const hostInfo = classifyGiveawayHost(url);
  const cleanPlat = getCleanPlatform(platform, title, selftext, url);
  const isTaskHost = isThirdPartyTaskHost(`${title} ${selftext} ${platform} ${url} ${cleanPlat}`);
  const isDirectStore =
    cleanPlat.toLowerCase().includes('epic') ||
    cleanPlat.toLowerCase().includes('steam') ||
    cleanPlat.toLowerCase().includes('gog') ||
    cleanPlat.toLowerCase().includes('stove') ||
    cleanPlat.toLowerCase().includes('itch') ||
    cleanPlat.toLowerCase().includes('playstation') ||
    cleanPlat.toLowerCase().includes('xbox');

  const isJunk = isJunkOrTaskGiveaway(post) || isJunkOrTaskGiveaway(anyPost) || isJunkOrTaskGiveaway(`${title} ${selftext} ${platform} ${url}`);
  const isLowQualityItch = isLowQualityItchDeal(post) || isLowQualityItchDeal(anyPost);

  const finalClaimMethod = isTaskHost
    ? 'tasks'
    : (isTaskFromFlair && !isDirectStore)
      ? 'tasks'
      : (post.isTask && !isDirectStore)
        ? 'tasks'
        : claimMethod;

  const mappedDeal: Deal = {
    id: post.id,
    title: post.cleanTitle || title,
    platform: cleanPlat,
    type,
    claimMethod: finalClaimMethod,
    image: post.coverImage || anyPost.image || getGameCover(post.id, url, undefined, selftext),
    url: url,
    giveawayUrl: anyPost.giveawayUrl || url,
    storeUrl: anyPost.storeUrl || anyPost.steamUrl,
    isEntryRequired: isTaskHost,
    entrySiteLabel: (cleanPlat === 'Alienware Arena' || cleanPlat === 'IndieGala' || isTaskHost) ? cleanPlat : undefined,
    author: post.author || anyPost.author,
    description: selftext || undefined,
    expiresAt: postBodyExpiry || anyPost.expiresAt,
    expiryStatus: (isJunk || isLowQualityItch) ? 'EXPIRED' : (isExpiredFromFlair ? 'EXPIRED' : (postBodyExpiry ? getExpiryStatus(postBodyExpiry) : (anyPost.expiryStatus || undefined))),
    isExpired: isJunk || isLowQualityItch || isExpiredFromFlair || anyPost.isExpired || false,
    isNsfw: post.isNsfw || anyPost.isNsfw,
    createdAt: post.createdAt || anyPost.createdAt,
    publishedAt: post.createdAt || anyPost.createdAt || anyPost.publishedAt,
    redditUrl: post.permalink || anyPost.redditUrl,
    source: post.domain ? 'reddit' : (anyPost.source || 'reddit'),
    platforms: platform ? platform.split('/').map((p: string) => p.trim()) : (anyPost.platforms && anyPost.platforms.length > 0 ? anyPost.platforms : (isTaskHost ? [cleanPlat] : [])),
    releaseDate: undefined,
    androidUrl: anyPost.androidUrl,
    iosUrl: anyPost.iosUrl,
    removed_by_category: anyPost.removed_by_category || null,
    removal_reason: anyPost.removal_reason || null,
    banned_by: anyPost.banned_by || null,
    banned_at_utc: anyPost.banned_at_utc || null,
    is_robot_indexable: anyPost.is_robot_indexable !== undefined ? anyPost.is_robot_indexable : true,
    flair: post.flair || anyPost.link_flair_text || anyPost.flair,
    selftext: selftext,
    originalRedditTitle: post.title || anyPost.title,
  };

  // Determine if this specific post is exclusively for mobile
  const rawContent = (anyPost.htmlContent || '') + ' ' + selftext + ' ' + url + ' ' + title;
  const isExplicitEpicMobile =
    cleanPlat.toLowerCase() === 'epic games mobile' ||
    title.toLowerCase().includes('[epic games mobile]') ||
    (cleanPlat.toLowerCase().includes('epic') && type === 'mobile_game');

  if (isExplicitEpicMobile) {
    mappedDeal.type = 'mobile_game';
    mappedDeal.platform = 'Epic Games Mobile';
    mappedDeal.platforms = ['Android', 'iOS', 'Epic Games Mobile'];

    const epicMobile = resolveEpicMobileUrls(title, url, rawContent, platform);
    if (epicMobile) {
      if (epicMobile.androidUrl) mappedDeal.androidUrl = epicMobile.androidUrl;
      if (epicMobile.iosUrl) mappedDeal.iosUrl = epicMobile.iosUrl;
      if (!mappedDeal.url || mappedDeal.url.includes('reddit.com') || mappedDeal.url.includes('gamerpower.com')) {
        mappedDeal.url = epicMobile.androidUrl || epicMobile.iosUrl || mappedDeal.url;
        mappedDeal.giveawayUrl = mappedDeal.url;
      }
    } else {
      const androidUrlMatch = rawContent.match(/https?:\/\/[^\s\)\>\]"']*(?:android|googleplay)[^\s\)\>\]"']*/i);
      const iosUrlMatch = rawContent.match(/https?:\/\/[^\s\)\>\]"']*(?:ios|appstore|apple)[^\s\)\>\]"']*/i);
      if (androidUrlMatch) mappedDeal.androidUrl = androidUrlMatch[0];
      if (iosUrlMatch) mappedDeal.iosUrl = iosUrlMatch[0];
    }

    // Gating rule: Hold the mobile post until direct Android/iOS claim links arrive from Reddit
    const validAndroid = mappedDeal.androidUrl && !mappedDeal.androidUrl.replace(/\/+$/, '').endsWith('/mobile');
    const validIos = mappedDeal.iosUrl && !mappedDeal.iosUrl.replace(/\/+$/, '').endsWith('/mobile');
    if (!validAndroid && !validIos) {
      mappedDeal.isHeldMobileDeal = true;
    } else {
      mappedDeal.isHeldMobileDeal = false;
    }
  } else {
    // Pure PC or console deal: DO NOT pollute with mobile URLs
    mappedDeal.androidUrl = undefined;
    mappedDeal.iosUrl = undefined;
  }

  // Align Epic date timestamps to 16:00:00 UTC if a date is present, but NEVER fabricate a fake future Thursday date if missing
  const isEpicPlatform = (mappedDeal.platform || '').toLowerCase().includes('epic') || (mappedDeal.url || '').toLowerCase().includes('epicgames.com');
  const existingDate = mappedDeal.expiresAt || mappedDeal.endDate || anyPost.expiresAt || anyPost.endDate;
  if (isEpicPlatform && existingDate && existingDate !== 'N/A') {
    const aligned = normalizeEpicEndDate(existingDate);
    if (aligned) {
      mappedDeal.expiresAt = aligned;
      mappedDeal.endDate = aligned;
    }
  }

  mappedDeal.isExpired = isExpiredFromFlair || isDealExpired(mappedDeal) || isPostRemovedByModerator(mappedDeal) || isPostRemovedByModerator(anyPost);
  mappedDeal.timeLeft = getTimeLeft(mappedDeal.expiresAt || mappedDeal.endDate || anyPost.endDate, mappedDeal.platform);
  
  if (mappedDeal.isExpired) {
    mappedDeal.expiryStatus = 'EXPIRED';
  }

  // Preserve enriched details if input is already a Deal or has them
  if (anyPost.releaseDate && anyPost.releaseDate !== 'N/A') mappedDeal.releaseDate = anyPost.releaseDate;
  if (anyPost.originalPrice !== undefined) mappedDeal.originalPrice = anyPost.originalPrice;
  if (anyPost.worth !== undefined) mappedDeal.worth = anyPost.worth;
  if (anyPost.currentPrice !== undefined) mappedDeal.currentPrice = anyPost.currentPrice;
  if (anyPost.developer !== undefined) mappedDeal.developer = anyPost.developer;
  if (anyPost.publisher !== undefined) mappedDeal.publisher = anyPost.publisher;
  if (anyPost.aboutGame !== undefined) mappedDeal.aboutGame = anyPost.aboutGame;
  if (anyPost.fullDescription !== undefined) mappedDeal.fullDescription = anyPost.fullDescription;
  if (anyPost.instructions !== undefined) mappedDeal.instructions = anyPost.instructions;
  if (anyPost.genres !== undefined) mappedDeal.genres = anyPost.genres;
  if (anyPost.achievements !== undefined) mappedDeal.achievements = anyPost.achievements;
  if (anyPost.tradingCards !== undefined) mappedDeal.tradingCards = anyPost.tradingCards;
  if (anyPost.reviewScore !== undefined) mappedDeal.reviewScore = anyPost.reviewScore;
  if (anyPost.steamDbRating !== undefined) mappedDeal.steamDbRating = anyPost.steamDbRating;
  if (anyPost.steamRatingPercent !== undefined) mappedDeal.steamRatingPercent = anyPost.steamRatingPercent;
  if (anyPost.steamReviewCount !== undefined) mappedDeal.steamReviewCount = anyPost.steamReviewCount;
  if (anyPost.steamAppId !== undefined) mappedDeal.steamAppId = anyPost.steamAppId;
  if (anyPost.steamUrl !== undefined) mappedDeal.steamUrl = anyPost.steamUrl;
  if (anyPost.storeUrl !== undefined) mappedDeal.storeUrl = anyPost.storeUrl;
  if (anyPost.giveawayUrl !== undefined) mappedDeal.giveawayUrl = anyPost.giveawayUrl;
  if (anyPost.screenshots && anyPost.screenshots.length > 0) mappedDeal.screenshots = anyPost.screenshots;
  if (anyPost.bannerImage) mappedDeal.bannerImage = anyPost.bannerImage;
  if (anyPost.resolvedImage) mappedDeal.resolvedImage = anyPost.resolvedImage;
  if (anyPost.resolvedPoster) mappedDeal.resolvedPoster = anyPost.resolvedPoster;
  if (anyPost.resolvedSource) mappedDeal.resolvedSource = anyPost.resolvedSource;

  return mappedDeal;
}

