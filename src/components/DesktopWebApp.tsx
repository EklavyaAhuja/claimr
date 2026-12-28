import { resolveEpicMobileUrls, isEpicMobileDeal } from '../services/EpicMobileHelper';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Deal } from '../models/Deal';
import { dealsStore } from '../services/dealsStore';
import { BACKEND_URL } from '../config/backend';
import {
  isDealExpired,
  getTimeLeft,
  calculateVaultValue,
  parseDateToMs,
  cleanDisplayTitle,
  formatDisplayDate,
  isItchDeal,
  cleanReviewScoreLabel,
  getClaimCtaLabel,
  getGiveawayHostName,
  isPrimeDeal,
  getDealSlug,
  matchesDealSlugOrId,
} from '../utils/dealUtils';
import {
  requestNotificationPermissions,
  sendWebNotification,
  registerWebPushSubscription,
  syncWebPushPreferences,
  startWebDealPoller,
} from '../services/notificationService';
import { saveAppSettings } from '../services/storageService';
import { searchSteamAppId, enrichSteamDeal, fetchSteamSpyPlaytime, extractSteamAppId, fetchExactStoreReleaseDate } from '../services/SteamGamesEnricher';
import { extractEpicSlug, fetchEpicProductContent } from '../services/EpicGamesEnricher';
import { PRIME_GAMING_CONFIG } from '../config/primeGaming';
import { DISCORD_INVITE_URL } from '../config/community';
import { updateCheckerService, UpdateInfo, getCurrentNativeVersion } from '../services/updateCheckerService';
import { keyDropEnrichmentService, KeyDropInfo } from '../services/KeyDropEnrichmentService';
import { fetchUpcomingFreeGames, UpcomingGameInfo } from '../services/EpicPromotionsService';
import { WEB_CSS } from '../web/tokens';
import { HOME_SECTIONS } from '../web/homeSections';
import FollowArtLanding from './FollowArtLanding';
import { PlaceholdersAndVanishInput } from './PlaceholdersAndVanishInput';
import StoreIcon from './StoreIcon';
import { sendDailyPing } from '../services/usageAnalytics';

// Silence harmless Reanimated web layout easing warnings in browser devtools
if (typeof window !== 'undefined') {
  const originalWarn = console.warn;
  console.warn = (...args: any[]) => {
    if (typeof args[0] === 'string' && args[0].includes('[Reanimated] Selected easing is not currently supported on web')) {
      return;
    }
    originalWarn.apply(console, args);
  };
}

export const StoreLogo = ({ store, size = 14 }: { store?: string; size?: number }) => (
  <StoreIcon store={store} size={size} color="currentColor" />
);

function useOneSecondTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, []);
  return tick;
}

const DesktopHeroCountdown: React.FC<{ endDate?: string | null }> = React.memo(({ endDate }) => {
  useOneSecondTick();
  if (!endDate) return null;
  const endMs = parseDateToMs(endDate);
  if (!endMs || isNaN(endMs)) return null;
  const leftMs = endMs - Date.now();
  const s = Math.max(0, Math.floor(leftMs / 1000));
  const isUnder24Hours = leftMs > 0 && leftMs < 24 * 3600 * 1000;
  const parts: Array<[number, string]> = [
    [Math.floor(s / 86400), 'Days'],
    [Math.floor((s % 86400) / 3600), 'Hours'],
    [Math.floor((s % 3600) / 60), 'Minutes'],
    [Math.floor(s % 60), 'Seconds'],
  ];
  return (
    <div style={{ margin: '14px 0 18px' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 'clamp(14px, 2.2vw, 24px)' }}>
        {parts.map(([val, label]) => (
          <div key={label} style={{ display: 'flex', flexDirection: 'column' }}>
            <b
              style={{
                fontSize: 'clamp(34px, 3.8vw, 48px)',
                fontWeight: 800,
                lineHeight: 1,
                letterSpacing: '-0.03em',
                fontVariantNumeric: 'tabular-nums',
                color: isUnder24Hours ? 'var(--home-amber)' : 'var(--home-ink)',
              }}
            >
              {String(val).padStart(2, '0')}
            </b>
            <span
              style={{
                fontSize: '11px',
                fontWeight: 600,
                textTransform: 'uppercase',
                letterSpacing: '0.08em',
                color: 'var(--home-dim)',
                marginTop: '5px',
              }}
            >
              {label}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
});

const DesktopDetailCountdown: React.FC<{ endDate?: string | null; createdAt?: number; isHot: boolean }> = React.memo(({ endDate, createdAt, isHot }) => {
  useOneSecondTick();
  const now = Date.now();
  const isUpcoming = Boolean(createdAt && createdAt > now);
  const targetMs = isUpcoming ? createdAt! : (endDate ? parseDateToMs(endDate) : 0);
  if (!targetMs) return null;
  const s = Math.max(0, (targetMs - now) / 1000);
  const parts: Array<[number, string]> = [
    [Math.floor(s / 86400), 'Days'],
    [Math.floor((s % 86400) / 3600), 'Hrs'],
    [Math.floor((s % 3600) / 60), 'Min'],
    [Math.floor(s % 60), 'Sec'],
  ];
  return (
    <div className={isHot ? 'hot' : ''} style={{ margin: '14px 0 18px' }}>
      {isUpcoming && (
        <div style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.08em', color: '#F59E0B', textTransform: 'uppercase', marginBottom: '8px' }}>
          Promotion Starts In
        </div>
      )}
      <div className="cd" style={{ gap: '24px' }}>
        {parts.map(([val, label]) => (
          <div key={label} style={{ minWidth: '60px', textAlign: 'center' }}>
            <b
              style={{
                fontSize: '38px',
                display: 'inline-block',
                minWidth: '2ch',
                textAlign: 'center',
                fontVariantNumeric: 'tabular-nums',
                fontFeatureSettings: '"tnum" 1',
              }}
            >
              {String(val).padStart(2, '0')}
            </b>
            <span className="m" style={{ display: 'block', textAlign: 'center' }}>{label}</span>
          </div>
        ))}
      </div>
    </div>
  );
});

// Shared web store filter matcher (merges Epic Games & Epic Games Mobile under "Epic Games")
const matchesWebStoreFilter = (d: Deal, storeKey: string): boolean => {
  const plat = (d.platform || '').toLowerCase();
  const sLower = storeKey.toLowerCase();
  if (sLower === 'epic games') {
    return plat.includes('epic');
  }
  return plat.includes(sLower);
};

// Type matching helper
const matchDealType = (d: Deal, typeKey: string): boolean => {
  const k = typeKey.toUpperCase();
  if (k === 'GAME') {
    return d.type === 'full_game' || d.type === 'mobile_game' || !d.type;
  }
  if (k === 'DLC') {
    return d.type === 'dlc' || d.type === 'item' || d.type === 'loot';
  }
  if (k === 'BETA') {
    return d.type === 'beta';
  }
  if (k === '18+') {
    return !!d.is18Plus || !!d.isNsfw;
  }
  return true;
};

// Sentence-trimmed 2-line clean short description helper for hero
const getHeroShortDescription = (deal: Deal | null): string | null => {
  if (!deal) return null;
  const cleanTitleNorm = String(deal.title || '').trim().toLowerCase();
  const aboutText = String(deal.aboutGame || '').trim();
  const useAbout = Boolean(aboutText && aboutText.toLowerCase() !== cleanTitleNorm && aboutText.length > cleanTitleNorm.length + 5);
  const raw = (useAbout ? aboutText : '') || deal.steamDescription || deal.fullDescription || deal.description || aboutText || '';
  if (!raw || typeof raw !== 'string') return null;

  let text = raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_#`~]/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\r?\n|\r/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text || text.toLowerCase().includes('available for free claim on')) return null;

  const sentences = text.match(/[^.!?]+[.!?]+/g);
  if (sentences && sentences.length > 0) {
    let combined = '';
    for (const s of sentences) {
      const next = (combined + s).trim();
      if (next.length <= 220) {
        combined = next + ' ';
      } else {
        if (!combined) combined = s.trim();
        break;
      }
    }
    const res = combined.trim();
    if (res) return res;
  }

  if (text.length > 160) {
    const lastSpace = text.lastIndexOf(' ', 160);
    return (lastSpace > 40 ? text.slice(0, lastSpace) : text.slice(0, 160)).trim() + '.';
  }
  return text;
};

// Click-spark & celebratory loot-burst micro-interactions
const triggerSpark = (
  e: React.MouseEvent<HTMLElement> | { clientX: number; clientY: number },
  color = '#EDEDEB',
  mode: 'spark' | 'loot' = 'spark'
) => {
  if (typeof window === 'undefined') return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const x = e.clientX;
  const y = e.clientY;
  const n = mode === 'loot' ? 18 : 8;
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:${x}px;top:${y}px;pointer-events:none;z-index:99999;`;
  document.body.appendChild(host);

  const colors = mode === 'loot' ? ['#FFD700', '#F59E0B', '#C084FC', '#E879F9', '#EDEDEB'] : [color];

  for (let i = 0; i < n; i++) {
    const s = document.createElement('span');
    const a = (i / n) * Math.PI * 2 + (Math.random() * 0.4 - 0.2);
    const d = mode === 'loot' ? 24 + Math.random() * 40 : 16 + Math.random() * 14;
    const dx = Math.cos(a) * d;
    const dy = Math.sin(a) * d + (mode === 'loot' ? 8 : 0);
    const pColor = colors[Math.floor(Math.random() * colors.length)];
    const size = mode === 'loot' ? (Math.random() > 0.5 ? 6 : 4) : 4;
    const isDiamond = mode === 'loot' && Math.random() > 0.4;

    s.style.cssText = `position:absolute;width:${size}px;height:${size}px;border-radius:${isDiamond ? '1px' : '50%'};background:${pColor};transform:translate(-50%,-50%) ${isDiamond ? 'rotate(45deg)' : ''};pointer-events:none;box-shadow:0 0 6px ${pColor}80;`;
    host.appendChild(s);
    if ((s as any).animate) {
      (s as any).animate(
        [
          { transform: `translate(-50%, -50%) ${isDiamond ? 'rotate(45deg)' : ''} scale(1)`, opacity: 1 },
          { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) ${isDiamond ? 'rotate(180deg)' : ''} scale(0.2)`, opacity: 0 }
        ],
        { duration: mode === 'loot' ? 600 : 400, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'forwards' }
      );
    }
  }
  setTimeout(() => {
    if (host.parentNode) host.parentNode.removeChild(host);
  }, mode === 'loot' ? 620 : 420);
};

// Spotlight-card cursor sheen tracking (GPU CSS vars, no re-render)
const handleSpotlightMouseMove = (e: React.MouseEvent<HTMLElement>) => {
  const rect = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty('--mouse-x', `${e.clientX - rect.left}px`);
  e.currentTarget.style.setProperty('--mouse-y', `${e.clientY - rect.top}px`);
};

// Count-up emphasis animation (GPU-friendly RAF with cubic ease-out)
const CountUpValue = ({ value, prefix = '', decimals = 0 }: { value: number; prefix?: string; decimals?: number }) => {
  const [display, setDisplay] = useState(value);
  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setDisplay(value);
      return;
    }
    const start = performance.now();
    const duration = 650;
    const initial = 0;
    let rafId: number;

    const tick = (now: number) => {
      const elapsed = now - start;
      const progress = Math.min(1, elapsed / duration);
      const ease = 1 - Math.pow(1 - progress, 3);
      const current = initial + (value - initial) * ease;
      setDisplay(current);
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        setDisplay(value);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value]);

  return <span>{prefix}{decimals > 0 ? display.toFixed(decimals) : Math.round(display).toLocaleString()}</span>;
};


function cleanFormatting(str?: string | null): string {
  if (!str) return '';
  return str
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

export function formatTypeBadge(type?: string): { label: string; tagClass: string } {
  if (!type) return { label: 'GAME', tagClass: 'game' };
  const upper = type.toUpperCase().replace(/_/g, ' ').trim();
  if (upper === 'FULL GAME' || upper === 'GAME') {
    return { label: 'GAME', tagClass: 'game' };
  }
  if (upper === 'MOBILE GAME' || upper === 'MOBILE') {
    return { label: 'MOBILE GAME', tagClass: 'mobile' };
  }
  if (upper.includes('DLC')) {
    return { label: 'DLC', tagClass: 'dlc' };
  }
  if (upper.includes('BETA')) {
    return { label: 'BETA', tagClass: 'beta' };
  }
  return { label: upper, tagClass: type.toLowerCase().replace(/[^a-z0-9]/g, '') };
}

export function getFriendlyCategoryLabel(type?: string): string {
  if (!type) return 'Game';
  const clean = type.toLowerCase().replace(/_/g, ' ').trim();
  if (clean.includes('mobile')) return 'Mobile Game';
  if (clean.includes('dlc') || clean.includes('expansion') || clean.includes('add-on')) return 'DLC';
  if (clean.includes('loot') || clean.includes('pack') || clean.includes('item')) return 'In-Game Loot';
  if (clean.includes('beta') || clean.includes('alpha') || clean.includes('early access')) return 'Beta';
  if (clean === 'game' || clean === 'full game') return 'Game';
  return clean.replace(/\b\w/g, (c) => c.toUpperCase());
}

const parseDesktopLocation = (): { route: 'landing' | 'home' | 'feed' | 'vault' | 'alerts' | 'settings' | 'game' | 'prime'; gameId: string | null; normalizeTo?: string } => {
  if (typeof window === 'undefined') return { route: 'landing', gameId: null };
  const rawHash = window.location.hash.replace(/^#\/?/, '');
  const hashParts = rawHash.split('/').filter(Boolean);
  const hashRoot = (hashParts[0] || '').toLowerCase();

  // Backwards-compatibility for old #... URLs (also normalizes URL bar to clean paths!)
  if (hashRoot === 'game' && hashParts[1]) {
    return { route: 'game', gameId: hashParts[1], normalizeTo: `/game/${hashParts[1]}` };
  }
  if (hashRoot === 'app') {
    return { route: 'home', gameId: null, normalizeTo: '/home' };
  }
  if (['home', 'feed', 'vault', 'alerts', 'settings', 'prime'].includes(hashRoot)) {
    return { route: hashRoot as any, gameId: null, normalizeTo: `/${hashRoot}` };
  }
  if (hashRoot === 'landing' || hashRoot === 'gallery' || hashRoot === 'overview') {
    return { route: 'landing', gameId: null, normalizeTo: '/' };
  }

  // Clean path-based routes: /, /home, /feed, /vault, /alerts, /settings, /prime, /game/:id
  const pathParts = (window.location.pathname || '/').split('/').filter(Boolean);
  const pathRoot = (pathParts[0] || '').toLowerCase();
  if (pathRoot === 'game' && pathParts[1]) {
    return { route: 'game', gameId: pathParts[1] };
  }
  if (pathRoot === 'app') {
    return { route: 'home', gameId: null, normalizeTo: '/home' };
  }
  if (['home', 'feed', 'vault', 'alerts', 'settings', 'prime'].includes(pathRoot)) {
    return { route: pathRoot as any, gameId: null };
  }
  if (pathRoot === 'landing') {
    return { route: 'landing', gameId: null, normalizeTo: '/' };
  }

  const isPWA = window.matchMedia('(display-mode: standalone)').matches || (window.navigator as any).standalone === true;
  if (isPWA) return { route: 'home', gameId: null };
  return { route: 'landing', gameId: null };
};

export default function DesktopWebApp({ onSwitchToMobile }: { onSwitchToMobile?: () => void } = {}) {
  const [route, setRoute] = useState<'landing' | 'home' | 'feed' | 'vault' | 'alerts' | 'settings' | 'game' | 'prime'>(() =>
    parseDesktopLocation().route
  );
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);
  const [gameOriginRoute, setGameOriginRoute] = useState<'feed' | 'home' | 'vault' | 'prime'>('feed');
  const [deals, setDeals] = useState<Deal[]>([]);
  const [primeGames, setPrimeGames] = useState<Deal[]>([]);
  const [claimedDeals, setClaimedDeals] = useState<Deal[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [primeHidden, setPrimeHidden] = useState(false);
  const [pendingClaimDealId, setPendingClaimDealId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [storeSearch, setStoreSearch] = useState('');
  const [showAllStores, setShowAllStores] = useState(false);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  // Media & Lightbox state
  const [lightboxImageIndex, setLightboxImageIndex] = useState<number | null>(null);
  const [lightboxZoom, setLightboxZoom] = useState(1);
  const [fullscreenTrailerUrl, setFullscreenTrailerUrl] = useState<string | null>(null);
  const [liveKeyInfo, setLiveKeyInfo] = useState<KeyDropInfo | null>(null);

  // User Profile & Onboarding
  const [userName, setUserName] = useState(() => {
    if (typeof window !== 'undefined') {
      return (
        localStorage.getItem('claimr_user_name') ||
        localStorage.getItem('lootquest_user_name') ||
        localStorage.getItem('lq_desktop_username') ||
        ''
      );
    }
    return '';
  });

  const [showOnboarding, setShowOnboarding] = useState(() => {
    if (typeof window !== 'undefined') {
      const completed = localStorage.getItem('claimr_onboarding_completed');
      const existing =
        localStorage.getItem('claimr_user_name') ||
        localStorage.getItem('lootquest_user_name') ||
        localStorage.getItem('lq_desktop_username');
      // If user hasn't saved a name yet and hasn't explicitly skipped/completed onboarding
      return !completed && !existing;
    }
    return false;
  });
  const [onboardingInput, setOnboardingInput] = useState('');

  // Sync Timestamp State
  const [lastSyncedAt, setLastSyncedAt] = useState<number>(() => Date.now());

  const getGreeting = useCallback((name?: string): string => {
    const hour = new Date().getHours();
    const part = hour < 5 ? 'Late night' : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : hour < 22 ? 'Good evening' : 'Late night';
    const clean = (name || '').trim();
    return clean ? `${part}, ${clean}` : part;
  }, []);

  const handleCompleteOnboarding = useCallback((customName?: string) => {
    const clean = (customName !== undefined ? customName : onboardingInput).trim();
    if (clean) {
      setUserName(clean);
      if (typeof window !== 'undefined') {
        localStorage.setItem('claimr_user_name', clean);
        localStorage.setItem('lootquest_user_name', clean);
        localStorage.setItem('lq_desktop_username', clean);
      }
    }
    if (typeof window !== 'undefined') {
      localStorage.setItem('claimr_onboarding_completed', 'true');
    }
    setShowOnboarding(false);
  }, [onboardingInput]);

  const handleSkipOnboarding = useCallback(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('claimr_onboarding_completed', 'true');
    }
    setShowOnboarding(false);
  }, []);

  // PWA update state
  const [swUpdateAvailable, setSwUpdateAvailable] = useState(false);
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<any>(null);

  // Persistent Feed Filter States
  const [filterTypes, setFilterTypes] = useState<string[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const s = localStorage.getItem('lq_desktop_filter_types');
        if (s) return JSON.parse(s);
      } catch {}
    }
    return [];
  });

  const [filterMethods, setFilterMethods] = useState<string[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const s = localStorage.getItem('lq_desktop_filter_methods');
        if (s) return JSON.parse(s);
      } catch {}
    }
    return [];
  });

  const [filterStores, setFilterStores] = useState<string[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const s = localStorage.getItem('lq_desktop_filter_stores');
        if (s) {
          const parsed = JSON.parse(s);
          if (Array.isArray(parsed)) {
            return Array.from(new Set(parsed.map((x: string) => (/epic.*mobile/i.test(String(x)) ? 'Epic Games' : String(x)))));
          }
        }
      } catch {}
    }
    return [];
  });

  const [alertsFilter, setAlertsFilter] = useState<string>('all');

  const [sortOption, setSortOption] = useState<'end' | 'new' | 'val'>(() => {
    if (typeof window !== 'undefined') {
      const s = localStorage.getItem('lq_desktop_sort_option');
      if (s === 'end' || s === 'new' || s === 'val') return s;
    }
    return 'new';
  });

  const ALL_SETTINGS_STORES = [
    'Steam',
    'Epic Games',
    'GOG',
    'itch.io',
    'Ubisoft',
    'Stove',
    'Alienware Arena',
    'Prime Gaming',
    'Playstation',
    'Xbox',
    'Others',
  ] as const;

  // Persistent Settings State
  const [settings, setSettings] = useState(() => {
    const defaults = {
      notif: true,
      usage: true,
      GAME: true,
      DLC: true,
      BETA: true,
      Steam: true,
      'Epic Games': true,
      Epic: true,
      GOG: true,
      'itch.io': true,
      Ubisoft: true,
      Stove: true,
      'Alienware Arena': true,
      'Prime Gaming': true,
      Playstation: true,
      Xbox: true,
      Others: true,
      nsfw18: false,
    };
    if (typeof window !== 'undefined') {
      try {
        const s = localStorage.getItem('lq_desktop_settings');
        if (s) return { ...defaults, ...JSON.parse(s) };
      } catch {}
    }
    return defaults;
  });

  // Settings State matching App
  const [introAnimation, setIntroAnimation] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const v = localStorage.getItem('claimr_intro_animation_enabled') ?? localStorage.getItem('lootquest_intro_animation_enabled');
      if (v !== null) return v === 'true';
    }
    return true;
  });
  const [alwaysShow18Plus, setAlwaysShow18Plus] = useState<boolean>(() => dealsStore.getAlwaysShow18Plus());
  const [feedbackText, setFeedbackText] = useState('');
  const [feedbackSending, setFeedbackSending] = useState(false);
  const [feedbackSubmitted, setFeedbackSubmitted] = useState(false);
  const [savedNameSuccess, setSavedNameSuccess] = useState(false);
  const [versionCopied, setVersionCopied] = useState(false);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [checkStatusMessage, setCheckStatusMessage] = useState<string | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);

  // Notification status
  const [hasNotifPermission, setHasNotifPermission] = useState(() => {
    return typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted';
  });
  const [isNotifBannerDismissed, setIsNotifBannerDismissed] = useState(() => {
    try {
      if (typeof window === 'undefined') return false;
      // Clean up old legacy permanent dismissals so older visitors get a fresh chance
      try {
        localStorage.removeItem('claimr_dismissed_notif_banner');
        localStorage.removeItem('lootquest_dismissed_notif_banner');
      } catch {}

      if (localStorage.getItem('claimr_notifications_enabled') === 'true') return true;
      return sessionStorage.getItem('claimr_dismissed_notif_banner_session') === 'true';
    } catch {
      return false;
    }
  });
  const [notifButtonState, setNotifButtonState] = useState<'idle' | 'enabling' | 'enabled'>('idle');
  const [bannerAlertMessage, setBannerAlertMessage] = useState<string | null>(null);

  // Blocked permission help modal state
  const [isNotifBlocked, setIsNotifBlocked] = useState<boolean>(() => {
    return typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'denied';
  });
  const [showBlockedHelpModal, setShowBlockedHelpModal] = useState<boolean>(false);

  // Floating Claim & Periodic Deal Alert Prompts
  const [claimPromptData, setClaimPromptData] = useState<{ title: string } | null>(null);
  const [showPeriodicPrompt, setShowPeriodicPrompt] = useState<boolean>(false);

  // Gentle, non-annoying periodic reminder (after 25s, max once per 72 hours)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (hasNotifPermission) return;
    if ('Notification' in window && Notification.permission === 'denied') return;

    try {
      const lastPrompt = localStorage.getItem('claimr_last_periodic_notif_prompt');
      if (lastPrompt && Date.now() - parseInt(lastPrompt, 10) < 72 * 60 * 60 * 1000) {
        return;
      }
      if (sessionStorage.getItem('claimr_dismissed_periodic_notif_session') === 'true') {
        return;
      }
    } catch {}

    const timer = setTimeout(() => {
      setShowPeriodicPrompt(true);
    }, 10000);

    return () => clearTimeout(timer);
  }, [hasNotifPermission]);

  const handleDesktopEnableNotifs = async () => {
    setBannerAlertMessage(null);

    if (typeof window !== 'undefined') {
      if (!('Notification' in window) || !('PushManager' in window)) {
        setIsNotifBannerDismissed(false);
        setBannerAlertMessage('Browser push is unavailable here (on iOS Safari, Add to Home Screen first) — or get instant drops on Discord.');
        return;
      }
      if (Notification.permission === 'denied') {
        setIsNotifBlocked(true);
        setShowBlockedHelpModal(true);
        setBannerAlertMessage('Notifications blocked. Click the lock/tune icon in your address bar to Allow.');
        return;
      }
    }

    setNotifButtonState('enabling');
    try {
      const granted = await requestNotificationPermissions();
      if (granted) {
        setNotifButtonState('enabled');
        setHasNotifPermission(true);
        setIsNotifBlocked(false);
        setShowBlockedHelpModal(false);
        setBannerAlertMessage(null);
        const subOk = await registerWebPushSubscription().catch((e) => {
          console.warn('[DesktopWebApp] Push reg error:', e);
          return false;
        });
        if (subOk) {
          try {
            localStorage.setItem('claimr_notifications_enabled', 'true');
          } catch {}
          sendDailyPing(true);
        } else {
          setBannerAlertMessage('Browser permission granted, but Web Push subscription failed. Reload or enable Google push messaging in browser settings.');
        }
      } else {
        setNotifButtonState('idle');
        if (typeof window !== 'undefined' && 'Notification' in window) {
          if (Notification.permission === 'denied') {
            setIsNotifBlocked(true);
            setShowBlockedHelpModal(true);
            setBannerAlertMessage('Notifications blocked. Click the lock/tune icon in your address bar to Allow.');
          } else {
            setBannerAlertMessage('Please click "Allow" on the notification prompt in your browser.');
          }
        }
      }
    } catch (err) {
      console.warn('[DesktopWebApp] Enable notif error:', err);
      setNotifButtonState('idle');
    }
  };

  const handleDesktopDismissNotif = () => {
    setIsNotifBannerDismissed(true);
    try {
      sessionStorage.setItem('claimr_dismissed_notif_banner_session', 'true');
    } catch {}
  };

  // Sync background web push only if already granted (never prompt on mount)
  useEffect(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'granted') {
        setHasNotifPermission(true);
        setIsNotifBlocked(false);
        registerWebPushSubscription().then((ok) => {
          if (ok) {
            try { localStorage.setItem('claimr_notifications_enabled', 'true'); } catch {}
            sendDailyPing(true);
          }
        }).catch(() => {});
      } else if (Notification.permission === 'denied') {
        setIsNotifBlocked(true);
      }
    }

    // Listen for live permission changes (e.g. user toggles Allow in browser address bar)
    if (typeof navigator !== 'undefined' && (navigator as any).permissions && (navigator as any).permissions.query) {
      (navigator as any).permissions.query({ name: 'notifications' }).then((status: any) => {
        status.onchange = () => {
          if (status.state === 'granted') {
            setHasNotifPermission(true);
            setIsNotifBlocked(false);
            setShowBlockedHelpModal(false);
            setBannerAlertMessage(null);
            registerWebPushSubscription().then((ok) => {
              if (ok) {
                try {
                  localStorage.setItem('claimr_notifications_enabled', 'true');
                } catch {}
                sendDailyPing(true);
              }
            }).catch(() => {});
          } else if (status.state === 'denied') {
            setIsNotifBlocked(true);
            setHasNotifPermission(false);
            setBannerAlertMessage('Notifications blocked. Click the lock/tune icon in your address bar to Allow.');
          } else {
            setIsNotifBlocked(false);
            setHasNotifPermission(false);
            setBannerAlertMessage(null);
          }
        };
      }).catch(() => {});
    }

    const stopPoller = startWebDealPoller();
    return () => {
      stopPoller();
    };
  }, []);

  // Only send usage ping once when user actually launches and uses the live app
  const hasPingedUsageRef = useRef(false);
  useEffect(() => {
    if (route !== 'landing' && !hasPingedUsageRef.current) {
      hasPingedUsageRef.current = true;
      sendDailyPing();
    }
  }, [route]);

  const playWebChime = useCallback(() => {
    if (typeof window === 'undefined') return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1760, ctx.currentTime + 0.15);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
    } catch {}
  }, []);

  const handleSaveProfileName = useCallback(() => {
    const trimmed = (userName || '').trim();
    if (typeof window !== 'undefined') {
      localStorage.setItem('claimr_user_name', trimmed || 'Hunter');
      localStorage.setItem('lootquest_user_name', trimmed || 'Hunter');
      localStorage.setItem('lq_desktop_username', trimmed || 'Hunter');
    }
    setSavedNameSuccess(true);
    sendDailyPing(true);
    setTimeout(() => setSavedNameSuccess(false), 2200);
  }, [userName]);

  const handleToggleIntroAnimation = useCallback(() => {
    setIntroAnimation((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        localStorage.setItem('claimr_intro_animation_enabled', String(next));
      }
      return next;
    });
  }, []);

  const handleToggleAlwaysShow18Plus = useCallback(() => {
    setAlwaysShow18Plus((prev) => {
      const next = !prev;
      dealsStore.setAlwaysShow18Plus(next);
      if (typeof window !== 'undefined') {
        localStorage.setItem('claimr_always_show_18_plus', String(next));
      }
      return next;
    });
  }, []);

  const handleCheckForUpdates = useCallback(async () => {
    setIsCheckingUpdate(true);
    setCheckStatusMessage('Checking for updates...');
    try {
      const info = await updateCheckerService.checkForUpdate(true);
      setUpdateInfo(info);
      if (info && info.isUpdateAvailable) {
        setCheckStatusMessage(`v${info.version} is ready to download!`);
      } else {
        setCheckStatusMessage(`Up to date (v${getCurrentNativeVersion()})`);
      }
    } catch {
      setCheckStatusMessage('Could not reach update server.');
    } finally {
      setIsCheckingUpdate(false);
      setTimeout(() => setCheckStatusMessage(null), 4000);
    }
  }, []);

  const handleFeedbackSubmit = useCallback(async () => {
    const trimmed = feedbackText.trim();
    if (!trimmed || feedbackSending) return;
    setFeedbackSending(true);

    const feedbackEntry = {
      user: userName || 'Hunter',
      text: trimmed,
      timestamp: Date.now(),
    };

    try {
      if (typeof window !== 'undefined') {
        const raw = localStorage.getItem('fgf_user_feedback');
        const list = raw ? JSON.parse(raw) : [];
        list.unshift(feedbackEntry);
        localStorage.setItem('fgf_user_feedback', JSON.stringify(list.slice(0, 50)));
      }
    } catch {}

    if (BACKEND_URL) {
      try {
        await fetch(`${BACKEND_URL}/feedback`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(feedbackEntry),
        });
      } catch {}
    }

    setFeedbackSending(false);
    setFeedbackSubmitted(true);
    setFeedbackText('');
    setTimeout(() => setFeedbackSubmitted(false), 3500);
  }, [feedbackText, feedbackSending, userName]);

  // Game detail asynchronous enrichment states
  const [gameScreenshots, setGameScreenshots] = useState<any[]>([]);
  const [gameTrailer, setGameTrailer] = useState<{ url: string; thumbnail?: string } | null>(null);
  const [enrichedGameData, setEnrichedGameData] = useState<Partial<Deal> | null>(null);
  const [desktopPlaytime, setDesktopPlaytime] = useState<string | null>(null);

  // Save filters to localStorage whenever they change
  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('lq_desktop_filter_types', JSON.stringify(filterTypes));
      localStorage.setItem('lq_desktop_filter_methods', JSON.stringify(filterMethods));
      localStorage.setItem('lq_desktop_filter_stores', JSON.stringify(filterStores));
      localStorage.setItem('lq_desktop_sort_option', sortOption);
      localStorage.setItem('lq_desktop_settings', JSON.stringify(settings));

      const activeStores = ALL_SETTINGS_STORES.filter(
        (k) => (settings as any)[k] !== false
      );
      const activeTypes = (['GAME', 'DLC', 'BETA'] as const)
        .filter((k) => (settings as any)[k])
        .map((t) => (t === 'GAME' ? 'Game' : t === 'DLC' ? 'DLC' : 'Beta'));

      saveAppSettings({
        notificationsEnabled: !!settings.notif,
        notificationPlatforms: [...activeStores],
        notificationTypes: activeTypes,
        backgroundIntervalMinutes: 30,
        theme: 'cartoon-classic',
        hasMigratedToAllEnabledV3: true,
        anonymousUsageCount: !!settings.usage,
      });
    }
  }, [filterTypes, filterMethods, filterStores, sortOption, settings]);

  const hasMountedNotifSyncRef = useRef(false);

  useEffect(() => {
    if (!hasMountedNotifSyncRef.current) {
      hasMountedNotifSyncRef.current = true;
      return;
    }
    const timer = setTimeout(() => {
      const activeStores = ALL_SETTINGS_STORES.filter(
        (k) => (settings as any)[k] !== false
      );
      const activeTypes = (['GAME', 'DLC', 'BETA'] as const)
        .filter((k) => (settings as any)[k])
        .map((t) => (t === 'GAME' ? 'Game' : t === 'DLC' ? 'DLC' : 'Beta'));

      syncWebPushPreferences({
        enabled: !!settings.notif,
        platforms: [...activeStores],
        types: activeTypes,
        alwaysShow18Plus,
      }).catch(() => {});
    }, 350);
    return () => clearTimeout(timer);
  }, [settings, alwaysShow18Plus]);

  useEffect(() => {
    if (typeof window !== 'undefined' && userName) {
      localStorage.setItem('lq_desktop_username', userName);
    }
  }, [userName]);

  // Subscribe to dealsStore and router
  useEffect(() => {
    let mounted = true;
    dealsStore.init().then(() => {
      if (mounted) {
        setDeals(dealsStore.getActiveDeals());
        setPrimeGames(dealsStore.getPrimeGames());
        setClaimedDeals(dealsStore.getVaultItems('All'));
        setAlwaysShow18Plus(dealsStore.getAlwaysShow18Plus());
        setLoading(false);
      }
    });

    const unsubscribe = dealsStore.subscribe(() => {
      if (mounted) {
        setDeals(dealsStore.getActiveDeals());
        setPrimeGames(dealsStore.getPrimeGames());
        setClaimedDeals(dealsStore.getVaultItems('All'));
        setAlwaysShow18Plus(dealsStore.getAlwaysShow18Plus());
        setLoading(false);
      }
    });

    // Clean path + legacy hash router listener (/, /home, /feed, /vault, /alerts, /settings, /prime, /game/:id)
    const handleHashChange = () => {
      const parsed = parseDesktopLocation();
      if (parsed.normalizeTo) {
        try { window.history.replaceState({}, '', parsed.normalizeTo); } catch (_) {}
      }
      if (parsed.route === 'game' && parsed.gameId) {
        setSelectedGameId(parsed.gameId);
        setRoute('game');
        window.scrollTo(0, 0);
        return;
      }
      setRoute(parsed.route);
      setSelectedGameId(null);
      if (parsed.route !== 'landing') {
        window.scrollTo(0, 0);
      }
    };

    // SW update listener
    const handleSwUpdate = () => {
      setSwUpdateAvailable(true);
    };

    // PWA install prompt listener
    const handleBeforeInstallPrompt = (e: any) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };

    let handleSwMsg: ((e: MessageEvent) => void) | null = null;
    if (typeof window !== 'undefined') {
      window.addEventListener('hashchange', handleHashChange);
      window.addEventListener('popstate', handleHashChange);
      window.addEventListener('lq-sw-update-available', handleSwUpdate);
      window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      handleHashChange();

      // Deep link (?dealId=...) support with clean URL
      try {
        const searchParams = new URLSearchParams(window.location.search);
        const urlDealId = searchParams.get('dealId');
        if (urlDealId) {
          const cleanUrl = window.location.pathname + window.location.hash;
          window.history.replaceState({}, '', cleanUrl);

          if (!dealsStore.getDealById(urlDealId)) {
            const titleParam = searchParams.get('title') || 'Free Game';
            const dealUrlParam = searchParams.get('url') || '';
            const platformParam = searchParams.get('platform') || 'Steam';
            const isTaskParam = searchParams.get('isTask') === '1';
            const imageParam = searchParams.get('image') || undefined;

            const notifDeal: Deal = {
              id: urlDealId,
              title: titleParam,
              platform: platformParam,
              type: 'full_game',
              claimMethod: isTaskParam ? 'tasks' : 'one_click',
              url: dealUrlParam || 'https://store.steampowered.com',
              giveawayUrl: dealUrlParam || undefined,
              author: 'Freebie Radar',
              image: imageParam,
              resolvedImage: imageParam,
              resolvedPoster: imageParam,
              isFromNotification: true,
            };
            dealsStore.upsertDeal(notifDeal);
          }

          setSelectedGameId(urlDealId);
          setRoute('game');
          // Always trigger a background sync on notification open so returning to feed has fresh deals
          triggerSync(true);
        }
      } catch {}

      // Service worker message listener for notifications
      if ('serviceWorker' in navigator) {
        handleSwMsg = (e: MessageEvent) => {
          if (e.data && e.data.type === 'CLAIMR_PUSH_RECEIVED' && e.data.data) {
            const dealId = e.data.data?.dealId || e.data.data?.postId;
            if (dealId && e.data.data?.gameTitle && !dealsStore.getDealById(dealId)) {
              const notifDeal: Deal = {
                id: String(dealId),
                title: e.data.data.gameTitle,
                platform: e.data.data.platform || 'Steam',
                type: 'full_game',
                claimMethod: e.data.data.isTask ? 'tasks' : 'one_click',
                url: e.data.data.url || 'https://store.steampowered.com',
                giveawayUrl: e.data.data.url,
                author: 'Freebie Radar',
                image: e.data.data.image,
                resolvedImage: e.data.data.image,
                resolvedPoster: e.data.data.image,
                isFromNotification: true,
              };
              dealsStore.upsertDeal(notifDeal);
              triggerSync(false);
            }
          }
          if (e.data && e.data.type === 'CLAIMR_NOTIFICATION_CLICK') {
            const dealId = e.data.data?.dealId || e.data.data?.postId;
            if (dealId) {
              if (e.data.data?.gameTitle && !dealsStore.getDealById(dealId)) {
                const notifDeal: Deal = {
                  id: String(dealId),
                  title: e.data.data.gameTitle,
                  platform: e.data.data.platform || 'Steam',
                  type: 'full_game',
                  claimMethod: e.data.data.isTask ? 'tasks' : 'one_click',
                  url: e.data.data.url || 'https://store.steampowered.com',
                  giveawayUrl: e.data.data.url,
                  author: 'Freebie Radar',
                  image: e.data.data.image,
                  resolvedImage: e.data.data.image,
                  resolvedPoster: e.data.data.image,
                  isFromNotification: true,
                };
                dealsStore.upsertDeal(notifDeal);
              }
              setSelectedGameId(dealId);
              setRoute('game');
              // Always trigger a sync so the feed is completely up to date when user comes out of the post
              triggerSync(true);
            }
          }
        };
        navigator.serviceWorker.addEventListener('message', handleSwMsg);
      }
    }

    return () => {
      mounted = false;
      unsubscribe();
      if (typeof window !== 'undefined') {
        window.removeEventListener('hashchange', handleHashChange);
        window.removeEventListener('popstate', handleHashChange);
        window.removeEventListener('lq-sw-update-available', handleSwUpdate);
        window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      if (handleSwMsg && 'serviceWorker' in navigator) { navigator.serviceWorker.removeEventListener('message', handleSwMsg); }
      }
    };
  }, []);

  // Keyboard shortcut listener (Keys 1-5 switch pages, 'R' syncs deals)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target && /INPUT|TEXTAREA|SELECT/.test(target.tagName)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      // 1-5 navigation
      const pages: Array<'home' | 'feed' | 'vault' | 'alerts' | 'settings'> = [
        'home',
        'feed',
        'vault',
        'alerts',
        'settings',
      ];
      const pageIndex = '12345'.indexOf(e.key);
      if (pageIndex >= 0) {
        navigateTo(pages[pageIndex]);
        return;
      }

      // 'R' or 'r' syncs deals
      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        triggerSync();
        return;
      }

      // Fullscreen trailer Escape
      if (fullscreenTrailerUrl && e.key === 'Escape') {
        setFullscreenTrailerUrl(null);
      }

      // Lightbox navigation
      if (lightboxImageIndex !== null) {
        if (e.key === 'Escape') {
          setLightboxImageIndex(null);
          setLightboxZoom(1);
        } else if (e.key === 'ArrowRight' && gameScreenshots.length > 0) {
          setLightboxImageIndex((prev) => (prev !== null ? (prev + 1) % gameScreenshots.length : 0));
          setLightboxZoom(1);
        } else if (e.key === 'ArrowLeft' && gameScreenshots.length > 0) {
          setLightboxImageIndex((prev) => (prev !== null ? (prev - 1 + gameScreenshots.length) % gameScreenshots.length : 0));
          setLightboxZoom(1);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [lightboxImageIndex, gameScreenshots, fullscreenTrailerUrl]);

  // "Did you claim it?" trigger on visibilitychange / focus
  useEffect(() => {
    const checkClaimPrompt = () => {
      if (pendingClaimDealId && !dealsStore.isClaimed(pendingClaimDealId)) {
        // Show sheet if user is on the game's page or return from new tab
      }
    };

    window.addEventListener('visibilitychange', checkClaimPrompt);
    window.addEventListener('focus', checkClaimPrompt);
    return () => {
      window.removeEventListener('visibilitychange', checkClaimPrompt);
      window.removeEventListener('focus', checkClaimPrompt);
    };
  }, [pendingClaimDealId]);

  const navigateTo = (newRoute: string, id?: string) => {
    if (newRoute === 'game' && route !== 'game') {
      setGameOriginRoute(
        route === 'home' || route === 'vault' || route === 'prime' ? route : 'feed'
      );
    }
    const allKnownDeals = [...deals, ...primeGames, ...claimedDeals];
    let resolvedSlug = id;
    if (newRoute === 'game' && id) {
      const matched =
        allKnownDeals.find((d) => matchesDealSlugOrId(d, id, allKnownDeals)) ||
        upcomingGames.find((u) => u.deal && matchesDealSlugOrId(u.deal, id, allKnownDeals))?.deal;
      if (matched) {
        resolvedSlug = getDealSlug(matched, allKnownDeals);
        setSelectedGameId(matched.id);
      } else {
        setSelectedGameId(id);
      }
      setRoute('game');
    } else {
      setSelectedGameId(null);
      setRoute(newRoute as any);
    }
    const targetPath = newRoute === 'landing'
      ? '/'
      : (resolvedSlug ? `/${newRoute}/${resolvedSlug}` : `/${newRoute}`);
    if (typeof window !== 'undefined') {
      try {
        if (window.location.pathname !== targetPath || window.location.hash) {
          window.history.pushState({}, '', targetPath);
        }
      } catch (_) {}
      window.scrollTo(0, 0);
    }
  };

  const triggerSync = async (force = false) => {
    if (syncing) return;
    setSyncing(true);
    try {
      await Promise.all([
        dealsStore.sync(force),
        fetchUpcomingFreeGames(force)
          .then((games) => setUpcomingGames(games))
          .catch(() => {}),
      ]);
      setLastSyncedAt(Date.now());
    } finally {
      setSyncing(false);
    }
  };

  const prevRouteRef = useRef(route);
  useEffect(() => {
    // Trigger background sync when entering the live app from landing
    if (route !== 'landing' && prevRouteRef.current === 'landing') {
      triggerSync(false);
    }
    // When returning from a game post back to feed or home, ensure sync is refreshed
    if ((route === 'feed' || route === 'home') && prevRouteRef.current === 'game') {
      triggerSync(false);
    }
    prevRouteRef.current = route;
  }, [route]);

  // Keep <link rel="canonical"> and document.title in sync per route so /home, /feed, etc. index individually
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const base = 'https://claimr-app.vercel.app';
    let canonical = `${base}/`;
    let title = 'Claimr — Free Games Found | Steam, Epic & GOG Giveaway Radar';
    if (route === 'home') {
      canonical = `${base}/home`;
      title = 'Home — Best Free Game Right Now | Claimr';
    } else if (route === 'feed') {
      canonical = `${base}/feed`;
      title = 'Live Free Games Feed — Steam, Epic & GOG | Claimr';
    } else if (route === 'vault') {
      canonical = `${base}/vault`;
      title = 'Your Vault — Claimed Games & Savings | Claimr';
    } else if (route === 'alerts') {
      canonical = `${base}/alerts`;
      title = 'Giveaway Alerts & Notifications | Claimr';
    } else if (route === 'settings') {
      canonical = `${base}/settings`;
      title = 'Settings | Claimr';
    } else if (route === 'prime') {
      canonical = `${base}/prime`;
      title = 'Prime Gaming Free Games | Claimr';
    } else if (route === 'game' && selectedGameId) {
      const allKnown = [...deals, ...primeGames, ...claimedDeals];
      const matched = allKnown.find((d) => matchesDealSlugOrId(d, selectedGameId, allKnown));
      const cleanSlug = matched ? getDealSlug(matched, allKnown) : selectedGameId;
      canonical = `${base}/game/${encodeURIComponent(cleanSlug)}`;
      title = matched?.title
        ? `${cleanDisplayTitle(matched.title, Boolean(matched.hasAdminOverride || matched.isCustomAdmin))} — Free Game | Claimr`
        : 'Free Game Deal | Claimr';
    }
    document.title = title;
    let link = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'canonical';
      document.head.appendChild(link);
    }
    link.href = canonical;
  }, [route, selectedGameId, deals]);

  // Trigger initial sync only when starting directly inside the app (skip for landing-page visitors)
  useEffect(() => {
    if (route !== 'landing') {
      triggerSync(false);
    }
  }, []);

  // Whenever the tab or window regains visibility inside the app, refresh if cooldown elapsed
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleVis = () => {
      if (document.visibilityState === 'visible' && route !== 'landing') {
        triggerSync(false);
      }
    };
    window.addEventListener('visibilitychange', handleVis);
    return () => window.removeEventListener('visibilitychange', handleVis);
  }, [route]);

  // Selectors from central dealsStore
  

  const itchDisabledOnHome = (settings as any)['itch.io'] === false;

  const activeDeals = useMemo(
    () => dealsStore.getActiveDeals().filter((d) => !dealsStore.isDealExpiredForView(d) && !d.isExpired && d.expiryStatus !== 'EXPIRED'),
    [deals]
  );
  const homeActiveDeals = useMemo(
    () => (itchDisabledOnHome ? activeDeals.filter((d) => !isItchDeal(d)) : activeDeals),
    [activeDeals, itchDisabledOnHome]
  );
  const heroDeal = useMemo(() => {
    const h = dealsStore.getHero();
    if (!h) return null;
    if (itchDisabledOnHome && isItchDeal(h)) {
      return homeActiveDeals.find((d) => !d.isBundleNotice && d.id !== 'prime-gaming-notice' && (!d.is18Plus || dealsStore.is18PlusRevealed(d.id) || alwaysShow18Plus)) || null;
    }
    return h;
  }, [deals, itchDisabledOnHome, homeActiveDeals, alwaysShow18Plus]);
  const topRatedDeals = useMemo(() => {
    const list = dealsStore.getTopRated();
    return (itchDisabledOnHome ? list.filter((d) => !isItchDeal(d)) : list).slice(0, 8);
  }, [deals, itchDisabledOnHome]);
  const endingSoonDeals = useMemo(() => {
    const list = dealsStore.getEndingSoon(heroDeal?.id);
    return (itchDisabledOnHome ? list.filter((d) => !isItchDeal(d)) : list).slice(0, 8);
  }, [deals, heroDeal, itchDisabledOnHome]);

  // Magazine-style Home selectors: Hero & Picks
  const qualifyingDeals = useMemo(() => {
    return homeActiveDeals.filter((d) => {
      if (d.isBundleNotice || d.id === 'prime-gaming-notice') return false;
      if (d.is18Plus && !dealsStore.is18PlusRevealed(d.id) && !alwaysShow18Plus) return false;
      return true;
    });
  }, [homeActiveDeals, alwaysShow18Plus]);

  const currentHero = useMemo(() => {
    return heroDeal || qualifyingDeals[0] || null;
  }, [heroDeal, qualifyingDeals]);

  const pickDeals = useMemo(() => {
    if (!currentHero) return [];
    return qualifyingDeals.filter((d) => d.id !== currentHero.id).slice(0, 2);
  }, [qualifyingDeals, currentHero]);

  // Next upcoming free games state (can be 1, 2, 3 or more)
  const [upcomingGames, setUpcomingGames] = useState<UpcomingGameInfo[]>([]);

  useEffect(() => {
    let active = true;
    fetchUpcomingFreeGames().then((games) => {
      if (active) {
        setUpcomingGames(games);
      }
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, [activeDeals]);

  // Hero screenshots & crossfade state
  const [heroScreenshots, setHeroScreenshots] = useState<string[]>([]);
  const [heroImgIndex, setHeroImgIndex] = useState(0);
  const [isHeroCoverHovered, setIsHeroCoverHovered] = useState(false);

  useEffect(() => {
    if (!currentHero) {
      setHeroScreenshots([]);
      setHeroImgIndex(0);
      return;
    }

    let active = true;
    setHeroImgIndex(0);

    const initialShots: string[] = [];
    if (Array.isArray(currentHero.screenshots)) {
      for (const s of currentHero.screenshots) {
        const url = typeof s === 'string' ? s : (s?.path_full || s?.path_thumbnail);
        if (url && !initialShots.includes(url)) initialShots.push(url);
      }
    }
    if (initialShots.length > 0) {
      setHeroScreenshots(initialShots);
    }

    dealsStore.getScreenshotsForDeal(currentHero).then((shots) => {
      if (!active || !Array.isArray(shots) || shots.length === 0) return;
      const urls: string[] = [];
      for (const s of shots) {
        const url = typeof s === 'string' ? s : (s?.path_full || s?.path_thumbnail);
        if (url && !urls.includes(url)) urls.push(url);
      }
      if (urls.length > 0) {
        setHeroScreenshots(urls);
      }
    }).catch(() => {});

    return () => {
      active = false;
    };
  }, [currentHero?.id]);

  const heroImages = useMemo(() => {
    if (!currentHero) return [];
    const base = currentHero.resolvedImage || currentHero.bannerImage || currentHero.image;
    const list: string[] = [];
    if (base) list.push(base);
    for (const s of heroScreenshots) {
      if (s && !list.includes(s)) {
        list.push(s);
      }
    }
    return list;
  }, [currentHero, heroScreenshots]);

  // Preload all hero images so crossfade never waits or shows partial images
  useEffect(() => {
    if (typeof window === 'undefined' || heroImages.length === 0) return;
    heroImages.forEach((src) => {
      if (src) {
        const img = new Image();
        img.src = src;
      }
    });
  }, [heroImages]);

  // Crossfade timer: rotate through screenshots with next-image preloaded, pause on hover
  useEffect(() => {
    if (heroImages.length <= 1 || isHeroCoverHovered) return;
    const timer = setInterval(() => {
      const nextIdx = (heroImgIndex + 1) % heroImages.length;
      const nextSrc = heroImages[nextIdx];
      if (nextSrc) {
        const pre = new Image();
        pre.onload = () => {
          setHeroImgIndex(nextIdx);
        };
        pre.onerror = () => {
          setHeroImgIndex(nextIdx);
        };
        pre.src = nextSrc;
      } else {
        setHeroImgIndex(nextIdx);
      }
    }, 4200);
    return () => clearInterval(timer);
  }, [heroImages, heroImgIndex, isHeroCoverHovered]);

  const heroDescription = useMemo(() => {
    return getHeroShortDescription(currentHero);
  }, [currentHero]);

  // Selected game for detail view (matches both legacy IDs and clean SEO slugs!)
  const activeSelectedGame = useMemo(() => {
    if (!selectedGameId) return null;
    const allKnown = [...activeDeals, ...primeGames, ...claimedDeals];
    const matchedUpcoming = upcomingGames.find((u) => u.deal && matchesDealSlugOrId(u.deal, selectedGameId, allKnown));
    if (matchedUpcoming?.deal) {
      return matchedUpcoming.deal;
    }
    return (
      activeDeals.find((d) => matchesDealSlugOrId(d, selectedGameId, allKnown)) ||
      primeGames.find((d) => matchesDealSlugOrId(d, selectedGameId, allKnown)) ||
      claimedDeals.find((d) => matchesDealSlugOrId(d, selectedGameId, allKnown)) ||
      null
    );
  }, [selectedGameId, activeDeals, primeGames, claimedDeals, upcomingGames]);

  // Listen to live key drop updates for the currently selected game
  useEffect(() => {
    if (!activeSelectedGame) return;
    const unsub = keyDropEnrichmentService.subscribe(() => {
      const enriched = keyDropEnrichmentService.enrichSynchronously(activeSelectedGame);
      if (enriched.remainingKeys || enriched.requiredArp || enriched.requiredTier) {
        setLiveKeyInfo({
          remainingKeys: enriched.remainingKeys,
          requiredArp: enriched.requiredArp,
          requiredTier: enriched.requiredTier,
          timestamp: Date.now(),
        });
      }
    });
    return unsub;
  }, [activeSelectedGame?.id]);

  // Load screenshots and Steam metadata when game detail opens
  useEffect(() => {
    if (!activeSelectedGame) {
      setGameScreenshots([]);
      setGameTrailer(null);
      setEnrichedGameData(null);
      setDesktopPlaytime(null);
      setFullscreenTrailerUrl(null);
      setLiveKeyInfo(null);
      return;
    }

    let active = true;

    // Fast synchronous preview from cache / deal fields
    const syncInfo = keyDropEnrichmentService.enrichSynchronously(activeSelectedGame);
    if (syncInfo.remainingKeys || syncInfo.requiredArp || syncInfo.requiredTier) {
      setLiveKeyInfo({
        remainingKeys: syncInfo.remainingKeys,
        requiredArp: syncInfo.requiredArp,
        requiredTier: syncInfo.requiredTier,
        timestamp: Date.now(),
      });
    }

    // Live background key enrichment
    keyDropEnrichmentService.enrichDealLive(activeSelectedGame).then((info) => {
      if (active && info) {
        setLiveKeyInfo(info);
      }
    }).catch(() => {});

    // 1. Fetch real screenshots (Steam / Epic) — seed immediately if backend already sent real screenshots
    if (Array.isArray(activeSelectedGame.screenshots) && activeSelectedGame.screenshots.length > 1) {
      setGameScreenshots(activeSelectedGame.screenshots);
    }
    dealsStore.getScreenshotsForDeal(activeSelectedGame).then((shots) => {
      if (active && Array.isArray(shots) && shots.length > 0) {
        setGameScreenshots((prev) => (prev.length > 1 && shots.length <= 1 ? prev : shots));
      } else if (active) {
        setGameScreenshots((prev) => (prev.length > 1 ? prev : []));
      }
    });

    // 2. Fetch trailer
    dealsStore.getTrailerForDeal(activeSelectedGame).then((tr) => {
      if (active && tr && tr.url) {
        setGameTrailer(tr);
      } else if (active) {
        setGameTrailer(null);
      }
    });

    // 3. Comprehensive cross-store enrichment (Steam, Epic, GOG, itch.io)
    async function enrichGameDetails() {
      if (!activeSelectedGame) return;

      const urls = [
        activeSelectedGame.storeUrl,
        activeSelectedGame.steamUrl,
        activeSelectedGame.giveawayUrl,
        activeSelectedGame.url,
      ].filter(Boolean).join(' ');

      // A. Discover or extract Steam App ID
      let sAppId =
        (activeSelectedGame.steamAppId && /^\d+$/.test(activeSelectedGame.steamAppId)
          ? activeSelectedGame.steamAppId
          : null) || extractSteamAppId(urls);

      let targetUrl = sAppId ? `https://store.steampowered.com/app/${sAppId}/` : undefined;

      if (!targetUrl && activeSelectedGame.title) {
        const foundId = await searchSteamAppId(activeSelectedGame.title);
        if (foundId) {
          sAppId = foundId;
          targetUrl = `https://store.steampowered.com/app/${foundId}/`;
        }
      }

      // B. Fetch Steam reviews, rating, trailer, metacritic, genres, developer
      if (targetUrl) {
        try {
          const steamData = await enrichSteamDeal(targetUrl, activeSelectedGame.title);
          if (active && steamData) {
            setEnrichedGameData((prev) => ({
              ...(prev || {}),
              ...steamData,
              aboutGame: steamData.description || prev?.aboutGame,
              description: steamData.description || prev?.description,
            }));

            if (steamData.trailerUrl) {
              setGameTrailer({
                url: steamData.trailerUrl,
                thumbnail: steamData.trailerThumbnail,
              });
            }

            const finalAppId = steamData.steamAppId || sAppId;
            if (finalAppId && /^\d+$/.test(finalAppId)) {
              dealsStore
                .getSteamScreenshots(finalAppId)
                .then((steamShots) => {
                  if (active && Array.isArray(steamShots) && steamShots.length > 0) {
                    setGameScreenshots((prev) => (prev.length > 1 ? prev : steamShots));
                  }
                })
                .catch(() => {});
            }
            const reviewCount = steamData.steamReviewCount ?? activeSelectedGame.steamReviewCount ?? 0;
            if (finalAppId && reviewCount >= 25) {
              try {
                const pt = await fetchSteamSpyPlaytime(finalAppId);
                if (active && pt) {
                  setDesktopPlaytime(pt);
                }
              } catch {}
            }
          }
        } catch {}
      }

      // C. If Epic Games Store, enrich from Epic Product Content
      const isEpic =
        (activeSelectedGame.platform || '').toLowerCase().includes('epic') ||
        (activeSelectedGame.url || '').toLowerCase().includes('epicgames.com') ||
        (activeSelectedGame.storeUrl || '').toLowerCase().includes('epicgames.com');

      if (isEpic) {
        const epicSlug = extractEpicSlug(urls);
        if (epicSlug) {
          try {
            const content = await fetchEpicProductContent(epicSlug);
            if (active && content) {
              if (content.screenshots && content.screenshots.length > 0) {
                setGameScreenshots((prev) => (prev.length > 1 ? prev : content.screenshots));
              }
              setEnrichedGameData((prev) => ({
                ...(prev || {}),
                developer: prev?.developer || content.developer,
                publisher: prev?.publisher || content.publisher,
                description: prev?.description || content.description,
              }));
            }
          } catch {}
        }
      }

      // D. Official store release date (exact date from store API)
      try {
        const exactDate = await fetchExactStoreReleaseDate(activeSelectedGame);
        if (active && exactDate) {
          setEnrichedGameData((prev) => ({
            ...(prev || {}),
            releaseDate: exactDate,
          }));
        }
      } catch {}
    }

    enrichGameDetails();

    return () => {
      active = false;
    };
  }, [activeSelectedGame?.id]);

  // Merged game detail with on-demand enriched data
  const game = useMemo(() => {
    if (!activeSelectedGame) return null;
    const baseWithKeys = keyDropEnrichmentService.enrichSynchronously(activeSelectedGame);
    return {
      ...baseWithKeys,
      ...(enrichedGameData || {}),
      ...(typeof liveKeyInfo?.remainingKeys === 'number' ? { remainingKeys: liveKeyInfo.remainingKeys } : {}),
      ...(typeof liveKeyInfo?.requiredArp === 'number' ? { requiredArp: liveKeyInfo.requiredArp } : {}),
      ...(liveKeyInfo?.requiredTier ? { requiredTier: liveKeyInfo.requiredTier } : {}),
    };
  }, [activeSelectedGame, enrichedGameData, liveKeyInfo]);

  // Sync document.title
  useEffect(() => {
    if (typeof document !== 'undefined') {
      if (route === 'game' && game) {
        document.title = `${cleanDisplayTitle(game.title, Boolean(game.hasAdminOverride || game.isCustomAdmin))} - Claimr`;
      } else {
        document.title = 'Claimr - Free Game Radar & Alerts';
      }
    }
  }, [route, game?.title]);



  // Filtered Feed Deals
  const filteredFeedDeals = useMemo(() => {
    return activeDeals
      .filter((d) => {
        // Search
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase().trim();
          const matchTitle = (d.title || '').toLowerCase().includes(q);
          const matchStore = (d.platform || '').toLowerCase().includes(q);
          if (!matchTitle && !matchStore) return false;
        }
        // Type filter
        if (filterTypes.length > 0) {
          const matchesAny = filterTypes.some((tk) => matchDealType(d, tk));
          if (!matchesAny) return false;
        }
        // Claim Method filter
        if (filterMethods.length > 0) {
          const isTasks = !!d.isEntryRequired || d.claimMethod === 'tasks';
          const matchOneClick = filterMethods.includes('One-click') && !isTasks;
          const matchTasks = filterMethods.includes('Tasks required') && isTasks;
          if (!matchOneClick && !matchTasks) return false;
        }
        // Store filter
        if (filterStores.length > 0) {
          const matches = filterStores.some((s) => matchesWebStoreFilter(d, s));
          if (!matches) return false;
        }

        // Prime Gaming visibility check
        const isPrime = d.id === 'prime-gaming-notice' || d.isBundleNotice || (d.platform || '').toLowerCase().includes('prime');
        if (isPrime && (primeHidden || (settings as any)['Prime Gaming'] === false)) {
          return false;
        }

        // Store enabled setting check
        const plat = (d.platform || '').toLowerCase();
        for (const store of ALL_SETTINGS_STORES) {
          if ((settings as any)[store] === false) {
            const sKey = store.toLowerCase();
            if (plat.includes(sKey) || (sKey === 'epic games' && plat.includes('epic'))) {
              return false;
            }
          }
        }

        return true;
      })
      .sort((a, b) => {
        if (sortOption === 'end') {
          const now = Date.now();
          const aEnd = a.endDate ? parseDateToMs(a.endDate) : 9e15;
          const bEnd = b.endDate ? parseDateToMs(b.endDate) : 9e15;
          const aRem = !isNaN(aEnd) && aEnd > now ? aEnd - now : Infinity;
          const bRem = !isNaN(bEnd) && bEnd > now ? bEnd - now : Infinity;
          if (aRem !== bRem) return aRem - bRem;
          const aPub = a.publishedAt ?? a.createdAt ?? a.firstSeenAt ?? 0;
          const bPub = b.publishedAt ?? b.createdAt ?? b.firstSeenAt ?? 0;
          if (bPub !== aPub) return bPub - aPub;
          return (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' });
        }
        if (sortOption === 'new') {
          const aPub = a.publishedAt ?? a.createdAt ?? a.firstSeenAt ?? 0;
          const bPub = b.publishedAt ?? b.createdAt ?? b.firstSeenAt ?? 0;
          if (bPub !== aPub) {
            return bPub - aPub;
          }
          return (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' });
        }
        if (sortOption === 'val') {
          const aVal = typeof a.worth === 'number' ? a.worth : parseFloat(String(a.worth || 0).replace(/[^0-9.]/g, '')) || 0;
          const bVal = typeof b.worth === 'number' ? b.worth : parseFloat(String(b.worth || 0).replace(/[^0-9.]/g, '')) || 0;
          if (bVal !== aVal) return bVal - aVal;
          const aPub = a.publishedAt ?? a.createdAt ?? a.firstSeenAt ?? 0;
          const bPub = b.publishedAt ?? b.createdAt ?? b.firstSeenAt ?? 0;
          if (bPub !== aPub) return bPub - aPub;
          return (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' });
        }
        return (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' });
      });
  }, [activeDeals, searchQuery, filterTypes, filterMethods, filterStores, sortOption, settings]);

  // Available store filters list (Steam first, Epic second, GOG third, then descending order of games count)
  const availableStores = useMemo(() => {
    const set = new Set<string>();
    activeDeals.forEach((d) => {
      const p = (d.platform || 'Other').trim();
      if (p.toLowerCase().includes('steam')) set.add('Steam');
      else if (p.toLowerCase().includes('epic')) set.add('Epic Games');
      else if (p.toLowerCase().includes('gog')) set.add('GOG');
      else if (/\bitch(?:\.io)?\b/i.test(p)) set.add('itch.io');
      else if (p.toLowerCase().includes('playstation') || p.toLowerCase().includes('ps')) set.add('PlayStation');
      else if (p.toLowerCase().includes('xbox')) set.add('Xbox');
      else if (p.toLowerCase().includes('prime') || p.toLowerCase().includes('amazon')) set.add('Prime Gaming');
      else set.add(p.split(' ')[0] || 'Other');
    });

    const priorityOrder = ['Steam', 'Epic Games', 'GOG'];

    const getStoreDealCount = (storeName: string): number => {
      return activeDeals.filter((d) => matchesWebStoreFilter(d, storeName)).length;
    };

    return Array.from(set).sort((a, b) => {
      const aIdx = priorityOrder.indexOf(a);
      const bIdx = priorityOrder.indexOf(b);

      // 1. Steam first (#1), Epic Games second (#2), GOG third (#3)
      if (aIdx !== -1 && bIdx !== -1) return aIdx - bIdx;
      if (aIdx !== -1) return -1;
      if (bIdx !== -1) return 1;

      // 2. All remaining stores in descending order of active games count
      const aCount = getStoreDealCount(a);
      const bCount = getStoreDealCount(b);
      if (bCount !== aCount) return bCount - aCount;

      // 3. Alphabetical tie-breaker
      return a.localeCompare(b);
    });
  }, [activeDeals]);

  const MAIN_STORES = ['Steam', 'Epic Games', 'GOG', 'Prime Gaming', 'itch.io', 'Xbox', 'PlayStation'];

  const filteredStoresList = useMemo(() => {
    const q = storeSearch.trim().toLowerCase();
    if (q) {
      return availableStores.filter((s) => s.toLowerCase().includes(q));
    }
    if (!showAllStores) {
      return availableStores.filter(
        (s, idx) =>
          idx < 6 ||
          MAIN_STORES.some((m) => s.toLowerCase().includes(m.toLowerCase())) ||
          filterStores.includes(s)
      );
    }
    return availableStores;
  }, [availableStores, storeSearch, showAllStores, filterStores]);

  // Helpers
  const isClaimed = (id: string) => dealsStore.isClaimed(id);

  const isHot = (deal: Deal | null | undefined): boolean => {
    if (!deal || !deal.endDate) return false;
    const end = parseDateToMs(deal.endDate);
    const leftMs = end - Date.now();
    return leftMs > 0 && leftMs < 12 * 3600 * 1000; // Under 12 hours
  };

  const getRemainingPercent = (deal: Deal | null | undefined): number => {
    if (!deal || !deal.endDate) return 45;
    const end = parseDateToMs(deal.endDate);
    const now = Date.now();
    const remainingMs = end - now;
    if (remainingMs <= 0) return 0;
    const maxWindow = 7 * 24 * 3600 * 1000;
    const pct = Math.min(100, Math.max(8, (remainingMs / maxWindow) * 100));
    return Math.round(pct);
  };

  const getCleanPrice = (deal: Deal): { original: string; free: boolean } => {
    const rawWorth = deal.worth || deal.originalPrice;
    const trimmed = String(rawWorth || '').trim();
    if (
      trimmed &&
      !/^(free|n\/a|none|0|\$0|\$0\.00|\$free)$/i.test(trimmed)
    ) {
      const pStr = trimmed.startsWith('$') || /^[€£₹¥]/.test(trimmed) ? trimmed : `$${trimmed}`;
      return { original: pStr, free: true };
    }
    return { original: '', free: true };
  };

  const getScoreColor = (score: number) => {
    if (score >= 75) return '#34C759';
    if (score >= 50) return '#FFCC00';
    return '#FF3B30';
  };

  const getStoreDisplayName = (platform?: string) => {
    if (!platform) return 'Game';
    const p = platform.toLowerCase();
    if (p.includes('epic') && p.includes('mobile')) return 'Epic Mobile';
    if (p.includes('steam')) return 'Steam';
    if (p.includes('epic')) return 'Epic';
    if (p.includes('gog')) return 'GOG';
    if (/\bitch(?:\.io)?\b/i.test(p)) return 'itch.io';
    if (p.includes('playstation') || p.includes('ps4') || p.includes('ps5')) return 'PlayStation';
    if (p.includes('xbox')) return 'Xbox';
    if (p.includes('prime')) return 'Prime';
    return platform.split('/')[0].trim();
  };

  const totalVaultValueSaved = useMemo(() => {
    return calculateVaultValue(claimedDeals);
  }, [claimedDeals]);

  const totalActiveValue = useMemo(() => {
    return activeDeals.reduce((sum, d) => {
      const val = typeof d.worth === 'number' ? d.worth : parseFloat(String(d.worth || 0).replace(/[^0-9.]/g, '')) || 0;
      return sum + val;
    }, 0);
  }, [activeDeals]);

  const getTimeAgo = (dateVal?: string | number) => {
    if (!dateVal) return 'Just now';
    const ms = typeof dateVal === 'number' ? dateVal : parseDateToMs(dateVal);
    if (!ms || isNaN(ms)) return 'Just now';
    const diff = Math.max(0, Date.now() - ms);
    if (diff < 60000) return 'Just now';
    const mins = Math.floor(diff / 60000);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    return `${days}d ago`;
  };

  const filteredAlertsDeals = useMemo(() => {
    if (alertsFilter === 'all' || alertsFilter === 'live') {
      return activeDeals;
    }
    return activeDeals.filter((d) =>
      (d.platform || d.source || '').toLowerCase().includes(alertsFilter.toLowerCase())
    );
  }, [activeDeals, alertsFilter]);

  // Card Renderer matching pure hallmark design
  const renderCard = (d: Deal, extraMeta?: string) => {
    const priceInfo = getCleanPrice(d);
    const claimedNow = isClaimed(d.id);
    const hotNow = isHot(d);
    const storeName = getStoreDisplayName(d.platform || d.source);
    const typeInfo = formatTypeBadge(d.type);
    const artworkUrl = d.resolvedImage || d.bannerImage || d.image;
    const is18Gated = (!!d.is18Plus || !!d.isNsfw) && !dealsStore.is18PlusRevealed(d.id) && !alwaysShow18Plus;
    const hasImage = !is18Gated && !!artworkUrl && !failedImages[d.id];

    const isPrimeNoticeCard = d.id === 'prime-gaming-notice' || Boolean(d.isBundleNotice);
    const isPrimeCard = isPrimeNoticeCard || isPrimeDeal(d);
    const ctaLabel = getClaimCtaLabel(d);
    const hostInfo = getGiveawayHostName(d);
    const rawStoreUrl = d.giveawayUrl || d.url || d.storeUrl || '';
    const directStoreUrl = rawStoreUrl && !rawStoreUrl.startsWith('http') ? `https://${rawStoreUrl}` : rawStoreUrl;

    return (
      <div
        key={d.id}
        className="card spotlight-card"
        role="button"
        tabIndex={0}
        onMouseMove={handleSpotlightMouseMove}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('.quick-claim-pill')) {
            return;
          }
          triggerSpark(e);
          if (isPrimeNoticeCard) {
            navigateTo('prime');
          } else {
            navigateTo('game', d.id);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            if ((e.target as HTMLElement).closest('.quick-claim-pill')) return;
            if (isPrimeNoticeCard) {
              navigateTo('prime');
            } else {
              navigateTo('game', d.id);
            }
          }
        }}
      >
        <div className="art">
          {directStoreUrl && !isPrimeNoticeCard && !is18Gated && !claimedNow && (
            <a
              href={directStoreUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="quick-claim-pill"
              title={ctaLabel}
              aria-label={ctaLabel}
              onClick={(e) => {
                e.stopPropagation();
                triggerSpark(e, '#FFD700', 'loot');
                setPendingClaimDealId(d.id);
              }}
            >
              <StoreLogo store={storeName} size={15} />
            </a>
          )}
          {is18Gated ? (
            <div
              className="art-fallback"
              style={{
                backgroundColor: '#121214',
                border: '1px dashed rgba(255, 59, 48, 0.3)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
              }}
            >
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  color: '#FF3B30',
                  padding: '3px 8px',
                  borderRadius: '4px',
                  backgroundColor: 'rgba(255, 59, 48, 0.15)',
                  letterSpacing: '0.06em',
                }}
              >
                18+
              </span>
              <span className="art-fallback-title" style={{ color: 'var(--tx)', fontSize: '13px', fontWeight: 600 }}>
                18+ game
              </span>
              <span style={{ color: 'var(--mu)', fontSize: '11px' }}>Click to view</span>
            </div>
          ) : hasImage ? (
            <img
              src={artworkUrl}
              alt={d.title}
              loading="lazy"
              decoding="async"
              onError={() => {
                setFailedImages((prev) => ({ ...prev, [d.id]: true }));
              }}
            />
          ) : (
            <div className="art-fallback">
              <StoreLogo store={storeName} size={28} />
              <span className="art-fallback-title">{cleanDisplayTitle(d.title, Boolean(d.hasAdminOverride || d.isCustomAdmin))}</span>
            </div>
          )}
        </div>
        <div style={{ paddingTop: '12px' }}>
          <div className="row" style={{ alignItems: 'center', gap: '6px' }}>
            {!isPrimeNoticeCard && (
              <>
                <span className="m">{hostInfo.isTaskHost ? 'TASKS' : typeInfo.label}</span>
                <span className="tag-sep">&middot;</span>
              </>
            )}
            <StoreLogo store={storeName} size={13} />
            <span className="m">
              {isPrimeNoticeCard
                ? 'Prime Gaming'
                : (hostInfo.isTaskHost && hostInfo.host && hostInfo.host.toLowerCase() !== storeName.toLowerCase()
                  ? `${storeName} · ${hostInfo.host}`
                  : storeName)}
            </span>
          </div>
          <div className="t s">{is18Gated ? '18+ game' : cleanDisplayTitle(d.title, Boolean(d.hasAdminOverride || d.isCustomAdmin))}</div>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span>
              {claimedNow ? (
                <span className="claimed" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <span>Claimed</span>
                  <button
                    type="button"
                    title="Remove from Vault"
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: '0 2px',
                      color: 'var(--mu)',
                      fontSize: '11px',
                      textDecoration: 'underline',
                      cursor: 'pointer',
                      transition: 'color 0.15s ease',
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.color = '#EF4444')}
                    onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--mu)')}
                    onClick={async (e) => {
                      e.stopPropagation();
                      await dealsStore.unclaimDeal(d.id, d.title);
                    }}
                  >
                    Undo
                  </button>
                </span>
              ) : isPrimeNoticeCard ? (
                <span className="m" style={{ color: '#EDEDEB', fontWeight: 600 }}>Included with Prime</span>
              ) : isPrimeCard ? (
                <span className="m" style={{ color: '#EDEDEB', fontWeight: 600 }}>
                  {priceInfo.original ? `${priceInfo.original} · Included with Prime` : 'Included with Prime'}
                </span>
              ) : priceInfo.original ? (
                <>
                  <span className="old">{priceInfo.original}</span>{' '}
                  <span className="free shiny-text">&rarr; FREE</span>
                </>
              ) : (
                <span className="free shiny-text">FREE</span>
              )}
            </span>
            <span
              className={`m ${hotNow ? 'hot-pulse' : ''}`}
              style={{ color: hotNow ? 'var(--time)' : 'var(--mu)' }}
            >
              {isPrimeNoticeCard ? '∞' : (extraMeta || (d.endDate ? getTimeLeft(d.endDate, d.platform) : 'Active'))}
            </span>
          </div>
        </div>
      </div>
    );
  };

  const pendingDeal = pendingClaimDealId ? activeDeals.find((d) => d.id === pendingClaimDealId) || claimedDeals.find((d) => d.id === pendingClaimDealId) : null;
  const showClaimPrompt = pendingDeal && !isClaimed(pendingDeal.id);

  if (route === 'landing') {
    return (
      <FollowArtLanding
        onLaunchApp={() => {
          setRoute('home');
          setSelectedGameId(null);
          triggerSync(false);
          if (typeof window !== 'undefined') {
            window.scrollTo(0, 0);
            try { window.history.pushState({}, '', '/home'); } catch (_) {}
          }
        }}
        onNavigate={navigateTo as any}
      />
    );
  }

  return (
    <div style={{ backgroundColor: 'var(--bg)', color: 'var(--tx)', minHeight: '100vh', width: '100%' }}>
      {/* INJECT EXACT CSS */}
      <style dangerouslySetInnerHTML={{ __html: WEB_CSS + `
        @keyframes claimr-spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        .sync-btn {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 6px 12px;
          font-size: 12px;
          font-weight: 500;
          color: var(--tx);
          background: rgba(255, 255, 255, 0.05);
          border: 1px solid var(--bd);
          border-radius: 6px;
          cursor: pointer;
          transition: background 0.15s ease, border-color 0.15s ease;
          user-select: none;
        }
        .sync-btn:hover:not(:disabled) {
          background: rgba(255, 255, 255, 0.1);
          border-color: rgba(255, 255, 255, 0.25);
        }
        .sync-btn:disabled {
          opacity: 0.65;
          cursor: not-allowed;
        }
        .sync-icon-spin {
          animation: claimr-spin 0.8s linear infinite;
        }

        /* Uiverse Radar Notification Bell */
        .uiverse-notif-loader {
          height: 32px;
          background-color: #1c1d22;
          border: 1px solid var(--bd);
          border-radius: 7px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          position: relative;
          cursor: pointer;
          transition: background-color 0.2s ease, border-color 0.2s ease, padding 0.2s ease;
          box-sizing: border-box;
          flex-shrink: 0;
          color: #ffffff;
        }
        .uiverse-notif-loader.active {
          width: 32px;
          padding: 0;
        }
        .uiverse-notif-loader.inactive {
          padding: 0 12px 0 10px;
          gap: 8px;
          background-color: rgba(245, 158, 11, 0.08);
          border-color: rgba(245, 158, 11, 0.35);
        }
        .uiverse-notif-loader.inactive:hover {
          background-color: rgba(245, 158, 11, 0.16);
          border-color: rgba(245, 158, 11, 0.65);
        }
        .uiverse-notif-loader.blocked {
          padding: 0 12px 0 10px;
          gap: 8px;
          background-color: rgba(245, 158, 11, 0.08);
          border-color: rgba(245, 158, 11, 0.45);
        }
        .uiverse-notif-loader.blocked:hover {
          background-color: rgba(245, 158, 11, 0.16);
          border-color: rgba(245, 158, 11, 0.75);
        }
        .uiverse-notif-label {
          font-family: inherit;
          font-size: 12px;
          font-weight: 600;
          color: #ededeb;
          white-space: nowrap;
          letter-spacing: -0.01em;
        }
        .uiverse-notif-loader svg {
          color: rgba(255, 255, 255, 0.75);
          transform: scale(1.05);
          transition: color 0.2s ease;
          flex-shrink: 0;
        }
        .uiverse-notif-loader:hover svg {
          color: #ffffff;
        }
        .uiverse-notif-point {
          position: absolute;
          bottom: -2px;
          left: -2px;
          width: 6px;
          height: 6px;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .uiverse-notif-point.active {
          background-color: rgb(0, 255, 0);
        }
        .uiverse-notif-point.inactive {
          background-color: rgb(245, 158, 11);
        }
        .uiverse-notif-point.blocked {
          background-color: rgb(245, 158, 11);
        }
        .uiverse-notif-point::before {
          content: "";
          position: absolute;
          width: 1px;
          height: 1px;
          border-radius: 50%;
        }
        .uiverse-notif-point.active::before {
          background-color: rgb(0, 255, 0);
          animation: loop-point-green 1.2s infinite;
        }
        .uiverse-notif-point.inactive::before {
          background-color: rgb(245, 158, 11);
          animation: loop-point-amber 1.2s infinite;
        }
        .uiverse-notif-point.blocked::before {
          background-color: rgb(245, 158, 11);
          animation: loop-point-amber 1.5s infinite;
        }
        @keyframes loop-point-green {
          0% {
            background-color: rgb(0, 255, 0);
            width: 1px;
            height: 1px;
          }
          100% {
            background-color: rgba(0, 255, 0, 0);
            width: 22px;
            height: 22px;
          }
        }
        @keyframes loop-point-amber {
          0% {
            background-color: rgb(245, 158, 11);
            width: 1px;
            height: 1px;
          }
          100% {
            background-color: rgba(245, 158, 11, 0);
            width: 22px;
            height: 22px;
          }
        }

        /* Floating Deal Alert Toast (Claim moment & Periodic) */
        .claimr-floating-prompt {
          position: fixed;
          bottom: 24px;
          right: 24px;
          max-width: 380px;
          width: calc(100vw - 48px);
          background: #14151a;
          border: 1px solid rgba(255, 255, 255, 0.16);
          border-radius: 12px;
          padding: 16px;
          box-shadow: 0 16px 40px rgba(0, 0, 0, 0.75), 0 0 20px rgba(255, 255, 255, 0.05);
          z-index: 1000;
          animation: claimr-slide-in 0.3s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
        @keyframes claimr-slide-in {
          from {
            opacity: 0;
            transform: translateY(20px) scale(0.97);
          }
          to {
            opacity: 1;
            transform: translateY(0) scale(1);
          }
        }

        /* ─── CLAIMR HOME TEMPLATE CSS (Strictly scoped to Home) ─── */
        .wrap-home {
          max-width: 1200px;
          width: 100%;
          min-height: calc(100vh - 60px);
          min-height: calc(100dvh - 60px);
          display: flex;
          flex-direction: column;
        }

        .claimr-home-view {
          --home-ink: #efefec;
          --home-dim: #9a9a96;
          --home-faint: #5d5d5a;
          --home-line: #1b1b1a;
          --home-free: #5fd7a0;
          --home-amber: #f0b44c;
          --home-red: #ef6a5e;
          --home-glow: #d9b83a;
          width: 100%;
          min-height: calc(100vh - 76px);
          min-height: calc(100dvh - 76px);
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          box-sizing: border-box;
          padding: 12px 0 20px;
          flex: 1;
        }

        /* Hero Fold: Vertically centered to fill available screen height */
        .claimr-home-view .home-hero-fold {
          flex: 1;
          display: flex;
          flex-direction: column;
          justify-content: center;
          width: 100%;
          padding: 0;
          box-sizing: border-box;
        }

        /* greeting inside hero left column */
        .claimr-home-view .hero-greet {
          font-size: clamp(24px, 2.6vw, 34px);
          line-height: 1.22;
          font-weight: 400;
          color: rgba(239, 239, 236, 0.72);
          margin: 0 0 40px;
          letter-spacing: -0.02em;
          white-space: normal;
          word-break: break-word;
        }

        .claimr-home-view .hero-desc {
          font-size: 14px;
          line-height: 1.5;
          color: var(--home-dim);
          margin: 0 0 16px;
          display: -webkit-box;
          -webkit-line-clamp: 2;
          -webkit-box-orient: vertical;
          overflow: hidden;
          text-overflow: ellipsis;
          max-width: 520px;
        }

        /* hero */
        .claimr-home-view .hero {
          position: relative;
          display: grid;
          grid-template-columns: 1fr 1.15fr;
          gap: clamp(36px, 4.5vw, 64px);
          align-items: center;
          width: 100%;
          overflow: visible;
        }
        .claimr-home-view .hero .meta {
          color: var(--home-dim);
          font-size: 13px;
          font-weight: 500;
        }
        .claimr-home-view .hero .meta b {
          color: var(--home-ink);
          font-weight: 600;
        }
        .claimr-home-view h2.title {
          font-size: clamp(38px, 4.5vw, 64px);
          line-height: 1.05;
          letter-spacing: -.035em;
          font-weight: 800;
          margin: 8px 0 16px;
          color: var(--home-ink);
        }
        .claimr-home-view .hero .price {
          display: flex;
          align-items: baseline;
          gap: 12px;
          font-size: 18px;
        }
        .claimr-home-view .hero .price s {
          color: var(--home-faint);
          text-decoration: line-through;
        }
        .claimr-home-view .hero .price strong {
          color: var(--home-free);
          font-weight: 800;
          font-size: 24px;
          letter-spacing: -.01em;
        }
        .claimr-home-view .track {
          height: 4px;
          background: #1a1a19;
          border-radius: 4px;
          overflow: hidden;
        }
        .claimr-home-view .track i {
          display: block;
          height: 100%;
          border-radius: 4px;
          transition: width 0.3s ease;
        }
        .claimr-home-view .actions {
          display: flex;
          align-items: center;
          gap: 20px;
          margin-top: 20px;
        }
        .claimr-home-view .btn-claim {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          background: #ffffff;
          color: #000000;
          font-family: inherit;
          font-weight: 700;
          font-size: 15px;
          border: 0;
          border-radius: 10px;
          padding: 13px 26px;
          cursor: pointer;
          transition: transform .15s, background .15s;
        }
        .claimr-home-view .btn-claim:hover {
          background: #f0f0f0;
          transform: translateY(-1px);
        }
        .claimr-home-view .quiet {
          color: var(--home-dim);
          font-size: 13px;
          font-weight: 500;
          border-bottom: 1px solid #2c2c2a;
          cursor: pointer;
          text-decoration: none;
          transition: color 0.15s;
        }
        .claimr-home-view .quiet:hover {
          color: var(--home-ink);
        }

        .claimr-home-view .cover {
          position: relative;
          aspect-ratio: 16/10;
          border-radius: 20px;
          isolation: isolate;
          width: 100%;
        }
        .claimr-home-view .cover .art {
          position: absolute;
          inset: 0;
          border-radius: 20px;
          overflow: hidden;
          display: grid;
          place-items: end start;
          border: 1px solid rgba(255, 255, 255, 0.08);
        }
        .claimr-home-view .cover-slide {
          position: absolute;
          inset: 0;
          width: 100%;
          height: 100%;
          object-fit: cover;
          transition: opacity 0.5s ease-in-out;
          pointer-events: none;
        }
        .claimr-home-view .hero-img-badge {
          position: absolute;
          bottom: 12px;
          left: 12px;
          z-index: 3;
          background: rgba(0, 0, 0, 0.65);
          backdrop-filter: blur(8px);
          -webkit-backdrop-filter: blur(8px);
          border: 1px solid rgba(255, 255, 255, 0.1);
          padding: 4px 8px;
          border-radius: 6px;
          font-size: 11px;
          font-weight: 500;
          color: rgba(255, 255, 255, 0.85);
          letter-spacing: 0.02em;
          pointer-events: none;
          user-select: none;
          line-height: 1;
        }

        /* Up next row placed just above bottom bar */
        .claimr-home-view .home-upcoming-wrapper {
          width: 100%;
          margin-top: auto;
          margin-bottom: 12px;
        }
        .claimr-home-view .home-upcoming-kicker {
          display: block;
          font-size: 11px;
          font-weight: 600;
          text-transform: uppercase;
          letter-spacing: 0.08em;
          color: var(--home-dim);
          margin-bottom: 6px;
          padding-left: 2px;
        }
        .claimr-home-view .home-upcoming-list {
          display: flex;
          flex-direction: column;
          gap: 6px;
          width: 100%;
        }
        .claimr-home-view .home-upcoming-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          width: 100%;
          padding: 10px 14px;
          background: rgba(255, 255, 255, 0.02);
          border: 1px solid rgba(255, 255, 255, 0.06);
          border-radius: 12px;
          box-sizing: border-box;
          transition: background 0.15s, border-color 0.15s;
        }
        .claimr-home-view .home-upcoming-row:hover {
          background: rgba(255, 255, 255, 0.035);
          border-color: rgba(255, 255, 255, 0.1);
        }
        .claimr-home-view .upcoming-left {
          display: flex;
          align-items: center;
          gap: 12px;
          min-width: 0;
        }
        .claimr-home-view .upcoming-thumb {
          width: 48px;
          height: 32px;
          border-radius: 6px;
          object-fit: cover;
          flex-shrink: 0;
          background: #141416;
        }
        .claimr-home-view .upcoming-thumb-fallback {
          width: 48px;
          height: 32px;
          border-radius: 6px;
          display: flex;
          align-items: center;
          justify-content: center;
          background: #141416;
          flex-shrink: 0;
        }
        .claimr-home-view .upcoming-meta {
          display: flex;
          flex-direction: column;
          gap: 2px;
          min-width: 0;
        }
        .claimr-home-view .upcoming-title {
          font-size: 13px;
          font-weight: 600;
          color: var(--home-ink);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .claimr-home-view .upcoming-sub {
          display: flex;
          align-items: center;
          gap: 6px;
          font-size: 11px;
          color: var(--home-dim);
        }
        .claimr-home-view .upcoming-store {
          color: var(--home-dim);
        }
        .claimr-home-view .upcoming-dot {
          color: var(--home-faint);
        }
        .claimr-home-view .upcoming-price s {
          color: var(--home-faint);
          margin-right: 4px;
        }
        .claimr-home-view .upcoming-price strong {
          color: var(--home-free);
          font-weight: 700;
        }
        .claimr-home-view .upcoming-right {
          flex-shrink: 0;
          margin-left: 16px;
        }
        .claimr-home-view .upcoming-time-badge {
          font-size: 12px;
          font-weight: 600;
          color: var(--home-amber);
          font-variant-numeric: tabular-nums;
        }

        /* pinned bottom bar */
        .claimr-home-view .home-bottom-row {
          display: flex;
          justify-content: space-between;
          align-items: center;
          width: 100%;
          padding-top: 14px;
          margin-top: 0;
          border-top: 1px solid rgba(255, 255, 255, 0.06);
        }
        .claimr-home-view .small-btn {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          background: #ffffff;
          color: #000000;
          font-family: inherit;
          font-weight: 700;
          font-size: 13px;
          border: 0;
          border-radius: 8px;
          padding: 8px 16px;
          cursor: pointer;
          transition: background .15s, transform .15s;
        }
        .claimr-home-view .small-btn:hover {
          background: #f0f0f0;
          transform: translateY(-1px);
        }
        .claimr-home-view .home-feed-link {
          color: var(--home-dim);
          font-size: 13px;
          font-weight: 500;
          text-decoration: none;
          transition: color 0.15s;
        }
        .claimr-home-view .home-feed-link:hover {
          color: var(--home-ink);
        }

        @media (max-width: 860px) {
          .claimr-home-view .home-hero-fold { padding: 16px 0; }
          .claimr-home-view .hero { grid-template-columns: 1fr; gap: 28px; padding-top: 8px; }
          .claimr-home-view .cover { order: -1; }
          .claimr-home-view .home-bottom-row { flex-direction: column; align-items: flex-start; gap: 12px; }
          .claimr-home-view .home-upcoming-row { flex-direction: column; align-items: flex-start; gap: 8px; }
          .claimr-home-view .upcoming-right { margin-left: 0; }
          .claimr-home-view .hero-greet { margin-bottom: 24px; }
        }
        @media (prefers-reduced-motion: reduce) { .claimr-home-view .btn-claim { transition: none; } }
      ` }} />

      {/* HEADER */}
      <header className="desktop-header">
        <div className="wrap desktop-nav">
          <div
            className="desktop-logo"
            onClick={() => navigateTo('landing')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              cursor: 'pointer',
              userSelect: 'none',
            }}
          >
            <img
              src="/claimr-wordmark.png"
              alt="Claimr"
              style={{
                height: '24px',
                width: 'auto',
                maxWidth: '120px',
                objectFit: 'contain',
                display: 'block',
              }}
            />
          </div>
          <nav className="desktop-nav-links" aria-label="Main navigation" style={{ display: 'flex', gap: '26px', alignItems: 'center' }}>
            <a
              className={route === 'home' ? 'on' : ''}
              href="#home"
              onClick={(e) => {
                e.preventDefault();
                navigateTo('home');
              }}
            >
              Home
            </a>
            <a
              className={route === 'feed' || (route === 'game' && gameOriginRoute === 'feed') ? 'on' : ''}
              href="#feed"
              onClick={(e) => {
                e.preventDefault();
                navigateTo('feed');
              }}
            >
              Feed
            </a>
            <a
              className={route === 'vault' ? 'on' : ''}
              href="#vault"
              onClick={(e) => {
                e.preventDefault();
                navigateTo('vault');
              }}
            >
              Vault {claimedDeals.length > 0 && `(${claimedDeals.length})`}
            </a>
            <a
              className={route === 'alerts' ? 'on' : ''}
              href="#alerts"
              onClick={(e) => {
                e.preventDefault();
                navigateTo('alerts');
              }}
            >
              Alerts
            </a>
            <a
              className={route === 'settings' ? 'on' : ''}
              href="#settings"
              onClick={(e) => {
                e.preventDefault();
                navigateTo('settings');
              }}
            >
              Settings
            </a>
          </nav>
          <div className="row" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={() => triggerSync(true)}
              disabled={syncing}
              className="sync-btn"
              title="Sync latest giveaways (Press 'R')"
              aria-label="Sync giveaways"
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className={syncing ? 'sync-icon-spin' : ''}
              >
                <path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0 1 18.8-4.3M22 12.5a10 10 0 0 1-18.8 4.2" />
              </svg>
              <span>{syncing ? 'Syncing...' : 'Sync'}</span>
            </button>

            <a
              href={DISCORD_INVITE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="sync-btn"
              title="Get instant #free-games drop alerts in Discord"
              aria-label="Join Claimr Discord"
              style={{ textDecoration: 'none' }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.894.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
              </svg>
              <span>Discord</span>
            </a>

            {/* UIVERSE RADAR BELL BUTTON (Shows green when alerts active, red pulsing dot + "Turn on Alerts" when disabled) */}
            <button
              type="button"
              className={`uiverse-notif-loader ${hasNotifPermission ? 'active' : isNotifBlocked ? 'blocked' : 'inactive'}`}
              onClick={() => {
                if (!hasNotifPermission) {
                  setIsNotifBannerDismissed(false);
                  handleDesktopEnableNotifs();
                }
              }}
              title={
                hasNotifPermission
                  ? 'Browser alerts active'
                  : isNotifBlocked
                  ? 'Notifications are blocked in your browser — Click for quick unblock guide'
                  : 'Turn on instant free game alerts'
              }
              aria-label={
                hasNotifPermission
                  ? 'Browser alerts active'
                  : isNotifBlocked
                  ? 'Notifications are blocked — Click for unblock guide'
                  : 'Turn on alerts'
              }
            >
              <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                {isNotifBlocked ? (
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    height="15"
                    width="15"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    style={{ color: '#FF9500' }}
                  >
                    <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                  </svg>
                ) : (
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    height="16"
                    width="16"
                    xmlns="http://www.w3.org/2000/svg"
                    aria-hidden="true"
                  >
                    <path
                      d="M12 5.365V3m0 2.365a5.338 5.338 0 0 1 5.133 5.368v1.8c0 2.386 1.867 2.982 1.867 4.175 0 .593 0 1.292-.538 1.292H5.538C5 18 5 17.301 5 16.708c0-1.193 1.867-1.789 1.867-4.175v-1.8A5.338 5.338 0 0 1 12 5.365ZM8.733 18c.094.852.306 1.54.944 2.112a3.48 3.48 0 0 0 4.646 0c.638-.572 1.236-1.26 1.33-2.112h-6.92Z"
                      strokeWidth="2"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      stroke="currentColor"
                    />
                  </svg>
                )}
                <div className={`uiverse-notif-point ${hasNotifPermission ? 'active' : isNotifBlocked ? 'blocked' : 'inactive'}`} />
              </div>
              {!hasNotifPermission && (
                <span className="uiverse-notif-label">
                  {isNotifBlocked ? 'Alerts Blocked' : 'Turn on Alerts'}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* MAIN CONTENT AREA */}
      <main className={route === 'home' ? 'wrap wrap-home' : 'wrap'} style={{ paddingTop: '8px' }}>
        {/* 1. HOME VIEW (Pure Claimr Magazine Layout) */}
        {route === 'home' && (
          <div className="claimr-home-view">
            {/* HERO FOLD (Takes full page on initial start) */}
            <div className="home-hero-fold">
              {/* HERO: The single best free game right now */}
              {currentHero && (
                <section className="hero" aria-label="Best free game right now">
                  <div>
                    {/* GREETING: Inside left text column, directly above tags, ~32-36px, white dimmer than title, normal weight, 40px space */}
                    <div className="hero-greet">
                      {getGreeting(userName)}
                    </div>

                    {/* FRIENDLY META LINE (Category & Store, no one-click claim) */}
                    <p className="meta" style={{ display: 'flex', alignItems: 'center', gap: '6px', margin: '0 0 8px', fontSize: '13px' }}>
                      <span>{getStoreDisplayName(currentHero.platform || currentHero.source)}</span>
                      <span style={{ color: 'var(--home-faint)' }}>&middot;</span>
                      <span>{getFriendlyCategoryLabel(currentHero.type)}</span>
                      {(currentHero.isEntryRequired || currentHero.claimMethod === 'tasks') && (
                        <>
                          <span style={{ color: 'var(--home-faint)' }}>&middot;</span>
                          <b style={{ color: 'var(--home-amber)' }}>Tasks required</b>
                        </>
                      )}
                    </p>

                    {/* GAME TITLE (Very large dominant title) */}
                    <h2 className="title">{cleanDisplayTitle(currentHero.title, Boolean(currentHero.hasAdminOverride || currentHero.isCustomAdmin))}</h2>

                    {/* SHORT DESCRIPTION: 2 lines max, trimmed at sentence, dimmer color */}
                    {heroDescription && (
                      <p className="hero-desc">
                        {heroDescription}
                      </p>
                    )}

                    {/* STEAM RATING (Quiet, if available) */}
                    {currentHero.steamRatingPercent ? (
                      <p className="meta" style={{ margin: '0 0 14px', fontSize: '13px' }}>
                        <span style={{ color: getScoreColor(currentHero.steamRatingPercent), fontWeight: 600 }}>
                          {currentHero.steamRatingPercent}% positive
                        </span>
                        {currentHero.steamReviewCount ? ` on Steam (${currentHero.steamReviewCount.toLocaleString()} reviews)` : ' on Steam'}
                      </p>
                    ) : null}

                    {/* LARGE COUNTDOWN DIGITS (Directly below title, only place time is shown) */}
                    <DesktopHeroCountdown endDate={currentHero.endDate} />

                    {/* PRICE HERO ELEMENT */}
                    <div className="price" style={{ marginTop: currentHero.endDate ? '14px' : '8px' }}>
                      {getCleanPrice(currentHero).original && (
                        <s>{getCleanPrice(currentHero).original}</s>
                      )}
                      <strong>Free</strong>
                    </div>

                    {/* ACTIONS */}
                    <div className="actions">
                      <button
                        className="btn-claim"
                        onClick={(e) => {
                          triggerSpark(e);
                          navigateTo('game', currentHero.id);
                        }}
                      >
                        Claim now
                      </button>
                      {currentHero.giveawayUrl || currentHero.url || currentHero.storeUrl ? (
                        <a
                          className="quiet"
                          href={currentHero.giveawayUrl || currentHero.url || currentHero.storeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {getClaimCtaLabel(currentHero)}
                        </a>
                      ) : null}
                    </div>
                  </div>

                  {/* COVER ART: Slow crossfade across screenshots, pause on hover */}
                  <div
                    className="cover"
                    onClick={(e) => {
                      triggerSpark(e);
                      navigateTo('game', currentHero.id);
                    }}
                    onMouseEnter={() => setIsHeroCoverHovered(true)}
                    onMouseLeave={() => setIsHeroCoverHovered(false)}
                    style={{ cursor: 'pointer' }}
                  >
                    {heroImages.length > 0 && (
                      <div
                        aria-hidden="true"
                        style={{
                          position: 'absolute',
                          inset: '3% 5% 5%',
                          backgroundImage: `url(${heroImages[heroImgIndex] || heroImages[0]})`,
                          backgroundSize: 'cover',
                          backgroundPosition: 'center',
                          filter: 'blur(24px) saturate(1.2)',
                          opacity: 0.22,
                          zIndex: 0,
                          borderRadius: '20px',
                          pointerEvents: 'none',
                          transition: 'background-image 0.5s ease-in-out',
                        }}
                      />
                    )}
                    <div
                      className="art"
                      style={{
                        zIndex: 1,
                        backgroundColor: heroImages.length > 0 ? '#000000' : '#141416',
                      }}
                    >
                      {heroImages.length > 0 && (
                        <span className="hero-img-badge">
                          {heroImgIndex === 0 ? 'Cover art' : `Screenshot ${heroImgIndex + 1} of ${heroImages.length}`}
                        </span>
                      )}
                      {heroImages.length > 0 ? (
                        heroImages.map((imgUrl, idx) => (
                          <img
                            key={imgUrl}
                            src={imgUrl}
                            alt={currentHero.title}
                            className="cover-slide"
                            style={{
                              opacity: heroImages.length === 1 ? 1 : idx === heroImgIndex ? 1 : 0,
                            }}
                          />
                        ))
                      ) : (
                        <div style={{ padding: '24px' }}>
                          <StoreLogo store={currentHero.platform || currentHero.source} size={48} />
                          <span style={{ fontSize: '14px', fontWeight: 600, color: '#EDEDEB', marginTop: '10px', display: 'block' }}>
                            {cleanDisplayTitle(currentHero.title, Boolean(currentHero.hasAdminOverride || currentHero.isCustomAdmin))}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </section>
              )}
            </div>

            {/* UP NEXT ROW (Placed just above bottom bar, dynamically shows 1, 2, 3 or more upcoming games) */}
            {upcomingGames.length > 0 && (
              <div className="home-upcoming-wrapper">
                <span className="home-upcoming-kicker">
                  Upcoming ({upcomingGames.length})
                </span>
                <div className="home-upcoming-list">
                  {upcomingGames.map((game, idx) => (
                    <div
                      key={game.deal?.id || `${game.title}_${idx}`}
                      className="home-upcoming-row"
                      onClick={(e) => {
                        triggerSpark(e);
                        if (game.deal) {
                          navigateTo('game', game.deal.id);
                        } else {
                          const fallbackId = `epic_upcoming_${(game.title || 'game').toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
                          navigateTo('game', fallbackId);
                        }
                      }}
                      style={{ cursor: 'pointer' }}
                      title={`View details for ${game.title}`}
                    >
                      <div className="upcoming-left">
                        {game.image ? (
                          <img
                            src={game.image}
                            alt={game.title}
                            className="upcoming-thumb"
                          />
                        ) : (
                          <div className="upcoming-thumb-fallback">
                            <StoreLogo store={game.store} size={18} />
                          </div>
                        )}
                        <div className="upcoming-meta">
                          <span className="upcoming-title">{game.title}</span>
                          <div className="upcoming-sub">
                            <span className="upcoming-store">{game.store}</span>
                            <span className="upcoming-dot">&middot;</span>
                            <span className="upcoming-price">
                              {game.originalPrice && <s>{game.originalPrice}</s>}
                              <strong>Free</strong>
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="upcoming-right">
                        <span className="upcoming-time-badge">{game.timeRemainingText}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* PINNED BOTTOM ROW: Prime Gaming (left), Feed (right) */}
            <div className="home-bottom-row">
              <button
                className="small-btn"
                onClick={() => navigateTo('prime')}
              >
                Prime Gaming &rarr;
              </button>

              <a
                href="#feed"
                className="home-feed-link"
                onClick={(e) => {
                  e.preventDefault();
                  navigateTo('feed');
                }}
              >
                Browse all {homeActiveDeals.length} in Feed &rarr;
              </a>
            </div>
          </div>
        )}

        {/* 2. FEED VIEW */}
        {route === 'feed' && (
          <div className="layout">
            {/* SIDEBAR FILTERS (Sticky) */}
            <aside className="feed-sidebar" aria-label="Filters">
              {/* SEARCH */}
              <div className="filter-group">
                <input
                  type="text"
                  placeholder="Search giveaways..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="inp"
                  style={{ fontSize: '14px' }}
                />
              </div>

              {/* TYPE FILTER */}
              <div className="filter-group">
                <span className="m" style={{ display: 'block', marginBottom: '8px' }}>Type</span>
                {['GAME', 'DLC', 'BETA'].map((typeKey) => {
                  const on = filterTypes.includes(typeKey);
                  const count = activeDeals.filter((d) => matchDealType(d, typeKey)).length;
                  return (
                    <div
                      key={typeKey}
                      className={`filter-row ${on ? 'active' : ''}`}
                      onClick={() => {
                        setFilterTypes((prev) =>
                          on ? prev.filter((t) => t !== typeKey) : [...prev, typeKey]
                        );
                      }}
                    >
                      <div className="filter-left">
                        <span>{typeKey}</span>
                      </div>
                      <span className="filter-count">{count}</span>
                    </div>
                  );
                })}
              </div>

              {/* CLAIM METHOD FILTER */}
              <div className="filter-group">
                <span className="m" style={{ display: 'block', marginBottom: '8px' }}>Claim method</span>
                {['One-click', 'Tasks required'].map((methodKey) => {
                  const on = filterMethods.includes(methodKey);
                  const isTaskReq = methodKey === 'Tasks required';
                  const count = activeDeals.filter((d) => (!!d.isEntryRequired || d.claimMethod === 'tasks') === isTaskReq).length;
                  return (
                    <div
                      key={methodKey}
                      className={`filter-row ${on ? 'active' : ''}`}
                      onClick={() => {
                        setFilterMethods((prev) =>
                          on ? prev.filter((m) => m !== methodKey) : [...prev, methodKey]
                        );
                      }}
                    >
                      <div className="filter-left">
                        <span>{methodKey}</span>
                      </div>
                      <span className="filter-count">{count}</span>
                    </div>
                  );
                })}
              </div>

              {/* STORE FILTER */}
              <div className="filter-group">
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <span className="m">Store</span>
                  {availableStores.length > 6 && (
                    <span className="m" style={{ fontSize: '10px' }}>{availableStores.length} total</span>
                  )}
                </div>
                {/* Store Search Input */}
                {availableStores.length > 6 && (
                  <div className="store-search-box">
                    <input
                      type="text"
                      placeholder="Filter stores..."
                      value={storeSearch}
                      onChange={(e) => setStoreSearch(e.target.value)}
                      className="store-search-input"
                    />
                  </div>
                )}
                {filteredStoresList.map((storeKey) => {
                  const on = filterStores.includes(storeKey);
                  const count = activeDeals.filter((d) => matchesWebStoreFilter(d, storeKey)).length;
                  return (
                    <div
                      key={storeKey}
                      className={`filter-row ${on ? 'active' : ''}`}
                      onClick={() => {
                        setFilterStores((prev) =>
                          on ? prev.filter((s) => s !== storeKey) : [...prev, storeKey]
                        );
                      }}
                    >
                      <div className="filter-left">
                        <StoreLogo store={storeKey} size={13} />
                        <span>{storeKey}</span>
                      </div>
                      <span className="filter-count">{count}</span>
                    </div>
                  );
                })}

                {!storeSearch.trim() && availableStores.length > filteredStoresList.length && (
                  <button
                    type="button"
                    className="store-toggle-btn"
                    onClick={() => setShowAllStores(true)}
                  >
                    + Show more stores ({availableStores.length - filteredStoresList.length})
                  </button>
                )}
                {!storeSearch.trim() && showAllStores && availableStores.length > 6 && (
                  <button
                    type="button"
                    className="store-toggle-btn"
                    onClick={() => setShowAllStores(false)}
                  >
                    - Show fewer stores
                  </button>
                )}
              </div>

              {/* CLEAR FILTERS BUTTON */}
              {filterTypes.length > 0 || filterMethods.length > 0 || filterStores.length > 0 || searchQuery ? (
                <button
                  className="btn o"
                  id="clr"
                  style={{ width: '100%', marginTop: '12px', padding: '10px 14px', fontSize: '12px' }}
                  onClick={() => {
                    setFilterTypes([]);
                    setFilterMethods([]);
                    setFilterStores([]);
                    setSearchQuery('');
                    setStoreSearch('');
                  }}
                >
                  Clear all filters
                </button>
              ) : null}
            </aside>

            {/* FEED MAIN GRID */}
            <div>
              {/* DESKTOP PUSH NOTIFICATIONS BANNER ON FEED */}
              {!hasNotifPermission && !isNotifBannerDismissed && (
                <div
                  className="rule"
                  style={{
                    alignItems: 'center',
                    marginBottom: '16px',
                    padding: '12px 16px',
                    backgroundColor: 'var(--hl)',
                    borderRadius: '8px',
                    display: 'flex',
                    justifyContent: 'space-between',
                  }}
                >
                  <div>
                    <span style={{ fontWeight: 600, fontSize: '13px' }}>Browser Push Alerts</span>
                    <br />
                    <span className="m" style={{ color: bannerAlertMessage ? '#FF8A5B' : 'var(--mu)', fontSize: '12px' }}>
                      {bannerAlertMessage || 'Receive instant push notifications the moment a high-value game drops.'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <a
                      href={DISCORD_INVITE_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn o"
                      style={{ textDecoration: 'none', fontSize: '12px' }}
                    >
                      Discord &rarr;
                    </a>
                    <button
                      className="btn"
                      disabled={notifButtonState === 'enabling'}
                      onClick={handleDesktopEnableNotifs}
                    >
                      {notifButtonState === 'enabling' ? 'Enabling...' : notifButtonState === 'enabled' ? 'Enabled' : 'Enable'}
                    </button>
                    <button
                      onClick={handleDesktopDismissNotif}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: 'var(--mu)',
                        cursor: 'pointer',
                        padding: '4px 8px',
                        fontSize: '16px',
                        lineHeight: '1',
                      }}
                      title="Dismiss"
                      aria-label="Dismiss"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              )}

              {/* ACTIVE FILTERS CHIP BAR */}
              {(filterTypes.length > 0 || filterMethods.length > 0 || filterStores.length > 0 || searchQuery) && (
                <div className="active-filters-bar">
                  <span className="m" style={{ marginRight: '4px' }}>Active:</span>
                  {searchQuery && (
                    <button className="filter-chip" onClick={() => setSearchQuery('')} title="Remove search filter">
                      <span>&ldquo;{searchQuery}&rdquo;</span>
                      <span style={{ marginLeft: '4px', opacity: 0.7 }}>&times;</span>
                    </button>
                  )}
                  {filterTypes.map((t) => (
                    <button
                      key={t}
                      className="filter-chip"
                      onClick={() => setFilterTypes((prev) => prev.filter((x) => x !== t))}
                      title={`Remove ${t}`}
                    >
                      <span>{t}</span>
                      <span style={{ marginLeft: '4px', opacity: 0.7 }}>&times;</span>
                    </button>
                  ))}
                  {filterMethods.map((m) => (
                    <button
                      key={m}
                      className="filter-chip"
                      onClick={() => setFilterMethods((prev) => prev.filter((x) => x !== m))}
                      title={`Remove ${m}`}
                    >
                      <span>{m}</span>
                      <span style={{ marginLeft: '4px', opacity: 0.7 }}>&times;</span>
                    </button>
                  ))}
                  {filterStores.map((s) => (
                    <button
                      key={s}
                      className="filter-chip"
                      onClick={() => setFilterStores((prev) => prev.filter((x) => x !== s))}
                      title={`Remove ${s}`}
                    >
                      <span>{s}</span>
                      <span style={{ marginLeft: '4px', opacity: 0.7 }}>&times;</span>
                    </button>
                  ))}
                  <button
                    className="clear-filters-btn"
                    onClick={() => {
                      setFilterTypes([]);
                      setFilterMethods([]);
                      setFilterStores([]);
                      setSearchQuery('');
                      setStoreSearch('');
                    }}
                  >
                    Clear all
                  </button>
                </div>
              )}

              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span className="m">
                    Showing {filteredFeedDeals.length} of {activeDeals.length}
                  </span>
                  <span className="tag-sep">&middot;</span>
                  <span className="m" style={{ color: 'var(--mu)', fontSize: '11px' }}>
                    Updated just now
                  </span>
                </div>
                <div className="row" style={{ gap: '16px' }}>
                  <span className="m">Sort:</span>
                  <button
                    className="m"
                    style={{
                      background: 'none',
                      border: 0,
                      cursor: 'pointer',
                      color: sortOption === 'new' ? 'var(--tx)' : 'var(--mu)',
                      borderBottom: sortOption === 'new' ? '1px solid var(--tx)' : '1px solid transparent',
                    }}
                    onClick={() => setSortOption('new')}
                  >
                    Newest
                  </button>
                  <button
                    className="m"
                    style={{
                      background: 'none',
                      border: 0,
                      cursor: 'pointer',
                      color: sortOption === 'end' ? 'var(--tx)' : 'var(--mu)',
                      borderBottom: sortOption === 'end' ? '1px solid var(--tx)' : '1px solid transparent',
                    }}
                    onClick={() => setSortOption('end')}
                  >
                    Ending soonest
                  </button>
                  <button
                    className="m"
                    style={{
                      background: 'none',
                      border: 0,
                      cursor: 'pointer',
                      color: sortOption === 'val' ? 'var(--tx)' : 'var(--mu)',
                      borderBottom: sortOption === 'val' ? '1px solid var(--tx)' : '1px solid transparent',
                    }}
                    onClick={() => setSortOption('val')}
                  >
                    Highest value
                  </button>
                </div>
              </div>

              <div className="grid">
                {filteredFeedDeals.length > 0 ? (
                  filteredFeedDeals.map((d) => renderCard(d))
                ) : (
                  <p style={{ color: 'var(--mu)', gridColumn: '1 / -1' }}>
                    Nothing matches. Clear a filter to see more.
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 3. VAULT VIEW */}
        {route === 'vault' && (
          <div>
            <section style={{ padding: '48px 0 24px' }}>
              <h1 className="s" style={{ fontSize: '64px', fontWeight: 400, margin: 0 }}>
                Your vault
              </h1>
              <p style={{ color: 'var(--mu)' }}>What you've claimed, and what it would have cost.</p>
              <div className="grid" style={{ marginTop: '24px' }}>
                <div className="rule" style={{ display: 'block' }}>
                  <span className="m">Saved</span>
                  <div className="s big">
                    <CountUpValue value={totalVaultValueSaved} prefix="$" decimals={2} />
                  </div>
                </div>
                <div className="rule" style={{ display: 'block' }}>
                  <span className="m">Games</span>
                  <div className="s big">
                    <CountUpValue value={claimedDeals.length} decimals={0} />
                  </div>
                </div>
                <div className="rule" style={{ display: 'block' }}>
                  <span className="m">Avg per game</span>
                  <div className="s big">
                    <CountUpValue
                      value={claimedDeals.length > 0 ? totalVaultValueSaved / claimedDeals.length : 0}
                      prefix="$"
                      decimals={2}
                    />
                  </div>
                </div>
              </div>
            </section>
            <section className="sec">
              <div className="grid">
                {claimedDeals.length > 0 ? (
                  claimedDeals.map((d) => renderCard(d, 'Saved in Vault'))
                ) : (
                  <p style={{ color: 'var(--mu)' }}>Nothing here yet. Claim a game and it shows up here.</p>
                )}
              </div>
            </section>
          </div>
        )}

        {/* 4. ALERTS / DROP RADAR VIEW */}
        {route === 'alerts' && (
          <section style={{ padding: '48px 0 56px', maxWidth: '780px' }}>
            <h1 className="s" style={{ fontSize: 'clamp(44px, 5vw, 64px)', fontWeight: 700, margin: '0 0 8px', letterSpacing: '-0.02em' }}>
              Drop Radar.
            </h1>
            <p style={{ color: 'var(--mu)', fontSize: '16px', margin: '0 0 28px' }}>
              New free games, as they go live.
            </p>

            {/* PLATFORM FILTER TABS (Underline text-tab style matching nav) */}
            <div
              className="tabs"
              style={{
                display: 'flex',
                gap: '28px',
                overflowX: 'auto',
                paddingBottom: '0',
                marginBottom: '32px',
                borderBottom: '1px solid var(--hl)',
              }}
            >
              {[
                { id: 'all', label: 'All' },
                { id: 'live', label: 'Live now' },
                { id: 'Steam', label: 'Steam' },
                { id: 'Epic', label: 'Epic Games' },
                { id: 'Prime', label: 'Prime Gaming' },
                { id: 'GOG', label: 'GOG' },
              ].map((tab) => {
                const isActive = alertsFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    className="m"
                    onClick={() => setAlertsFilter(tab.id)}
                    style={{
                      padding: '8px 0 12px',
                      background: 'none',
                      border: 'none',
                      borderBottom: isActive ? '2px solid var(--tx)' : '2px solid transparent',
                      color: isActive ? 'var(--tx)' : 'var(--mu)',
                      cursor: 'pointer',
                      fontWeight: isActive ? 700 : 500,
                      fontSize: '12px',
                      letterSpacing: '0.08em',
                      textTransform: 'uppercase',
                      transition: 'color 150ms ease, border-color 150ms ease',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* TIMELINE EVENT STREAM */}
            <div style={{ position: 'relative', paddingLeft: '28px', borderLeft: '1px solid var(--bd)', marginLeft: '12px' }}>
              {filteredAlertsDeals.map((d, index) => {
                const store = getStoreDisplayName(d.platform || d.source);
                const price = getCleanPrice(d);
                const relTime = d.publishedAt ? getTimeAgo(d.publishedAt) : (d.createdAt ? getTimeAgo(d.createdAt) : 'Live');

                return (
                  <div
                    key={d.id}
                    style={{
                      position: 'relative',
                      marginBottom: '36px',
                    }}
                  >
                    {/* TIMELINE DOT */}
                    <div
                      style={{
                        position: 'absolute',
                        left: '-33px',
                        top: '5px',
                        width: '9px',
                        height: '9px',
                        borderRadius: '50%',
                        backgroundColor: index === 0 ? '#39ff14' : 'var(--mu)',
                        border: '2px solid var(--bg)',
                      }}
                    />

                    {/* EVENT META ROW */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px' }}>
                      <StoreLogo store={store} size={13} />
                      <span className="m" style={{ color: 'var(--tx)', fontSize: '12px', fontWeight: 600 }}>{store}</span>
                      <span className="tag-sep">&middot;</span>
                      <span className="m" style={{ color: '#39ff14', fontSize: '11px' }}>Live</span>
                      <span className="tag-sep">&middot;</span>
                      <span className="m" style={{ color: 'var(--mu)', fontSize: '11px' }}>{relTime}</span>
                    </div>

                    {/* EVENT TITLE & ACTIONS */}
                    <a
                      href={`#game/${d.id}`}
                      onClick={(e) => {
                        e.preventDefault();
                        navigateTo('game', d.id);
                      }}
                      style={{ textDecoration: 'none', display: 'block' }}
                    >
                      <h3
                        className="s"
                        style={{
                          fontSize: '20px',
                          fontWeight: 600,
                          margin: '0 0 4px',
                          color: 'var(--tx)',
                          lineHeight: 1.3,
                        }}
                      >
                        {cleanDisplayTitle(d.title, Boolean(d.hasAdminOverride || d.isCustomAdmin))}
                      </h3>
                      {price.original && (
                        <div className="m" style={{ color: 'var(--mu)', fontSize: '13px', marginBottom: '8px' }}>
                          Save {price.original}
                        </div>
                      )}
                      <span
                        className="m"
                        style={{
                          color: 'var(--tx)',
                          fontSize: '12px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          fontWeight: 600,
                        }}
                      >
                        View &rarr;
                      </span>
                    </a>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* 5. SETTINGS VIEW */}
        {route === 'settings' && (
          <section style={{ padding: '48px 0 56px', maxWidth: '640px' }}>
            <h1 className="s" style={{ fontSize: '64px', fontWeight: 400, margin: '0 0 24px' }}>
              Settings
            </h1>

            {/* SECTION 1: PROFILE */}
            <div className="m" style={{ marginTop: '28px' }}>
              Profile
            </div>
            <div className="rule" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '8px', padding: '16px 0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <span style={{ fontSize: '15px', fontWeight: 600 }}>Your name</span>
                  <div className="m" style={{ textTransform: 'none', letterSpacing: 0, font: "400 13px 'Plus Jakarta Sans', sans-serif", marginTop: '2px' }}>
                    Shown in the greeting on Home.
                  </div>
                </div>
                <button
                  className="btn"
                  style={{ padding: '6px 14px', fontSize: '12px', fontWeight: 600 }}
                  onClick={handleSaveProfileName}
                >
                  {savedNameSuccess ? 'Saved' : 'Save'}
                </button>
              </div>
              <input
                className="inp"
                id="nm"
                placeholder="Hunter"
                value={userName}
                onChange={(e) => setUserName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveProfileName();
                }}
                maxLength={20}
                style={{ marginTop: '6px' }}
              />
            </div>

            {/* MOBILE APP VIEW TOGGLE (Moved from header navbar into settings) */}
            {onSwitchToMobile && (
              <div className="rule" style={{ alignItems: 'center', padding: '16px 0' }}>
                <div>
                  <span style={{ fontSize: '15px', fontWeight: 600 }}>Mobile App View</span>
                  <div className="m" style={{ textTransform: 'none', letterSpacing: 0, font: "400 13px 'Plus Jakarta Sans', sans-serif", marginTop: '2px' }}>
                    Switch to phone frame simulator layout
                  </div>
                </div>
                <button
                  onClick={onSwitchToMobile}
                  className="btn o"
                  style={{ padding: '8px 16px', fontSize: '13px', cursor: 'pointer' }}
                  title="Switch to Mobile App View"
                >
                  Open Mobile View
                </button>
              </div>
            )}

            {/* SECTION 2: PWA INSTALL & UPDATE ROWS */}
            {deferredInstallPrompt && (
              <>
                <div className="m" style={{ marginTop: '36px' }}>
                  Web App
                </div>
                <div className="rule" style={{ alignItems: 'center' }}>
                  <span>
                    Install Claimr
                    <br />
                    <span className="m" style={{ textTransform: 'none', letterSpacing: 0, font: "400 13px 'Plus Jakarta Sans', sans-serif" }}>
                      Add to desktop or shelf for quick launch
                    </span>
                  </span>
                  <button
                    className="btn"
                    onClick={() => {
                      deferredInstallPrompt.prompt();
                      deferredInstallPrompt.userChoice.then(() => setDeferredInstallPrompt(null));
                    }}
                  >
                    Install App
                  </button>
                </div>
              </>
            )}

            {swUpdateAvailable && (
              <div className="rule" style={{ alignItems: 'center', marginTop: '16px' }}>
                <span>
                  Update available
                  <br />
                  <span className="m" style={{ textTransform: 'none', letterSpacing: 0, font: "400 13px 'Plus Jakarta Sans', sans-serif" }}>
                    A fresh version of Claimr is ready
                  </span>
                </span>
                <button
                  className="btn"
                  onClick={() => {
                    if (navigator.serviceWorker && navigator.serviceWorker.controller) {
                      navigator.serviceWorker.controller.postMessage({ type: 'SKIP_WAITING' });
                    }
                    window.location.reload();
                  }}
                >
                  Refresh
                </button>
              </div>
            )}

            {/* SECTION 3: NOTIFICATIONS */}
            <div className="m" style={{ marginTop: '36px' }}>
              Notifications
            </div>
            {(() => {
              const isActive = hasNotifPermission && settings.notif;
              return (
                <>
                  <div className="rule" style={{ alignItems: 'center' }}>
                    <span>
                      Push notifications
                      <br />
                      {isActive ? (
                        <span
                          style={{
                            textTransform: 'none',
                            letterSpacing: 0,
                            font: "500 13px 'Plus Jakarta Sans', sans-serif",
                            color: '#34C759',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            marginTop: '2px',
                          }}
                        >
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#34C759" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                          Notifications enabled
                        </span>
                      ) : (
                        <span className="m" style={{ textTransform: 'none', letterSpacing: 0, font: "400 13px 'Plus Jakarta Sans', sans-serif" }}>
                          Tell me when a new game goes free
                        </span>
                      )}
                    </span>
                    {isActive ? (
                      <button
                        className="sw"
                        role="switch"
                        aria-checked={true}
                        onClick={() => {
                          setSettings((s: any) => ({ ...s, notif: false }));
                        }}
                      >
                        <i></i>
                      </button>
                    ) : (
                      <button
                        className="btn"
                        style={{ padding: '6px 14px', fontSize: '12px', fontWeight: 600 }}
                        onClick={async () => {
                          const granted = await requestNotificationPermissions();
                          setHasNotifPermission(granted);
                          if (granted) {
                            registerWebPushSubscription().then((ok) => {
                              if (ok) {
                                try { localStorage.setItem('claimr_notifications_enabled', 'true'); } catch {}
                                sendDailyPing(true);
                              }
                            }).catch(() => {});
                            setSettings((s: any) => ({ ...s, notif: true }));
                          }
                        }}
                      >
                        Enable
                      </button>
                    )}
                  </div>
                </>
              );
            })()}

            {/* SECTION 4: STORES TO WATCH (ALL 11 PLATFORMS) */}
            <div className="m" style={{ marginTop: '36px' }}>
              Stores to watch
            </div>
            {ALL_SETTINGS_STORES.map((storeKey) => {
              const isOn = (settings as any)[storeKey] !== false;
              return (
                <div key={storeKey} className="rule" style={{ alignItems: 'center' }}>
                  <span className="row" style={{ alignItems: 'center', gap: '8px' }}>
                    <StoreLogo store={storeKey} size={15} />
                    <span>{storeKey}</span>
                  </span>
                  <button
                    className="sw"
                    role="switch"
                    aria-checked={isOn}
                    onClick={() => {
                      const nextOn = !isOn;
                      setSettings((s: any) => ({ ...s, [storeKey]: nextOn }));
                    }}
                  >
                    <i></i>
                  </button>
                </div>
              );
            })}

            {/* SECTION 5: GAME TYPES */}
            <div className="m" style={{ marginTop: '36px' }}>
              Game types
            </div>
            {(['GAME', 'DLC', 'BETA'] as const).map((typeKey) => (
              <div key={typeKey} className="rule" style={{ alignItems: 'center' }}>
                <span>{typeKey === 'GAME' ? 'Game' : typeKey === 'DLC' ? 'DLC' : 'Beta'}</span>
                <button
                  className="sw"
                  role="switch"
                  aria-checked={(settings as any)[typeKey] !== false}
                  onClick={() => setSettings((s: any) => ({ ...s, [typeKey]: !(s as any)[typeKey] }))}
                >
                  <i></i>
                </button>
              </div>
            ))}

            {/* SECTION 6: CONTENT */}
            <div className="m" style={{ marginTop: '36px' }}>
              Content
            </div>
            <div className="rule" style={{ alignItems: 'center' }}>
              <span>
                Always show 18+ games
                <br />
                <span className="m" style={{ textTransform: 'none', letterSpacing: 0, font: "400 13px 'Plus Jakarta Sans', sans-serif" }}>
                  Show mature drops without asking each time
                </span>
              </span>
              <button
                className="sw"
                role="switch"
                aria-checked={alwaysShow18Plus}
                onClick={handleToggleAlwaysShow18Plus}
              >
                <i></i>
              </button>
            </div>

            {/* SECTION 8: PRIVACY */}
            <div className="m" style={{ marginTop: '36px' }}>
              Privacy
            </div>
            <div className="rule" style={{ alignItems: 'center' }}>
              <span>
                Anonymous app metrics
                <br />
                <span className="m" style={{ textTransform: 'none', letterSpacing: 0, font: "400 13px 'Plus Jakarta Sans', sans-serif" }}>
                  Shares basic in-app activity and version stats to help us fix bugs and improve giveaway tracking. Never includes personal data.
                </span>
              </span>
              <button
                className="sw"
                role="switch"
                aria-checked={settings.usage !== false}
                onClick={() => setSettings((s: any) => ({ ...s, usage: !s.usage }))}
              >
                <i></i>
              </button>
            </div>

            {/* SECTION 9: FEEDBACK AND SUGGESTIONS */}
            <div className="m" style={{ marginTop: '36px' }}>
              Feedback and suggestions
            </div>
            <div style={{ marginTop: '12px' }}>
              <textarea
                value={feedbackText}
                onChange={(e) => setFeedbackText(e.target.value)}
                placeholder="Got suggestions or found an issue? Tell us here..."
                style={{
                  width: '100%',
                  minHeight: '92px',
                  boxSizing: 'border-box',
                  backgroundColor: 'rgba(255, 255, 255, 0.03)',
                  border: '1px solid var(--bd)',
                  borderRadius: '8px',
                  color: 'var(--tx)',
                  font: "400 14px 'Plus Jakarta Sans', sans-serif",
                  padding: '12px',
                  resize: 'vertical',
                  outline: 'none',
                }}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '10px' }}>
                <button
                  className="btn"
                  disabled={feedbackSending || !feedbackText.trim()}
                  style={{
                    padding: '7px 18px',
                    fontSize: '12.5px',
                    fontWeight: 600,
                    opacity: feedbackSending || !feedbackText.trim() ? 0.5 : 1,
                    cursor: feedbackSending || !feedbackText.trim() ? 'not-allowed' : 'pointer',
                  }}
                  onClick={handleFeedbackSubmit}
                >
                  {feedbackSending ? 'Submitting...' : feedbackSubmitted ? 'Feedback sent' : 'Submit'}
                </button>
              </div>
            </div>

            {/* SECTION 10: ABOUT */}
            <div className="m" style={{ marginTop: '36px' }}>
              About
            </div>
            <div className="rule" style={{ alignItems: 'center' }}>
              <div
                style={{ cursor: 'pointer' }}
                onClick={() => {
                  if (typeof navigator !== 'undefined' && navigator.clipboard) {
                    navigator.clipboard.writeText(`Claimr v${getCurrentNativeVersion()}`);
                  }
                  setVersionCopied(true);
                  setTimeout(() => setVersionCopied(false), 2000);
                }}
              >
                <div style={{ fontSize: '18px', fontWeight: 800, letterSpacing: '-0.4px', fontFamily: "'Unbounded', sans-serif" }}>
                  Claimr
                </div>
                <div className="m" style={{ textTransform: 'none', letterSpacing: 0, font: "400 13px 'Plus Jakarta Sans', sans-serif" }}>
                  v{getCurrentNativeVersion()} {versionCopied ? '· Copied' : '· Click to copy'}
                </div>
              </div>
            </div>

            <div className="rule" style={{ alignItems: 'center' }}>
              <div>
                <span style={{ fontSize: '15px', fontWeight: 600 }}>What's new</span>
                <div className="m" style={{ textTransform: 'none', letterSpacing: 0, font: "400 13px 'Plus Jakarta Sans', sans-serif" }}>
                  Release notes and latest improvements
                </div>
              </div>
              <a
                href={updateInfo?.releaseUrl || 'https://github.com/EklavyaAhuja/claimr/releases'}
                target="_blank"
                rel="noopener noreferrer"
                className="btn o"
                style={{ padding: '6px 14px', fontSize: '12px', fontWeight: 600 }}
              >
                ↗
              </a>
            </div>

            <div className="rule" style={{ alignItems: 'center' }}>
              <div>
                <span style={{ fontSize: '15px', fontWeight: 600 }}>Join our Discord</span>
                <div className="m" style={{ textTransform: 'none', letterSpacing: 0, font: "400 13px 'Plus Jakarta Sans', sans-serif" }}>
                  Instant #free-games drop bot + early alerts
                </div>
              </div>
              <a
                href={DISCORD_INVITE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="btn o"
                style={{ padding: '6px 14px', fontSize: '12px', fontWeight: 600 }}
              >
                ↗
              </a>
            </div>

            <div className="rule" style={{ alignItems: 'center' }}>
              <div>
                <span style={{ fontSize: '15px', fontWeight: 600 }}>Support on Ko-fi</span>
                <div className="m" style={{ textTransform: 'none', letterSpacing: 0, font: "400 13px 'Plus Jakarta Sans', sans-serif" }}>
                  Help cover server and notification costs
                </div>
              </div>
              <a
                href="https://ko-fi.com/eklavyaahuja"
                target="_blank"
                rel="noopener noreferrer"
                className="btn o"
                style={{ padding: '6px 14px', fontSize: '12px', fontWeight: 600 }}
              >
                ↗
              </a>
            </div>
          </section>
        )}

        {/* 6. PRIME GAMING VIEW (#prime) */}
        {route === 'prime' && (
          <div>
            <div style={{ padding: '36px 0 16px' }}>
              <a
                href="#home"
                className="m"
                onClick={(e) => {
                  e.preventDefault();
                  navigateTo('home');
                }}
              >
                &larr; Back
              </a>
            </div>
            <section style={{ maxWidth: '640px', padding: '16px 0 32px' }}>
              <div className="row">
                <span className="ic">P</span>
                <span className="m" style={{ color: 'var(--tx)' }}>
                  Prime Gaming
                </span>
              </div>
              <h1
                className="s"
                style={{
                  fontSize: 'clamp(44px, 6vw, 72px)',
                  lineHeight: 1,
                  margin: '14px 0 8px',
                  fontWeight: 400,
                }}
              >
                Prime Gaming
              </h1>
              <p style={{ color: 'var(--mu)', margin: '0 0 20px' }}>Included with Prime</p>

              <div className="rule">
                <span className="m">Requires</span>
                <span>Amazon Prime membership</span>
              </div>

              <p style={{ color: 'var(--mu)', margin: '20px 0 24px', fontSize: '15px' }}>
                Select a game below to view details and open its claim page, or browse everything on Prime Gaming.
              </p>

              <a
                href={PRIME_GAMING_CONFIG.PRIMARY_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="btn"
              >
                Open Prime Gaming
              </a>
            </section>

            <section style={{ paddingBottom: '64px' }}>
              <span className="m" style={{ display: 'block', margin: '8px 0 18px' }}>
                {primeGames.length > 0
                  ? `Available with Prime (${primeGames.length})`
                  : 'Currently free on Prime Gaming'}
              </span>
              {primeGames.length > 0 ? (
                <div className="grid">
                  {primeGames.map((g) => renderCard(g))}
                </div>
              ) : (
                <p style={{ color: 'var(--mu)', margin: 0, fontSize: '15px' }}>
                  Free PC games and in-game content rotate weekly. Open Prime Gaming to see the full list.
                </p>
              )}
            </section>
          </div>
        )}

        {/* 7. GAME DETAIL VIEW (#game/:id) */}
        {route === 'game' && (
          <div>
            {game ? (
              <div>
                <div style={{ paddingTop: '36px', paddingBottom: '12px' }}>
                  <a
                    href={`#${gameOriginRoute}`}
                    className="m"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateTo(gameOriginRoute);
                    }}
                  >
                    &larr; Back to {gameOriginRoute === 'home' ? 'Home' : gameOriginRoute === 'vault' ? 'Vault' : gameOriginRoute === 'prime' ? 'Prime Gaming' : 'Feed'}
                  </a>
                </div>
                {((!!game.is18Plus || !!game.isNsfw) && !dealsStore.is18PlusRevealed(game.id) && !alwaysShow18Plus) ? (
                  <div
                    style={{
                      maxWidth: '520px',
                      margin: '56px auto',
                      padding: '40px 32px',
                      backgroundColor: 'rgba(255, 255, 255, 0.02)',
                      border: '1px solid rgba(255, 59, 48, 0.25)',
                      borderRadius: '16px',
                      textAlign: 'center',
                    }}
                  >
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        padding: '4px 12px',
                        borderRadius: '16px',
                        backgroundColor: 'rgba(255, 59, 48, 0.15)',
                        color: '#FF3B30',
                        fontSize: '11px',
                        fontWeight: 700,
                        letterSpacing: '0.08em',
                        marginBottom: '16px',
                        border: '1px solid rgba(255, 59, 48, 0.3)',
                      }}
                    >
                      18+ MATURE CONTENT
                    </div>
                    <h2 className="s" style={{ fontSize: '28px', margin: '0 0 12px' }}>
                      Age-Restricted Drop
                    </h2>
                    <p style={{ color: 'var(--mu)', fontSize: '14px', lineHeight: 1.6, marginBottom: '28px' }}>
                      This title is rated 18+ / Mature and may contain graphic violence, suggestive themes, mature language, or adult content. Do you want to view this game?
                    </p>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', width: '100%', maxWidth: '300px', margin: '0 auto' }}>
                      <button
                        className="btn"
                        style={{ width: '100%', padding: '12px 20px', fontSize: '14px', fontWeight: 600 }}
                        onClick={() => {
                          dealsStore.reveal18PlusDeal(game.id);
                          setAlwaysShow18Plus(dealsStore.getAlwaysShow18Plus());
                        }}
                      >
                        Yes, Show Game
                      </button>
                      <button
                        className="btn o"
                        style={{ width: '100%', padding: '10px 20px', fontSize: '13px' }}
                        onClick={() => {
                          handleToggleAlwaysShow18Plus();
                        }}
                      >
                        Always show 18+ content
                      </button>
                      <button
                        className="btn g"
                        style={{ width: '100%', padding: '10px 20px', fontSize: '13px' }}
                        onClick={() => navigateTo('feed')}
                      >
                        Not now / Go back
                      </button>
                    </div>
                  </div>
                ) : (
                <section className="cols">
                  {/* LEFT: ARTWORK, VIDEO TRAILER & REAL SCREENSHOTS, PROSE */}
                  <div style={{ minWidth: 0 }}>
                    {(() => {
                      const coverImgSrc = game.resolvedImage || game.bannerImage || game.image;
                      return (
                        <div
                          style={{
                            position: 'relative',
                            aspectRatio: '16/9',
                            width: '100%',
                            borderRadius: '12px',
                            overflow: 'hidden',
                            border: '1px solid var(--hl)',
                            backgroundColor: '#09090B',
                          }}
                        >
                          {coverImgSrc ? (
                            <img
                              src={coverImgSrc}
                              alt={game.title}
                              style={{
                                width: '100%',
                                height: '100%',
                                objectFit: 'cover',
                                objectPosition: 'center',
                                display: 'block',
                              }}
                            />
                          ) : (
                            <div className="art-fallback">
                              <StoreLogo store={game.platform || game.source} size={48} />
                              <span className="art-fallback-title" style={{ fontSize: '20px' }}>
                                {cleanDisplayTitle(game.title, Boolean(game.hasAdminOverride || game.isCustomAdmin))}
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* MEDIA STRIP (Only shown when trailer or screenshots actually exist) */}
                    {Boolean((gameTrailer && gameTrailer.url) || (gameScreenshots && gameScreenshots.length > 0)) && (
                      <div style={{ marginTop: '16px', marginBottom: '8px', width: '100%' }}>
                        <div id="media-strip-scroll" className="media">
                          {/* Trailer tile */}
                          {gameTrailer && gameTrailer.url ? (
                            <div
                              className="tile v dock-zoom"
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                backgroundColor: '#0A0A0C',
                              }}
                              onClick={() => {
                                setFullscreenTrailerUrl(gameTrailer.url);
                              }}
                              title="Play official trailer in fullscreen"
                            >
                              <img
                                src={gameTrailer.thumbnail || game.resolvedImage || game.bannerImage || game.image}
                                alt="Trailer thumbnail"
                                style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'center', opacity: 0.8 }}
                              />
                              <span className="pl">&#9654; Trailer</span>
                            </div>
                          ) : null}

                          {/* Screenshot tiles */}
                          {gameScreenshots.map((item: any, idx: number) => {
                            const sUrl = typeof item === 'string' ? item : (item?.path_thumbnail || item?.path_full || '');
                            if (!sUrl) return null;
                            return (
                              <div
                                key={idx}
                                className="tile dock-zoom"
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  backgroundColor: '#0A0A0C',
                                }}
                                onClick={() => {
                                  setLightboxImageIndex(idx);
                                  setLightboxZoom(1);
                                }}
                              >
                                <img
                                  src={sUrl}
                                  alt={`screenshot ${idx + 1}`}
                                  style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'center', display: 'block' }}
                                />
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* QUICK TAKE */}
                    {game.quickTake && !/^(?:claim|grab|get|download)\b.*\bfree\b.*(?:limited\s*time|while\s*it\s*lasts|before\s*it\s*(?:expires|ends))?\.?$/i.test(game.quickTake.trim()) ? (
                      <div
                        style={{
                          marginTop: Boolean((gameTrailer && gameTrailer.url) || (gameScreenshots && gameScreenshots.length > 0)) ? '26px' : '22px',
                          paddingLeft: '16px',
                          paddingTop: '2px',
                          paddingBottom: '2px',
                          borderLeft: '2px solid #34D399',
                        }}
                      >
                        <span className="m" style={{ display: 'block', marginBottom: '7px', color: '#34D399', fontSize: '10.5px', letterSpacing: '0.1em' }}>
                          Quick take
                        </span>
                        <p className="detail-prose" style={{ margin: 0, color: '#EDEDEB', fontSize: '16.5px', fontWeight: 500, letterSpacing: '-0.01em', lineHeight: 1.55 }}>
                          {cleanFormatting(game.quickTake)}
                        </p>
                      </div>
                    ) : null}

                    {/* ABOUT THIS GAME */}
                    <div
                      style={{
                        marginTop: '24px',
                        paddingTop: '22px',
                        borderTop: '1px solid var(--hl)',
                      }}
                    >
                      <span className="m" style={{ display: 'block', marginBottom: '10px', fontSize: '10.5px', letterSpacing: '0.1em' }}>
                        About this game
                      </span>
                      <p className="detail-prose" style={{ margin: 0, color: '#B4B4BC', whiteSpace: 'pre-line', lineHeight: 1.65, fontSize: '15px' }}>
                        {cleanFormatting((() => {
                          const titleNorm = String(game.title || '').trim().toLowerCase();
                          const aboutStr = String(game.aboutGame || '').trim();
                          const hasRealAbout = Boolean(aboutStr && aboutStr.toLowerCase() !== titleNorm && aboutStr.length > titleNorm.length + 5);
                          return (
                            (hasRealAbout ? aboutStr : '') ||
                            game.steamDescription ||
                            (game.description && game.description.trim().toLowerCase() !== titleNorm ? game.description : '') ||
                            aboutStr ||
                            `${cleanDisplayTitle(game.title, Boolean(game.hasAdminOverride || game.isCustomAdmin))} is currently available for free claim on ${getStoreDisplayName(game.platform || game.source)}. Add it to your collection before the promotion concludes.`
                          );
                        })())}
                      </p>
                    </div>

                    {/* HOW TO CLAIM */}
                    {(game.claimSteps && game.claimSteps.length > 0) || game.instructions ? (
                      <div
                        style={{
                          marginTop: '24px',
                          paddingTop: '22px',
                          borderTop: '1px solid var(--hl)',
                        }}
                      >
                        <span className="m" style={{ display: 'block', marginBottom: '12px', fontSize: '10.5px', letterSpacing: '0.1em' }}>
                          How to claim
                        </span>
                        {(() => {
                          const stepsList =
                            game.claimSteps && game.claimSteps.length > 0 && !(game as any).isCustomAdmin
                              ? game.claimSteps
                              : String(game.instructions || '')
                                  .split(/\r?\n+/)
                                  .map((line) => line.replace(/^\s*\d+[.)]\s*/, '').trim())
                                  .filter(Boolean);
                          if (stepsList.length === 0) return null;
                          return (
                            <div style={{ display: 'flex', flexDirection: 'column' }}>
                              {stepsList.map((step, i) => (
                                <div
                                  key={i}
                                  style={{
                                    display: 'grid',
                                    gridTemplateColumns: '28px minmax(0, 1fr)',
                                    gap: '12px',
                                    alignItems: 'baseline',
                                    padding: '11px 0',
                                    borderTop: i === 0 ? 'none' : '1px solid #161618',
                                  }}
                                >
                                  <span
                                    style={{
                                      fontFamily: "'JetBrains Mono', ui-monospace, monospace",
                                      fontSize: '11.5px',
                                      fontWeight: 700,
                                      color: '#34D399',
                                      letterSpacing: '0.04em',
                                    }}
                                  >
                                    {String(i + 1).padStart(2, '0')}
                                  </span>
                                  <span style={{ color: '#EDEDEB', fontSize: '14.5px', lineHeight: 1.55 }}>
                                    {cleanFormatting(step)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          );
                        })()}
                      </div>
                    ) : null}
                  </div>

                  {/* RIGHT COLUMN: TAGS, TITLE, RATING, COUNTDOWN, PRICE, CLAIM BUTTON (Above Fold, Sticky) */}
                  <aside className="detail-aside">
                    {/* TAG LINE (Content type only shown if NOT a regular game) */}
                    <div className="row" style={{ gap: '6px', alignItems: 'center', marginBottom: '12px' }}>
                      {(game.id.startsWith('epic_upcoming_') || (game.createdAt && game.createdAt > Date.now())) && (
                        <>
                          <span className="m" style={{ color: '#F59E0B', fontWeight: 700 }}>UPCOMING</span>
                          <span className="tag-sep">&middot;</span>
                        </>
                      )}
                      {formatTypeBadge(game.type).label !== 'GAME' && (
                        <>
                          <span className="m">{formatTypeBadge(game.type).label}</span>
                          <span className="tag-sep">&middot;</span>
                        </>
                      )}
                      <span className="m">
                        {game.isEntryRequired || game.claimMethod === 'tasks' ? 'TASKS' : 'ONE-CLICK'}
                      </span>
                      <span className="tag-sep">&middot;</span>
                      <StoreLogo store={game.platform || game.source} size={13} />
                      <span className="m">{getStoreDisplayName(game.platform || game.source)}</span>
                    </div>

                    <h1
                      className="s"
                      style={{
                        fontSize: 'clamp(32px, 3.5vw, 44px)',
                        fontWeight: 700,
                        lineHeight: 1.1,
                        margin: '0 0 10px',
                        letterSpacing: '-0.02em',
                      }}
                    >
                      {cleanDisplayTitle(game.title, Boolean(game.hasAdminOverride || game.isCustomAdmin))}
                    </h1>

                    {/* RATING: Plain text under title, unboxed, not clickable, reviews same size as % */}
                    {(() => {
                      const effectiveSteam = typeof game.steamRatingPercent === 'number' && game.steamRatingPercent > 0 ? game.steamRatingPercent : null;
                      const reviewDesc = cleanReviewScoreLabel(game.reviewScore, effectiveSteam) ?? null;
                      const hasSteam = effectiveSteam !== null || reviewDesc !== null;

                      if (hasSteam) {
                        return (
                          <div style={{ margin: '0 0 18px', fontSize: '14px', color: 'var(--mu)', textAlign: 'left', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <span style={{ color: getScoreColor(effectiveSteam || 80), fontWeight: 600 }}>
                              {effectiveSteam !== null ? `${effectiveSteam}% positive` : reviewDesc}
                            </span>
                            {game.steamReviewCount ? (
                              <>
                                <span style={{ color: 'var(--bd)' }}>&middot;</span>
                                <span>{game.steamReviewCount.toLocaleString()} reviews on Steam</span>
                              </>
                            ) : null}
                          </div>
                        );
                      }

                      if (game.metacriticScore && game.metacriticScore > 0) {
                        return (
                          <div style={{ margin: '0 0 18px', fontSize: '14px', color: 'var(--mu)', textAlign: 'left' }}>
                            <span style={{ color: getScoreColor(game.metacriticScore), fontWeight: 600 }}>
                              {game.metacriticScore}/100 Metascore
                            </span>
                          </div>
                        );
                      }

                      return null;
                    })()}

                    {/* COUNTDOWN (if active promotion has an end date, or upcoming promotion has start date) */}
                    {(game.endDate || (game.createdAt && game.createdAt > Date.now())) && (
                      <DesktopDetailCountdown endDate={game.endDate} createdAt={game.createdAt} isHot={isHot(game)} />
                    )}

                    {/* PRICE HERO ELEMENT (Strongest element in panel, #10B981, original struck through, quiet sentence only if paid before) */}
                    {(() => {
                      const cleanPrice = getCleanPrice(game);
                      const hasOldPrice = Boolean(
                        cleanPrice.original &&
                        cleanPrice.original !== 'Free' &&
                        cleanPrice.original !== 'FREE' &&
                        cleanPrice.original !== 'N/A'
                      );

                      return (
                        <div style={{ margin: '18px 0 24px' }}>
                          <div style={{ display: 'flex', alignItems: 'baseline', gap: '14px', flexWrap: 'wrap' }}>
                            <span
                              style={{
                                fontSize: 'clamp(36px, 4vw, 44px)',
                                fontWeight: 800,
                                color: '#10B981',
                                letterSpacing: '-0.02em',
                                lineHeight: 1,
                              }}
                            >
                              FREE
                            </span>
                            {hasOldPrice && (
                              <span
                                style={{
                                  fontSize: '20px',
                                  color: 'var(--mu)',
                                  textDecoration: 'line-through',
                                  fontWeight: 400,
                                }}
                              >
                                {cleanPrice.original}
                              </span>
                            )}
                          </div>
                          {hasOldPrice && (
                            <p style={{ margin: '6px 0 0', fontSize: '13px', color: 'var(--mu)', fontWeight: 400, lineHeight: 1.4 }}>
                              Keep forever in your library when claimed during this promotion.
                            </p>
                          )}
                        </div>
                      );
                    })()}

                    {/* PROMINENT CLAIM ACTION BUTTON(S) + SMALL STORE TEXT LINK BELOW */}
                    {(() => {
                      const isMobileEpic = isEpicMobileDeal(game);
                      const epicMobile = isMobileEpic
                        ? ((game.androidUrl && game.iosUrl)
                            ? { androidUrl: game.androidUrl, iosUrl: game.iosUrl }
                            : resolveEpicMobileUrls(game.title, game.giveawayUrl || game.url, (game.instructions || '') + ' ' + (game.description || ''), game.platform))
                        : null;

                      if (epicMobile?.androidUrl && epicMobile?.iosUrl) {
                        return (
                          <div style={{ margin: '20px 0 28px' }}>
                            {isClaimed(game.id) ? (
                              <div style={{ display: 'flex', gap: '10px' }}>
                                <a
                                  href={epicMobile.androidUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="btn"
                                  style={{ flex: 1, padding: '16px 18px', fontSize: '14px', fontWeight: 700, background: '#ffffff', color: '#000000', textDecoration: 'none', textAlign: 'center' }}
                                  onClick={(e) => triggerSpark(e, '#C084FC', 'loot')}
                                >
                                  Claimed (Android)
                                </a>
                                <a
                                  href={epicMobile.iosUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="btn"
                                  style={{ flex: 1, padding: '16px 18px', fontSize: '14px', fontWeight: 700, background: '#ffffff', color: '#000000', textDecoration: 'none', textAlign: 'center' }}
                                  onClick={(e) => triggerSpark(e, '#C084FC', 'loot')}
                                >
                                  Claimed (iOS)
                                </a>
                              </div>
                            ) : (
                              <div style={{ display: 'flex', gap: '10px' }}>
                                <a
                                  href={epicMobile.androidUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="btn"
                                  style={{ flex: 1, padding: '16px 18px', fontSize: '14px', fontWeight: 700, background: '#ffffff', color: '#000000', textDecoration: 'none', textAlign: 'center' }}
                                  onClick={(e) => {
                                    triggerSpark(e, '#FFD700', 'loot');
                                    setPendingClaimDealId(game.id);
                                  }}
                                >
                                  Claim (Android)
                                </a>
                                <a
                                  href={epicMobile.iosUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="btn"
                                  style={{ flex: 1, padding: '16px 18px', fontSize: '14px', fontWeight: 700, background: '#ffffff', color: '#000000', textDecoration: 'none', textAlign: 'center' }}
                                  onClick={(e) => {
                                    triggerSpark(e, '#FFD700', 'loot');
                                    setPendingClaimDealId(game.id);
                                  }}
                                >
                                  Claim (iOS)
                                </a>
                              </div>
                            )}

                            {/* Minimalist Manual Claim / Unclaim Action */}
                            <div style={{ textAlign: 'center', marginTop: '14px' }}>
                              {isClaimed(game.id) ? (
                                <span style={{ fontSize: '13px', color: 'var(--mu)' }}>
                                  Claimed &middot;{' '}
                                  <button
                                    type="button"
                                    style={{
                                      background: 'none',
                                      border: 'none',
                                      padding: 0,
                                      color: 'var(--tx)',
                                      fontSize: '13px',
                                      fontWeight: 600,
                                      textDecoration: 'underline',
                                      cursor: 'pointer',
                                      transition: 'color 0.15s ease',
                                    }}
                                    onMouseEnter={(e) => (e.currentTarget.style.color = '#EF4444')}
                                    onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--tx)')}
                                    onClick={async (e) => {
                                      triggerSpark(e, '#EF4444', 'loot');
                                      await dealsStore.unclaimDeal(game.id, game.title);
                                    }}
                                  >
                                    Undo
                                  </button>
                                </span>
                              ) : (
                                <span style={{ fontSize: '13px', color: 'var(--mu)' }}>
                                  Already claimed?{' '}
                                  <button
                                    type="button"
                                    style={{
                                      background: 'none',
                                      border: 'none',
                                      padding: 0,
                                      color: 'var(--tx)',
                                      fontSize: '13px',
                                      fontWeight: 600,
                                      textDecoration: 'underline',
                                      cursor: 'pointer',
                                      transition: 'color 0.15s ease',
                                    }}
                                    onMouseEnter={(e) => (e.currentTarget.style.color = '#10B981')}
                                    onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--tx)')}
                                    onClick={async (e) => {
                                      triggerSpark(e, '#10B981', 'loot');
                                      await dealsStore.claimDeal(game);
                                    }}
                                  >
                                    Mark as claimed
                                  </button>
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      }

                      const rawDetailUrl = game.giveawayUrl || game.storeUrl || game.url || '#';
                      const detailClaimUrl = rawDetailUrl && rawDetailUrl !== '#' && !rawDetailUrl.startsWith('http') ? `https://${rawDetailUrl}` : rawDetailUrl;
                      const isUpcoming = Boolean(game.id.startsWith('epic_upcoming_') || (game.createdAt && game.createdAt > Date.now()));

                      if (isUpcoming) {
                        return (
                          <div style={{ margin: '20px 0 28px' }}>
                            <a
                              href={detailClaimUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn"
                              style={{ display: 'block', width: '100%', padding: '16px 24px', fontSize: '15px', fontWeight: 700, textDecoration: 'none', textAlign: 'center', background: '#ffffff', color: '#000000' }}
                              onClick={(e) => triggerSpark(e, '#FFD700', 'loot')}
                            >
                              Starts Soon &middot; Preview on {getStoreDisplayName(game.platform || game.source)} &rarr;
                            </a>
                            <div style={{ textAlign: 'center', marginTop: '12px' }}>
                              <span style={{ fontSize: '12px', color: 'var(--mu)' }}>
                                This game will become free to keep forever once the countdown reaches zero.
                              </span>
                            </div>
                            {game.steamUrl && (
                              <div style={{ textAlign: 'center', marginTop: '12px' }}>
                                <a
                                  href={game.steamUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  style={{
                                    fontSize: '13px',
                                    color: 'var(--mu)',
                                    textDecoration: 'none',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    transition: 'color 0.2s',
                                  }}
                                  onMouseEnter={(e) => (e.currentTarget.style.color = '#EDEDEB')}
                                  onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--mu)')}
                                >
                                  <StoreLogo store="steam" size={13} />
                                  <span>View on Steam</span>
                                </a>
                              </div>
                            )}
                          </div>
                        );
                      }

                      return (
                        <div style={{ margin: '20px 0 28px' }}>
                          {isClaimed(game.id) ? (
                            <a
                              href={detailClaimUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn"
                              style={{ display: 'block', width: '100%', padding: '16px 24px', fontSize: '15px', fontWeight: 700, textDecoration: 'none', textAlign: 'center', background: '#ffffff', color: '#000000' }}
                              onClick={(e) => triggerSpark(e, '#C084FC', 'loot')}
                            >
                              Claimed
                            </a>
                          ) : (
                            <a
                              href={detailClaimUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn"
                              style={{ display: 'block', width: '100%', padding: '16px 24px', fontSize: '15px', fontWeight: 700, textDecoration: 'none', textAlign: 'center', background: '#ffffff', color: '#000000' }}
                              onClick={(e) => {
                                triggerSpark(e, '#FFD700', 'loot');
                                setPendingClaimDealId(game.id);
                              }}
                            >
                              {getClaimCtaLabel(game)}
                            </a>
                          )}

                          {/* Minimalist Manual Claim / Unclaim Action */}
                          <div style={{ textAlign: 'center', marginTop: '14px' }}>
                            {isClaimed(game.id) ? (
                              <div>
                                <span style={{ fontSize: '13px', color: 'var(--mu)' }}>
                                  Claimed &middot;{' '}
                                  <button
                                    type="button"
                                    style={{
                                      background: 'none',
                                      border: 'none',
                                      padding: 0,
                                      color: 'var(--tx)',
                                      fontSize: '13px',
                                      fontWeight: 600,
                                      textDecoration: 'underline',
                                      cursor: 'pointer',
                                      transition: 'color 0.15s ease',
                                    }}
                                    onMouseEnter={(e) => (e.currentTarget.style.color = '#EF4444')}
                                    onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--tx)')}
                                    onClick={async (e) => {
                                      triggerSpark(e, '#EF4444', 'loot');
                                      await dealsStore.unclaimDeal(game.id, game.title);
                                    }}
                                  >
                                    Undo
                                  </button>
                                </span>
                              </div>
                            ) : (
                              <span style={{ fontSize: '13px', color: 'var(--mu)' }}>
                                Already claimed?{' '}
                                <button
                                  type="button"
                                  style={{
                                    background: 'none',
                                    border: 'none',
                                    padding: 0,
                                    color: 'var(--tx)',
                                    fontSize: '13px',
                                    fontWeight: 600,
                                    textDecoration: 'underline',
                                    cursor: 'pointer',
                                    transition: 'color 0.15s ease',
                                  }}
                                  onMouseEnter={(e) => (e.currentTarget.style.color = '#10B981')}
                                  onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--tx)')}
                                  onClick={async (e) => {
                                    triggerSpark(e, '#10B981', 'loot');
                                    await dealsStore.claimDeal(game);
                                  }}
                                >
                                  Mark as claimed
                                </button>
                              </span>
                            )}
                          </div>

                          {/* Secondary store link with Steam icon and no arrow */}
                          {game.steamUrl && (
                            <div style={{ textAlign: 'center', marginTop: '12px' }}>
                              <a
                                href={game.steamUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{
                                  fontSize: '13px',
                                  color: 'var(--mu)',
                                  textDecoration: 'none',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '6px',
                                  transition: 'color var(--ma-fast) ease',
                                }}
                                onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--tx)')}
                                onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--mu)')}
                              >
                                <StoreLogo store="steam" size={13} />
                                <span>View on Steam</span>
                              </a>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* STATS STRIP: Metacritic (if no Steam), Playtime, Claimed, Keys */}
                    {(() => {
                      const effectivePlaytime = game.playtimeFormatted || desktopPlaytime;
                      const hasPlaytime = !!effectivePlaytime;

                      const claimedCount = typeof game.claimedUsers === 'number' && game.claimedUsers > 0 ? game.claimedUsers : null;
                      const hasClaimed = claimedCount !== null;

                      const statMetrics: Array<{
                        id: string;
                        value: string;
                        label: string;
                        subLabel?: React.ReactNode;
                        color?: string;
                        glassText: string;
                      }> = [];

                      if (hasPlaytime) {
                        statMetrics.push({
                          id: 'playtime',
                          value: effectivePlaytime,
                          label: 'Median Playtime',
                          glassText: `Median Playtime: ${effectivePlaytime}`,
                        });
                      }

                      if (hasClaimed) {
                        statMetrics.push({
                          id: 'claimed',
                          value: claimedCount.toLocaleString(),
                          label: 'Claimed',
                          glassText: `${claimedCount.toLocaleString()} gamers claimed this drop`,
                        });
                      }

                      if (typeof game.remainingKeys === 'number' && game.remainingKeys > 0) {
                        const sub = game.requiredArp ? (
                          <>
                            <span style={{ color: '#A855F7' }}>{game.requiredArp} ARP</span> required{game.requiredTier ? ` · ${game.requiredTier}` : ''}
                          </>
                        ) : game.requiredTier ? (
                          game.requiredTier
                        ) : undefined;

                        statMetrics.push({
                          id: 'keys',
                          value: game.remainingKeys.toLocaleString(),
                          label: 'Keys Left',
                          subLabel: sub,
                          color: '#F59E0B',
                          glassText: `${game.remainingKeys.toLocaleString()} keys remaining${game.requiredArp ? ` (${game.requiredArp} ARP required)` : ''}`,
                        });
                      } else if (game.requiredArp) {
                        statMetrics.push({
                          id: 'arp',
                          value: `${game.requiredArp} ARP`,
                          label: 'Requirement',
                          subLabel: game.requiredTier || 'Arena Reward Points',
                          color: '#A855F7',
                          glassText: `Requires redeeming ${game.requiredArp} ARP to claim a key`,
                        });
                      }

                      if (statMetrics.length === 0) return null;

                      if (statMetrics.length === 1) {
                        return (
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              padding: '14px 18px',
                              backgroundColor: 'rgba(255, 255, 255, 0.04)',
                              backdropFilter: 'blur(16px)',
                              WebkitBackdropFilter: 'blur(16px)',
                              border: '1px solid rgba(255, 255, 255, 0.08)',
                              borderRadius: '12px',
                              marginBottom: '24px',
                              textAlign: 'center',
                            }}
                          >
                            <span
                              style={{
                                color: statMetrics[0].color || 'var(--tx)',
                                fontSize: '14px',
                                fontWeight: 600,
                              }}
                            >
                              {statMetrics[0].glassText}
                            </span>
                          </div>
                        );
                      }

                      return (
                        <div
                          className="stats"
                          style={{
                            gridTemplateColumns: `repeat(${statMetrics.length}, 1fr)`,
                            backgroundColor: 'rgba(255, 255, 255, 0.02)',
                            border: '1px solid var(--bd)',
                            borderRadius: '12px',
                            padding: '18px 12px',
                            marginBottom: '24px',
                          }}
                        >
                          {statMetrics.map((item, idx) => (
                            <div
                              key={item.id}
                              style={{
                                borderLeft: idx > 0 ? '1px solid var(--bd)' : 'none',
                                paddingLeft: idx > 0 ? '12px' : '0',
                                textAlign: 'center',
                              }}
                            >
                              <b
                                className="s"
                                style={{
                                  color: item.color || 'var(--tx)',
                                  fontSize: '20px',
                                  display: 'block',
                                  fontWeight: 700,
                                }}
                              >
                                {item.value}
                              </b>
                              <span className="m" style={{ color: 'var(--mu)', fontSize: '11px', marginTop: '2px', display: 'block' }}>
                                {item.label}
                              </span>
                              {item.subLabel && (
                                <span className="m" style={{ color: 'var(--mu)', fontSize: '9px', textTransform: 'none', letterSpacing: 0, marginTop: '2px', display: 'block' }}>
                                  {item.subLabel}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      );
                    })()}

                    {/* TIGHTENED DETAILS TABLE (Platform removed, smaller height, labels dimmer, values body size) */}
                    <div style={{ borderTop: '1px solid var(--hl)', marginTop: '20px' }}>
                      {(() => {
                        const isUpcoming = Boolean(game.id.startsWith('epic_upcoming_') || (game.createdAt && game.createdAt > Date.now()));
                        const rawDate = game.publishedAt || game.createdAt || game.firstSeenAt;
                        const startedDate = rawDate ? formatDisplayDate(rawDate) : null;
                        if (!startedDate) return null;
                        return (
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '16px', padding: '8px 0', borderBottom: '1px solid var(--hl)' }}>
                            <span style={{ fontSize: '12px', color: 'var(--dim)', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600 }}>
                              {isUpcoming ? 'Giveaway starts' : 'Giveaway started'}
                            </span>
                            <span style={{ fontSize: '14px', color: 'var(--tx)' }}>{startedDate}</span>
                          </div>
                        );
                      })()}
                      {game.developer && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '16px', padding: '8px 0', borderBottom: '1px solid var(--hl)' }}>
                          <span style={{ fontSize: '12px', color: 'var(--dim)', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600 }}>Developer</span>
                          <span style={{ fontSize: '14px', color: 'var(--tx)' }}>{game.developer}</span>
                        </div>
                      )}
                      {game.publisher && game.publisher !== game.developer && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '16px', padding: '8px 0', borderBottom: '1px solid var(--hl)' }}>
                          <span style={{ fontSize: '12px', color: 'var(--dim)', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600 }}>Publisher</span>
                          <span style={{ fontSize: '14px', color: 'var(--tx)' }}>{game.publisher}</span>
                        </div>
                      )}
                      {game.releaseDate && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '16px', padding: '8px 0', borderBottom: '1px solid var(--hl)' }}>
                          <span style={{ fontSize: '12px', color: 'var(--dim)', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600 }}>Release date</span>
                          <span style={{ fontSize: '14px', color: 'var(--tx)' }}>{game.releaseDate}</span>
                        </div>
                      )}
                      {game.genres && game.genres.length > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '16px', padding: '8px 0', borderBottom: '1px solid var(--hl)' }}>
                          <span style={{ fontSize: '12px', color: 'var(--dim)', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600 }}>Genres</span>
                          <span style={{ fontSize: '14px', color: 'var(--tx)' }}>{game.genres.join(', ')}</span>
                        </div>
                      )}
                    </div>
                  </aside>
                </section>
                )}
              </div>
            ) : (
              <div style={{ padding: '60px 0', textAlign: 'center' }}>
                <h1 className="s" style={{ fontSize: '48px' }}>
                  Game not found
                </h1>
                <p style={{ color: 'var(--mu)' }}>This giveaway may have expired or is no longer available.</p>
                <button className="btn" onClick={() => navigateTo('feed')}>
                  Back to feed
                </button>
              </div>
            )}
          </div>
        )}
      </main>

      {/* LIGHTBOX MODAL (mouse wheel zoom, double-click reset, arrow keys, escape) */}
      {lightboxImageIndex !== null && gameScreenshots.length > 0 && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0,0,0,0.92)',
            zIndex: 10000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            userSelect: 'none',
          }}
          onClick={() => {
            setLightboxImageIndex(null);
            setLightboxZoom(1);
          }}
          onWheel={(e) => {
            e.preventDefault();
            setLightboxZoom((prev) => Math.min(3, Math.max(1, prev + (e.deltaY < 0 ? 0.2 : -0.2))));
          }}
        >
          <div
            style={{ position: 'relative', maxWidth: '90vw', maxHeight: '90vh' }}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={() => setLightboxZoom((z) => (z > 1 ? 1 : 2))}
          >
            {/* Prev Screenshot Button */}
            {gameScreenshots.length > 1 && (
              <button
                type="button"
                className="lightbox-nav-btn prev"
                aria-label="Previous screenshot"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxImageIndex((prev) => (prev !== null && prev > 0 ? prev - 1 : gameScreenshots.length - 1));
                  setLightboxZoom(1);
                }}
              >
                ‹
              </button>
            )}

            <img
              src={
                typeof gameScreenshots[lightboxImageIndex] === 'string'
                  ? gameScreenshots[lightboxImageIndex]
                  : gameScreenshots[lightboxImageIndex]?.path_full || gameScreenshots[lightboxImageIndex]?.path_thumbnail
              }
              alt="Screenshot full view"
              style={{
                maxWidth: '90vw',
                maxHeight: '90vh',
                objectFit: 'contain',
                borderRadius: 'var(--r)',
                transform: `scale(${lightboxZoom})`,
                transition: 'transform 150ms ease',
                cursor: lightboxZoom > 1 ? 'zoom-out' : 'zoom-in',
              }}
            />

            {/* Next Screenshot Button */}
            {gameScreenshots.length > 1 && (
              <button
                type="button"
                className="lightbox-nav-btn next"
                aria-label="Next screenshot"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxImageIndex((prev) => (prev !== null && prev < gameScreenshots.length - 1 ? prev + 1 : 0));
                  setLightboxZoom(1);
                }}
              >
                ›
              </button>
            )}

            <button
              onClick={() => {
                setLightboxImageIndex(null);
                setLightboxZoom(1);
              }}
              style={{
                position: 'absolute',
                top: -40,
                right: 0,
                background: 'none',
                border: 0,
                color: '#EDEDEB',
                fontSize: '28px',
                cursor: 'pointer',
              }}
            >
              &times;
            </button>
          </div>
        </div>
      )}

      {/* FULLSCREEN TRAILER LIGHTBOX MODAL */}
      {fullscreenTrailerUrl && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 10001,
            backgroundColor: 'rgba(0, 0, 0, 0.95)',
            backdropFilter: 'blur(12px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
          }}
          onClick={() => setFullscreenTrailerUrl(null)}
        >
          <div
            style={{
              position: 'relative',
              width: '100%',
              maxWidth: '1100px',
              aspectRatio: '16/9',
              backgroundColor: '#000000',
              borderRadius: 'var(--r)',
              overflow: 'hidden',
              boxShadow: '0 24px 60px rgba(0,0,0,0.85)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <video
              src={fullscreenTrailerUrl}
              autoPlay
              controls
              playsInline
              style={{ width: '100%', height: '100%', objectFit: 'contain' }}
            />
            <button
              onClick={() => setFullscreenTrailerUrl(null)}
              aria-label="Close trailer"
              style={{
                position: 'absolute',
                top: 14,
                right: 14,
                zIndex: 10,
                background: 'rgba(15, 15, 16, 0.85)',
                border: '1px solid #3A3A3D',
                borderRadius: '50%',
                color: '#EDEDEB',
                width: '38px',
                height: '38px',
                fontSize: '22px',
                display: 'grid',
                placeItems: 'center',
                cursor: 'pointer',
              }}
            >
              &times;
            </button>
          </div>
        </div>
      )}

      {/* "DID YOU CLAIM IT?" BOTTOM SHEET */}
      {showClaimPrompt && pendingDeal && (
        <div id="sheet">
          <div className="wrap row" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
            <span>
              <span className="s" style={{ fontSize: '26px' }}>
                Did you claim it?
              </span>
              <br />
              <span style={{ color: 'var(--mu)' }}>
                Add {cleanDisplayTitle(pendingDeal.title, Boolean(pendingDeal.hasAdminOverride || pendingDeal.isCustomAdmin))} to your Vault to track your games and savings.
              </span>
            </span>
            <span className="row" style={{ gap: '12px' }}>
              <button
                className="btn g"
                onClick={() => setPendingClaimDealId(null)}
              >
                Not yet
              </button>
              <button
                className="btn"
                onClick={async () => {
                  const claimedTitle = cleanDisplayTitle(pendingDeal.title, Boolean(pendingDeal.hasAdminOverride || pendingDeal.isCustomAdmin));
                  await dealsStore.claimDeal(pendingDeal);
                  setPendingClaimDealId(null);
                  if (!hasNotifPermission) {
                    setClaimPromptData({ title: claimedTitle });
                  }
                }}
              >
                Yes, add to Vault
              </button>
            </span>
          </div>
        </div>
      )}

      {/* 1. CLAIM MOMENT DEAL ALERT PROMPT */}
      {claimPromptData && !hasNotifPermission && (
        <div className="claimr-floating-prompt" role="alertdialog" aria-label="Enable Deal Alerts">
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
            <div style={{ fontSize: '20px', lineHeight: 1, marginTop: '2px' }}>🔔</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: '14px', color: '#ffffff', marginBottom: '4px' }}>
                Grabbed {claimPromptData.title ? `"${claimPromptData.title}"` : 'this game'}?
              </div>
              <div style={{ fontSize: '12px', color: 'var(--mu)', lineHeight: 1.5, marginBottom: '12px' }}>
                Never miss the next free drop on Steam &amp; Epic. Turn on instant alerts before promotions end.
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <button
                  className="btn"
                  style={{ padding: '7px 16px', fontSize: '12px', fontWeight: 600 }}
                  onClick={() => {
                    setClaimPromptData(null);
                    handleDesktopEnableNotifs();
                  }}
                >
                  Turn on Alerts
                </button>
                <a
                  href={DISCORD_INVITE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn o"
                  style={{ padding: '7px 12px', fontSize: '12px', textDecoration: 'none' }}
                  onClick={() => setClaimPromptData(null)}
                >
                  Discord &rarr;
                </a>
                <button
                  className="btn o"
                  style={{ padding: '7px 12px', fontSize: '12px' }}
                  onClick={() => setClaimPromptData(null)}
                >
                  Not now
                </button>
              </div>
            </div>
            <button
              onClick={() => setClaimPromptData(null)}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--mu)',
                cursor: 'pointer',
                padding: '2px',
                fontSize: '14px',
              }}
              aria-label="Close"
            >
              &times;
            </button>
          </div>
        </div>
      )}

      {/* 2. GENTLE PERIODIC NOTIFICATION NUDGE (Non-annoying, max once every 3 days) */}
      {showPeriodicPrompt && !claimPromptData && !hasNotifPermission && (
        <div className="claimr-floating-prompt" role="alertdialog" aria-label="Free Game Alerts">
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
            <div style={{ fontSize: '20px', lineHeight: 1, marginTop: '2px' }}>🔔</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: '14px', color: '#ffffff', marginBottom: '4px' }}>
                Never miss a limited-time free game
              </div>
              <div style={{ fontSize: '12px', color: 'var(--mu)', lineHeight: 1.5, marginBottom: '12px' }}>
                Get notified the second verified drops go live on Steam, Epic Games, and GOG. Zero spam, real giveaways only.
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <button
                  className="btn"
                  style={{ padding: '7px 16px', fontSize: '12px', fontWeight: 600 }}
                  onClick={() => {
                    setShowPeriodicPrompt(false);
                    try {
                      localStorage.setItem('claimr_last_periodic_notif_prompt', Date.now().toString());
                    } catch {}
                    handleDesktopEnableNotifs();
                  }}
                >
                  Turn on Alerts
                </button>
                <a
                  href={DISCORD_INVITE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn o"
                  style={{ padding: '7px 12px', fontSize: '12px', textDecoration: 'none' }}
                  onClick={() => setShowPeriodicPrompt(false)}
                >
                  Discord &rarr;
                </a>
                <button
                  className="btn o"
                  style={{ padding: '7px 12px', fontSize: '12px' }}
                  onClick={() => {
                    setShowPeriodicPrompt(false);
                    try {
                      localStorage.setItem('claimr_last_periodic_notif_prompt', Date.now().toString());
                      sessionStorage.setItem('claimr_dismissed_periodic_notif_session', 'true');
                    } catch {}
                  }}
                >
                  Later
                </button>
              </div>
            </div>
            <button
              onClick={() => {
                setShowPeriodicPrompt(false);
                try {
                  localStorage.setItem('claimr_last_periodic_notif_prompt', Date.now().toString());
                  sessionStorage.setItem('claimr_dismissed_periodic_notif_session', 'true');
                } catch {}
              }}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--mu)',
                cursor: 'pointer',
                padding: '2px',
                fontSize: '14px',
              }}
              aria-label="Close"
            >
              &times;
            </button>
          </div>
        </div>
      )}

      {/* 3. BLOCKED NOTIFICATIONS UNBLOCK GUIDE MODAL (Hallmark Minimalist & Sleek) */}
      {showBlockedHelpModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.85)',
            backdropFilter: 'blur(28px)',
            WebkitBackdropFilter: 'blur(28px)',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
            animation: 'fadeIn 0.2s ease-out',
          }}
          onClick={() => setShowBlockedHelpModal(false)}
        >
          <div
            style={{
              backgroundColor: 'rgba(12, 12, 15, 0.96)',
              border: '1px solid rgba(255, 255, 255, 0.1)',
              borderRadius: '24px',
              maxWidth: '440px',
              width: '100%',
              padding: '32px 28px 26px',
              boxShadow: '0 32px 80px rgba(0, 0, 0, 0.95), 0 0 0 1px rgba(255, 255, 255, 0.05)',
              position: 'relative',
              display: 'flex',
              flexDirection: 'column',
              gap: '20px',
            }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="blocked-notif-title"
          >
            {/* Header with Icon, Title, and Close */}
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                <div
                  style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: '12px',
                    backgroundColor: 'rgba(255, 255, 255, 0.04)',
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#EDEDEB',
                    flexShrink: 0,
                  }}
                >
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                    <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                    <line x1="2" y1="2" x2="22" y2="22" />
                  </svg>
                </div>
                <div>
                  <h3
                    id="blocked-notif-title"
                    className="s"
                    style={{
                      fontSize: '19px',
                      fontWeight: 700,
                      margin: '0 0 4px',
                      color: '#EDEDEB',
                      letterSpacing: '-0.025em',
                      lineHeight: 1.2,
                    }}
                  >
                    Notifications Blocked
                  </h3>
                  <p style={{ fontSize: '13px', color: 'var(--mu)', margin: 0, lineHeight: 1.4 }}>
                    Browser permissions are preventing Claimr alerts
                  </p>
                </div>
              </div>
            </div>

            {/* Subtext info */}
            <p style={{ fontSize: '13px', lineHeight: 1.5, color: 'var(--mu)', margin: 0 }}>
              Browsers disallow websites from re-requesting alert permissions once blocked. You can re-enable alerts in two quick steps:
            </p>

            {/* Hallmark Minimal Steps Cards */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {/* Step 1 */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '14px',
                  backgroundColor: 'rgba(255, 255, 255, 0.025)',
                  border: '1px solid rgba(255, 255, 255, 0.07)',
                  borderRadius: '14px',
                  padding: '13px 15px',
                }}
              >
                <span
                  style={{
                    fontFamily: "'JetBrains Mono', monospace",
                    fontSize: '11px',
                    fontWeight: 700,
                    color: 'var(--dim)',
                    backgroundColor: 'rgba(255, 255, 255, 0.05)',
                    border: '1px solid rgba(255, 255, 255, 0.08)',
                    borderRadius: '6px',
                    padding: '3px 7px',
                    marginTop: '2px',
                    flexShrink: 0,
                    letterSpacing: '0.05em',
                  }}
                >
                  01
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: '13.5px', fontWeight: 600, color: '#EDEDEB', marginBottom: '2px', letterSpacing: '-0.01em' }}>
                    Open site settings
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--mu)', lineHeight: 1.4 }}>
                    Click the tune (settings) or lock icon in your browser address bar.
                  </div>
                </div>
              </div>

              {/* Step 2 */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '14px',
                  backgroundColor: 'rgba(255, 255, 255, 0.025)',
                  border: '1px solid rgba(255, 255, 255, 0.07)',
                  borderRadius: '14px',
                  padding: '13px 15px',
                }}
              >
                <span
                  style={{
                    fontFamily: "'JetBrains Mono', monospace",
                    fontSize: '11px',
                    fontWeight: 700,
                    color: 'var(--dim)',
                    backgroundColor: 'rgba(255, 255, 255, 0.05)',
                    border: '1px solid rgba(255, 255, 255, 0.08)',
                    borderRadius: '6px',
                    padding: '3px 7px',
                    marginTop: '2px',
                    flexShrink: 0,
                    letterSpacing: '0.05em',
                  }}
                >
                  02
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: '13.5px', fontWeight: 600, color: '#EDEDEB', marginBottom: '2px', letterSpacing: '-0.01em' }}>
                    Set Notifications to Allow
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--mu)', lineHeight: 1.4 }}>
                    Toggle the switch to &ldquo;Allow&rdquo; or click &ldquo;Reset permissions&rdquo;.
                  </div>
                </div>
              </div>
            </div>

            {/* Actions */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', marginTop: '4px', flexWrap: 'wrap' }}>
              <a
                href={DISCORD_INVITE_URL}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  color: '#A5B4FC',
                  fontSize: '12.5px',
                  fontWeight: 600,
                  textDecoration: 'none',
                }}
              >
                Get alerts on Discord instead &rarr;
              </a>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginLeft: 'auto' }}>
              <button
                type="button"
                onClick={() => setShowBlockedHelpModal(false)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--mu)',
                  fontSize: '13px',
                  cursor: 'pointer',
                  padding: '8px 14px',
                  borderRadius: '8px',
                  transition: 'color 0.15s ease',
                  letterSpacing: '0.01em',
                }}
                onMouseEnter={(e) => (e.currentTarget.style.color = '#EDEDEB')}
                onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--mu)')}
              >
                Dismiss
              </button>
              <button
                type="button"
                onClick={() => {
                  if (typeof window !== 'undefined') {
                    window.location.reload();
                  }
                }}
                style={{
                  backgroundColor: '#EDEDEB',
                  color: '#000000',
                  border: 'none',
                  borderRadius: '10px',
                  padding: '9px 20px',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  transition: 'transform 0.15s ease, opacity 0.15s ease',
                  letterSpacing: '-0.01em',
                  boxShadow: '0 2px 10px rgba(255, 255, 255, 0.12)',
                }}
                onMouseEnter={(e) => (e.currentTarget.style.opacity = '0.92')}
                onMouseLeave={(e) => (e.currentTarget.style.opacity = '1')}
              >
                Reload Page
              </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 4. FIRST LAUNCH PERSONALIZATION ONBOARDING MODAL (Sleek Minimalistic Skiper-UI / Vanish Input) */}
      {showOnboarding && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Welcome to Claimr"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            backgroundColor: 'rgba(0, 0, 0, 0.88)',
            backdropFilter: 'blur(28px)',
            WebkitBackdropFilter: 'blur(28px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
            animation: 'fadeIn 0.25s ease-out',
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '460px',
              backgroundColor: 'rgba(12, 12, 15, 0.92)',
              border: '1px solid rgba(255, 255, 255, 0.12)',
              borderRadius: '28px',
              padding: '44px 36px 36px',
              boxShadow: '0 30px 80px rgba(0, 0, 0, 0.95), 0 0 50px rgba(255, 255, 255, 0.03)',
              textAlign: 'center',
              position: 'relative',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
            }}
          >
            {/* Ambient subtle logo glow */}
            <div style={{ position: 'relative', marginBottom: '20px' }}>
              <div
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  inset: '-10px',
                  background: 'radial-gradient(circle, rgba(16, 185, 129, 0.28) 0%, transparent 70%)',
                  borderRadius: '50%',
                  filter: 'blur(16px)',
                  pointerEvents: 'none',
                }}
              />
              <img
                src="/Icon_Latest.png"
                alt="Claimr"
                style={{
                  position: 'relative',
                  width: '58px',
                  height: '58px',
                  borderRadius: '14px',
                  boxShadow: '0 10px 25px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(255, 255, 255, 0.14)',
                  display: 'block',
                }}
              />
            </div>

            {/* Title & subtitle */}
            <h2
              className="s"
              style={{
                fontSize: '26px',
                fontWeight: 700,
                margin: '0 0 8px',
                color: '#EDEDEB',
                letterSpacing: '-0.025em',
                lineHeight: 1.2,
              }}
            >
              What should we call you?
            </h2>
            <p
              style={{
                fontSize: '14px',
                color: 'var(--mu)',
                margin: '0 0 28px',
                lineHeight: 1.5,
                maxWidth: '340px',
              }}
            >
              Enter your name or gamer tag to personalize your giveaways feed.
            </p>

            {/* Skiper-UI / VanishForm PlaceholdersAndVanishInput Component */}
            <div style={{ width: '100%', marginBottom: '20px' }}>
              <PlaceholdersAndVanishInput
                placeholders={[
                  'Enter your name...',
                  'GhostHunter',
                  'ShadowWalker',
                  'PixelHero',
                  'Commander',
                  'Alex',
                  'Valkyrie',
                ]}
                value={onboardingInput}
                onChange={(e) => setOnboardingInput(e.target.value)}
                onSubmit={(submitted) => handleCompleteOnboarding(submitted)}
                maxLength={20}
              />
            </div>

            {/* Bottom Actions */}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
              <button
                type="button"
                onClick={handleSkipOnboarding}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--mu)',
                  fontSize: '13px',
                  cursor: 'pointer',
                  padding: '6px 12px',
                  borderRadius: '6px',
                  transition: 'color 0.15s ease',
                  textDecoration: 'none',
                  letterSpacing: '0.01em',
                }}
                onMouseEnter={(e) => (e.currentTarget.style.color = '#EDEDEB')}
                onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--mu)')}
              >
                Skip for now &rarr;
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
