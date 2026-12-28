import React, { useEffect, useMemo, useRef, useState } from 'react';
import { dealsStore } from '../services/dealsStore';
import { Deal } from '../models/Deal';
import { cleanDisplayTitle } from '../utils/dealUtils';
import { NoiseBackground } from './ui/noise-background';
import { ParallaxSpeedSlider, ParallaxSlideItem } from './ui/parallax-speed-slider';

interface ClaimrEditorialLandingProps {
  onLaunchApp: () => void;
  onNavigate?: (route: 'home' | 'feed' | 'vault' | 'alerts' | 'settings') => void;
}

interface HeroCard {
  id: string;
  title: string;
  store: string;
  worth?: string;
  price: string;
  tag: string;
  image?: string;
  isLive?: boolean;
}

// Curated Hero 3D Carousel: 8 marquee blockbusters from Epic & Steam giveaways (first-class first impression!)
const FALLBACK_HERO_CARDS: HeroCard[] = [
  {
    id: 'arkham-knight',
    title: 'Batman: Arkham Knight',
    store: 'Epic Games',
    worth: '$19.99',
    price: 'FREE',
    tag: 'PAST DROP',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/208650/header.jpg',
  },
  {
    id: 'dead-island-2',
    title: 'Dead Island 2',
    store: 'Epic Games',
    worth: '$49.99',
    price: 'FREE',
    tag: 'PAST DROP',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/934700/header.jpg',
  },
  {
    id: 'deathloop',
    title: 'Deathloop',
    store: 'Epic Games',
    worth: '$59.99',
    price: 'FREE',
    tag: 'PAST DROP',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1252330/header.jpg',
  },
  {
    id: 'sifu',
    title: 'Sifu',
    store: 'Epic Games',
    worth: '$39.99',
    price: 'FREE',
    tag: 'PAST DROP',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/2138710/header.jpg',
  },
  {
    id: 'three-kingdoms',
    title: 'Total War: Three Kingdoms',
    store: 'Epic Games',
    worth: '$59.99',
    price: 'FREE',
    tag: 'PAST DROP',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/779340/header.jpg',
  },
  {
    id: 'half-life-2',
    title: 'Half-Life 2',
    store: 'Steam',
    worth: '$9.99',
    price: 'FREE',
    tag: 'PAST DROP',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/220/header.jpg',
  },
  {
    id: 'dragon-age-inq',
    title: 'Dragon Age: Inquisition',
    store: 'Epic Games',
    worth: '$39.99',
    price: 'FREE',
    tag: 'PAST DROP',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1222690/header.jpg',
  },
  {
    id: 'fallout-nv',
    title: 'Fallout: New Vegas',
    store: 'GOG · Epic',
    worth: '$19.99',
    price: 'FREE',
    tag: 'PAST DROP',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/22380/header.jpg',
  },
];

// Curated THE FEED showcase: 6 completely distinct real freebies across Epic, Steam & GOG (zero overlap with Hero!)
const FEED_CURATED_DROPS: HeroCard[] = [
  {
    id: 'feed-prey',
    title: 'Prey',
    store: 'Epic Games',
    worth: '$29.99',
    price: 'FREE',
    tag: 'ONE-CLICK',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/480490/header.jpg',
  },
  {
    id: 'feed-dying-light',
    title: 'Dying Light',
    store: 'Epic Games',
    worth: '$19.99',
    price: 'FREE',
    tag: 'ONE-CLICK',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/239140/header.jpg',
  },
  {
    id: 'feed-little-nightmares',
    title: 'Little Nightmares',
    store: 'Steam',
    worth: '$19.99',
    price: 'FREE',
    tag: 'ONE-CLICK',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/424840/header.jpg',
  },
  {
    id: 'feed-inside',
    title: 'INSIDE',
    store: 'Epic Games',
    worth: '$19.99',
    price: 'FREE',
    tag: 'ONE-CLICK',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/304430/header.jpg',
  },
  {
    id: 'feed-witness',
    title: 'The Witness',
    store: 'Epic Games',
    worth: '$39.99',
    price: 'FREE',
    tag: 'ONE-CLICK',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/210970/header.jpg',
  },
  {
    id: 'feed-witcher-2',
    title: 'The Witcher 2',
    store: 'GOG',
    worth: '$19.99',
    price: 'FREE',
    tag: 'DRM-FREE',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/20920/header.jpg',
  },
];

const FEATURE_CARDS = [
  {
    num: '01',
    title: 'Every Store.\nOne Feed.',
    desc: 'Steam, Epic Games, GOG, itch.io and Prime Gaming without checking a dozen sites.',
  },
  {
    num: '02',
    title: 'Only the\nGood Stuff.',
    desc: 'Not a demo, not a trial, not a free weekend. Games you can actually keep.',
  },
  {
    num: '03',
    title: 'Before\nIt’s Gone.',
    desc: 'Free games don’t wait for you. Get notified when they drop.',
  },
  {
    num: '04',
    title: 'Look What\nYou Saved.',
    desc: 'Build your library, not your expenses. Track claimed games and savings.',
  },
];

// Iconic past free giveaway artwork (local test preview — replace with local/licensed assets or live archive thumbnails before public release)
const PAST_GIVEAWAY_COVERS = {
  gta: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/271590/header.jpg',
  hogwarts: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/990080/header.jpg',
  ds: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1190460/header.jpg',
  control: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/870780/header.jpg',
  deadIsland2: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/934700/header.jpg',
  deathloop: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1252330/header.jpg',
  metro: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/287390/header.jpg',
  mafia: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/40990/header.jpg',
  gunslinger: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/204450/header.jpg',
  moonlighter: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/606150/header.jpg',
  shogun2: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/201270/header.jpg',
  bl2: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/49520/header.jpg',
};

const DECK_HIGHLIGHTS = [
  {
    quote:
      'Imagine missing these. Real games that once went free — the next one could be tomorrow.',
    name: 'Death Stranding',
    role: 'MAY 2023 · Epic Games · Past drop',
    tag: 'FREE · $39.99',
    img: PAST_GIVEAWAY_COVERS.ds,
  },
  {
    quote:
      'Great games, zero damage to your wallet. Track past blockbuster giveaways and catch the next one before the window closes.',
    name: 'Grand Theft Auto V',
    role: 'MAY 2020 · Epic Games · Past drop',
    tag: 'FREE · $29.99',
    img: PAST_GIVEAWAY_COVERS.gta,
  },
  {
    quote:
      'Not a demo. Not a trial. Not a free weekend. Games you can actually keep forever once claimed.',
    name: 'Control',
    role: 'JUN 2021 · Epic Games · Past drop',
    tag: 'FREE · $39.99',
    img: PAST_GIVEAWAY_COVERS.control,
  },
  {
    quote:
      'CLAIMR · NOW — New giveaway detected. Another game just went free. Claim them before they disappear.',
    name: 'Notification Preview',
    role: 'Web · PWA · Android',
    tag: 'LIVE ALERT',
    img: PAST_GIVEAWAY_COVERS.hogwarts,
  },
];

const PAST_DROPS_SLIDES: ParallaxSlideItem[] = [
  {
    id: 'gtav',
    title: 'Grand Theft Auto V',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/271590/library_600x900.jpg',
  },
  {
    id: 'hogwarts',
    title: 'Hogwarts Legacy',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/990080/library_600x900.jpg',
  },
  {
    id: 'death-stranding',
    title: 'Death Stranding',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1190460/library_600x900.jpg',
  },
  {
    id: 'arkham-knight',
    title: 'Batman: Arkham Knight',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/208650/library_600x900.jpg',
  },
  {
    id: 'gotg',
    title: 'Guardians of the Galaxy',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1088850/library_600x900.jpg',
  },
  {
    id: 'dead-island-2',
    title: 'Dead Island 2',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/934700/library_600x900.jpg',
  },
  {
    id: 'deathloop',
    title: 'Deathloop',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1252330/library_600x900.jpg',
  },
  {
    id: 'control',
    title: 'Control',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/870780/library_600x900.jpg',
  },
  {
    id: 'sifu',
    title: 'Sifu',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/2138710/library_600x900.jpg',
  },
  {
    id: 'dragon-age-inq',
    title: 'Dragon Age: Inquisition',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1222690/library_600x900.jpg',
  },
  {
    id: 'three-kingdoms',
    title: 'Total War: Three Kingdoms',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/779340/library_600x900.jpg',
  },
  {
    id: 'metro-last-light',
    title: 'Metro: Last Light',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/287390/library_600x900.jpg',
  },
  {
    id: 'half-life-2',
    title: 'Half-Life 2',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/220/library_600x900.jpg',
  },
  {
    id: 'sea-of-stars',
    title: 'Sea of Stars',
    image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1244090/library_600x900.jpg',
  },
];

// Organic uneven poster heights for Claimr hero wordmark
const WORDMARK_LETTERS: Array<{ ch: string; initialScale: number; restScale: number; delayMs: number }> = [
  { ch: 'C', initialScale: 0.45, restScale: 1.00, delayMs: 0 },
  { ch: 'L', initialScale: 0.55, restScale: 1.13, delayMs: 36 },
  { ch: 'A', initialScale: 0.42, restScale: 0.90, delayMs: 72 },
  { ch: 'I', initialScale: 0.50, restScale: 0.84, delayMs: 108 },
  { ch: 'M', initialScale: 0.44, restScale: 0.96, delayMs: 144 },
  { ch: 'R', initialScale: 0.52, restScale: 1.06, delayMs: 180 },
];

// Alternating paper-sheet tilt angles (5–8°, strictly alternating every consecutive section)
const SECTION_TILT_DIRS = [
  { deg: 6.5, origin: '0% 0%' },    // 0: THE FEED (over Hero)
  { deg: -6.5, origin: '100% 0%' }, // 1: NO NOISE (over THE FEED)
  { deg: 6.0, origin: '0% 0%' },    // 2: ZERO COST (over NO NOISE)
  { deg: -7.0, origin: '100% 0%' }, // 3: ONE RADAR (over ZERO COST)
  { deg: 6.5, origin: '0% 0%' },    // 4: HIGHLIGHTS (over ONE RADAR)
  { deg: -6.0, origin: '100% 0%' }, // 5: The VAULT (over HIGHLIGHTS)
  { deg: 7.0, origin: '0% 0%' },    // 6: CLAIM Now + Footer (over The VAULT)
];

// Wide 16:10 film-strip resting cluster inside "CLAIM"
const JOIN_CLUSTER_SLOTS = [
  { left: '14%', top: '22%', w: 138, h: 86, z: 5 },  // Head (top-left)
  { left: '36%', top: '46%', w: 112, h: 70, z: 6 },  // Mid (overlapping right)
  { left: '22%', top: '66%', w: 86,  h: 54, z: 4 },  // Tail (lower-left)
];

const DEFAULT_JOIN_COVERS = [
  PAST_GIVEAWAY_COVERS.gta,
  PAST_GIVEAWAY_COVERS.hogwarts,
  PAST_GIVEAWAY_COVERS.deadIsland2,
];

const ARCHIVE_GAMES = [
  { id: 'death', name: 'Death Stranding', date: 'MAY 2023', price: 39.99, store: 'Epic Games', img: PAST_GIVEAWAY_COVERS.ds },
  { id: 'gta', name: 'Grand Theft Auto V', date: 'MAY 2020', price: 29.99, store: 'Epic Games', img: PAST_GIVEAWAY_COVERS.gta },
  { id: 'control', name: 'Control', date: 'JUN 2021', price: 39.99, store: 'Epic Games', img: PAST_GIVEAWAY_COVERS.control },
];

const FILTER_ROWS = [
  {
    label: '50% off discount game',
    tag: 'PARTIAL SALE',
    pill: '-50% · $19.99',
    store: 'Steam',
    img: PAST_GIVEAWAY_COVERS.gunslinger,
    isFree: false,
  },
  {
    label: 'Free to play for weekend',
    tag: 'TEMP ACCESS',
    pill: '48H ONLY',
    store: 'Steam',
    img: PAST_GIVEAWAY_COVERS.bl2,
    isFree: false,
  },
  {
    label: 'Limited-time demo',
    tag: 'NOT FULL GAME',
    pill: 'DEMO BUILD',
    store: 'Steam',
    img: PAST_GIVEAWAY_COVERS.moonlighter,
    isFree: false,
  },
  {
    label: 'Free to keep forever',
    tag: 'CLAIMR PICK',
    pill: '$29.99 → $0.00',
    store: 'Steam',
    img: PAST_GIVEAWAY_COVERS.metro,
    isFree: true,
  },
];

const parsePriceNum = (raw?: string | number) =>
  typeof raw === 'number'
    ? raw
    : (parseFloat(String(raw || '').replace(/[^0-9.]/g, '')) || 0);

const JUNK_TITLE_RE =
  /mystery box|multiple game|giveaways\b|raffle|gleam|dlc|soundtrack|pack\b|skin\b|loot\b|beta\b|demo\b|key drop|in-game|currency|starter|founder|cosmetic|xp boost|bundle notice/i;

function scoreDealQuality(d: Deal): number {
  let score = 0;
  const plat = String(d.platform || '').toLowerCase();
  if (/epic|steam|gog|playstation|xbox/.test(plat)) score += 40;
  else if (/itch/.test(plat)) score += 20;
  if (d.type === 'full_game') score += 30;
  if (d.claimMethod === 'one_click') score += 25;
  const price = parsePriceNum(d.originalPrice || d.worth);
  score += Math.min(40, price * 1.1);
  if (typeof d.metacriticScore === 'number' && d.metacriticScore > 50) {
    score += (d.metacriticScore - 50) * 0.6;
  }
  if (typeof d.steamRatingPercent === 'number' && d.steamRatingPercent > 60) {
    score += (d.steamRatingPercent - 60) * 0.4;
  }
  if (d.resolvedSource === 'steam' || d.resolvedSource === 'epic') score += 15;
  return score;
}

const MAJOR_STORE_RE = /\b(epic|steam|gog|prime gaming|amazon)\b/i;
const FILLER_STORE_RE = /indiegala|gleam|gamerpower|fanatical|alienware|dlh|key drop|itch/i;

function pickTopLiveDeals(raw: Deal[]): HeroCard[] {
  const clean = raw
    .filter((d) => {
      if (!d || d.isExpired || d.isNsfw || d.expiryStatus === 'EXPIRED') return false;
      if (d.type === 'dlc' || d.type === 'item' || d.type === 'loot' || d.type === 'beta') return false;
      if (d.claimMethod === 'tasks' || d.isEntryRequired) return false;
      if (d.isBundleNotice || d.isBundleItem) return false;
      const img = d.resolvedImage || d.image || d.bannerImage;
      if (!img) return false;
      const plat = String(d.platform || '');
      if (!MAJOR_STORE_RE.test(plat) || FILLER_STORE_RE.test(plat)) return false;
      if (JUNK_TITLE_RE.test(String(d.title || ''))) return false;
      // Quality floor: skip cheap/obscure filler so THE FEED always looks marquee
      const price = parsePriceNum(d.originalPrice || d.worth);
      const meta = typeof d.metacriticScore === 'number' ? d.metacriticScore : 0;
      const steamPct = typeof d.steamRatingPercent === 'number' ? d.steamRatingPercent : 0;
      const passesQuality = price >= 14.99 || meta >= 78 || (price >= 9.99 && steamPct >= 80);
      if (!passesQuality) return false;
      return true;
    })
    .sort((a, b) => scoreDealQuality(b) - scoreDealQuality(a));

  const seen = new Set<string>();
  const out: HeroCard[] = [];
  for (let idx = 0; idx < clean.length; idx++) {
    const d = clean[idx];
    const title = cleanDisplayTitle(d.title, Boolean(d.hasAdminOverride || d.isCustomAdmin));
    const norm = title.toLowerCase().trim();
    if (seen.has(norm)) continue;
    seen.add(norm);
    const numPrice = parsePriceNum(d.originalPrice || d.worth);
    const ratingTag = typeof d.metacriticScore === 'number' && d.metacriticScore >= 65
      ? `META ${d.metacriticScore}`
      : (typeof d.steamRatingPercent === 'number' && d.steamRatingPercent >= 70
          ? `${d.steamRatingPercent}% POSITIVE`
          : 'ONE-CLICK');
    out.push({
      id: `live-${d.id || idx}`,
      title,
      store: d.platform || 'PC',
      worth: numPrice > 0 ? `$${numPrice.toFixed(2)}` : undefined,
      price: 'FREE',
      tag: ratingTag,
      image: d.resolvedImage || d.image || d.bannerImage,
      isLive: true,
    });
  }
  return out;
}

const fmtUsd = (n: number) => '$' + n.toFixed(2);

const CLAIMR_EDITORIAL_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Antonio:wght@700&family=Instrument+Serif:ital@0;1&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@500;600;700&display=swap');

.clm-root {
  --emerald-deep: #053826;
  --emerald-back: #0B5E40;
  --emerald: #10B981;
  --emerald-hi: #34D399;
  --obsidian: #09090B;
  --charcoal: #0C0C0E;
  --ink-dark: #04140D;
  --bone: #EDEDEB;
  --white: #FFFFFF;
  --amber: #F59E0B;
  --hairline: rgba(237, 237, 235, 0.16);
  --hairline-dark: rgba(4, 20, 13, 0.18);
  --intro-ease: cubic-bezier(0.55, 0, 0.1, 1);
  --ease: cubic-bezier(0.16, 1, 0.3, 1);
  --font-display: 'Antonio', 'Impact', 'Arial Narrow', sans-serif;
  --font-serif: 'Instrument Serif', Georgia, serif;
  --font-sans: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, monospace;

  background: var(--emerald-deep);
  color: var(--bone);
  font-family: var(--font-sans);
  min-height: 100svh;
  width: 100%;
  overflow-x: clip;
  position: relative;
  -webkit-font-smoothing: antialiased;
}

.clm-root *,
.clm-root *::before,
.clm-root *::after {
  box-sizing: border-box;
}

.clm-root :focus-visible {
  outline: 2px solid var(--emerald-hi);
  outline-offset: 2px;
}

.clm-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

/* ── 0. LOADER (Clean Deep Emerald + 5 custom bold Claimr marks) ────── */
.clm-loader {
  position: fixed;
  inset: 0;
  z-index: 9999;
  background: var(--emerald-deep);
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: auto;
  transform: translateY(0);
  transition: transform 0.48s cubic-bezier(0.76, 0, 0.24, 1), visibility 0s linear 0.5s;
  will-change: transform;
}

.clm-loader.done {
  transform: translateY(-100%);
  visibility: hidden;
  pointer-events: none;
}

.clm-glyph {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%) scale(0.94);
  width: clamp(88px, 11vw, 132px);
  height: clamp(88px, 11vw, 132px);
  opacity: 0;
  animation: clm-glyphCycle 0.9s steps(1, end) 1 forwards;
}

.clm-glyph-word {
  width: clamp(148px, 18vw, 220px);
  height: auto;
}

.clm-glyph-1 { animation-delay: 0s; }
.clm-glyph-2 { animation-delay: 0.18s; }
.clm-glyph-3 { animation-delay: 0.36s; }
.clm-glyph-4 { animation-delay: 0.54s; }
.clm-glyph-5 {
  animation: clm-glyphHold 0.9s steps(1, end) 1 forwards;
}

@keyframes clm-glyphCycle {
  0%   { opacity: 1; transform: translate(-50%, -50%) scale(1); }
  20%  { opacity: 0; transform: translate(-50%, -50%) scale(0.94); }
  100% { opacity: 0; transform: translate(-50%, -50%) scale(0.94); }
}

@keyframes clm-glyphHold {
  0%   { opacity: 0; transform: translate(-50%, -50%) scale(0.94); }
  80%  { opacity: 1; transform: translate(-50%, -50%) scale(1); }
  100% { opacity: 1; transform: translate(-50%, -50%) scale(1); }
}

/* ── Fixed Adaptive Header ─────────────────────────────────────────── */
.clm-header {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  height: 54px;
  z-index: 80;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 24px;
  border-bottom: 1px solid rgba(237, 237, 235, 0.14);
  background: rgba(5, 24, 17, 0.42);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  opacity: 0;
  transform: translateY(-200%);
  transition: transform 0.85s var(--intro-ease), opacity 0.7s var(--intro-ease);
}

.clm-root.promo-loaded .clm-header {
  opacity: 1;
  transform: translateY(0);
}

.clm-brand {
  display: flex;
  flex-direction: column;
  text-align: left;
  background: none;
  border: none;
  padding: 0;
  color: var(--white);
  cursor: pointer;
}

.clm-brand-name { font-size: 13px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; line-height: 1.1; }
.clm-brand-sub  { font-family: var(--font-mono); font-size: 9.5px; color: var(--emerald-hi); letter-spacing: 0.04em; line-height: 1.25; }
.clm-nav { display: flex; align-items: center; gap: 26px; }

.clm-nav-link {
  color: var(--white);
  text-decoration: none;
  font-size: 12.5px;
  font-weight: 500;
  opacity: 0.9;
  position: relative;
  padding: 4px 0;
}

.clm-nav-link::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 1.5px;
  background: var(--emerald-hi);
  transform: scaleX(0);
  transform-origin: left;
  transition: transform 350ms var(--ease);
}

.clm-nav-link:hover::after { transform: scaleX(1); }
.clm-header-actions { display: flex; align-items: center; gap: 18px; }
.clm-header-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 0;
  border-radius: 0;
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  text-decoration: none;
  cursor: pointer;
  background: none;
  border: none;
  color: rgba(237, 237, 235, 0.88);
  position: relative;
  white-space: nowrap;
  transition: color 150ms ease;
}
.clm-header-pill::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 2px;
  height: 1.5px;
  background: var(--emerald-hi);
  transform: scaleX(0);
  transform-origin: left;
  transition: transform 280ms var(--ease);
}
.clm-header-pill:hover { color: var(--emerald-hi); }
.clm-header-pill:hover::after { transform: scaleX(1); }
.clm-header-sep {
  width: 1px;
  height: 14px;
  background: rgba(237, 237, 235, 0.24);
  flex: 0 0 auto;
}
.clm-header-btn {
  background: var(--emerald-hi);
  border: none;
  border-radius: 2px;
  color: var(--ink-dark);
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  cursor: pointer;
  padding: 8px 14px;
  min-height: 32px;
  white-space: nowrap;
  transition: opacity 150ms ease;
}
.clm-header-btn:hover { opacity: 0.88; }
.clm-mobile-plat-btn {
  display: none;
  align-items: center;
  gap: 6px;
  background: var(--emerald-hi);
  color: var(--ink-dark);
  border: none;
  border-radius: 2px;
  padding: 7px 12px;
  min-height: 32px;
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
}
.clm-mobile-plat-btn:active { opacity: 0.84; }

/* ── Persistent Bottom-Right Claimr Noise-Background Pill CTA ───────── */
.clm-pinned-cta-wrap {
  position: fixed;
  right: 24px;
  bottom: 20px;
  z-index: 90;
  transform: translateY(180%);
  transition: transform 0.65s var(--intro-ease);
}

.clm-root.promo-loaded .clm-pinned-cta-wrap { transform: translateY(0); }

.clm-noise-cta-shell {
  width: fit-content;
  border-radius: 9999px !important;
  padding: 6px !important;
}

.clm-pinned-cta {
  height: 100%;
  width: 100%;
  background: linear-gradient(90deg, #000000 0%, #000000 50%, #171717 100%);
  color: var(--white);
  border: none;
  border-radius: 9999px;
  padding: 11px 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  cursor: pointer;
  font-family: var(--font-sans);
  box-shadow: inset 0px 1px 0px 0px rgba(255, 255, 255, 0.14), 0px 1px 2px 0px rgba(0, 0, 0, 0.6);
  transition: transform 100ms ease, filter 160ms ease;
}

.clm-pinned-cta:hover { filter: brightness(1.12); }
.clm-pinned-cta:active { transform: scale(0.98); }
.clm-pinned-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--emerald-hi); flex: 0 0 auto; }
.clm-pinned-label { font-size: 14px; font-weight: 600; letter-spacing: -0.01em; line-height: 1; white-space: nowrap; }
.clm-pinned-arrow { font-family: var(--font-mono); font-size: 13px; line-height: 1; opacity: 0.9; }

/* ── Layered Sticky Paper Sheets ───────────────────────────────────── */
.clm-sticky-stack { position: relative; width: 100%; overflow-x: clip; }

.clm-nav-anchor {
  position: relative;
  width: 100%;
  height: 0;
  pointer-events: none;
}

.clm-sheet {
  position: sticky;
  top: 0;
  width: 100%;
  min-height: 100svh;
  opacity: 1;
  isolation: isolate;
  will-change: transform;
  transform-origin: 0% 0%;
  transform: translate3d(0, 0, 0);
  backface-visibility: hidden;
  -webkit-backface-visibility: hidden;
}

.clm-sheet-last {
  position: relative;
  top: auto;
  min-height: auto;
  overflow: visible;
  z-index: 20 !important;
}

.clm-sheet::before {
  content: '';
  position: absolute;
  inset: 0 -22vw -260px -22vw;
  background: inherit;
  z-index: -1;
  pointer-events: none;
}

.clm-sheet-last::before {
  inset: 0 -22vw 0 -22vw;
}

.clm-hero-sticky,
.clm-hero.clm-hero-sticky {
  position: sticky;
  top: 0;
  z-index: 1;
}

.clm-band-obsidian { background: var(--obsidian);     color: var(--bone); }
.clm-band-charcoal { background: var(--charcoal);     color: var(--bone); }
.clm-band-bone     { background: var(--bone);         color: var(--ink-dark); }
.clm-band-emerald  { background: var(--emerald);      color: var(--ink-dark); }

/* Adaptive ink rules per surface */
.clm-band-bone .clm-copy-lg,
.clm-band-emerald .clm-copy-lg { color: var(--ink-dark); }
.clm-band-bone .clm-split-col + .clm-split-col,
.clm-band-bone .clm-lower-grid,
.clm-band-bone .clm-lower-cell + .clm-lower-cell,
.clm-band-emerald .clm-split-col + .clm-split-col,
.clm-band-emerald .clm-lower-grid,
.clm-band-emerald .clm-lower-cell + .clm-lower-cell { border-color: var(--hairline-dark); }

.clm-band-obsidian .clm-giant-head,
.clm-band-obsidian .clm-giant-edge,
.clm-band-charcoal .clm-giant-head,
.clm-band-charcoal .clm-giant-edge { color: var(--bone); }

.clm-band-bone .clm-giant-head,
.clm-band-bone .clm-giant-edge,
.clm-band-emerald .clm-giant-head,
.clm-band-emerald .clm-giant-edge { color: var(--ink-dark); }

.clm-band-bone .clm-deck-btn { color: var(--ink-dark); }

.clm-band-obsidian .clm-underline,
.clm-band-charcoal .clm-underline {
  background-image: linear-gradient(var(--emerald-hi), var(--emerald-hi));
}

.clm-band-bone .clm-underline {
  background-image: linear-gradient(var(--emerald), var(--emerald));
}

.clm-band-emerald .clm-underline {
  background-image: linear-gradient(var(--ink-dark), var(--ink-dark));
}

.clm-serif-accent {
  font-family: var(--font-serif);
  font-style: italic;
  font-weight: 400;
}

.clm-mono-val {
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--emerald-hi);
}

/* ── SECTION 1: HERO (Deep Emerald + Game Drop Ticket 3D Cylinder) ──── */
.clm-hero {
  position: relative;
  min-height: 100svh;
  width: 100%;
  background: var(--emerald-deep);
  padding: 54px 0 28px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  overflow: hidden;
}

.clm-hero-stage {
  position: relative;
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 520px;
}

.clm-hero-wordmark {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 2.5svh;
  font-family: var(--font-display);
  font-size: clamp(148px, 34.5vw, 540px);
  font-weight: 700;
  line-height: 0.80;
  letter-spacing: -0.015em;
  text-transform: uppercase;
  color: #FFFFFF;
  user-select: none;
  pointer-events: none;
  white-space: nowrap;
  z-index: 2;
  transform-origin: center top;
  transform: translateY(-80%) scaleY(0);
  transition: transform 0.9s var(--intro-ease);
}

.clm-root.intro-show .clm-hero-wordmark { transform: translateY(0) scaleY(1); }
.clm-char { display: inline-block; transform-origin: center top; transition: transform 0.9s var(--intro-ease); }

.clm-carousel-enter {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding-top: 11svh;
  width: 100%;
  transform: translateY(100%) rotate(35deg);
  transition: transform 0.95s var(--intro-ease) 0.35s;
  will-change: transform;
  pointer-events: none;
}

.clm-carousel-enter-back  { z-index: 1; }
.clm-carousel-enter-front { z-index: 3; }

.clm-root.intro-show .clm-carousel-enter { transform: translateY(0) rotate(0deg); }

.clm-carousel-scene {
  position: relative;
  width: 100%;
  height: 360px;
  perspective: 1450px;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.clm-carousel-tilt {
  transform-style: preserve-3d;
  transform: rotateZ(-17deg) rotateX(-8deg);
}

.clm-carousel-ring {
  position: relative;
  width: 222px;
  height: 282px;
  transform-style: preserve-3d;
  animation: clm-spin 62s linear infinite;
}

@keyframes clm-spin {
  from { transform: rotateY(0deg); }
  to   { transform: rotateY(-360deg); }
}

/* Distinct Claimr Game-Drop Ticket Card anatomy (top art banner + perforated divider + stamp) */
.clm-drop-card {
  position: absolute;
  inset: 0;
  background: #0A0B0D;
  color: #FFFFFF;
  border: 1px solid rgba(52, 211, 153, 0.34);
  border-radius: 10px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  backface-visibility: hidden;
  pointer-events: none;
}

.clm-drop-card-back {
  position: absolute;
  inset: 0;
  background: var(--emerald-back);
  border: 1px solid rgba(52, 211, 153, 0.16);
  border-radius: 10px;
  backface-visibility: hidden;
  pointer-events: none;
}

.clm-card-banner {
  position: relative;
  width: 100%;
  height: 118px;
  background: #14171a;
  overflow: hidden;
  flex: 0 0 auto;
}

.clm-card-banner img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 42%;
  display: block;
}

.clm-card-free-stamp {
  position: absolute;
  top: 10px;
  right: 10px;
  background: var(--emerald-hi);
  color: var(--ink-dark);
  font-family: var(--font-mono);
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.08em;
  padding: 4px 8px;
  border-radius: 4px;
}

.clm-card-body {
  flex: 1;
  padding: 14px 15px 14px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  border-top: 1px dashed rgba(52, 211, 153, 0.35);
}

.clm-card-title {
  font-size: 16px;
  font-weight: 600;
  letter-spacing: -0.02em;
  line-height: 1.15;
  color: #fff;
  margin: 0;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.clm-card-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 8px;
  font-size: 11px;
  color: rgba(237, 237, 235, 0.68);
}

.clm-card-worth {
  text-decoration: line-through;
  color: rgba(237, 237, 235, 0.48);
  font-family: var(--font-mono);
  font-size: 10.5px;
}

.clm-card-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 10px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  font-family: var(--font-mono);
  font-size: 9.5px;
  letter-spacing: 0.06em;
  color: var(--emerald-hi);
}

.clm-hero-foot {
  position: relative;
  z-index: 4;
  padding: 0 24px;
  max-width: 620px;
  transform: translateY(120%);
  opacity: 0;
  transition: transform 0.85s var(--intro-ease), opacity 0.7s var(--intro-ease);
}

.clm-root.intro-show .clm-hero-foot { transform: translateY(0); opacity: 1; }
.clm-hero-lead { font-size: clamp(19px, 2vw, 24px); line-height: 1.22; letter-spacing: -0.02em; color: #fff; margin: 0; }

/* ── Shared Brutalist 2-Column Splits ──────────────────────────────── */
.clm-split { display: grid; grid-template-columns: 1fr 1fr; min-height: 100svh; }
.clm-split-col { position: relative; padding: 68px 32px 56px; display: flex; flex-direction: column; justify-content: space-between; }
.clm-split-col + .clm-split-col { border-left: 1px solid var(--hairline); }

.clm-giant-head { font-family: var(--font-display); font-size: clamp(64px, 8.8vw, 148px); font-weight: 700; line-height: 0.96; letter-spacing: -0.02em; text-transform: uppercase; margin: 0; position: relative; z-index: 2; transform-origin: center top; }
.clm-giant-edge { font-family: var(--font-display); font-size: clamp(92px, 18vw, 290px); font-weight: 700; line-height: 0.94; letter-spacing: -0.02em; text-transform: uppercase; margin: 0; text-align: center; white-space: nowrap; user-select: none; transform-origin: center top; }
.clm-copy-lg { font-size: clamp(20px, 2.2vw, 30px); line-height: 1.18; letter-spacing: -0.02em; margin: 0; }
.clm-bullets { list-style: none; margin: 24px 0 0; padding: 0; font-size: clamp(18px, 1.9vw, 24px); line-height: 1.32; }

/* ── SECTION 2 (Reordered first): THE FEED (Full-Width Live Deal Board) ─ */
.clm-showcase { position: relative; padding: 56px 0 0; min-height: 100svh; display: flex; flex-direction: column; justify-content: space-between; overflow: hidden; }
.clm-showcase .clm-giant-edge { font-size: clamp(54px, 8.8vw, 128px); line-height: 0.92; margin-bottom: 4px; }
.clm-showcase-mockups { position: relative; z-index: 3; display: flex; align-items: center; justify-content: center; gap: 36px; margin-top: -86px; flex-wrap: wrap; }

.clm-receipt-card {
  width: 256px;
  background: var(--obsidian);
  color: var(--bone);
  border: 1px solid rgba(4, 20, 13, 0.25);
  border-radius: 10px;
  overflow: hidden;
  transform: rotate(-14deg) translateY(-10px);
  will-change: transform;
}

.clm-receipt-head {
  background: var(--emerald);
  color: var(--ink-dark);
  padding: 10px 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.08em;
}

.clm-receipt-body { padding: 16px; }
.clm-receipt-perf {
  border-top: 1px dashed rgba(237, 237, 235, 0.24);
  margin: 14px -16px;
}
.clm-receipt-qr-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.clm-receipt-qr { width: 72px; height: 72px; background: #fff; padding: 5px; border-radius: 4px; display: block; flex: 0 0 auto; }

.clm-phone-tilt { width: 230px; background: #0b0b0d; border: 1px solid rgba(0, 0, 0, 0.25); border-radius: 8px; overflow: hidden; transform: rotate(14deg) translateY(10px); will-change: transform; }
.clm-phone-tilt img { width: 100%; display: block; max-height: 44svh; object-fit: cover; object-position: top center; }

.clm-lower-grid { display: grid; grid-template-columns: 1fr 1fr; border-top: 1px solid var(--hairline); margin-top: 10px; }
.clm-lower-cell { padding: 14px 28px 22px; position: relative; }
.clm-lower-cell + .clm-lower-cell { border-left: 1px solid var(--hairline); }
.clm-lower-cell .clm-copy-lg { font-size: clamp(17px, 1.65vw, 24px); line-height: 1.24; }

/* ── SECTION 3: NO NOISE (Radar Reticle + Live Preview Card) ────────── */
.clm-radar-stage { position: relative; flex: 1; display: flex; align-items: center; justify-content: center; min-height: 490px; perspective: 1000px; }

.clm-preview-card {
  position: relative;
  z-index: 2;
  width: min(330px, 78%);
  aspect-ratio: 4 / 5;
  background: #141416;
  border: 1px solid rgba(52, 211, 153, 0.45);
  border-radius: 8px;
  padding: 0;
  overflow: hidden;
  cursor: pointer;
  will-change: transform;
  display: block;
}

.clm-preview-card img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 44%;
  display: block;
  filter: brightness(0.92) contrast(1.04);
}

.clm-preview-badge {
  position: absolute;
  top: 14px;
  left: 14px;
  background: rgba(5, 56, 38, 0.92);
  border: 1px solid rgba(52, 211, 153, 0.55);
  color: var(--emerald-hi);
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.08em;
  padding: 6px 10px;
  border-radius: 4px;
  pointer-events: none;
}

.clm-play-pill {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  width: 58px;
  height: 58px;
  border-radius: 50%;
  background: var(--emerald-hi);
  color: var(--ink-dark);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 15px;
}

/* ── SECTION 4: ZERO COST (Emerald Poster + Dark Marquee) ───────────── */
.clm-marquee-wrap { width: 100%; overflow: hidden; padding: 24px 0 36px; border-top: 1px solid var(--hairline-dark); }
.clm-marquee-track { display: flex; gap: 16px; width: max-content; animation: clm-marquee 28s linear infinite; }
.clm-marquee-wrap:hover .clm-marquee-track { animation-play-state: paused; }
@keyframes clm-marquee { from { transform: translateX(0); } to { transform: translateX(-50%); } }
.clm-marquee-tile { width: 170px; height: 170px; flex: 0 0 auto; background: var(--obsidian); padding: 6px; border-radius: 8px; border: 1px solid rgba(4, 20, 13, 0.25); }
.clm-marquee-tile img { width: 100%; height: 100%; object-fit: cover; object-position: center 42%; display: block; border-radius: 4px; }

/* ── SECTION 5: ONE RADAR (Crosshair Grid + 3D Flipping 2x2 Cards) ──── */
.clm-crosshair-stage { position: relative; min-height: 560px; display: flex; align-items: center; justify-content: center; perspective: 1100px; }
.clm-grid-2x2 { position: relative; z-index: 2; display: grid; grid-template-columns: repeat(2, minmax(150px, 210px)); gap: 26px; align-items: start; }
.clm-feat-card {
  aspect-ratio: 3 / 4;
  background: #0F1211;
  color: var(--bone);
  border: 1px solid rgba(52, 211, 153, 0.34);
  border-radius: 8px;
  padding: 18px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  transform-style: preserve-3d;
  will-change: transform;
}
.clm-feat-num { font-family: var(--font-mono); font-size: 11px; font-weight: 600; color: var(--emerald-hi); letter-spacing: 0.08em; }
.clm-feat-title { font-size: 20px; font-weight: 600; line-height: 1.12; letter-spacing: -0.02em; white-space: pre-line; margin: 0; }
.clm-feat-desc { font-size: 12px; line-height: 1.38; color: rgba(237, 237, 235, 0.72); margin: 8px 0 0; }
.clm-inline-cta {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-top: 24px;
  background: var(--ink-dark);
  color: var(--emerald-hi);
  border: none;
  border-radius: 999px;
  padding: 13px 22px;
  font-family: var(--font-sans);
  font-size: 14px;
  font-weight: 600;
  letter-spacing: -0.01em;
  cursor: pointer;
  transition: transform 160ms ease, opacity 160ms ease;
}
.clm-inline-cta:hover { transform: translateY(-1px); opacity: 0.9; }
.clm-hero-live-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  margin-bottom: 10px;
  background: rgba(4, 20, 13, 0.68);
  border: 1px solid rgba(52, 211, 153, 0.45);
  color: var(--emerald-hi);
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.08em;
  padding: 5px 10px;
  border-radius: 999px;
  text-transform: uppercase;
}

/* ── SECTION 6: HIGHLIGHTS (Flat Stacked Index Cards) ───────────────── */
.clm-deck-section { padding: 72px 24px 80px; min-height: 100svh; display: flex; flex-direction: column; justify-content: center; position: relative; overflow: hidden; }
.clm-deck-stage { position: relative; min-height: 360px; display: flex; align-items: center; justify-content: center; margin-top: -54px; z-index: 3; }

.clm-index-card {
  width: min(490px, 92vw);
  min-height: 290px;
  background: var(--obsidian);
  color: var(--bone);
  border: 1px solid rgba(52, 211, 153, 0.32);
  border-radius: 10px;
  padding: 28px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  position: relative;
  z-index: 4;
}

.clm-index-stack-1 {
  position: absolute;
  width: min(490px, 92vw);
  height: 290px;
  background: #14221C;
  border: 1px solid rgba(52, 211, 153, 0.2);
  border-radius: 10px;
  transform: translate(18px, 16px);
  z-index: 2;
}

.clm-index-stack-2 {
  position: absolute;
  width: min(490px, 92vw);
  height: 290px;
  background: var(--emerald);
  border-radius: 10px;
  transform: translate(34px, 32px);
  z-index: 1;
}

.clm-quote-text { font-size: 19px; line-height: 1.32; letter-spacing: -0.015em; color: var(--bone); margin: 0 0 26px; }
.clm-quote-foot { border-top: 1px solid rgba(237, 237, 235, 0.16); padding-top: 16px; display: flex; align-items: center; justify-content: space-between; }
.clm-deck-controls { display: flex; justify-content: center; align-items: center; gap: 40px; margin-top: 52px; }
.clm-deck-btn { background: none; border: 1px solid rgba(4, 20, 13, 0.22); border-radius: 999px; color: var(--ink-dark); font-size: 12.5px; font-weight: 600; cursor: pointer; padding: 8px 18px; }
.clm-deck-btn:hover { background: var(--ink-dark); color: var(--bone); }

/* ── SECTION 7: The VAULT (FIXED centered "The" hugging VAULT!) ─────── */
.clm-radar-top { padding: 62px 24px 0; min-height: 100svh; display: flex; flex-direction: column; justify-content: space-between; align-items: center; text-align: center; position: relative; }
.clm-radar-top .clm-giant-edge { font-size: clamp(80px, 15vw, 218px); line-height: 0.94; }
.clm-vault-title-wrap { position: relative; display: inline-flex; align-items: flex-start; justify-content: center; align-self: center; }
.clm-vault-prefix {
  position: absolute;
  left: -0.82em;
  top: 0.06em;
  font-size: clamp(44px, 7.2vw, 108px);
  line-height: 1;
  color: var(--emerald-hi);
  transform: rotate(-10deg);
  z-index: 4;
  white-space: nowrap;
  pointer-events: none;
}
.clm-radar-window { position: relative; z-index: 3; max-width: 610px; width: 100%; margin: -44px auto 0; background: #131315; border: 4px solid var(--bone); border-radius: 8px; overflow: hidden; transform: rotate(-3.5deg); display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.clm-radar-window img { width: 100%; max-height: 44svh; aspect-ratio: 4 / 5; object-fit: cover; object-position: top center; display: block; background: #0a0a0c; }

/* ── Colossal Bending Footer Wordmark ──────────────────────────────── */
.clm-footer-band {
  background: var(--emerald-deep);
  color: var(--bone);
  border-top: 1px solid rgba(52, 211, 153, 0.25);
}
.clm-bend-wrap {
  width: 100%;
  overflow: visible;
  padding: 0;
  margin: 0;
  line-height: 0;
  border-top: 1px solid rgba(237, 237, 235, 0.14);
}
.clm-bend-svg {
  width: 100%;
  height: auto;
  display: block;
  overflow: visible;
}
.clm-bend-legal {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  padding: 10px 24px 18px;
  padding-right: max(24px, 224px);
  margin: 0;
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: rgba(237, 237, 235, 0.72);
}

/* ── SECTION 8: GRAB Now (Snake-follow array!) + Footer ─────────────── */
.clm-join-art { position: relative; display: inline-block; }
.clm-join-cluster {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 4;
}
.clm-join-photo {
  position: absolute;
  left: 0;
  top: 0;
  object-fit: cover;
  object-position: center 45%;
  border: 2px solid var(--ink-dark);
  border-radius: 4px;
  pointer-events: none;
  will-change: transform;
  transform-origin: center center;
}

.clm-footer { padding: 48px 24px 30px; display: grid; grid-template-columns: 1.3fr 1fr 1fr 1fr; gap: 32px; align-items: start; font-size: 13px; color: var(--bone); }
.clm-footer-head { font-family: var(--font-mono); font-size: 10px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--emerald-hi); margin-bottom: 10px; }
.clm-comm-row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
.clm-comm-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 8px 13px;
  border-radius: 2px;
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-decoration: none;
  cursor: pointer;
  border: 1px solid rgba(237, 237, 235, 0.22);
  background: rgba(255, 255, 255, 0.06);
  color: var(--bone);
  transition: transform 150ms ease, background 150ms ease, border-color 150ms ease;
}
.clm-comm-btn:hover { transform: translateY(-1px); border-color: var(--emerald-hi); background: rgba(52, 211, 153, 0.14); }
.clm-comm-discord {
  background: #5865F2;
  border-color: #5865F2;
  color: #FFFFFF;
}
.clm-comm-discord:hover { background: #4752C4; border-color: #4752C4; }
.clm-legal-strip {
  padding: 12px 24px 6px;
  border-top: 1px solid rgba(237, 237, 235, 0.1);
  font-size: 11px;
  line-height: 1.5;
  color: rgba(237, 237, 235, 0.52);
  text-align: center;
}
.clm-legal-strip strong { color: rgba(237, 237, 235, 0.84); }
.clm-socials { display: flex; gap: 6px; margin-top: 14px; }
.clm-social-sq { width: 28px; height: 28px; background: var(--emerald-hi); color: var(--ink-dark); border: none; border-radius: 6px; display: inline-flex; align-items: center; justify-content: center; font-family: var(--font-mono); font-size: 11px; font-weight: 700; text-decoration: none; cursor: pointer; }
.clm-footer-col { display: flex; flex-direction: column; gap: 6px; }
.clm-footer-col a, .clm-footer-col button { color: var(--bone); text-decoration: none; background: none; border: none; text-align: left; padding: 0; font-size: 13px; font-weight: 500; cursor: pointer; width: fit-content; }
.clm-footer-col a:hover, .clm-footer-col button:hover { text-decoration: underline; text-decoration-color: var(--emerald-hi); text-decoration-thickness: 2px; }

.clm-underline { text-decoration: none; background-image: linear-gradient(var(--ink-dark), var(--ink-dark)); background-size: 100% 3px; background-position: 0 96%; background-repeat: no-repeat; padding-bottom: 2px; }

.clm-overlay { position: fixed; inset: 0; z-index: 95; background: var(--emerald-deep); padding: 24px; display: flex; flex-direction: column; justify-content: space-between; }
.clm-overlay a { font-family: var(--font-display); font-size: clamp(48px, 14vw, 84px); color: var(--bone); text-decoration: none; line-height: 0.92; text-transform: uppercase; }

/* ── Platform Download Pills (Android APK + iOS Web App) ───────────── */
.clm-platform-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 14px;
}
.clm-plat-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px;
  border-radius: 2px;
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  text-decoration: none;
  cursor: pointer;
  transition: transform 150ms ease, background 150ms ease, color 150ms ease, border-color 150ms ease;
}
.clm-plat-btn:hover { transform: translateY(-1px); }
.clm-plat-hero {
  background: rgba(4, 20, 13, 0.56);
  border: 1px solid rgba(52, 211, 153, 0.42);
  color: var(--bone);
}
.clm-plat-hero:hover { background: var(--emerald-hi); border-color: var(--emerald-hi); color: var(--ink-dark); }
.clm-plat-dark {
  background: transparent;
  border: 1.5px solid rgba(4, 20, 13, 0.55);
  color: var(--ink-dark);
}
.clm-plat-dark:hover { background: var(--ink-dark); border-color: var(--ink-dark); color: var(--emerald-hi); }

/* ── iOS Install Modal ─────────────────────────────────────────────── */
.clm-ios-backdrop {
  position: fixed;
  inset: 0;
  z-index: 120;
  background: rgba(4, 12, 9, 0.78);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}
.clm-ios-modal {
  width: min(420px, 100%);
  background: #0d1210;
  color: var(--bone);
  border: 1px solid rgba(52, 211, 153, 0.42);
  border-radius: 16px;
  padding: 26px 24px 22px;
  position: relative;
}
.clm-ios-step {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  padding: 12px 0;
  border-top: 1px solid rgba(237, 237, 235, 0.1);
  font-size: 13.5px;
  line-height: 1.45;
  color: rgba(237, 237, 235, 0.86);
}
.clm-ios-num {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--emerald-hi);
  color: var(--ink-dark);
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  margin-top: 1px;
}

/* ── Giant Typography Index (THE FEED — 1+A redesign) ───────────────── */
.clm-feed-board {
  position: relative;
  width: min(1240px, 100%);
  margin: 12px auto 0;
  padding: 0 28px;
}
.clm-feed-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 2px solid var(--ink-dark);
}
.clm-feed-tabs { display: flex; flex-wrap: wrap; gap: 20px; align-items: center; }
.clm-feed-tab {
  position: relative;
  background: transparent;
  border: none;
  border-bottom: 2px solid transparent;
  color: rgba(4, 20, 13, 0.48);
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  padding: 4px 0 6px;
  cursor: pointer;
  transition: color 160ms ease, border-color 160ms ease;
}
.clm-feed-tab:hover { color: var(--ink-dark); }
.clm-feed-tab.active {
  color: var(--ink-dark);
  border-bottom-color: var(--emerald);
}
.clm-feed-tab:focus-visible { outline: 2px solid var(--emerald); outline-offset: 4px; }
.clm-feed-count {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: var(--emerald-deep);
  text-transform: uppercase;
}
.clm-feed-list {
  position: relative;
  display: flex;
  flex-direction: column;
}
.clm-feed-row {
  position: relative;
  z-index: 2;
  width: 100%;
  display: grid;
  grid-template-columns: 38px minmax(0, 1fr) auto;
  align-items: center;
  gap: 20px;
  padding: 13px 4px;
  border: none;
  border-bottom: 1px solid rgba(4, 20, 13, 0.16);
  background: transparent;
  color: var(--ink-dark);
  text-align: left;
  cursor: default;
  transition: opacity 220ms var(--ease);
}
.clm-feed-list.has-hover .clm-feed-row:not(.is-hovered) { opacity: 0.3; }
.clm-feed-row.is-hovered { border-bottom-color: var(--ink-dark); }
.clm-feed-idx {
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
  opacity: 0.45;
  align-self: center;
}
.clm-feed-title {
  font-family: var(--font-display);
  font-size: clamp(28px, 4.15vw, 56px);
  font-weight: 700;
  line-height: 0.94;
  letter-spacing: -0.015em;
  text-transform: uppercase;
  color: var(--ink-dark);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: transform 280ms var(--ease), color 180ms ease;
}
.clm-feed-row.is-hovered .clm-feed-title {
  transform: translateX(12px);
  color: var(--emerald-deep);
}
.clm-feed-meta {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 5px;
  flex-shrink: 0;
  text-align: right;
}
.clm-feed-sub {
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: rgba(4, 20, 13, 0.58);
  text-transform: uppercase;
  white-space: nowrap;
}
.clm-feed-status-row {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  white-space: nowrap;
}
.clm-feed-origin {
  font-size: 9.5px;
  padding: 2px 6px;
  border-radius: 2px;
  letter-spacing: 0.09em;
}
.clm-feed-origin.live {
  color: var(--emerald-deep);
  background: rgba(16, 185, 129, 0.18);
  border: 1px solid rgba(5, 56, 38, 0.25);
}
.clm-feed-origin.past {
  color: rgba(4, 20, 13, 0.58);
  background: transparent;
  border: 1px solid rgba(4, 20, 13, 0.18);
}
.clm-feed-worth {
  color: rgba(4, 20, 13, 0.45);
  text-decoration: line-through;
}
.clm-feed-free {
  color: var(--emerald-deep);
  font-weight: 800;
}
/* Floating hover artwork preview (desktop only) */
.clm-feed-preview {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 6;
  width: 344px;
  background: var(--obsidian);
  border: 1px solid rgba(4, 20, 13, 0.34);
  border-radius: 2px;
  overflow: hidden;
  pointer-events: none;
  opacity: 0;
  transform: translate3d(0, 0, 0) scale(0.92) rotate(-1.5deg);
  transition: opacity 180ms ease;
  will-change: transform, opacity;
}
.clm-feed-preview.visible { opacity: 1; }
.clm-feed-preview-img {
  width: 100%;
  aspect-ratio: 16 / 9;
  object-fit: cover;
  display: block;
  background: #14171a;
}
.clm-feed-preview-cap {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  font-family: var(--font-mono);
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--bone);
  border-top: 1px solid rgba(255, 255, 255, 0.12);
}
.clm-feed-preview-cap strong { color: var(--emerald-hi); }
.clm-feed-mob-hint { display: none; }
.clm-feed-mob-preview { display: none; }

/* ── Visual Comparison Stamps (ONLY THE GOOD STUFF) ─────────────────── */
.clm-stamp-board {
  width: min(500px, 100%);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.clm-stamp-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 4px;
}
.clm-stamp-card {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border-radius: 10px;
  background: #121417;
  border: 1px solid rgba(255, 255, 255, 0.1);
  overflow: hidden;
  transition: opacity 220ms ease, border-color 220ms ease, transform 220ms ease;
}
.clm-stamp-thumb {
  width: 72px;
  height: 46px;
  object-fit: cover;
  border-radius: 6px;
  flex: 0 0 auto;
  border: 1px solid rgba(255, 255, 255, 0.12);
}
.clm-stamp-card.crossed .clm-stamp-thumb { filter: grayscale(0.9) brightness(0.6); }
.clm-stamp-mini-pill {
  display: inline-block;
  font-family: var(--font-mono);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.06em;
  padding: 2px 7px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(237, 237, 235, 0.78);
  margin-top: 4px;
}
.clm-stamp-card.yes .clm-stamp-mini-pill {
  background: rgba(52, 211, 153, 0.2);
  color: var(--emerald-hi);
}
.clm-stamp-card.crossed {
  opacity: 0.52;
  border-color: rgba(245, 158, 11, 0.35);
}
.clm-stamp-card.crossed::after {
  content: '';
  position: absolute;
  left: -6%;
  right: -6%;
  top: 50%;
  height: 2px;
  background: #EF4444;
  transform: rotate(-2.5deg);
  pointer-events: none;
  opacity: 0.78;
}
.clm-stamp-card.yes {
  background: var(--emerald-deep);
  border: 2px solid var(--emerald-hi);
  padding: 22px 20px;
  transform: scale(1.02);
}
.clm-stamp-kicker {
  font-family: var(--font-mono);
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: rgba(237, 237, 235, 0.58);
  margin-bottom: 3px;
}
.clm-stamp-card.yes .clm-stamp-kicker { color: var(--emerald-hi); }
.clm-stamp-label {
  font-size: clamp(16px, 2vw, 20px);
  font-weight: 700;
  letter-spacing: -0.02em;
  color: #fff;
}
.clm-stamp-mark {
  font-family: var(--font-mono);
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0.06em;
  padding: 7px 12px;
  border-radius: 6px;
  flex: 0 0 auto;
  white-space: nowrap;
}
.clm-stamp-mark.no { background: rgba(239, 68, 68, 0.16); border: 1px solid rgba(239, 68, 68, 0.5); color: #F87171; }
.clm-stamp-mark.neutral { background: rgba(255, 255, 255, 0.06); border: 1px solid rgba(255, 255, 255, 0.14); color: rgba(237, 237, 235, 0.65); }
.clm-stamp-mark.yes { background: var(--emerald-hi); color: var(--ink-dark); font-size: 14px; }

/* ── Centered ZERO COST Giant Rolling Countdown ─────────────────────── */
.clm-zero-center {
  min-height: 100svh;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  align-items: center;
  text-align: center;
  padding: 72px 24px 56px;
}
.clm-zero-top {
  width: 100%;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: var(--ink-dark);
  border-bottom: 1px solid rgba(4, 20, 13, 0.2);
  padding-bottom: 14px;
}
.clm-zero-hero-num {
  font-family: var(--font-display);
  font-size: clamp(82px, 21vw, 270px);
  font-weight: 700;
  line-height: 0.96;
  letter-spacing: -0.025em;
  color: var(--ink-dark);
  font-variant-numeric: tabular-nums;
  margin: 14px 0 30px;
}
.clm-zero-pill {
  position: relative;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  background: var(--ink-dark);
  color: var(--emerald-hi);
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.08em;
  padding: 9px 18px;
  border-radius: 999px;
  margin-top: 6px;
}

/* ── Full 2:3 Portrait ParallaxSpeedSlider (PAST DROPS) ─────────────── */
.clm-past-section {
  min-height: 100svh;
  padding: 64px 0 34px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 26px;
  overflow: hidden;
}
.clm-past-head-wrap { padding: 0 24px; }
.clm-past-head {
  font-family: var(--font-display);
  font-size: clamp(48px, 8.8vw, 122px);
  font-weight: 700;
  line-height: 0.9;
  letter-spacing: -0.02em;
  text-transform: uppercase;
  color: var(--ink-dark);
  margin: 0;
  text-align: left;
}
.clm-pslider-outer { width: 100%; }
.clm-pslider-viewport {
  width: 100%;
  overflow: hidden;
  padding: 6px 24px 10px;
  cursor: grab;
  touch-action: pan-y;
  user-select: none;
}
.clm-pslider-viewport:active { cursor: grabbing; }
.clm-pslider-track {
  display: flex;
  gap: 20px;
  width: max-content;
  will-change: transform;
}
.clm-pslide {
  width: clamp(192px, 18.2vw, 242px);
  flex: 0 0 auto;
}
.clm-pslide-card {
  width: 100%;
  background: none;
  border: none;
  padding: 0;
  text-align: left;
  cursor: pointer;
  display: block;
}
.clm-pslide-frame {
  position: relative;
  width: 100%;
  aspect-ratio: 2 / 3;
  overflow: hidden;
  border-radius: 8px;
  background: #0e1110;
  border: 1px solid rgba(4, 20, 13, 0.18);
}
.clm-pslide-img {
  position: absolute;
  inset: 0;
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center center;
  will-change: transform;
  pointer-events: none;
  display: block;
}
.clm-pslide-badge {
  position: absolute;
  top: 10px;
  left: 10px;
  background: rgba(5, 56, 38, 0.92);
  color: var(--emerald-hi);
  font-family: var(--font-mono);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.08em;
  padding: 4px 8px;
  border-radius: 4px;
}
.clm-pslide-caption {
  padding-top: 10px;
}
.clm-pslide-title {
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--ink-dark);
  line-height: 1.2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.clm-pslide-meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
  font-family: var(--font-mono);
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: rgba(4, 20, 13, 0.65);
  text-transform: uppercase;
}
.clm-pslide-price { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
.clm-pslide-price b { color: var(--emerald-deep); font-weight: 800; }
.clm-pslider-controls {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px max(24px, 210px) 0 24px;
  gap: 12px;
}
.clm-pslider-hint {
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: rgba(4, 20, 13, 0.56);
}
.clm-pslider-btns { display: flex; gap: 10px; }

.clm-zero-split { min-height: calc(100svh - 230px); }

/* ── Prototype Interactive Components (styled to Claimr Emerald/Obsidian/Bone) ── */
.clm-mini-app {
  width: 274px;
  background: var(--obsidian);
  color: var(--bone);
  border: 1px solid rgba(4, 20, 13, 0.25);
  border-radius: 14px;
  padding: 14px;
  transform: rotate(14deg) translateY(10px);
  will-change: transform;
  font-family: var(--font-sans);
}
.clm-mini-top { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
.clm-mini-top b { font-size: 13.5px; letter-spacing: -0.02em; color: #fff; }
.clm-mini-top b span { color: var(--emerald-hi); }
.clm-mini-top small { font-family: var(--font-mono); font-size: 8.5px; letter-spacing: 0.08em; color: rgba(237,237,235,0.52); }
.clm-mini-pills { display: flex; gap: 6px; margin: 10px 0 12px; }
.clm-mini-pill {
  background: rgba(255,255,255,0.06);
  border: 1px solid rgba(255,255,255,0.1);
  color: rgba(237,237,235,0.72);
  font-size: 10px;
  font-weight: 600;
  padding: 4px 10px;
  border-radius: 999px;
  cursor: pointer;
}
.clm-mini-pill.active { background: var(--emerald-hi); border-color: var(--emerald-hi); color: var(--ink-dark); }
.clm-mini-row {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 7px 0;
  border-top: 1px solid rgba(255,255,255,0.08);
}
.clm-mini-row img { width: 48px; height: 30px; object-fit: cover; border-radius: 4px; flex: 0 0 auto; }
.clm-mini-row-info { flex: 1; min-width: 0; }
.clm-mini-row-info b { display: block; font-size: 11px; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.clm-mini-row-info small { display: block; font-size: 9px; color: rgba(237,237,235,0.55); }
.clm-mini-free {
  background: rgba(52,211,153,0.14);
  color: var(--emerald-hi);
  font-family: var(--font-mono);
  font-size: 8.5px;
  font-weight: 700;
  padding: 3px 6px;
  border-radius: 4px;
}
.clm-mini-nav {
  display: flex;
  justify-content: space-around;
  border-top: 1px solid rgba(255,255,255,0.1);
  margin-top: 8px;
  padding-top: 8px;
  font-family: var(--font-mono);
  font-size: 9.5px;
  color: rgba(237,237,235,0.55);
}
.clm-mini-nav .cur { color: var(--emerald-hi); font-weight: 700; }

/* Interactive Giveaway Filter Board */
.clm-filter-board {
  width: min(440px, 100%);
  background: #111315;
  border: 1px solid rgba(52, 211, 153, 0.34);
  border-radius: 12px;
  padding: 20px;
}
.clm-filter-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.08em;
  color: rgba(237,237,235,0.68);
  margin-bottom: 14px;
}
.clm-filter-switch {
  display: grid;
  grid-template-columns: 1fr 1fr;
  background: #07080a;
  border: 1px solid rgba(255,255,255,0.08);
  border-radius: 999px;
  padding: 4px;
  margin-bottom: 16px;
}
.clm-filter-switch button {
  background: none;
  border: none;
  color: rgba(237,237,235,0.62);
  font-size: 11.5px;
  font-weight: 600;
  padding: 8px 10px;
  border-radius: 999px;
  cursor: pointer;
  transition: background 180ms ease, color 180ms ease;
}
.clm-filter-switch button.on { background: var(--emerald-hi); color: var(--ink-dark); }
.clm-filter-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border-top: 1px solid rgba(255,255,255,0.08);
  font-size: 14px;
  transition: opacity 220ms ease;
}
.clm-filter-row.cut { opacity: 0.42; text-decoration: line-through; }
.clm-filter-row .cnt { font-family: var(--font-mono); font-size: 10.5px; color: rgba(237,237,235,0.45); }
.clm-filter-row b { margin-left: auto; font-family: var(--font-mono); color: var(--amber); font-size: 14px; }
.clm-filter-good {
  margin-top: 12px;
  background: var(--emerald-deep);
  border: 1px solid var(--emerald-hi);
  border-radius: 8px;
  padding: 14px;
  display: flex;
  align-items: center;
  gap: 12px;
}
.clm-filter-check {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background: var(--emerald-hi);
  color: var(--ink-dark);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-weight: 800;
  flex: 0 0 auto;
}

/* Rolling Zero-Cost Countdown Number */
.clm-zero-rolling {
  font-family: var(--font-display);
  font-size: clamp(58px, 9.5vw, 132px);
  font-weight: 700;
  line-height: 0.88;
  letter-spacing: -0.02em;
  color: var(--ink-dark);
  font-variant-numeric: tabular-nums;
}

/* Live Countdown + Dismissible Alert Toast Stage */
.clm-alert-stage {
  position: relative;
  z-index: 2;
  width: min(440px, 100%);
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.clm-alert-card {
  position: relative;
  border-radius: 12px;
  overflow: hidden;
  border: 1px solid rgba(52, 211, 153, 0.36);
  background: #0d1110;
}
.clm-alert-card img { width: 100%; height: 196px; object-fit: cover; object-position: center center; display: block; }
.clm-alert-timer {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 16px 16px 14px;
  background: #101514;
  border-top: 1px solid rgba(52, 211, 153, 0.22);
}
.clm-alert-digits {
  font-family: var(--font-mono);
  font-size: clamp(28px, 4vw, 40px);
  font-weight: 700;
  color: #fff;
  letter-spacing: 0.04em;
  line-height: 1;
}
.clm-alert-labels {
  display: flex;
  gap: 48px;
  margin-top: 5px;
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.1em;
  color: var(--emerald-hi);
}
.clm-toast {
  display: flex;
  align-items: center;
  gap: 12px;
  background: #141817;
  border: 1px solid var(--emerald-hi);
  border-radius: 10px;
  padding: 12px 14px;
  transition: opacity 240ms ease, transform 240ms ease;
}
.clm-toast.gone { opacity: 0; transform: translateY(-8px) scale(0.97); pointer-events: none; }
.clm-toast-bell {
  width: 34px;
  height: 34px;
  border-radius: 8px;
  background: var(--emerald-hi);
  color: var(--ink-dark);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  flex: 0 0 auto;
}
.clm-toast-close {
  margin-left: auto;
  background: none;
  border: none;
  color: rgba(237,237,235,0.65);
  font-size: 18px;
  cursor: pointer;
  padding: 2px 6px;
}
.clm-replay-btn {
  align-self: flex-start;
  background: none;
  border: 1px solid rgba(52, 211, 153, 0.4);
  color: var(--emerald-hi);
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.06em;
  padding: 7px 14px;
  border-radius: 999px;
  cursor: pointer;
}
.clm-replay-btn:hover { background: var(--emerald-hi); color: var(--ink-dark); }

/* Past Drops Deck Cover Banner */
.clm-deck-banner {
  width: 100%;
  height: 118px;
  object-fit: cover;
  border-radius: 6px;
  margin-bottom: 14px;
  border: 1px solid rgba(255,255,255,0.1);
  display: block;
}

/* Interactive Vault Demo + Live Receipt */
.clm-vault-interactive {
  position: relative;
  z-index: 3;
  max-width: 780px;
  width: 100%;
  margin: 10px auto 22px;
  display: grid;
  grid-template-columns: 1.15fr 0.85fr;
  gap: 18px;
  text-align: left;
}
.clm-vault-app {
  background: #121514;
  border: 1px solid rgba(52, 211, 153, 0.34);
  border-radius: 12px;
  padding: 18px;
  color: var(--bone);
}
.clm-vault-amount {
  display: block;
  font-family: var(--font-display);
  font-size: clamp(38px, 5vw, 54px);
  line-height: 0.95;
  color: var(--emerald-hi);
  margin: 4px 0;
  font-variant-numeric: tabular-nums;
}
.clm-vault-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  background: rgba(255,255,255,0.03);
  border: 1px solid rgba(255,255,255,0.08);
  border-radius: 8px;
  padding: 8px 10px;
  margin-top: 8px;
  color: var(--bone);
  text-align: left;
  cursor: pointer;
  transition: border-color 160ms ease, background 160ms ease;
}
.clm-vault-row.sel { border-color: var(--emerald-hi); background: rgba(52, 211, 153, 0.1); }
.clm-vault-row img { width: 50px; height: 32px; object-fit: cover; border-radius: 4px; flex: 0 0 auto; }
.clm-vault-row b { margin-left: auto; color: var(--emerald-hi); font-family: var(--font-mono); font-size: 15px; }
.clm-vault-receipt {
  background: var(--bone);
  color: var(--ink-dark);
  border-radius: 6px;
  padding: 18px;
  font-family: var(--font-mono);
  font-size: 11px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}
.clm-vault-receipt hr { border: none; border-top: 1px dashed rgba(4,20,13,0.3); margin: 10px 0; }
.clm-vault-receipt-row { display: flex; justify-content: space-between; gap: 8px; margin: 5px 0; }
.clm-vault-receipt-paid { display: flex; justify-content: space-between; align-items: baseline; margin-top: 6px; }
.clm-vault-receipt-paid strong { font-size: 22px; color: var(--emerald-deep); }
.clm-barcode {
  height: 30px;
  margin: 12px 0 6px;
  background: repeating-linear-gradient(90deg, #04140D 0 2px, transparent 2px 4px, #04140D 4px 5px, transparent 5px 8px, #04140D 8px 11px, transparent 11px 13px);
}
.clm-zero-right { align-self: flex-end; text-align: right; }
.clm-zero-right p { margin: 0; margin-left: auto; }
.clm-highlights-head { font-size: clamp(60px, 15.5vw, 215px); line-height: 0.96; margin-bottom: 14px; }
.clm-grab-col { justify-content: center; padding-top: 92px; padding-bottom: 40px; }
.clm-grab-head { font-size: clamp(112px, 21vw, 290px); }
.clm-grab-now {
  position: absolute;
  right: 6%;
  top: 12%;
  font-size: clamp(48px, 8vw, 112px);
  color: #fff;
  transform: rotate(-10deg);
  z-index: 7;
  pointer-events: none;
}
.clm-footer-note { text-align: right; padding-right: 216px; opacity: 0.72; }
.clm-nowrap-desk { white-space: nowrap; }

/* ── Responsive ────────────────────────────────────────────────────── */
@media (max-width: 900px) {
  .clm-header { padding: 0 16px; height: 52px; background: rgba(5, 24, 17, 0.92); backdrop-filter: none; -webkit-backdrop-filter: none; }
  .clm-nav, .clm-header-actions .clm-header-btn, .clm-header-actions .clm-header-pill, .clm-header-actions .clm-header-sep { display: none; }
  .clm-mobile-plat-btn { display: inline-flex; }

  /* Keep desktop-style sticky tilted sheets on mobile with lighter GPU tile footprint */
  .clm-sheet { min-height: 100svh; }
  .clm-sheet-last { min-height: auto; overflow: visible; }
  .clm-sheet::before { inset: 0 -10vw -110px -10vw; }
  .clm-sheet-last::before { inset: 0 -12vw 0 -12vw; }

  /* Hero fits 360–430px phones cleanly without wordmark/card cutoffs */
  .clm-hero {
    min-height: 100svh;
    padding: 58px 0 82px;
  }
  .clm-hero-stage { min-height: 390px; }
  .clm-hero-wordmark {
    font-size: clamp(82px, 26.5vw, 200px);
    padding-top: 5svh;
    letter-spacing: -0.02em;
  }
  .clm-carousel-enter { padding-top: 12svh; transform: translateY(60%) rotate(18deg); }
  .clm-carousel-scene { height: 228px; perspective: 880px; }
  .clm-carousel-tilt { transform: rotateZ(-8deg) rotateX(-5deg); }
  .clm-carousel-ring { width: 106px; height: 148px; }
  .clm-card-banner { height: 58px; }
  .clm-card-free-stamp { top: 4px; right: 4px; font-size: 7.5px; padding: 2px 5px; }
  .clm-card-body { padding: 7px 7px 6px; }
  .clm-card-title { font-size: 11px; line-height: 1.08; }
  .clm-card-meta { font-size: 8.5px; margin-top: 3px; }
  .clm-card-worth { font-size: 8px; }
  .clm-card-foot { padding-top: 4px; font-size: 7px; }
  .clm-hero-foot { padding: 0 18px; max-width: 100%; }
  .clm-hero-lead { font-size: 17.5px; line-height: 1.28; }

  /* Splits stack cleanly with balanced mobile spacing */
  .clm-split, .clm-lower-grid, .clm-footer { grid-template-columns: 1fr; }
  .clm-split { min-height: auto; }
  .clm-zero-split { min-height: auto; }
  .clm-split-col { padding: 40px 20px; gap: 22px; justify-content: flex-start; }
  .clm-split-col + .clm-split-col, .clm-lower-cell + .clm-lower-cell { border-left: none; border-top: 1px solid var(--hairline); }
  .clm-band-bone .clm-split-col + .clm-split-col, .clm-band-bone .clm-lower-cell + .clm-lower-cell,
  .clm-band-emerald .clm-split-col + .clm-split-col, .clm-band-emerald .clm-lower-cell + .clm-lower-cell { border-top-color: var(--hairline-dark); }
  .clm-nowrap-desk { white-space: normal; }
  .clm-giant-head { font-size: clamp(46px, 14vw, 84px); line-height: 0.94; }
  .clm-giant-edge { font-size: clamp(50px, 16vw, 108px); line-height: 0.9; }
  .clm-highlights-head { font-size: clamp(44px, 13.8vw, 96px); }
  .clm-copy-lg { font-size: clamp(17.5px, 4.8vw, 22px); line-height: 1.28; }
  .clm-bullets { font-size: 16px; margin-top: 16px; }
  .clm-zero-right { align-self: flex-start; text-align: left; }
  .clm-zero-right p { margin-left: 0; max-width: 100%; }

  /* THE FEED stacked cleanly — giant typography index on mobile */
  .clm-showcase { min-height: auto; padding: 44px 0 0; }
  .clm-showcase .clm-giant-edge { font-size: clamp(50px, 15.5vw, 96px); padding: 0 16px; }
  .clm-feed-board { padding: 0 16px; margin-top: 14px; }
  .clm-feed-tabs { gap: 14px; }
  .clm-feed-row { grid-template-columns: 1fr; gap: 6px; padding: 14px 2px; }
  .clm-feed-idx { display: none; }
  .clm-feed-title { font-size: clamp(28px, 8.8vw, 44px); white-space: normal; }
  .clm-feed-row.is-hovered .clm-feed-title { transform: none; }
  .clm-feed-meta { align-items: flex-start; text-align: left; }
  .clm-feed-list.has-hover .clm-feed-row:not(.is-hovered) { opacity: 1; }
  .clm-feed-preview { display: none; }
  .clm-feed-row { user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
  .clm-feed-row.is-hovered { background: rgba(16, 185, 129, 0.08); border-bottom-color: var(--emerald-deep); }
  .clm-feed-mob-hint {
    display: block;
    font-family: var(--font-mono);
    font-size: 9.5px;
    font-weight: 700;
    letter-spacing: 0.08em;
    color: rgba(4, 20, 13, 0.5);
    text-transform: uppercase;
    margin-top: 10px;
  }
  .clm-feed-mob-preview {
    display: block;
    position: fixed;
    top: 62px;
    left: 50%;
    transform: translateX(-50%);
    width: min(320px, calc(100vw - 28px));
    z-index: 88;
    background: var(--obsidian);
    border: 1px solid rgba(52, 211, 153, 0.42);
    border-radius: 2px;
    overflow: hidden;
    pointer-events: none;
    box-shadow: 0 18px 46px rgba(4, 20, 13, 0.42);
  }
  .clm-feed-mob-preview img {
    width: 100%;
    aspect-ratio: 16 / 9;
    object-fit: cover;
    display: block;
    background: #14171a;
  }
  .clm-stamp-card { padding: 14px 14px; }
  .clm-stamp-card.yes { transform: none; }
  .clm-zero-center { min-height: auto; padding: 48px 18px 52px; gap: 28px; }
  .clm-zero-hero-num { font-size: clamp(64px, 21vw, 128px); }
  .clm-past-section { min-height: auto; padding: 48px 0 44px; }
  .clm-pslider-viewport { padding: 8px 16px 12px; }
  .clm-pslider-track { gap: 14px; }
  .clm-pslide { width: 64vw; }
  .clm-pslider-controls { padding: 12px 16px 0; }
  .clm-showcase-mockups {
    flex-direction: column;
    gap: 20px;
    margin-top: 20px;
    padding: 0 4px;
  }
  .clm-receipt-card { width: min(296px, 90vw); transform: rotate(-1.5deg); }
  .clm-mini-app { width: min(296px, 90vw); transform: rotate(1.5deg); }
  .clm-phone-tilt { width: min(268px, 84vw); transform: rotate(1.5deg); }
  .clm-phone-tilt img { max-height: 360px; }
  .clm-lower-grid { margin-top: 26px; }
  .clm-lower-cell { padding: 20px 8px; }
  .clm-lower-cell .clm-copy-lg { font-size: 16.5px; }

  /* NO NOISE reticle fits neatly */
  .clm-radar-stage { min-height: 310px; padding: 12px 0; }
  .clm-preview-card { width: min(252px, 74vw); transform: rotate(-2deg); }

  /* ONE RADAR 2x2 grid NEVER overflows 360px */
  .clm-crosshair-stage { min-height: auto; padding: 16px 0; }
  .clm-grid-2x2 {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
    width: 100%;
    max-width: 440px;
  }
  .clm-feat-card {
    aspect-ratio: auto;
    min-height: 158px;
    padding: 14px;
    transform: none !important;
  }
  .clm-feat-title { font-size: 16px; }
  .clm-feat-desc { font-size: 11.5px; margin-top: 6px; }

  /* HIGHLIGHTS deck sits below heading cleanly */
  .clm-deck-section { min-height: auto; padding: 48px 18px 52px; }
  .clm-deck-stage { margin-top: 22px; min-height: auto; }
  .clm-index-card { width: 100%; max-width: 460px; min-height: 230px; padding: 22px; }
  .clm-quote-text { font-size: 16px; margin-bottom: 20px; }
  .clm-index-stack-1, .clm-index-stack-2 { display: none; }
  .clm-deck-controls { margin-top: 22px; gap: 16px; }

  /* The VAULT keeps "The" + screenshots cleanly separated */
  .clm-radar-top { min-height: auto; padding: 48px 16px 0; }
  .clm-radar-top .clm-giant-edge { font-size: clamp(56px, 19vw, 118px); }
  .clm-vault-prefix { left: -0.44em; top: -0.14em; font-size: clamp(28px, 9.2vw, 52px); }
  .clm-radar-window { margin: 20px auto 0; transform: rotate(-1.5deg); max-width: 440px; }
  .clm-radar-window img { max-height: none; }
  .clm-vault-interactive { grid-template-columns: 1fr; margin: 18px auto 16px; transform: none !important; }
  .clm-alert-digits { font-size: 32px; }
  .clm-alert-labels { gap: 34px; }

  /* GRAB Now & Footer cleanly padded, zero squished columns */
  .clm-grab-col { padding: 44px 20px 28px; align-items: flex-start; }
  .clm-grab-head { font-size: clamp(82px, 24vw, 152px); }
  .clm-grab-now { font-size: clamp(38px, 11vw, 72px); right: 4%; top: 8%; }
  .clm-join-cluster { display: none !important; }
  .clm-footer { padding: 34px 20px 24px; gap: 24px; }
  .clm-footer-note { text-align: left; padding-right: 0; }
  .clm-bend-legal { padding: 10px 18px 82px; font-size: 10px; }

  .clm-pinned-cta-wrap { right: 14px; bottom: 14px; }
  .clm-noise-cta-shell { padding: 5px !important; }
  .clm-pinned-cta { padding: 9px 15px; gap: 7px; }
  .clm-pinned-label { font-size: 12.5px; }
  .clm-glyph { width: 22vw; height: 22vw; }
  .clm-glyph-word { width: 46vw; height: auto; }
}

@media (prefers-reduced-motion: reduce) {
  .clm-loader { display: none !important; }
  .clm-header, .clm-pinned-cta-wrap, .clm-hero-wordmark, .clm-carousel-enter, .clm-hero-foot, .clm-char {
    transform: none !important; opacity: 1 !important; transition: none !important;
  }
  .clm-carousel-ring, .clm-marquee-track, .clm-glyph { animation: none !important; }
  .clm-sheet, .clm-giant-head, .clm-giant-edge, .clm-feat-card, .clm-preview-card, .clm-receipt-card, .clm-phone-tilt { transform: none !important; }
  .clm-feed-row, .clm-feed-title, .clm-feed-preview { transition: none !important; }
}
`;

const LiveAlertClock = React.memo(function LiveAlertClock() {
  const [secs, setSecs] = useState<number>(24138);
  useEffect(() => {
    const id = window.setInterval(() => setSecs((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearInterval(id);
  }, []);
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  return (
    <div className="clm-alert-digits">
      {String(h).padStart(2, '0')}:{String(m).padStart(2, '0')}:{String(s).padStart(2, '0')}
    </div>
  );
});

export default function ClaimrEditorialLanding({ onLaunchApp, onNavigate }: ClaimrEditorialLandingProps) {
  const [loaderDone, setLoaderDone] = useState(false);
  const [introShow, setIntroShow] = useState(false);
  const [promoLoaded, setPromoLoaded] = useState(false);
  const [showIosModal, setShowIosModal] = useState(false);
  const [legalModal, setLegalModal] = useState<'privacy' | 'terms' | 'disclaimer' | null>(null);
  const [quoteIdx, setQuoteIdx] = useState(0);
  const [joinCovers, setJoinCovers] = useState<string[]>(DEFAULT_JOIN_COVERS);
  const [heroCards, setHeroCards] = useState<HeroCard[]>(FALLBACK_HERO_CARDS);
  const [liveSavings, setLiveSavings] = useState<number>(0);
  const [liveCount, setLiveCount] = useState<number>(0);
  const [topLiveDeals, setTopLiveDeals] = useState<HeroCard[]>([]);
  const [feedTab, setFeedTab] = useState<'All' | 'Epic' | 'Steam' | 'GOG'>('All');
  const [hoveredFeedItem, setHoveredFeedItem] = useState<HeroCard | null>(null);
  const feedBoardRef = useRef<HTMLDivElement | null>(null);
  const feedPreviewRef = useRef<HTMLDivElement | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const [filterMode, setFilterMode] = useState<'all' | 'filtered'>('filtered');
  const [zeroVal, setZeroVal] = useState<number>(109.97);
  const [alertOpen, setAlertOpen] = useState<boolean>(true);
  const [vaultIds, setVaultIds] = useState<string[]>(['death', 'gta', 'control']);
  const zeroRef = useRef<HTMLDivElement | null>(null);
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 900 : false
  );
  const [isIOS] = useState<boolean>(() => {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    return /iPad|iPhone|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  });

  // Rolling $109.97 -> $0.00 animation on ZERO COST section
  useEffect(() => {
    const el = zeroRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) { setZeroVal(0); return; }
    let raf = 0;
    const io = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      io.disconnect();
      const start = performance.now();
      const startVal = liveSavings > 0 ? liveSavings : 109.97;
      const step = (now: number) => {
        const d = Math.min(1, (now - start) / 1400);
        setZeroVal(startVal * Math.pow(1 - d, 3));
        if (d < 1) raf = window.requestAnimationFrame(step);
      };
      raf = window.requestAnimationFrame(step);
    }, { threshold: 0.4 });
    io.observe(el);
    return () => { io.disconnect(); window.cancelAnimationFrame(raf); };
  }, [liveSavings]);

  const toggleVaultGame = (id: string) => {
    setVaultIds((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);
  };
  const selectedVaultGames = ARCHIVE_GAMES.filter((g) => vaultIds.includes(g.id));
  const vaultTotal = selectedVaultGames.reduce((sum, g) => sum + g.price, 0);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setIsMobile(window.innerWidth <= 900);
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const joinCursorRef = useRef<{
    active: boolean;
    targetX: number;
    targetY: number;
    lastSwapX: number;
    lastSwapY: number;
    idx: number;
  }>({
    active: false,
    targetX: 0,
    targetY: 0,
    lastSwapX: -999,
    lastSwapY: -999,
    idx: 3,
  });
  const joinArtRef = useRef<HTMLDivElement | null>(null);
  const joinImgRefs = useRef<Array<HTMLImageElement | null>>([]);
  const heroCharRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const heroCursorXRef = useRef<number>(0.5);
  const joinCoverList = useMemo(() => Object.values(PAST_GIVEAWAY_COVERS), []);

  const sectionRefs = useRef<Array<HTMLDivElement | null>>([]);
  const layerRefs = useRef<Array<HTMLDivElement | null>>([]);
  const headingRefs = useRef<Array<HTMLElement | null>>([]);
  const featCardRefs = useRef<Array<HTMLDivElement | null>>([]);
  const videoPosterRef = useRef<HTMLButtonElement | null>(null);
  const passRef = useRef<HTMLDivElement | null>(null);
  const phoneRef = useRef<HTMLDivElement | null>(null);
  const footerPathRef = useRef<SVGPathElement | null>(null);
  const footerWordRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const oldEl = document.getElementById('claimr-follow-art-v4-css');
    if (oldEl) oldEl.remove();
    // Clean up any previously head-injected style tag so the inline <style> is the sole source of truth
    const headStyle = document.head.querySelector('#claimr-editorial-v1-css');
    if (headStyle) headStyle.remove();
    const prev = document.title;
    document.title = 'Claimr — Free Games Found | Steam, Epic & GOG Giveaway Radar';
    return () => { document.title = prev; };
  }, []);

  // Loader -> crisp bold custom mark cycle -> curtain lift into hero
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setLoaderDone(true);
      setIntroShow(true);
      setPromoLoaded(true);
      return;
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const t1 = window.setTimeout(() => {
      setLoaderDone(true);
      document.body.style.overflow = prevOverflow;
    }, 980);
    const t2 = window.setTimeout(() => {
      setIntroShow(true);
      setPromoLoaded(true);
    }, 1040);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, []);

  // Snake-follow pointer handler
  const handleClaimPointerMove = (clientX: number, clientY: number, container: HTMLDivElement | null) => {
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const st = joinCursorRef.current;
    st.active = true;
    st.targetX = clientX - rect.left;
    st.targetY = clientY - rect.top;

    const dist = Math.hypot(st.targetX - st.lastSwapX, st.targetY - st.lastSwapY);
    if (st.lastSwapX !== -999 && dist < 34) return;
    st.lastSwapX = st.targetX;
    st.lastSwapY = st.targetY;
    const nextSrc = joinCoverList[st.idx % joinCoverList.length];
    st.idx += 1;
    setJoinCovers((prev) => [nextSrc, prev[0], prev[1]]);
  };

  const handleClaimPointerLeave = () => {
    joinCursorRef.current.active = false;
    joinCursorRef.current.lastSwapX = -999;
    joinCursorRef.current.lastSwapY = -999;
    setJoinCovers(DEFAULT_JOIN_COVERS);
  };

  // Cursor-reactive hero wordmark tracking
  const handleHeroPointerMove = (clientX: number, container: HTMLElement | null) => {
    if (!container) return;
    const rect = container.getBoundingClientRect();
    heroCursorXRef.current = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
  };

  const handleHeroPointerLeave = () => {
    heroCursorXRef.current = 0.5;
  };

  // Dynamically read & rank highest-quality live deals for THE FEED (Hero carousel stays curated AAA!)
  useEffect(() => {
    let active = true;
    const hydrate = () => {
      try {
        const live = dealsStore.getActiveDeals?.() || [];
        if (!active) return;
        setLiveCount(live.length);
        const totalVal = live.reduce((sum, d) => sum + parsePriceNum(d.originalPrice || d.worth), 0);
        if (totalVal > 0) setLiveSavings(Math.round(totalVal));
        setTopLiveDeals(pickTopLiveDeals(live));
      } catch (_) {}
    };
    hydrate();
    dealsStore.sync?.(false).then(hydrate).catch(() => {});
    return () => { active = false; };
  }, []);

  // Scroll-driven sticky layered sheet transitions + snake array + cursor-reactive hero wordmark
  // Strictly FastDOM (all layout reads batched BEFORE writes) + ResizeObserver for sticky tops so zero layout thrash!
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    let rafId = 0;
    const clamp = (v: number, min = 0, max = 1) => Math.max(min, Math.min(max, v));
    const lerp = (cur: number, target: number, alpha: number) => cur + (target - cur) * alpha;

    const sheetP = SECTION_TILT_DIRS.map(() => 0);
    const sheetDegWritten = SECTION_TILT_DIRS.map(() => Number.NaN);
    const sheetVisWritten = SECTION_TILT_DIRS.map(() => true);
    const sheetTops = SECTION_TILT_DIRS.map(() => Number.NaN);
    const headP = new Array(8).fill(0);
    const headSyWritten = new Array(8).fill(Number.NaN);
    let archBend = 0;
    let archBendWritten = Number.NaN;
    let lastFooterTop: number | null = null;
    let initialized = false;
    let lastNow = performance.now();

    // Set static transformOrigin once (never mutate per frame)
    SECTION_TILT_DIRS.forEach((cfg, idx) => {
      const sheet = layerRefs.current[idx];
      if (sheet) sheet.style.transformOrigin = cfg.origin;
    });

    // Measure sticky offsets ONLY on mount & resize (NEVER during scroll — kills mobile sticky teleport glitches!)
    const syncStickyTops = () => {
      const vh = Math.max(1, window.innerHeight);
      const heights: number[] = [];
      for (let i = 0; i < SECTION_TILT_DIRS.length - 1; i++) {
        const sheet = layerRefs.current[i];
        heights.push(sheet ? sheet.offsetHeight : 0);
      }
      for (let i = 0; i < SECTION_TILT_DIRS.length - 1; i++) {
        const sheet = layerRefs.current[i];
        if (!sheet) continue;
        const nextTop = heights[i] > vh + 1 ? Math.round(vh - heights[i]) : 0;
        if (sheetTops[i] !== nextTop) {
          sheetTops[i] = nextTop;
          sheet.style.top = `${nextTop}px`;
        }
      }
    };
    syncStickyTops();
    window.addEventListener('resize', syncStickyTops, { passive: true });
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(syncStickyTops);
      for (let i = 0; i < SECTION_TILT_DIRS.length - 1; i++) {
        const s = layerRefs.current[i];
        if (s) ro.observe(s);
      }
    }

    const snakePos = [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ];
    let snakeReady = false;
    const charScales = WORDMARK_LETTERS.map((l) => l.restScale);
    const charWritten = WORDMARK_LETTERS.map(() => Number.NaN);
    let smoothHeroCursor = 0.5;

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.008, (now - lastNow) / 1000));
      lastNow = now;
      // Frame-rate independent smoothing normalized to 60fps
      const baseAlpha = 1 - Math.pow(1 - 0.28, dt * 60);
      const vh = Math.max(1, window.innerHeight);
      const isMob = window.innerWidth <= 900;

      // ── PHASE 1: BATCH ALL DOM READS FIRST (zero forced reflows!) ──
      const anchorTops = SECTION_TILT_DIRS.map((_, idx) => {
        const anchor = sectionRefs.current[idx];
        return anchor ? anchor.getBoundingClientRect().top : vh * 2;
      });
      const footerRect = footerWordRef.current ? footerWordRef.current.getBoundingClientRect() : null;
      const joinRect = (!isMob && joinArtRef.current && (joinCursorRef.current.active || !snakeReady))
        ? joinArtRef.current.getBoundingClientRect()
        : null;

      // ── PHASE 2: BATCH ALL DIRTY-CHECKED DOM WRITES ──
      // Cursor-reactive hero CLAIMR wordmark (desktop only — phones have no cursor)
      if (!isMob && introShow) {
        smoothHeroCursor = lerp(smoothHeroCursor, heroCursorXRef.current, baseAlpha * 0.65);
        const bias = (smoothHeroCursor - 0.5) * 2;
        const total = Math.max(1, WORDMARK_LETTERS.length - 1);
        WORDMARK_LETTERS.forEach((l, i) => {
          const el = heroCharRefs.current[i];
          if (!el) return;
          const pos = (i / total) * 2 - 1;
          const targetScale = l.restScale + pos * bias * 0.34;
          charScales[i] = lerp(charScales[i], targetScale, baseAlpha * 0.78);
          if (Math.abs(charScales[i] - charWritten[i]) > 0.001 || Number.isNaN(charWritten[i])) {
            charWritten[i] = charScales[i];
            el.style.transform = `scaleY(${charScales[i].toFixed(4)})`;
          }
        });
      }

      // Independent 3-segment snake chain in GRAB Now (desktop only, only runs when active or initializing)
      if (!isMob && joinRect) {
        const jW = Math.max(1, joinRect.width);
        const jH = Math.max(1, joinRect.height);
        const restCoords = JOIN_CLUSTER_SLOTS.map((s) => ({
          x: (parseFloat(s.left) / 100) * jW + s.w * 0.5,
          y: (parseFloat(s.top) / 100) * jH + s.h * 0.5,
        }));
        if (!snakeReady) {
          restCoords.forEach((c, i) => { snakePos[i] = { x: c.x, y: c.y }; });
          snakeReady = true;
        }
        const st = joinCursorRef.current;
        if (st.active) {
          snakePos[0].x = lerp(snakePos[0].x, st.targetX, 0.28);
          snakePos[0].y = lerp(snakePos[0].y, st.targetY, 0.28);
          snakePos[1].x = lerp(snakePos[1].x, snakePos[0].x, 0.15);
          snakePos[1].y = lerp(snakePos[1].y, snakePos[0].y, 0.15);
          snakePos[2].x = lerp(snakePos[2].x, snakePos[1].x, 0.09);
          snakePos[2].y = lerp(snakePos[2].y, snakePos[1].y, 0.09);
        } else {
          restCoords.forEach((c, i) => {
            snakePos[i].x = lerp(snakePos[i].x, c.x, 0.16);
            snakePos[i].y = lerp(snakePos[i].y, c.y, 0.16);
          });
        }
        JOIN_CLUSTER_SLOTS.forEach((slot, i) => {
          const img = joinImgRefs.current[i];
          if (!img) return;
          const x = snakePos[i].x - slot.w * 0.5;
          const y = snakePos[i].y - slot.h * 0.5;
          img.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
        });
      }

      // Alternating tilted sticky sheets — fast-scroll catch-up + dirty-checked writes
      SECTION_TILT_DIRS.forEach((cfg, idx) => {
        const sheet = layerRefs.current[idx];
        if (!sheet) return;
        const target = clamp((vh - anchorTops[idx]) / vh);
        const gap = Math.abs(target - sheetP[idx]);
        const alpha = gap > 0.45 ? Math.min(0.68, baseAlpha + gap * 0.42) : baseAlpha;
        sheetP[idx] = initialized ? lerp(sheetP[idx], target, alpha) : target;
        if (Math.abs(sheetP[idx] - target) < 0.001) sheetP[idx] = target;

        const inv = 1 - sheetP[idx];
        const deg = inv > 0.0005 ? Number((inv * (isMob ? cfg.deg * 0.72 : cfg.deg)).toFixed(3)) : 0;
        if (sheetDegWritten[idx] !== deg) {
          sheetDegWritten[idx] = deg;
          sheet.style.transform = deg === 0 ? 'translate3d(0, 0, 0)' : `translate3d(0, 0, 0) rotate(${deg}deg)`;
        }
      });

      // Cull fully buried sticky sheets so covered layers (like The VAULT behind GRAB Now) can NEVER flash through!
      for (let idx = 0; idx < SECTION_TILT_DIRS.length - 1; idx++) {
        const sheet = layerRefs.current[idx];
        if (!sheet) continue;
        const covered = anchorTops[idx + 1] <= -2 && sheetP[idx + 1] >= 0.999;
        const shouldShow = !covered;
        if (sheetVisWritten[idx] !== shouldShow) {
          sheetVisWritten[idx] = shouldShow;
          sheet.style.visibility = shouldShow ? 'visible' : 'hidden';
        }
      }

      // Heading scaleY reveals — dirty-checked, uses cached anchorTops (zero extra getBoundingClientRect!)
      headingRefs.current.forEach((h, idx) => {
        if (!h) return;
        const target = clamp((vh - anchorTops[idx]) / (vh * 0.72));
        const gap = Math.abs(target - headP[idx]);
        const alpha = gap > 0.45 ? Math.min(0.68, baseAlpha + gap * 0.42) : baseAlpha;
        headP[idx] = initialized ? lerp(headP[idx], target, alpha) : target;
        if (Math.abs(headP[idx] - target) < 0.001) headP[idx] = target;
        const base = isMob ? 0.74 : 0.65;
        const sy = Number((base + (1 - base) * headP[idx]).toFixed(4));
        if (headSyWritten[idx] !== sy) {
          headSyWritten[idx] = sy;
          h.style.transform = `scaleY(${sy})`;
        }
      });

      // Footer colossal CLAIMR wordmark — ONLY mutate SVG path when near viewport & bend actually changed
      if (footerPathRef.current && footerRect && footerRect.top < vh * 1.45) {
        const scrollUpDelta = lastFooterTop !== null ? (footerRect.top - lastFooterTop) : 0;
        lastFooterTop = footerRect.top;
        const distFromBottom = clamp((footerRect.bottom - vh) / (vh * 0.5));
        const velKick = scrollUpDelta > 1 ? clamp(scrollUpDelta / 30) : 0;
        const targetBend = clamp(distFromBottom * 0.9 + velKick * 0.75);
        archBend = initialized ? lerp(archBend, targetBend, 0.2) : 0;
        if (Math.abs(archBend - targetBend) < 0.001) archBend = targetBend;
        if (Math.abs(archBend - archBendWritten) > 0.001 || Number.isNaN(archBendWritten)) {
          archBendWritten = archBend;
          const edgeY = 330 + archBend * 44;
          const midY = 330 - archBend * 68;
          const ctrlY = 2 * midY - edgeY;
          footerPathRef.current.setAttribute('d', `M 60,${edgeY.toFixed(1)} Q 720,${ctrlY.toFixed(1)} 1380,${edgeY.toFixed(1)}`);
        }
      } else if (footerRect) {
        lastFooterTop = footerRect.top;
      }

      initialized = true;
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', syncStickyTops);
      if (ro) ro.disconnect();
    };
  }, [introShow]);

  const ringRadius = isMobile ? 186 : 328;
  const activeQuote = DECK_HIGHLIGHTS[quoteIdx];
  const spotlightCard = heroCards[0] || FALLBACK_HERO_CARDS[0];

  const navItems = useMemo(
    () => [
      { label: 'The feed', href: '#section-feed', targetId: 'section-feed' },
      { label: 'What’s filtered', href: '#section-filter', targetId: 'section-filter' },
      { label: 'Zero cost', href: '#section-zero-cost', targetId: 'section-zero-cost' },
      { label: 'Alerts', href: '#section-alerts', targetId: 'section-alerts' },
      { label: 'Past drops', href: '#section-past', targetId: 'section-past' },
      { label: 'Vault', href: '#section-vault', targetId: 'section-vault' },
    ],
    []
  );

  // Smoothly scroll to landing sections WITHOUT mutating window.location.hash (prevents colliding with #feed/#vault/#alerts app routes!)
  const scrollToSection = (e: React.MouseEvent<HTMLAnchorElement>, targetId: string) => {
    e.preventDefault();
    const el = document.getElementById(targetId);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const openApp = () => {
    onLaunchApp();
  };

  return (
    <div className={`clm-root${introShow ? ' intro-show' : ''}${promoLoaded ? ' promo-loaded' : ''}`}>
      <style id="claimr-editorial-v1-css" dangerouslySetInnerHTML={{ __html: CLAIMR_EDITORIAL_CSS }} />
      {/* 0. LOADER — 5 bold custom Claimr marks + clean curtain lift */}
      <div className={`clm-loader${loaderDone ? ' done' : ''}`} aria-hidden={loaderDone}>
        {/* 1. Bold Gamepad */}
        <svg className="clm-glyph clm-glyph-1" viewBox="0 0 100 100" fill="none">
          <path d="M22 44 C20 28, 35 24, 50 26 C65 24, 80 28, 78 44 L85 69 C87 80, 74 85, 65 74 L58 63 H42 L35 74 C26 85, 13 80, 15 69 Z" fill="#EDEDEB" />
          <path d="M29 46 H43 M36 39 V53" stroke="#053826" strokeWidth="5.5" strokeLinecap="round" />
          <circle cx="64" cy="42" r="4" fill="#10B981" />
          <circle cx="72" cy="50" r="4" fill="#053826" />
        </svg>
        {/* 2. Drop Ticket Stub */}
        <svg className="clm-glyph clm-glyph-2" viewBox="0 0 100 100" fill="none">
          <path d="M12 28 H88 V42 A8 8 0 0 0 88 58 V72 H12 V58 A8 8 0 0 0 12 42 Z" fill="#34D399" />
          <path d="M56 32 L38 53 H51 L45 69 L63 48 H50 Z" fill="#053826" />
        </svg>
        {/* 3. Loot Crate */}
        <svg className="clm-glyph clm-glyph-3" viewBox="0 0 100 100" fill="none">
          <rect x="20" y="42" width="60" height="44" rx="4" fill="#EDEDEB" />
          <rect x="14" y="29" width="72" height="14" rx="3" fill="#34D399" />
          <rect x="44" y="29" width="12" height="57" fill="#053826" />
          <path d="M50 29 C38 12, 23 19, 34 29 M50 29 C62 12, 77 19, 66 29" stroke="#34D399" strokeWidth="5.5" strokeLinecap="round" fill="none" />
        </svg>
        {/* 4. Store Radar Lock */}
        <svg className="clm-glyph clm-glyph-4" viewBox="0 0 100 100" fill="none">
          <circle cx="50" cy="50" r="32" stroke="#34D399" strokeWidth="6" />
          <circle cx="50" cy="50" r="14" fill="#EDEDEB" />
          <path d="M50 6 V24 M50 76 V94 M6 50 H24 M76 50 H94" stroke="#EDEDEB" strokeWidth="6" strokeLinecap="round" />
        </svg>
        {/* 5. Claimr Wordmark */}
        <img
          src="/claimr-wordmark.png"
          alt="Claimr"
          className="clm-glyph clm-glyph-word clm-glyph-5"
          style={{ mixBlendMode: 'screen' }}
        />
      </div>

      {/* FIXED ADAPTIVE HEADER */}
      <header className="clm-header" role="banner">
        <button type="button" className="clm-brand" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} aria-label="Claimr home">
          <img
            src="/claimr-wordmark.png"
            alt="Claimr"
            style={{ height: 15, width: 'auto', display: 'block', mixBlendMode: 'screen' }}
          />
        </button>

        <nav className="clm-nav" aria-label="Primary">
          {navItems.map((n) => (
            <a
              key={n.targetId}
              href={n.href}
              className="clm-nav-link"
              onClick={(e) => scrollToSection(e, n.targetId)}
            >
              {n.label}
            </a>
          ))}
        </nav>

        <div className="clm-header-actions">
          <a
            href="https://github.com/EklavyaAhuja/claimr/releases/latest/download/claimr-v1.3.0.apk"
            download="claimr-v1.3.0.apk"
            className="clm-header-pill"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M17.523 15.3414c-.5511 0-.9993-.4486-.9993-.9997s.4482-.9993.9993-.9993c.551 0 .9993.4482.9993.9993.0001.5511-.4483.9997-.9993.9997m-11.046 0c-.5511 0-.9993-.4486-.9993-.9997s.4482-.9993.9993-.9993c.5511 0 .9993.4482.9993.9993 0 .5511-.4482.9997-.9993.9997m11.4045-6.02l1.9973-3.4592a.416.416 0 00-.1521-.5676.416.416 0 00-.5676.1521l-2.0223 3.503C15.5902 8.4126 13.8533 8.081 12 8.081s-3.5902.3315-5.1368.8687L4.8409 5.4467a.4161.4161 0 00-.5677-.1521.4157.4157 0 00-.1521.5676l1.9973 3.4592C2.6889 11.1867.3432 14.6589 0 18.741h24c-.3432-4.0821-2.6889-7.5543-6.1185-9.4196" />
            </svg>
            <span>Android</span>
          </a>
          <button
            type="button"
            className="clm-header-pill"
            onClick={() => setShowIosModal(true)}
          >
            <svg width="12" height="12" viewBox="0 0 170 170" fill="currentColor" aria-hidden="true">
              <path d="M150.37 130.25c-2.45 5.66-5.35 10.87-8.71 15.66-4.58 6.53-8.33 11.05-11.22 13.56-4.48 4.12-9.28 6.23-14.42 6.35-3.69 0-8.14-1.05-13.32-3.18-5.19-2.12-9.97-3.17-14.34-3.17-4.58 0-9.49 1.05-14.75 3.17-5.26 2.13-9.5 3.24-12.74 3.35-4.35.13-9.16-1.9-14.42-6.08-3.7-3.04-7.59-7.71-11.66-14.01-5.77-8.87-10.29-19.12-13.56-30.74-3.27-11.62-4.9-22.68-4.9-33.17 0-14.34 3.52-26.06 10.56-35.17 7.04-9.11 15.82-13.79 26.34-14.03 4.35 0 9.29 1.15 14.82 3.45 5.53 2.3 9.38 3.56 11.55 3.78 1.95-.22 5.86-1.54 11.72-3.97 5.86-2.43 10.74-3.52 14.65-3.26 11.55.77 20.89 5.38 28.02 13.82-10.22 6.19-15.22 14.77-15 25.74.22 8.68 3.58 15.99 10.08 21.93 6.5 5.94 14.28 9.32 23.34 10.14-2.17 6.4-4.83 12.87-7.98 19.42zM119.22 31.84c0-7.39 2.65-14.24 7.95-20.55 5.3-6.31 11.76-10.42 19.38-12.33-.22 1.52-.39 2.93-.52 4.24-.65 7.17-3.41 13.89-8.29 20.17-4.88 6.28-11.08 10.36-18.6 12.24l.08-3.77z" />
            </svg>
            <span>iOS</span>
          </button>
          <span className="clm-header-sep" aria-hidden="true" />
          <button type="button" className="clm-header-btn" onClick={openApp}>Open App ↗</button>
          {isIOS ? (
            <button
              type="button"
              className="clm-mobile-plat-btn"
              onClick={() => setShowIosModal(true)}
            >
              <svg width="11" height="11" viewBox="0 0 170 170" fill="currentColor" aria-hidden="true">
                <path d="M150.37 130.25c-2.45 5.66-5.35 10.87-8.71 15.66-4.58 6.53-8.33 11.05-11.22 13.56-4.48 4.12-9.28 6.23-14.42 6.35-3.69 0-8.14-1.05-13.32-3.18-5.19-2.12-9.97-3.17-14.34-3.17-4.58 0-9.49 1.05-14.75 3.17-5.26 2.13-9.5 3.24-12.74 3.35-4.35.13-9.16-1.9-14.42-6.08-3.7-3.04-7.59-7.71-11.66-14.01-5.77-8.87-10.29-19.12-13.56-30.74-3.27-11.62-4.9-22.68-4.9-33.17 0-14.34 3.52-26.06 10.56-35.17 7.04-9.11 15.82-13.79 26.34-14.03 4.35 0 9.29 1.15 14.82 3.45 5.53 2.3 9.38 3.56 11.55 3.78 1.95-.22 5.86-1.54 11.72-3.97 5.86-2.43 10.74-3.52 14.65-3.26 11.55.77 20.89 5.38 28.02 13.82-10.22 6.19-15.22 14.77-15 25.74.22 8.68 3.58 15.99 10.08 21.93 6.5 5.94 14.28 9.32 23.34 10.14-2.17 6.4-4.83 12.87-7.98 19.42zM119.22 31.84c0-7.39 2.65-14.24 7.95-20.55 5.3-6.31 11.76-10.42 19.38-12.33-.22 1.52-.39 2.93-.52 4.24-.65 7.17-3.41 13.89-8.29 20.17-4.88 6.28-11.08 10.36-18.6 12.24l.08-3.77z" />
              </svg>
              <span>Web App</span>
            </button>
          ) : (
            <a
              href="https://github.com/EklavyaAhuja/claimr/releases/latest/download/claimr-v1.3.0.apk"
              download="claimr-v1.3.0.apk"
              className="clm-mobile-plat-btn"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M17.523 15.3414c-.5511 0-.9993-.4486-.9993-.9997s.4482-.9993.9993-.9993c.551 0 .9993.4482.9993.9993.0001.5511-.4483.9997-.9993.9997m-11.046 0c-.5511 0-.9993-.4486-.9993-.9997s.4482-.9993.9993-.9993c.5511 0 .9993.4482.9993.9993 0 .5511-.4482.9997-.9993.9997m11.4045-6.02l1.9973-3.4592a.416.416 0 00-.1521-.5676.416.416 0 00-.5676.1521l-2.0223 3.503C15.5902 8.4126 13.8533 8.081 12 8.081s-3.5902.3315-5.1368.8687L4.8409 5.4467a.4161.4161 0 00-.5677-.1521.4157.4157 0 00-.1521.5676l1.9973 3.4592C2.6889 11.1867.3432 14.6589 0 18.741h24c-.3432-4.0821-2.6889-7.5543-6.1185-9.4196" />
              </svg>
              <span>Get APK</span>
            </a>
          )}
        </div>
      </header>

      {/* PERSISTENT BOTTOM-RIGHT CLAIMR NOISE-BACKGROUND PILL CTA */}
      <div className="clm-pinned-cta-wrap">
        <NoiseBackground
          containerClassName="clm-noise-cta-shell"
          gradientColors={[
            'rgb(52, 211, 153)',
            'rgb(16, 185, 129)',
            'rgb(245, 158, 11)',
          ]}
          noiseIntensity={0.22}
          speed={0.12}
        >
          <button type="button" className="clm-pinned-cta" onClick={openApp} aria-label="Open Claimr app">
            <span className="clm-pinned-dot" aria-hidden="true" />
            <span className="clm-pinned-label">Open Claimr</span>
            <span className="clm-pinned-arrow" aria-hidden="true">↗</span>
          </button>
        </NoiseBackground>
      </div>

      <main className="clm-sticky-stack">
        {/* 1. HERO (Deep Emerald + Game Drop Tickets circling CLAIMR) */}
        <section
          className="clm-hero clm-hero-sticky"
          aria-label="Claimr Hero"
          onMouseMove={(e) => handleHeroPointerMove(e.clientX, e.currentTarget)}
          onMouseLeave={handleHeroPointerLeave}
        >
          <h1 className="clm-sr-only">Claimr — Free Game Giveaway Radar &amp; Alerts on Web, Android App &amp; iOS/Desktop PWA</h1>
          <div className="clm-hero-stage">
            {/* BACK HALF of 3D cylinder (z:1) — deep emerald matte backs behind CLAIMR */}
            <div className="clm-carousel-enter clm-carousel-enter-back" aria-hidden="true">
              <div className="clm-carousel-scene">
                <div className="clm-carousel-tilt">
                  <div className="clm-carousel-ring">
                    {heroCards.map((card, i) => {
                      const angle = (360 / heroCards.length) * i;
                      return (
                        <div
                          key={`back-${card.id}`}
                          className="clm-drop-card-back"
                          style={{ transform: `rotateY(${angle}deg) translateZ(${ringRadius}px) rotateY(180deg)` }}
                        />
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* CURSOR-REACTIVE WORDMARK (z:2) */}
            <div className="clm-hero-wordmark" aria-hidden="true">
              {WORDMARK_LETTERS.map((l, idx) => (
                <span
                  key={`${l.ch}-${idx}`}
                  ref={(el) => { heroCharRefs.current[idx] = el; }}
                  className="clm-char"
                  style={{
                    transform: introShow ? `scaleY(${l.restScale})` : `scaleY(${l.initialScale})`,
                    transition: introShow ? 'none' : `transform 0.9s cubic-bezier(0.55, 0, 0.1, 1) ${l.delayMs}ms`,
                  }}
                >
                  {l.ch}
                </span>
              ))}
            </div>

            {/* FRONT HALF of 3D cylinder (z:3) — Claimr Game Drop Ticket cards */}
            <div className="clm-carousel-enter clm-carousel-enter-front">
              <div className="clm-carousel-scene">
                <div className="clm-carousel-tilt">
                  <div className="clm-carousel-ring">
                    {heroCards.map((card, i) => {
                      const angle = (360 / heroCards.length) * i;
                      return (
                        <div
                          key={card.id}
                          className="clm-drop-card"
                          style={{ transform: `rotateY(${angle}deg) translateZ(${ringRadius}px)` }}
                        >
                          <div className="clm-card-banner">
                            {card.image && <img src={card.image} alt={card.title} />}
                            <span className="clm-card-free-stamp">{card.price}</span>
                          </div>
                          <div className="clm-card-body">
                            <div>
                              <h2 className="clm-card-title">{card.title}</h2>
                              <div className="clm-card-meta">
                                <span>{card.store}</span>
                                {card.worth && <span className="clm-card-worth">{card.worth}</span>}
                              </div>
                            </div>
                            <div className="clm-card-foot">
                              <span>{card.tag}</span>
                              <span>CLAIM ↗</span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="clm-hero-foot">
            <p className="clm-hero-lead">
              Great games.<br />Zero damage to your wallet.
            </p>
            <p style={{ margin: '6px 0 0', fontSize: 13, color: 'rgba(237,237,235,0.78)', letterSpacing: '0.01em' }}>
              Steam, Epic, GOG and more. All in one place. ↘
            </p>
            <div className="clm-platform-row">
              <a
                href="https://github.com/EklavyaAhuja/claimr/releases/latest/download/claimr-v1.3.0.apk"
                download="claimr-v1.3.0.apk"
                className="clm-plat-btn clm-plat-hero"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M17.523 15.3414c-.5511 0-.9993-.4486-.9993-.9997s.4482-.9993.9993-.9993c.551 0 .9993.4482.9993.9993.0001.5511-.4483.9997-.9993.9997m-11.046 0c-.5511 0-.9993-.4486-.9993-.9997s.4482-.9993.9993-.9993c.5511 0 .9993.4482.9993.9993 0 .5511-.4482.9997-.9993.9997m11.4045-6.02l1.9973-3.4592a.416.416 0 00-.1521-.5676.416.416 0 00-.5676.1521l-2.0223 3.503C15.5902 8.4126 13.8533 8.081 12 8.081s-3.5902.3315-5.1368.8687L4.8409 5.4467a.4161.4161 0 00-.5677-.1521.4157.4157 0 00-.1521.5676l1.9973 3.4592C2.6889 11.1867.3432 14.6589 0 18.741h24c-.3432-4.0821-2.6889-7.5543-6.1185-9.4196" />
                </svg>
                <span>Android APK v1.3</span>
              </a>
              <button
                type="button"
                className="clm-plat-btn clm-plat-hero"
                onClick={() => setShowIosModal(true)}
              >
                <svg width="13" height="13" viewBox="0 0 170 170" fill="currentColor" aria-hidden="true">
                  <path d="M150.37 130.25c-2.45 5.66-5.35 10.87-8.71 15.66-4.58 6.53-8.33 11.05-11.22 13.56-4.48 4.12-9.28 6.23-14.42 6.35-3.69 0-8.14-1.05-13.32-3.18-5.19-2.12-9.97-3.17-14.34-3.17-4.58 0-9.49 1.05-14.75 3.17-5.26 2.13-9.5 3.24-12.74 3.35-4.35.13-9.16-1.9-14.42-6.08-3.7-3.04-7.59-7.71-11.66-14.01-5.77-8.87-10.29-19.12-13.56-30.74-3.27-11.62-4.9-22.68-4.9-33.17 0-14.34 3.52-26.06 10.56-35.17 7.04-9.11 15.82-13.79 26.34-14.03 4.35 0 9.29 1.15 14.82 3.45 5.53 2.3 9.38 3.56 11.55 3.78 1.95-.22 5.86-1.54 11.72-3.97 5.86-2.43 10.74-3.52 14.65-3.26 11.55.77 20.89 5.38 28.02 13.82-10.22 6.19-15.22 14.77-15 25.74.22 8.68 3.58 15.99 10.08 21.93 6.5 5.94 14.28 9.32 23.34 10.14-2.17 6.4-4.83 12.87-7.98 19.42zM119.22 31.84c0-7.39 2.65-14.24 7.95-20.55 5.3-6.31 11.76-10.42 19.38-12.33-.22 1.52-.39 2.93-.52 4.24-.65 7.17-3.41 13.89-8.29 20.17-4.88 6.28-11.08 10.36-18.6 12.24l.08-3.77z" />
                </svg>
                <span>iOS web app</span>
              </button>
            </div>
          </div>
        </section>

        {/* 2. THE FEED — GIANT TYPOGRAPHY INDEX (STRICT LIVE + HONEST BACKFILL) */}
        <div id="section-feed" ref={(el) => { sectionRefs.current[0] = el; }} className="clm-nav-anchor" />
        <div ref={(el) => { layerRefs.current[0] = el; }} className="clm-sheet clm-band-bone" style={{ zIndex: 2 }}>
          <section className="clm-showcase">
            <h2 ref={(el) => { headingRefs.current[0] = el; }} className="clm-giant-edge">THE FEED</h2>

            {(() => {
              const matchesTab = (c: HeroCard) =>
                feedTab === 'All' || c.store.toLowerCase().includes(feedTab.toLowerCase());
              const liveInTab = topLiveDeals.filter(matchesTab);
              const seen = new Set(liveInTab.map((c) => c.title.toLowerCase().trim()));
              const backfill = FEED_CURATED_DROPS
                .filter((c) => matchesTab(c) && !seen.has(c.title.toLowerCase().trim()))
                .map((c) => ({ ...c, isLive: false }));
              const rows = [...liveInTab, ...backfill].slice(0, 5);
              const liveShownCount = rows.filter((r) => r.isLive).length;

              const handleFeedPointerMove = (e: React.MouseEvent<HTMLDivElement>) => {
                if (isMobile || !feedBoardRef.current || !feedPreviewRef.current) return;
                const rect = feedBoardRef.current.getBoundingClientRect();
                const previewW = 344;
                const previewH = 228;
                // Anchor preview cleanly in the right half so giant titles on the left stay readable
                const rawX = e.clientX - rect.left + 26;
                const minX = rect.width * 0.44;
                const maxX = Math.max(minX, rect.width - previewW - 24);
                const px = Math.max(minX, Math.min(maxX, rawX));
                const py = Math.max(-18, Math.min(rect.height - previewH + 18, e.clientY - rect.top - previewH * 0.5));
                const tilt = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 4;
                feedPreviewRef.current.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) scale(1) rotate(${tilt.toFixed(2)}deg)`;
              };

              return (
                <div
                  ref={feedBoardRef}
                  className="clm-feed-board"
                  onMouseMove={handleFeedPointerMove}
                  onMouseLeave={() => setHoveredFeedItem(null)}
                >
                  <div className="clm-feed-bar">
                    <div className="clm-feed-tabs" role="tablist" aria-label="Filter giveaways by store">
                      {(['All', 'Epic', 'Steam', 'GOG'] as const).map((tab) => (
                        <button
                          key={tab}
                          type="button"
                          role="tab"
                          aria-selected={feedTab === tab}
                          className={`clm-feed-tab${feedTab === tab ? ' active' : ''}`}
                          onClick={() => { setFeedTab(tab); setHoveredFeedItem(null); }}
                        >
                          {tab}
                        </button>
                      ))}
                    </div>
                    <span className="clm-feed-count">
                      <span aria-hidden="true">●</span>
                      {liveShownCount > 0
                        ? `${liveShownCount} LIVE ${liveShownCount === 1 ? 'PICK' : 'PICKS'}${liveCount > 0 ? ` · ${liveCount} TOTAL LIVE` : ''}`
                        : (liveCount > 0 ? `${liveCount} LIVE · CURATED PICKS` : 'CURATED PICKS')}
                    </span>
                  </div>

                  <div className="clm-feed-mob-hint">Hold any game to preview</div>

                  <div className={`clm-feed-list${hoveredFeedItem ? ' has-hover' : ''}`}>
                    {rows.map((item, idx) => {
                      const isHovered = hoveredFeedItem?.id === item.id;
                      return (
                        <div
                          key={item.id}
                          className={`clm-feed-row${isHovered ? ' is-hovered' : ''}`}
                          onMouseEnter={(e) => {
                            if (isMobile) return;
                            setHoveredFeedItem(item);
                            handleFeedPointerMove(e);
                          }}
                          onTouchStart={(e) => {
                            const t = e.touches[0];
                            touchStartYRef.current = t ? t.clientY : null;
                            setHoveredFeedItem(item);
                          }}
                          onTouchMove={(e) => {
                            const t = e.touches[0];
                            if (t && touchStartYRef.current !== null && Math.abs(t.clientY - touchStartYRef.current) > 12) {
                              setHoveredFeedItem(null);
                              touchStartYRef.current = null;
                            }
                          }}
                          onTouchEnd={() => {
                            touchStartYRef.current = null;
                            setHoveredFeedItem(null);
                          }}
                          onTouchCancel={() => {
                            touchStartYRef.current = null;
                            setHoveredFeedItem(null);
                          }}
                        >
                          <span className="clm-feed-idx">0{idx + 1}</span>
                          <div className="clm-feed-title">{item.title}</div>
                          <div className="clm-feed-meta">
                            <div className="clm-feed-sub">{item.store} · {item.tag}</div>
                            <div className="clm-feed-status-row">
                              <span className={`clm-feed-origin ${item.isLive ? 'live' : 'past'}`}>
                                {item.isLive ? 'LIVE NOW' : 'PAST DROP'}
                              </span>
                              {item.worth && <span className="clm-feed-worth">{item.worth}</span>}
                              <span className="clm-feed-free">FREE</span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div
                    ref={feedPreviewRef}
                    className={`clm-feed-preview${hoveredFeedItem ? ' visible' : ''}`}
                    aria-hidden="true"
                  >
                    {hoveredFeedItem && (
                      <>
                        <img
                          src={hoveredFeedItem.image || PAST_GIVEAWAY_COVERS.ds}
                          alt=""
                          className="clm-feed-preview-img"
                        />
                        <div className="clm-feed-preview-cap">
                          <span>{hoveredFeedItem.store} · {hoveredFeedItem.isLive ? 'LIVE' : 'PAST DROP'}</span>
                          <strong>{hoveredFeedItem.worth ? `${hoveredFeedItem.worth} → FREE` : 'FREE'}</strong>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              );
            })()}

            <div className="clm-lower-grid">
              <div className="clm-lower-cell">
                <p className="clm-copy-lg">Never miss a drop. Every store. One feed.</p>
              </div>
              <div className="clm-lower-cell">
                <p className="clm-copy-lg" style={{ maxWidth: 480 }}>
                  All the latest giveaways, without checking a dozen websites.
                </p>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, fontWeight: 700, letterSpacing: '0.08em', marginTop: 10, opacity: 0.72 }}>
                  STEAM · EPIC GAMES · GOG · itch.io · PRIME GAMING
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* 3. ONLY THE GOOD STUFF — BOLD VISUAL COMPARISON STAMPS */}
        <div id="section-filter" ref={(el) => { sectionRefs.current[1] = el; }} className="clm-nav-anchor" />
        <div ref={(el) => { layerRefs.current[1] = el; }} className="clm-sheet clm-band-obsidian" style={{ zIndex: 3 }}>
          <div className="clm-split">
            <div className="clm-split-col" style={{ justifyContent: 'center', alignItems: 'center' }}>
              <div className="clm-stamp-board">
                <div className="clm-stamp-top">
                  <span className="clm-mono-val" style={{ fontSize: 10 }}>WHAT CLAIMR KEEPS</span>
                  <div className="clm-filter-switch" style={{ marginBottom: 0, width: 224 }} role="group" aria-label="Filter preview">
                    <button
                      type="button"
                      className={filterMode === 'all' ? 'on' : ''}
                      aria-pressed={filterMode === 'all'}
                      onClick={() => setFilterMode('all')}
                    >
                      Unfiltered
                    </button>
                    <button
                      type="button"
                      className={filterMode === 'filtered' ? 'on' : ''}
                      aria-pressed={filterMode === 'filtered'}
                      onClick={() => setFilterMode('filtered')}
                    >
                      Claimr
                    </button>
                  </div>
                </div>

                {FILTER_ROWS.map((row) => {
                  const isCut = !row.isFree && filterMode === 'filtered';
                  return (
                    <div
                      key={row.label}
                      className={`clm-stamp-card${row.isFree ? ' yes' : ''}${isCut ? ' crossed' : ''}`}
                    >
                      <img src={row.img} alt={row.label} className="clm-stamp-thumb" loading="lazy" />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="clm-stamp-kicker">{row.store} · {row.tag}</div>
                        <div className="clm-stamp-label" style={{ fontSize: 15.5 }}>{row.label}</div>
                        <span className="clm-stamp-mini-pill">{row.pill}</span>
                      </div>
                      <span className={`clm-stamp-mark ${row.isFree ? 'yes' : isCut ? 'no' : 'neutral'}`}>
                        {row.isFree ? '✓ YES' : isCut ? '✕ NO' : '—'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="clm-split-col">
              <div style={{ position: 'relative' }}>
                <span className="clm-mono-val" style={{ display: 'inline-block', marginBottom: 8 }}>02 / LESS SEARCHING</span>
                <h2 ref={(el) => { headingRefs.current[1] = el; }} className="clm-giant-head">ONLY THE<br />GOOD<br />STUFF.</h2>
              </div>
              <div style={{ borderTop: '1px solid var(--hairline)', paddingTop: 28, marginTop: 48 }}>
                <p className="clm-copy-lg">Not a demo. Not a trial. Not a free weekend. Games you can actually keep forever.</p>
                <p style={{ margin: '14px 0 0', fontSize: 14, lineHeight: 1.5, color: 'rgba(237,237,235,0.66)', maxWidth: 420 }}>
                  Partial discounts, temporary trials, and expired keys get blocked before they ever reach your feed or send a ping.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* 4. ZERO COST — CENTERED ROLLING $0.00 COUNTDOWN (no screenshot marquee!) */}
        <div id="section-zero-cost" ref={(el) => { sectionRefs.current[2] = el; }} className="clm-nav-anchor" />
        <div ref={(el) => { layerRefs.current[2] = el; }} className="clm-sheet clm-band-emerald" style={{ zIndex: 4 }}>
          <div className="clm-zero-center" ref={zeroRef}>
            <div className="clm-zero-top">
              <span>03 / ZERO COST</span>
              <span>NO ADS. NO SUBSCRIPTIONS. NO CLAIMR ACCOUNT.</span>
            </div>

            <div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'rgba(4,20,13,0.75)' }}>
                THE PRICE OF PLAYING
              </div>
              <div className="clm-zero-hero-num">{fmtUsd(zeroVal)}</div>
              <div className="clm-zero-pill">
                <s>{fmtUsd(liveSavings > 0 ? liveSavings : 109.97)}</s>
                <span>→</span>
                <span>$0.00</span>
              </div>
            </div>

            <div style={{ maxWidth: 560 }}>
              <p className="clm-copy-lg" style={{ fontWeight: 700 }}>
                <span className="clm-underline">The games are free. So are we.</span>
              </p>
              <p style={{ margin: '10px 0 0', fontSize: 14.5, lineHeight: 1.45, color: 'rgba(4,20,13,0.82)', fontWeight: 500 }}>
                Claimr doesn&apos;t charge you to find your next favourite game. Amounts are illustrative, not current store prices.
              </p>
            </div>
          </div>
        </div>

        {/* 5. ONE RADAR — CHARCOAL + Tactical Crosshair Grid behind 2x2 cards */}
        <div id="section-alerts" ref={(el) => { sectionRefs.current[3] = el; }} className="clm-nav-anchor" />
        <div ref={(el) => { layerRefs.current[3] = el; }} className="clm-sheet clm-band-charcoal" style={{ zIndex: 5 }}>
          <div className="clm-split">
            <div className="clm-split-col">
              <div style={{ position: 'relative', display: 'inline-block' }}>
                <span className="clm-mono-val" style={{ display: 'inline-block', marginBottom: 8 }}>04 / THE WINDOW IS CLOSING</span>
                <h2 ref={(el) => { headingRefs.current[3] = el; }} className="clm-giant-head">BEFORE<br />IT&apos;S<br />GONE.</h2>
              </div>
              <div style={{ maxWidth: 400, display: 'flex', flexDirection: 'column', gap: 18, marginTop: 48 }}>
                <p className="clm-copy-lg">Free games don&apos;t wait for you.</p>
                <p className="clm-copy-lg">Get notified when they drop. Claim them before they disappear.</p>
              </div>
            </div>

            <div className="clm-split-col">
              <div className="clm-crosshair-stage">
                <svg viewBox="0 0 420 420" width="96%" style={{ position: 'absolute', maxWidth: 480 }} fill="none" aria-hidden="true">
                  <line x1="210" y1="20" x2="210" y2="400" stroke="#34D399" strokeWidth="1.5" opacity="0.22" />
                  <line x1="20" y1="210" x2="400" y2="210" stroke="#34D399" strokeWidth="1.5" opacity="0.22" />
                  <circle cx="210" cy="210" r="175" stroke="#10B981" strokeWidth="2" opacity="0.25" />
                  <circle cx="210" cy="210" r="95" stroke="#34D399" strokeWidth="1.5" strokeDasharray="6 8" opacity="0.35" />
                </svg>
                <div className="clm-alert-stage">
                  <div className="clm-alert-card">
                    <div style={{ position: 'relative' }}>
                      <img src={PAST_GIVEAWAY_COVERS.metro} alt="Metro: Last Light example giveaway" loading="lazy" />
                      <span style={{ position: 'absolute', top: 10, left: 10, background: 'rgba(5,56,38,0.92)', color: '#34D399', fontFamily: 'var(--font-mono)', fontSize: 9.5, fontWeight: 700, letterSpacing: '0.08em', padding: '4px 9px', borderRadius: 4 }}>
                        STEAM · FREE
                      </span>
                    </div>
                    <div className="clm-alert-timer">
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 9.5, letterSpacing: '0.1em', color: 'rgba(237,237,235,0.68)', marginBottom: 6 }}>
                        EXAMPLE GIVEAWAY COUNTDOWN
                      </span>
                      <LiveAlertClock />
                      <div className="clm-alert-labels">
                        <span>HRS</span><span>MIN</span><span>SEC</span>
                      </div>
                    </div>
                  </div>
                  <div className="clm-toast">
                    <span className="clm-toast-bell" aria-hidden="true">↗</span>
                    <div>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 9, letterSpacing: '0.08em', color: '#34D399' }}>CLAIMR · NOW</div>
                      <div style={{ fontSize: 13.5, fontWeight: 700, color: '#fff' }}>New giveaway detected.</div>
                      <div style={{ fontSize: 12, color: 'rgba(237,237,235,0.68)' }}>Another game just went free.</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 6. PAST DROPS — BIG EDGE HEADLINE + AUTO-SCROLLING PARALLAX CAROUSEL */}
        <div id="section-past" ref={(el) => { sectionRefs.current[4] = el; }} className="clm-nav-anchor" />
        <div ref={(el) => { layerRefs.current[4] = el; }} className="clm-sheet clm-band-bone" style={{ zIndex: 6 }}>
          <section className="clm-past-section">
            <div className="clm-past-head-wrap">
              <h2 ref={(el) => { headingRefs.current[4] = el; }} className="clm-giant-edge clm-highlights-head">PAST DROPS</h2>
              <p style={{ position: 'relative', zIndex: 2, fontSize: 'clamp(17px, 1.65vw, 24px)', fontWeight: 500, letterSpacing: '-0.01em', color: 'rgba(4,20,13,0.78)', textAlign: 'center', margin: '26px auto 10px', maxWidth: 740, lineHeight: 1.4 }}>
                Real games that once went free. The next one could be tomorrow.
              </p>
            </div>

            <ParallaxSpeedSlider
              items={PAST_DROPS_SLIDES}
              autoSpeed={56}
            />
          </section>
        </div>

        {/* 7. The VAULT — OBSIDIAN (FIXED centered "The" hugging VAULT!) */}
        <div id="section-vault" ref={(el) => { sectionRefs.current[5] = el; }} className="clm-nav-anchor" />
        <div ref={(el) => { layerRefs.current[5] = el; }} className="clm-sheet clm-band-obsidian" style={{ zIndex: 7 }}>
          <section className="clm-radar-top">
            <p className="clm-mono-val" style={{ margin: '0 0 8px' }}>06 / YOUR VAULT · LOOK WHAT YOU SAVED.</p>
            <div className="clm-vault-title-wrap">
              <span className="clm-serif-accent clm-vault-prefix">The</span>
              <h2 ref={(el) => { headingRefs.current[5] = el; }} className="clm-giant-edge">VAULT</h2>
            </div>

            <div className="clm-vault-interactive">
              <div className="clm-vault-app">
                <div className="clm-mini-top">
                  <b>claimr<span>.</span></b>
                  <small>VAULT DEMO</small>
                </div>
                <span style={{ fontSize: 10.5, color: 'rgba(237,237,235,0.58)' }}>Estimated saved value</span>
                <strong className="clm-vault-amount">{fmtUsd(vaultTotal)}</strong>
                <div style={{ fontSize: 11, color: 'rgba(237,237,235,0.58)', marginBottom: 8 }}>
                  {selectedVaultGames.length} game{selectedVaultGames.length === 1 ? '' : 's'} in your sample library
                </div>
                {ARCHIVE_GAMES.map((g) => {
                  const selected = vaultIds.includes(g.id);
                  return (
                    <button
                      key={g.id}
                      type="button"
                      className={`clm-vault-row${selected ? ' sel' : ''}`}
                      aria-pressed={selected}
                      onClick={() => toggleVaultGame(g.id)}
                    >
                      <img src={g.img} alt="" loading="lazy" />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 600, color: '#fff' }}>{g.name}</div>
                        <div style={{ fontSize: 10, color: 'rgba(237,237,235,0.58)' }}>{fmtUsd(g.price)} · sample value</div>
                      </div>
                      <b>{selected ? '✓' : '+'}</b>
                    </button>
                  );
                })}
                <div style={{ fontSize: 10, color: 'rgba(237,237,235,0.48)', marginTop: 10 }}>
                  Tap to add or remove a sample game.
                </div>
              </div>

              <div className="clm-vault-receipt">
                <div>
                  <div style={{ fontSize: 17, fontWeight: 800, letterSpacing: '-0.03em' }}>claimr.</div>
                  <div style={{ fontSize: 9.5, letterSpacing: '0.08em', opacity: 0.65 }}>YOUR GAMING RECEIPT</div>
                  <hr />
                  {selectedVaultGames.map((g) => (
                    <div className="clm-vault-receipt-row" key={g.id}>
                      <span>{g.name}</span>
                      <s>{fmtUsd(g.price)}</s>
                    </div>
                  ))}
                  {!selectedVaultGames.length && (
                    <div style={{ opacity: 0.55, fontSize: 10.5 }}>No games selected.</div>
                  )}
                  <hr />
                  <div className="clm-vault-receipt-row">
                    <b>YOU SAVED</b>
                    <b>{fmtUsd(vaultTotal)}</b>
                  </div>
                  <div className="clm-vault-receipt-paid">
                    <span>PAID</span>
                    <strong>$0.00</strong>
                  </div>
                </div>
                <div>
                  <div className="clm-barcode" aria-hidden="true" />
                  <div style={{ fontSize: 8.5, letterSpacing: '0.08em', opacity: 0.6, textAlign: 'center' }}>
                    SAMPLE DATA · HAPPY GAMING.
                  </div>
                </div>
              </div>
            </div>

            <div className="clm-lower-grid" style={{ textAlign: 'left', width: '100%' }}>
              <div className="clm-lower-cell">
                <p className="clm-copy-lg">Build your library. <span className="clm-underline">Not your expenses.</span></p>
              </div>
              <div className="clm-lower-cell">
                <p className="clm-copy-lg" style={{ maxWidth: 440 }}>Track claimed games and estimated savings. Your gaming receipt — paid $0.00.</p>
              </div>
            </div>
          </section>
        </div>

        {/* 8. GRAB Now + Deep Emerald Footer Bookend */}
        <div ref={(el) => { sectionRefs.current[6] = el; }} className="clm-nav-anchor" />
        <div ref={(el) => { layerRefs.current[6] = el; }} className="clm-sheet clm-sheet-last clm-band-emerald" style={{ zIndex: 8 }}>
          <div className="clm-split" style={{ minHeight: 'auto', paddingBottom: 0 }}>
            <div className="clm-split-col clm-grab-col">
              <div
                ref={joinArtRef}
                className="clm-join-art"
                style={{ cursor: isMobile ? 'default' : 'crosshair', userSelect: 'none' }}
                onMouseMove={(e) => { if (!isMobile) handleClaimPointerMove(e.clientX, e.clientY, e.currentTarget); }}
                onMouseLeave={handleClaimPointerLeave}
              >
                <h2 ref={(el) => { headingRefs.current[6] = el; }} className="clm-giant-head clm-grab-head">GRAB</h2>
                <span className="clm-serif-accent clm-grab-now">Now</span>
                <div className="clm-join-cluster">
                  {JOIN_CLUSTER_SLOTS.map((slot, i) => (
                    <img
                      key={i}
                      ref={(el) => { joinImgRefs.current[i] = el; }}
                      src={joinCovers[i]}
                      alt=""
                      className="clm-join-photo"
                      style={{
                        width: slot.w,
                        height: slot.h,
                        zIndex: slot.z,
                      }}
                    />
                  ))}
                </div>
              </div>
            </div>

            <div className="clm-split-col clm-grab-col">
              <p className="clm-copy-lg" style={{ maxWidth: 440, fontWeight: 600 }}>
                <span className="clm-underline">Play more. Pay less.</span> Your next favourite game might already be free.
              </p>
              <p style={{ margin: '10px 0 0', fontSize: 13.5, fontWeight: 500, opacity: 0.85 }}>
                Free to use. No Claimr account required.
              </p>
              <button type="button" className="clm-inline-cta" style={{ width: 'fit-content' }} onClick={openApp}>
                <span>Browse live drops</span>
                <span style={{ fontFamily: 'var(--font-mono)' }}>→</span>
              </button>
              <div className="clm-platform-row">
                <a
                  href="https://github.com/EklavyaAhuja/claimr/releases/latest/download/claimr-v1.3.0.apk"
                  download="claimr-v1.3.0.apk"
                  className="clm-plat-btn clm-plat-dark"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M17.523 15.3414c-.5511 0-.9993-.4486-.9993-.9997s.4482-.9993.9993-.9993c.551 0 .9993.4482.9993.9993.0001.5511-.4483.9997-.9993.9997m-11.046 0c-.5511 0-.9993-.4486-.9993-.9997s.4482-.9993.9993-.9993c.5511 0 .9993.4482.9993.9993 0 .5511-.4482.9997-.9993.9997m11.4045-6.02l1.9973-3.4592a.416.416 0 00-.1521-.5676.416.416 0 00-.5676.1521l-2.0223 3.503C15.5902 8.4126 13.8533 8.081 12 8.081s-3.5902.3315-5.1368.8687L4.8409 5.4467a.4161.4161 0 00-.5677-.1521.4157.4157 0 00-.1521.5676l1.9973 3.4592C2.6889 11.1867.3432 14.6589 0 18.741h24c-.3432-4.0821-2.6889-7.5543-6.1185-9.4196" />
                  </svg>
                  <span>Android APK v1.3</span>
                </a>
                <button
                  type="button"
                  className="clm-plat-btn clm-plat-dark"
                  onClick={() => setShowIosModal(true)}
                >
                  <svg width="13" height="13" viewBox="0 0 170 170" fill="currentColor" aria-hidden="true">
                    <path d="M150.37 130.25c-2.45 5.66-5.35 10.87-8.71 15.66-4.58 6.53-8.33 11.05-11.22 13.56-4.48 4.12-9.28 6.23-14.42 6.35-3.69 0-8.14-1.05-13.32-3.18-5.19-2.12-9.97-3.17-14.34-3.17-4.58 0-9.49 1.05-14.75 3.17-5.26 2.13-9.5 3.24-12.74 3.35-4.35.13-9.16-1.9-14.42-6.08-3.7-3.04-7.59-7.71-11.66-14.01-5.77-8.87-10.29-19.12-13.56-30.74-3.27-11.62-4.9-22.68-4.9-33.17 0-14.34 3.52-26.06 10.56-35.17 7.04-9.11 15.82-13.79 26.34-14.03 4.35 0 9.29 1.15 14.82 3.45 5.53 2.3 9.38 3.56 11.55 3.78 1.95-.22 5.86-1.54 11.72-3.97 5.86-2.43 10.74-3.52 14.65-3.26 11.55.77 20.89 5.38 28.02 13.82-10.22 6.19-15.22 14.77-15 25.74.22 8.68 3.58 15.99 10.08 21.93 6.5 5.94 14.28 9.32 23.34 10.14-2.17 6.4-4.83 12.87-7.98 19.42zM119.22 31.84c0-7.39 2.65-14.24 7.95-20.55 5.3-6.31 11.76-10.42 19.38-12.33-.22 1.52-.39 2.93-.52 4.24-.65 7.17-3.41 13.89-8.29 20.17-4.88 6.28-11.08 10.36-18.6 12.24l.08-3.77z" />
                  </svg>
                  <span>iOS web app</span>
                </button>
              </div>
            </div>
          </div>

          <div className="clm-footer-band">
            <footer className="clm-footer" role="contentinfo">
              <div>
                <img
                  src="/claimr-wordmark.png"
                  alt="Claimr"
                  style={{ height: 18, width: 'auto', display: 'block', mixBlendMode: 'screen', marginBottom: 8 }}
                />
                <div style={{ opacity: 0.72, color: '#34D399', fontFamily: 'var(--font-mono)', fontSize: 11.5 }}>claimr-app.vercel.app</div>
                <div className="clm-comm-row">
                  <a
                    href="https://discord.gg/gMATmybhk5"
                    target="_blank"
                    rel="noreferrer"
                    className="clm-comm-btn clm-comm-discord"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
                    </svg>
                    <span>Join Discord</span>
                  </a>
                  <a
                    href="https://github.com/EklavyaAhuja/claimr"
                    target="_blank"
                    rel="noreferrer"
                    className="clm-comm-btn"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z" />
                    </svg>
                    <span>GitHub</span>
                  </a>
                  <a
                    href="https://ko-fi.com/eklavyaahuja"
                    target="_blank"
                    rel="noreferrer"
                    className="clm-comm-btn"
                  >
                    <span>Support on Ko-fi</span>
                  </a>
                </div>
              </div>

              <div className="clm-footer-col">
                <div className="clm-footer-head">Explore</div>
                <a href="#section-feed" onClick={(e) => scrollToSection(e, 'section-feed')}>The feed</a>
                <a href="#section-past" onClick={(e) => scrollToSection(e, 'section-past')}>Past giveaways</a>
                <a href="#section-vault" onClick={(e) => scrollToSection(e, 'section-vault')}>The vault</a>
                <a href="#section-zero-cost" onClick={(e) => scrollToSection(e, 'section-zero-cost')}>Zero cost</a>
              </div>

              <div className="clm-footer-col">
                <div className="clm-footer-head">Get Claimr</div>
                <a href="https://github.com/EklavyaAhuja/claimr/releases/latest/download/claimr-v1.3.0.apk" download="claimr-v1.3.0.apk">Android APK v1.3</a>
                <button type="button" onClick={() => setShowIosModal(true)}>iOS web app</button>
              </div>

              <div className="clm-footer-col">
                <div className="clm-footer-head">Legal</div>
                <button type="button" onClick={() => setLegalModal('privacy')}>Privacy Policy</button>
                <button type="button" onClick={() => setLegalModal('terms')}>Terms of Use</button>
                <button type="button" onClick={() => setLegalModal('disclaimer')}>Disclaimer</button>
              </div>
            </footer>

            <div className="clm-legal-strip">
              <p style={{ margin: '0 auto', maxWidth: 680 }}>
                Independent community project — not affiliated with Steam, Epic Games, GOG, or any publisher. Trademarks belong to their respective owners.
              </p>
            </div>

            {/* Single colossal CLAIMR wordmark (bends symmetrically from both sides, unclipped!) */}
            <div ref={footerWordRef} className="clm-bend-wrap" aria-hidden="true">
              <svg className="clm-bend-svg" viewBox="0 0 1440 420" preserveAspectRatio="xMidYMax meet">
                <defs>
                  <path id="clm-bend-curve" ref={footerPathRef} d="M 60,330 Q 720,330 1380,330" />
                </defs>
                <text
                  fill="#EDEDEB"
                  fontFamily="'Inter', -apple-system, BlinkMacSystemFont, sans-serif"
                  fontWeight="800"
                  fontSize="296"
                  letterSpacing="-0.055em"
                >
                  <textPath href="#clm-bend-curve" startOffset="50%" textAnchor="middle">
                    CLAIMR
                  </textPath>
                </text>
              </svg>
            </div>

            <div className="clm-bend-legal">
              <span>© 2026 CLAIMR · INDEPENDENT COMMUNITY PROJECT. PROVIDED &quot;AS IS&quot; WITHOUT WARRANTY.</span>
              <span>MADE FOR PLAYERS.</span>
            </div>
          </div>
        </div>
      </main>

      {isMobile && hoveredFeedItem && (
        <div className="clm-feed-mob-preview" aria-hidden="true">
          <img
            src={hoveredFeedItem.image || PAST_GIVEAWAY_COVERS.ds}
            alt=""
          />
          <div className="clm-feed-preview-cap">
            <span>{hoveredFeedItem.store} · {hoveredFeedItem.isLive ? 'LIVE' : 'PAST DROP'}</span>
            <strong>{hoveredFeedItem.worth ? `${hoveredFeedItem.worth} → FREE` : 'FREE'}</strong>
          </div>
        </div>
      )}

      {/* LEGAL MODAL (Privacy Policy / Terms of Use / Disclaimer) */}
      {legalModal && (
        <div className="clm-ios-backdrop" role="dialog" aria-modal="true" aria-label="Legal information" onClick={() => setLegalModal(null)}>
          <div className="clm-ios-modal" style={{ width: 'min(560px, 100%)', maxHeight: '84vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <div>
                <div className="clm-mono-val" style={{ fontSize: 9.5, marginBottom: 3 }}>CLAIMR LEGAL</div>
                <h3 style={{ margin: 0, fontSize: 22, fontWeight: 700, color: '#fff', letterSpacing: '-0.02em' }}>
                  {legalModal === 'privacy' ? 'Privacy Policy' : legalModal === 'terms' ? 'Terms of Use' : 'Legal Disclaimer'}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close legal dialog"
                onClick={() => setLegalModal(null)}
                style={{ background: 'rgba(255,255,255,0.08)', border: 'none', color: '#fff', width: 32, height: 32, borderRadius: '50%', fontSize: 16, cursor: 'pointer' }}
              >
                ×
              </button>
            </div>

            {legalModal === 'privacy' && (
              <div style={{ fontSize: 13, lineHeight: 1.65, color: 'rgba(237,237,235,0.84)', display: 'flex', flexDirection: 'column', gap: 12 }}>
                <p style={{ margin: 0 }}><strong>1. No Personal Data Collected:</strong> Claimr does not require an account, username, password, or credit card information. We do not store storefront passwords, payment details, or personal identifying details.</p>
                <p style={{ margin: 0 }}><strong>2. Local Storage Usage:</strong> Your claimed games vault, hidden deal preferences, and user settings are stored locally on your device via standard browser storage (<code style={{ color: '#34D399' }}>localStorage</code>) and are never sent to external servers.</p>
                <p style={{ margin: 0 }}><strong>3. Push Notifications:</strong> If you opt-in to web or Android push notifications, an anonymous subscription token generated by your browser/device is registered with push services exclusively to deliver deal alert notifications. You can unsubscribe at any time in device settings.</p>
                <p style={{ margin: 0 }}><strong>4. Third-Party Links &amp; Donations:</strong> Claimr links directly to official storefront checkout pages (such as Steam, Epic Games, GOG, itch.io, PlayStation, Xbox, etc.). Those third-party services maintain their own privacy policies. We do not pass tracking parameters or sell browsing data. Contributions made via Ko-fi are purely voluntary donations supporting infrastructure costs and do not purchase games or grant special promotional access.</p>
                <p style={{ margin: 0 }}><strong>5. Contact:</strong> For inquiries regarding this policy or the app, reach out on Discord (<code style={{ color: '#818cf8' }}>discord.gg/gMATmybhk5</code>) or GitHub (<code style={{ color: '#fff' }}>github.com/EklavyaAhuja/claimr</code>).</p>
              </div>
            )}

            {legalModal === 'terms' && (
              <div style={{ fontSize: 13, lineHeight: 1.65, color: 'rgba(237,237,235,0.84)', display: 'flex', flexDirection: 'column', gap: 12 }}>
                <p style={{ margin: 0 }}><strong>1. Informational Service Provided &quot;As Is&quot;:</strong> Claimr is an open-source, community-driven deal discovery tool provided strictly &quot;as is&quot; and &quot;as available&quot;, without warranties of any kind, whether express or implied.</p>
                <p style={{ margin: 0 }}><strong>2. Storefront Terms Apply:</strong> All game claims, downloads, and redemptions occur solely on official third-party storefronts. Users agree to comply with the terms of service and subscriber agreements of the respective stores when claiming promotions.</p>
                <p style={{ margin: 0 }}><strong>3. Limitation of Liability:</strong> In no event shall Claimr, its contributors, or maintainers be liable for missed promotional offers, expired discounts, storefront outages, price changes, or damages resulting from the use or inability to use this service.</p>
                <p style={{ margin: 0 }}><strong>4. Acceptable Use:</strong> Users agree not to abuse, disrupt, or excessively scrape Claimr&apos;s services, APIs, or infrastructure.</p>
              </div>
            )}

            {legalModal === 'disclaimer' && (
              <div style={{ fontSize: 13, lineHeight: 1.65, color: 'rgba(237,237,235,0.84)', display: 'flex', flexDirection: 'column', gap: 12 }}>
                <p style={{ margin: 0 }}><strong>Non-Affiliation:</strong> Claimr is an independent community project and is not affiliated with, endorsed by, sponsored by, or associated with Steam, Valve Corporation, Epic Games, GOG, CD PROJEKT, itch.io, Ubisoft, Smilegate (Stove), Alienware, Dell Inc., Amazon.com (Prime Gaming), Sony Interactive Entertainment (PlayStation), Microsoft Corporation (Xbox), or any other game publisher or developer.</p>
                <p style={{ margin: 0 }}><strong>Trademarks &amp; Artwork:</strong> All trademarks, service marks, logos, brand names, store names, and game promotional artwork belong exclusively to their respective copyright and trademark owners and are utilized solely for identification and informational reference purposes under fair nominative use principles.</p>
                <p style={{ margin: 0 }}><strong>Non-Distribution &amp; Offer Terms:</strong> Claimr does not host, sell, distribute, or pirate digital games or software. All claims and redemptions happen directly on official storefront checkout pages. Offers, prices, promotional periods, and availability are set exclusively by each storefront and publisher, may change or terminate at any time without notice, and may vary by region, platform, age rating, or account prerequisites. Some offers may require storefront accounts, subscriptions, or memberships (such as Amazon Prime). Claimr does not guarantee that any promotional offer will be active or available when a user visits a link.</p>
              </div>
            )}

            <button
              type="button"
              className="clm-inline-cta"
              style={{ width: '100%', justifyContent: 'center', marginTop: 18, background: '#34D399', color: '#04140D', borderRadius: 2 }}
              onClick={() => setLegalModal(null)}
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* iOS HOME SCREEN INSTALL MODAL */}
      {showIosModal && (
        <div className="clm-ios-backdrop" role="dialog" aria-modal="true" aria-label="Install Claimr on iOS" onClick={() => setShowIosModal(false)}>
          <div className="clm-ios-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <div>
                <div className="clm-mono-val" style={{ fontSize: 9.5, marginBottom: 3 }}>IOS WEB APP</div>
                <h3 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: '#fff', letterSpacing: '-0.02em' }}>Install Claimr on iOS</h3>
              </div>
              <button
                type="button"
                aria-label="Close iOS install guide"
                onClick={() => setShowIosModal(false)}
                style={{ background: 'rgba(255,255,255,0.08)', border: 'none', color: '#fff', width: 32, height: 32, borderRadius: '50%', fontSize: 16, cursor: 'pointer' }}
              >
                ×
              </button>
            </div>
            <div className="clm-ios-step">
              <span className="clm-ios-num">1</span>
              <span>Open <strong>claimr-app.vercel.app</strong> in <strong>Safari</strong> on your iPhone or iPad.</span>
            </div>
            <div className="clm-ios-step">
              <span className="clm-ios-num">2</span>
              <span>Tap the <strong>Share</strong> button at the bottom of Safari.</span>
            </div>
            <div className="clm-ios-step">
              <span className="clm-ios-num">3</span>
              <span>Scroll down and choose <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.</span>
            </div>
            <div style={{ fontSize: 11.5, color: 'rgba(237,237,235,0.58)', marginTop: 10, lineHeight: 1.45 }}>
              Runs full-screen like a native app with push alerts enabled inside Settings (iOS 16.4+).
            </div>
            <button
              type="button"
              className="clm-inline-cta"
              style={{ width: '100%', justifyContent: 'center', marginTop: 16, background: '#34D399', color: '#04140D' }}
              onClick={() => setShowIosModal(false)}
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
