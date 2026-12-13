import { Platform, AppState } from 'react-native';
import { Deal } from '../models/Deal';
import { fetchWithProxy } from './networkProxy';
import { expiredFeedService } from './ExpiredFeedService';

export interface SteamPriceCheckResult {
  appId: string;
  isExpired: boolean;
  isFreeToPlay?: boolean;
  currentPrice?: string;
  originalPrice?: string;
  discountPercent?: number;
}

export const STEAM_PRICE_CACHE_TTL = 12 * 60 * 1000; // 12 minutes (between 10 and 15 minutes)
export const STEAM_PRICE_BATCH_SIZE = 3;
export const STEAM_PRICE_BATCH_DELAY_MS = 100;

export class SteamPriceService {
  private lastCheckedTimestamps = new Map<string, number>();
  private inFlightChecks = new Map<string, Promise<SteamPriceCheckResult | null>>();
  private pollingTimer: any = null;
  private isRechecking = false;

  /**
   * Helper to extract Steam App ID from deal fields or URLs
   */
  public extractAppId(deal: Deal): string | null {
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
    return null;
  }

  /**
   * Clears the check timestamp for an appId or all appIds (useful for testing or forced refresh).
   */
  public clearCache(appId?: string): void {
    if (appId) {
      this.lastCheckedTimestamps.delete(appId);
    } else {
      this.lastCheckedTimestamps.clear();
    }
  }

  /**
   * Gets the last checked timestamp for an appId.
   */
  public getLastChecked(appId: string): number {
    return this.lastCheckedTimestamps.get(appId) || 0;
  }

  /**
   * Checks price and discount status of a single Steam game from the official Steam store API.
   * If the check fails, is rate-limited, times out, or returns no price data, returns null (keep previous status).
   * Only returns a result with isExpired=true when the check succeeds and clearly shows it is no longer 100% off
   * from a normal price above zero (or is permanently free-to-play with no discount).
   */
  public async checkSteamPrice(appId: string, giveawayUrl?: string): Promise<SteamPriceCheckResult | null> {
    if (!appId || !/^\d+$/.test(appId)) return null;

    if (this.inFlightChecks.has(appId)) {
      return this.inFlightChecks.get(appId)!;
    }

    const checkPromise = (async (): Promise<SteamPriceCheckResult | null> => {
      try {
        const url = `https://store.steampowered.com/api/appdetails?appids=${appId}&cc=us&l=en`;
        const response = await fetchWithProxy(url, 4000);

        // If rate-limited (429) or request failed: keep deal and previous status
        if (!response || !response.ok) {
          if (response?.status === 429) {
            console.warn(`[SteamPriceService] Rate limited (429) by Steam for appId ${appId}. Keeping previous status.`);
          }
          return null;
        }

        const json = await response.json();
        if (!json || !json[appId] || !json[appId].success || !json[appId].data) {
          // No valid data returned; keep previous status
          return null;
        }

        const data = json[appId].data;
        const hasPaidPromoDiscount = Boolean(
          data.price_overview &&
          (Number(data.price_overview.initial) > 0 || Number(data.price_overview.discount_percent) === 100)
        );

        // 1. Permanently Free-to-Play with no discount ($0 normal price; ignore Steam's temporary is_free=true during 100%-off promos)
        if (data.is_free === true && !hasPaidPromoDiscount) {
          return {
            appId,
            isExpired: true,
            isFreeToPlay: true,
            currentPrice: 'Free to Play',
            originalPrice: '$0.00',
            discountPercent: 0,
          };
        }

        // 2. Unreleased game (coming_soon) or playtest request page: never a real giveaway!
        if (data.release_date?.coming_soon === true) {
          return {
            appId,
            isExpired: true,
            isFreeToPlay: false,
            currentPrice: 'Coming Soon',
            originalPrice: 'Unreleased',
            discountPercent: 0,
          };
        }

        // 3. Demo or secondary app type: never a standalone game giveaway
        if (data.type === 'demo' || data.type === 'beta' || data.type === 'playtest') {
          return {
            appId,
            isExpired: true,
            isFreeToPlay: true,
            currentPrice: (data.type || '').toUpperCase(),
            originalPrice: '$0.00',
            discountPercent: 0,
          };
        }

        const isDirectSteam = !giveawayUrl || giveawayUrl.toLowerCase().includes('steampowered.com');

        // 4. Direct Steam link with no price overview (unpriced test app, demo, or hardware-only app)
        if (isDirectSteam && data.is_free === false && !data.price_overview) {
          return {
            appId,
            isExpired: true,
            isFreeToPlay: false,
            currentPrice: 'Unavailable',
            originalPrice: '$0.00',
            discountPercent: 0,
          };
        }

        // 5. Paid game with price overview (including 100%-off limited promos where Steam temporarily flags is_free=true)
        if ((data.is_free === false || hasPaidPromoDiscount) && data.price_overview) {
          const finalCents = data.price_overview.final;
          const discountPct = data.price_overview.discount_percent;

          if (finalCents > 0 && discountPct < 100) {
            // Price went back up! No longer 100% off
            if (isDirectSteam) {
              return {
                appId,
                isExpired: true,
                currentPrice: data.price_overview.final_formatted || `$${(finalCents / 100).toFixed(2)}`,
                originalPrice: data.price_overview.initial_formatted || data.price_overview.final_formatted || `$${(finalCents / 100).toFixed(2)}`,
                discountPercent: discountPct,
              };
            } else {
              // Third-party key giveaway (e.g. Alienware/Lenovo) for a paid Steam game remains valid
              return {
                appId,
                isExpired: false,
                currentPrice: 'Free',
                originalPrice: data.price_overview.initial_formatted || `$${(finalCents / 100).toFixed(2)}`,
                discountPercent: 100,
              };
            }
          } else if (finalCents === 0 || discountPct === 100) {
            // Still 100% off from a normal price above zero!
            return {
              appId,
              isExpired: false,
              isFreeToPlay: false,
              currentPrice: 'Free',
              originalPrice: data.price_overview.initial_formatted || '$0.00',
              discountPercent: 100,
            };
          }
        }

        // If price_overview is missing or unparseable, return null (keep previous status)
        return null;
      } catch (err: any) {
        console.warn(`[SteamPriceService] Price check failed for appId ${appId} (${err?.message || err}). Keeping previous status.`);
        return null;
      } finally {
        this.inFlightChecks.delete(appId);
      }
    })();

    this.inFlightChecks.set(appId, checkPromise);
    return checkPromise;
  }

  /**
   * Re-checks price and discount status for Steam deals currently in the feed at most every 10 to 15 minutes,
   * in batches of 3, yielding between batches to never block the feed or JS thread.
   */
  public async recheckSteamDealsFreshness(
    deals: Deal[],
    force = false
  ): Promise<{ checkedCount: number; expiredCount: number }> {
    if (this.isRechecking) {
      return { checkedCount: 0, expiredCount: 0 };
    }
    this.isRechecking = true;

    try {
      const now = Date.now();
      const steamCandidates: Array<{ deal: Deal; appId: string }> = [];

      for (const d of deals) {
        if (!d || d.isExpired || d.expiryStatus === 'EXPIRED') continue;
        const appId = this.extractAppId(d);
        if (!appId) continue;

        const lastChecked = this.lastCheckedTimestamps.get(appId) || 0;
        if (force || now - lastChecked >= STEAM_PRICE_CACHE_TTL) {
          steamCandidates.push({ deal: d, appId });
        }
      }

      if (steamCandidates.length === 0) {
        return { checkedCount: 0, expiredCount: 0 };
      }

      let checkedCount = 0;
      let expiredCount = 0;

      // Process candidates in batches
      for (let i = 0; i < steamCandidates.length; i += STEAM_PRICE_BATCH_SIZE) {
        const batch = steamCandidates.slice(i, i + STEAM_PRICE_BATCH_SIZE);
        const results = await Promise.allSettled(
          batch.map(async ({ deal, appId }) => {
            const result = await this.checkSteamPrice(appId, deal.url || deal.giveawayUrl);
            return { deal, appId, result };
          })
        );

        for (const res of results) {
          if (res.status === 'fulfilled' && res.value) {
            const { deal, appId, result } = res.value;
            if (result !== null) {
              this.lastCheckedTimestamps.set(appId, Date.now());
              checkedCount++;

              if (result.isExpired) {
                // Clearly shows it is no longer 100% off: mark expired
                deal.isExpired = true;
                deal.expiryStatus = 'EXPIRED';
                if (result.currentPrice) {
                  deal.currentPrice = result.currentPrice;
                }
                expiredCount++;
                await expiredFeedService.recordExpired(deal.id, deal.title, deal.url || deal.giveawayUrl);
              } else {
                // Succeeded and confirmed still 100% off
                if (result.currentPrice) deal.currentPrice = result.currentPrice;
                if (result.originalPrice && result.originalPrice !== '$0.00') {
                  deal.originalPrice = result.originalPrice;
                }
              }
            }
            // If result === null (check failed, rate-limited, or no price data):
            // Keep the deal and keep its previous status untouched!
          }
        }

        // Yield to event loop between batches so feed and UI never block
        if (i + STEAM_PRICE_BATCH_SIZE < steamCandidates.length) {
          await new Promise((r) => setTimeout(r, STEAM_PRICE_BATCH_DELAY_MS));
        }
      }

      return { checkedCount, expiredCount };
    } finally {
      this.isRechecking = false;
    }
  }

  /**
   * Starts periodic foreground-only price re-check for active Steam deals (runs every 12 minutes).
   */
  public startPeriodicPriceRecheck(
    getDeals: () => Deal[],
    onPurgeExpired: () => void,
    intervalMs = STEAM_PRICE_CACHE_TTL
  ): void {
    if (this.pollingTimer) return;

    this.pollingTimer = setInterval(async () => {
      if (Platform.OS !== 'web' && AppState.currentState !== 'active') {
        return;
      }
      if (Platform.OS === 'web' && typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      const deals = getDeals();
      if (!deals || deals.length === 0) return;

      const { expiredCount } = await this.recheckSteamDealsFreshness(deals);
      if (expiredCount > 0) {
        onPurgeExpired();
      }
    }, intervalMs);
  }

  public stopPeriodicPriceRecheck(): void {
    if (this.pollingTimer) {
      clearInterval(this.pollingTimer);
      this.pollingTimer = null;
    }
  }
}

export const steamPriceService = new SteamPriceService();
