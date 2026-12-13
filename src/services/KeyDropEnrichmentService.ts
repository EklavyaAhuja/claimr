import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { Deal } from '../models/Deal';
import { fetchWithProxy } from './networkProxy';
import { extractKeyGiveawayMetadata } from '../utils/dealUtils';
import { expiredFeedService } from './ExpiredFeedService';

export interface KeyDropInfo {
  remainingKeys?: number;
  requiredArp?: number;
  requiredTier?: string;
  isDepleted?: boolean;
  timestamp: number;
}

const CACHE_KEY = 'claimr_key_drop_metadata_v2';
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes cache for active key counts

export class KeyDropEnrichmentService {
  private cache: Map<string, KeyDropInfo> = new Map();
  private pending: Set<string> = new Set();
  private isLoaded = false;
  private listeners: Set<() => void> = new Set();

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Safe notification
      }
    }
  }

  public async initialize(): Promise<void> {
    if (this.isLoaded) return;
    this.isLoaded = true;
    try {
      const raw = await AsyncStorage.getItem(CACHE_KEY);
      if (raw) {
        const parsed: Record<string, KeyDropInfo> = JSON.parse(raw);
        const now = Date.now();
        for (const [k, v] of Object.entries(parsed)) {
          if (now - v.timestamp < CACHE_TTL_MS) {
            this.cache.set(k, v);
          }
        }
      }
    } catch {
      // Non-fatal
    }
  }

  private async persist(): Promise<void> {
    try {
      const obj: Record<string, KeyDropInfo> = {};
      this.cache.forEach((v, k) => {
        obj[k] = v;
      });
      await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(obj));
    } catch {
      // Non-fatal
    }
  }

  /**
   * Synchronously enriches a deal with cached or fast regex-parsed key drop metadata.
   */
  public enrichSynchronously(deal: Deal): Deal {
    if (!deal) return deal;
    const syncMeta = extractKeyGiveawayMetadata(deal);
    const cached = deal.id ? this.cache.get(deal.id) : undefined;

    const remainingKeys = cached?.remainingKeys ?? syncMeta.remainingKeys ?? deal.remainingKeys;
    const requiredArp = cached?.requiredArp ?? syncMeta.requiredArp ?? deal.requiredArp;
    const requiredTier = cached?.requiredTier ?? syncMeta.requiredTier ?? deal.requiredTier;
    const isExpired = cached?.isDepleted ? true : deal.isExpired;

    const effectiveUrl =
      (deal.giveawayUrl && !deal.giveawayUrl.includes('reddit.com') ? deal.giveawayUrl : undefined) ||
      (deal.url && !deal.url.includes('reddit.com') ? deal.url : undefined) ||
      '';
    const textAll = `${deal.title || ''} ${deal.instructions || ''} ${deal.description || ''} ${deal.entrySiteLabel || ''} ${effectiveUrl}`.toLowerCase();
    const isAlienware =
      effectiveUrl.toLowerCase().includes('alienwarearena.com') ||
      textAll.includes('alienware') ||
      textAll.includes('arena reward points') ||
      /\b\d+\s*arp\b/i.test(textAll);
    const isLenovo =
      effectiveUrl.toLowerCase().includes('gaming.lenovo.com') ||
      textAll.includes('lenovo legion');
    const isStove =
      effectiveUrl.toLowerCase().includes('onstove.com') ||
      textAll.includes('onstove') ||
      textAll.includes('smilegate');

    const isIndiegala =
      effectiveUrl.toLowerCase().includes('indiegala.com') ||
      textAll.includes('indiegala');

    let correctedPlat = deal.platform;
    if (isAlienware && (!deal.platform || deal.platform.toLowerCase().includes('steam'))) {
      correctedPlat = 'Alienware Arena';
    } else if (isIndiegala && (!deal.platform || deal.platform.toLowerCase().includes('steam'))) {
      correctedPlat = 'IndieGala';
    } else if (isLenovo && (!deal.platform || deal.platform.toLowerCase().includes('steam'))) {
      correctedPlat = 'Lenovo Legion';
    } else if (isStove && (!deal.platform || deal.platform.toLowerCase().includes('steam'))) {
      correctedPlat = 'Stove';
    }

    if (
      remainingKeys === deal.remainingKeys &&
      requiredArp === deal.requiredArp &&
      requiredTier === deal.requiredTier &&
      isExpired === deal.isExpired &&
      correctedPlat === deal.platform
    ) {
      return deal;
    }

    return {
      ...deal,
      platform: correctedPlat,
      remainingKeys,
      requiredArp,
      requiredTier,
      isExpired,
    };
  }

  /**
   * Fetches real-time key drop availability in the background without blocking the UI.
   */
  public async enrichDealLive(deal: Deal): Promise<KeyDropInfo | null> {
    if (!deal || !deal.id) return null;
    await this.initialize();

    const cached = this.cache.get(deal.id);
    if (cached && typeof cached.remainingKeys === 'number' && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return cached;
    }

    if (this.pending.has(deal.id)) {
      return cached || null;
    }

    const rawUrl =
      (deal.giveawayUrl && !deal.giveawayUrl.includes('reddit.com') ? deal.giveawayUrl : undefined) ||
      (deal.url && !deal.url.includes('reddit.com') ? deal.url : undefined) ||
      (deal.description?.match(/https?:\/\/(?:www\.)?alienwarearena\.com\/[^\s\)\>\]'"]+/i)?.[0]) ||
      (deal.instructions?.match(/https?:\/\/(?:www\.)?alienwarearena\.com\/[^\s\)\>\]'"]+/i)?.[0]) ||
      deal.giveawayUrl ||
      deal.url ||
      '';
    const isAlienware = rawUrl.toLowerCase().includes('alienwarearena.com');
    const isOpenGiveaway = rawUrl.toLowerCase().includes('gamerpower.com/open/');

    // Only process URLs that point to key giveaway hosts
    if (!isAlienware && !isOpenGiveaway) {
      const basic = extractKeyGiveawayMetadata(deal);
      if (basic.requiredArp || basic.remainingKeys || basic.requiredTier) {
        const info: KeyDropInfo = {
          ...basic,
          timestamp: Date.now(),
        };
        this.cache.set(deal.id, info);
        return info;
      }
      return null;
    }

    this.pending.add(deal.id);

    try {
      let targetHtml = '';
      let finalUrl = rawUrl;

      if (Platform.OS === 'web') {
        if (isOpenGiveaway) {
          // GamerPower open URLs are external store redirects; skip scraping HTML on web
          this.pending.delete(deal.id);
          const basic = extractKeyGiveawayMetadata(deal);
          return basic.requiredArp || basic.remainingKeys || basic.requiredTier ? { ...basic, timestamp: Date.now() } : null;
        }
        // On web, fetch through proxy with safe 8s timeout
        try {
          const res = await fetchWithProxy(rawUrl, 8000);
          if (res.ok) {
            targetHtml = await res.text();
          }
        } catch {
          // If proxy fails on web (e.g. Cloudflare bot challenge), fallback to synchronous extraction
        }
      } else {
        // On native (iOS / Android / Desktop), fetch directly
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        const res = await fetch(rawUrl, {
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          },
        });
        clearTimeout(timer);
        if (res.ok) {
          targetHtml = await res.text();
          finalUrl = res.url;
        }
      }

      const syncMeta = extractKeyGiveawayMetadata(deal);
      let liveKeys: number | undefined;
      let liveArp = syncMeta.requiredArp;
      let liveTier = syncMeta.requiredTier;
      let isDepleted = false;

      if (targetHtml) {
        // 1. Alienware countryKeys live parsing
        const keysMatch = targetHtml.match(/(?:var\s+countryKeys|"countryKeys")\s*[:=]\s*(\{[\s\S]*?\});?/i);
        if (keysMatch) {
          try {
            const data = JSON.parse(keysMatch[1]);
            const usOrFirst = data.US || data[Object.keys(data)[0]];
            if (usOrFirst && typeof usOrFirst === 'object') {
              let tierKeysSum = 0;
              let minActiveTier = 999;
              for (const [tier, count] of Object.entries(usOrFirst)) {
                const num = Number(count) || 0;
                tierKeysSum += num;
                const tierNum = parseInt(tier, 10);
                if (!isNaN(tierNum) && num > 0) {
                  minActiveTier = Math.min(minActiveTier, tierNum);
                }
              }
              liveKeys = tierKeysSum;
              if (minActiveTier > 1 && minActiveTier < 999 && !liveTier) {
                liveTier = `Tier ${minActiveTier}+`;
              }
              if (tierKeysSum === 0) {
                isDepleted = true;
                expiredFeedService.recordExpired(deal.id, deal.title, deal.url);
              }
            }
          } catch {
            // Non-fatal JSON parse fallback
          }
        }

        // 1b. Live ARP & Tier parsing from HTML if missing from text
        if (!liveArp) {
          const arpHtmlMatch = targetHtml.match(/(\d+)\s*ARP/i) || targetHtml.match(/ARP\s*[:=]?\s*(\d+)/i);
          if (arpHtmlMatch) {
            const val = parseInt(arpHtmlMatch[1], 10);
            if (!isNaN(val) && val > 0 && val <= 1000) {
              liveArp = val;
            }
          }
        }
        if (!liveTier) {
          const tierHtmlMatch = targetHtml.match(/(?:Tier|Level)\s*(\d+)\+?/i) || targetHtml.match(/\bT(\d)\+/i);
          if (tierHtmlMatch) {
            liveTier = `Tier ${tierHtmlMatch[1]}+`;
          }
        }

        // 2. Generic "X keys remaining / left" parsing
        if (typeof liveKeys !== 'number') {
          const generalKeyMatch = targetHtml.match(/([0-9,]+)\s*(?:keys?\s+remaining|keys?\s+left)/i);
          if (generalKeyMatch) {
            const count = parseInt(generalKeyMatch[1].replace(/,/g, ''), 10);
            if (!isNaN(count) && count >= 0 && count < 10000000) {
              liveKeys = count;
              if (count === 0) {
                isDepleted = true;
                expiredFeedService.recordExpired(deal.id, deal.title, deal.url);
              }
            }
          }
        }

        // 2. Extract ARP requirement if not found in GamerPower description
        if (!liveArp) {
          const arpMatch = targetHtml.match(/(?:redeeming|requires|need)\s*(\d+)\s*ARP/i) || targetHtml.match(/\b(\d+)\s*ARP\b/i);
          if (arpMatch) {
            const val = parseInt(arpMatch[1], 10);
            if (!isNaN(val) && val > 0 && val <= 500) {
              liveArp = val;
            }
          }
        }

        // 3. Extract Tier requirement
        if (!liveTier) {
          const tierMatch = targetHtml.match(/(?:Tier|Level)\s*(\d+)\+?/i);
          if (tierMatch) {
            liveTier = `Tier ${tierMatch[1]}+`;
          }
        }
      }

      const info: KeyDropInfo = {
        remainingKeys: liveKeys ?? syncMeta.remainingKeys,
        requiredArp: liveArp,
        requiredTier: liveTier,
        isDepleted,
        timestamp: Date.now(),
      };

      this.cache.set(deal.id, info);
      this.persist().catch(() => {});
      this.notify();
      return info;
    } catch {
      // Non-fatal, use synchronous metadata but short cooldown so live fetch can retry
      const syncMeta = extractKeyGiveawayMetadata(deal);
      const fallbackInfo: KeyDropInfo = {
        ...syncMeta,
        timestamp: Date.now() - CACHE_TTL_MS + 10000,
      };
      this.cache.set(deal.id, fallbackInfo);
      return fallbackInfo;
    } finally {
      this.pending.delete(deal.id);
    }
  }

  /**
   * Batch enriches a list of deals in the background with small staggered delays.
   */
  public enrichDealsBatch(deals: Deal[]): void {
    const keyDeals = deals.filter((d) => {
      const url = (d.giveawayUrl || d.url || '').toLowerCase();
      const text = `${d.title || ''} ${d.description || ''}`.toLowerCase();
      return url.includes('alienware') || url.includes('gamerpower.com/open') || text.includes('arp') || text.includes('keys');
    });

    if (keyDeals.length === 0) return;

    let delay = 0;
    for (const deal of keyDeals.slice(0, 8)) {
      setTimeout(() => {
        this.enrichDealLive(deal).catch(() => {});
      }, delay);
      delay += 800; // Stagger calls by 800ms so network stays ultra-light
    }
  }
}

export const keyDropEnrichmentService = new KeyDropEnrichmentService();

