import fs from 'fs';
import path from 'path';

const SITE_URL = 'https://claimr-app.vercel.app';
const APK_URL = 'https://github.com/EklavyaAhuja/claimr/releases/latest/download/claimr-v1.3.0.apk';
const BACKEND_URL = (
  process.env.EXPO_PUBLIC_BACKEND_URL ||
  process.env.BACKEND_URL ||
  'https://lootquest-backend.onrender.com'
).replace(/\/+$/, '');

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHttpsUrl(url, fallback = `${SITE_URL}/og-image.png`) {
  if (!url || typeof url !== 'string') return fallback;
  const trimmed = url.trim();
  if (trimmed.startsWith('https://')) return trimmed;
  if (trimmed.startsWith('http://')) return trimmed.replace(/^http:\/\//i, 'https://');
  return fallback;
}

function cleanTitleText(raw) {
  return String(raw || 'Free Game Giveaway')
    .replace(/^\[[^\]]+\]\s*/g, '')
    .replace(/^\([^)]+\)\s*/g, '')
    .trim() || 'Free Game Giveaway';
}

function baseSlugFromTitle(raw) {
  return cleanTitleText(raw)
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
}

function storeSlugForDeal(deal) {
  let s = String(deal?.platform || deal?.source || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 20);
  const hasMobile =
    Array.isArray(deal?.platforms) &&
    deal.platforms.some((p) => /mobile|android|ios/i.test(String(p || '')));
  if (hasMobile && s && !s.includes('mobile') && !s.includes('android') && !s.includes('ios')) {
    s = `${s}-mobile`.slice(0, 27);
  }
  return s;
}

function buildSlugForDeal(deal, allDeals) {
  const base = baseSlugFromTitle(deal?.title);
  if (!base) return String(deal?.id || '');
  const dupes = allDeals.filter((o) => o && baseSlugFromTitle(o.title) === base);
  if (dupes.length > 1) {
    const s = storeSlugForDeal(deal);
    const withStore = s ? `${base}-${s}` : base;
    const sameStoreDupes = dupes.filter((o) => {
      const os = storeSlugForDeal(o);
      return (os ? `${base}-${os}` : base) === withStore;
    });
    if (sameStoreDupes.length > 1) {
      const tail = String(deal?.id || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(-4);
      return tail ? `${withStore}-${tail}` : withStore;
    }
    return withStore;
  }
  return base;
}

function replaceMeta(html, pattern, replacement) {
  if (pattern.test(html)) {
    return html.replace(pattern, replacement);
  }
  return html.replace('</head>', `    ${replacement}\n  </head>`);
}

function formatDate(raw) {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

function parseMs(raw) {
  if (!raw) return NaN;
  const n = typeof raw === 'number' ? raw : Date.parse(raw);
  return Number.isFinite(n) ? n : NaN;
}

let cachedIndexHtml = null;
async function getBaseIndexHtml() {
  if (cachedIndexHtml) return cachedIndexHtml;
  const candidates = [
    path.join(process.cwd(), 'dist', 'index.html'),
    path.join(process.cwd(), 'public', 'index.html'),
  ];
  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        const text = fs.readFileSync(filePath, 'utf8');
        if (text && text.includes('</head>')) {
          cachedIndexHtml = text;
          return text;
        }
      }
    } catch (_) {}
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(`${SITE_URL}/index.html`, { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      const text = await res.text();
      if (text && text.includes('</head>')) {
        cachedIndexHtml = text;
        return text;
      }
    }
  } catch (_) {}
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Claimr — Free Games Found</title></head><body style="background:#000;color:#EDEDEB;font-family:sans-serif;"><div id="root"></div></body></html>`;
}

async function fetchFeedData() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${BACKEND_URL}/api/feed`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) return { loaded: false, deals: [], primeGames: [], upcoming: [] };
    const data = await res.json();
    return {
      loaded: true,
      deals: Array.isArray(data?.deals) ? data.deals : [],
      primeGames: Array.isArray(data?.primeGames) ? data.primeGames : [],
      upcoming: Array.isArray(data?.upcoming) ? data.upcoming : [],
    };
  } catch (_) {
    return { loaded: false, deals: [], primeGames: [], upcoming: [] };
  } finally {
    clearTimeout(timer);
  }
}

const PAGES = {
  home: {
    mode: 'app',
    path: '/home',
    title: 'Home — Best Free Game Right Now | Claimr',
    description: 'Featured spotlight of the best 100% free-to-keep game right now across Steam, Epic Games, GOG, and Prime Gaming. Available on Web, Android APK, and iOS/Desktop PWA.',
    heading: 'Best Free Game Right Now',
    intro: 'Live spotlight of verified 100% free-to-keep PC and console giveaways.',
    filter: (d) => d,
  },
  feed: {
    mode: 'app',
    path: '/feed',
    title: 'Live Free Games Feed — Steam, Epic & GOG | Claimr',
    description: 'Browse all live verified 100% free-to-keep games, DLCs, and giveaway rewards across Steam, Epic Games Store, GOG, Prime Gaming, and more on Claimr.',
    heading: 'Live Free Games Feed',
    intro: 'Every currently active verified giveaway across Steam, Epic Games, GOG, and more.',
    filter: (d) => d,
  },
  'free-games': {
    mode: 'standalone',
    path: '/free-games',
    title: 'Free PC & Console Games Today — Live Giveaways | Claimr',
    description: 'Find every verified 100% free-to-keep PC, console, and mobile game available today on Steam, Epic Games Store, GOG, and Prime Gaming. Updated live with zero account required.',
    heading: 'Free Games Today',
    eyebrow: 'ALL STORES · UPDATED LIVE',
    intro: 'Verified 100% free-to-keep games you can claim directly on official storefronts right now — no partial sales, no temporary free weekends.',
    emptyText: 'No active giveaways matched right now. Check back soon or enable push alerts in the Claimr Android APK or PWA.',
    filter: (d) => d,
  },
  'epic-games': {
    mode: 'standalone',
    path: '/epic-games',
    title: 'Epic Games Free Games This Week (PC & Mobile) | Claimr',
    description: 'Track this week’s Epic Games Store free PC and mobile games plus upcoming mystery game drops. Claim before expiry with live countdowns and push alerts on Claimr.',
    heading: 'Epic Games Free Games',
    eyebrow: 'EPIC GAMES STORE · PC & MOBILE',
    intro: 'Weekly free-to-keep games from Epic Games Store across PC, Android, and iOS — plus upcoming free games announced ahead of rotation.',
    emptyText: 'No Epic Games freebies are currently listed. Check back Thursday when Epic rotates its free games.',
    filter: (d) => {
      const hay = `${d.platform || ''} ${d.source || ''} ${(d.platforms || []).join(' ')}`.toLowerCase();
      return hay.includes('epic');
    },
  },
  steam: {
    mode: 'standalone',
    path: '/steam',
    title: 'Free Steam Games to Keep — 100% Off Giveaways | Claimr',
    description: 'Discover verified 100% off Steam games, DLCs, and limited-time key giveaways you can keep forever. Track live Steam drops on Web, Android APK, and PWA.',
    heading: 'Free Steam Games',
    eyebrow: 'STEAM · FREE TO KEEP',
    intro: 'Verified Steam giveaways, publisher 100%-off promos, and limited-time Steam key drops. Excludes permanently free-to-play titles and temporary trials.',
    emptyText: 'No verified Steam free-to-keep giveaways are live right now. Turn on Claimr push alerts to catch the next publisher drop fast.',
    filter: (d) => {
      const hay = `${d.platform || ''} ${d.source || ''}`.toLowerCase();
      return hay.includes('steam') || Boolean(d.steamAppId && !hay.includes('epic') && !hay.includes('gog'));
    },
  },
  gog: {
    mode: 'standalone',
    path: '/gog',
    title: 'GOG Free Games Today — DRM-Free Giveaways | Claimr',
    description: 'Claim DRM-free GOG games whenever they go 100% free for a limited time. Live tracking, countdowns, and instant push alerts on Web, Android APK, and PWA.',
    heading: 'GOG Free Games',
    eyebrow: 'GOG · DRM-FREE GIVEAWAYS',
    intro: 'Limited-time DRM-free giveaways from GOG.com you can claim and keep forever — no launcher lock-in.',
    emptyText: 'No GOG giveaways are currently live. GOG drops flash freebies regularly — check All Free Games or enable Claimr alerts.',
    filter: (d) => `${d.platform || ''} ${d.source || ''}`.toLowerCase().includes('gog'),
  },
  'ending-soon': {
    mode: 'standalone',
    path: '/ending-soon',
    title: 'Free Game Giveaways Ending Soon — Last Chance | Claimr',
    description: 'Grab these free Steam, Epic Games, and GOG giveaways before they expire. Sorted by soonest deadline so you never miss a 100% free game again.',
    heading: 'Ending Soon',
    eyebrow: 'LAST CHANCE · SORTED BY EXPIRY',
    intro: 'Active free-to-keep games sorted by the earliest deadline first so you can claim expiring drops before they disappear.',
    emptyText: 'No giveaways with upcoming expiry timers are currently listed.',
    filter: (d) => {
      const ms = parseMs(d.expiresAt || d.endDate);
      return Number.isFinite(ms) && ms > Date.now();
    },
    sortByExpiry: true,
  },
};

function buildItemListLd(items, allForSlugs, canonical, pageName) {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: pageName,
    url: canonical,
    numberOfItems: items.length,
    itemListElement: items.slice(0, 30).map((d, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: cleanTitleText(d.title),
      url: `${SITE_URL}/game/${encodeURIComponent(buildSlugForDeal(d, allForSlugs))}`,
    })),
  };
}

function renderStandalonePage({ cfg, deals, allForSlugs, upcoming, canonical }) {
  const navLinks = [
    { href: '/free-games', label: 'All Free' },
    { href: '/epic-games', label: 'Epic Games' },
    { href: '/steam', label: 'Steam' },
    { href: '/gog', label: 'GOG' },
    { href: '/ending-soon', label: 'Ending Soon' },
  ];

  const cardsHtml = deals.length
    ? `<div class="grid">${deals
        .map((d) => {
          const title = cleanTitleText(d.title);
          const slug = buildSlugForDeal(d, allForSlugs);
          const store = String(d.platform || d.source || 'PC').trim();
          const worth = String(d.originalPrice || d.worth || '').trim();
          const img = safeHttpsUrl(d.resolvedImage || d.image || d.bannerImage);
          const desc = String(d.quickTake || d.aboutGame || d.description || '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 140);
          const endStr = formatDate(d.expiresAt || d.endDate);
          const timeBadge = d.timeLeft ? String(d.timeLeft) : (endStr ? `Ends ${endStr}` : '');
          return (
            `<a class="card" href="/game/${encodeURIComponent(slug)}">` +
            `<div class="thumb-wrap"><img src="${escapeHtml(img)}" alt="${escapeHtml(title)}" loading="lazy" /></div>` +
            `<div class="meta-row"><span>${escapeHtml(store)}</span>${timeBadge ? `<span class="time">${escapeHtml(timeBadge)}</span>` : ''}</div>` +
            `<h2>${escapeHtml(title)}</h2>` +
            (desc ? `<p class="desc">${escapeHtml(desc)}</p>` : '') +
            `<div class="price-row"><span class="free">FREE</span>${worth ? `<span class="old">${escapeHtml(worth)}</span>` : ''}<span class="go">Details &rarr;</span></div>` +
            `</a>`
          );
        })
        .join('\n')}</div>`
    : `<div class="empty"><p>${escapeHtml(cfg.emptyText)}</p><a class="cta" href="/free-games">Browse all active free games &rarr;</a></div>`;

  const upcomingHtml =
    cfg.path === '/epic-games' && Array.isArray(upcoming) && upcoming.length > 0
      ? `<section class="upcoming"><h2>Upcoming Epic Free Games</h2><div class="up-list">${upcoming
          .slice(0, 6)
          .map((u) => {
            const ut = cleanTitleText(u?.title || u?.deal?.title || 'Mystery Game');
            const startStr = formatDate(u?.startDate || u?.startsAt);
            return `<div class="up-row"><strong>${escapeHtml(ut)}</strong><span>${startStr ? `Starts ${escapeHtml(startStr)}` : 'Coming soon'}</span></div>`;
          })
          .join('')}</div></section>`
      : '';

  const itemListLd = buildItemListLd(deals, allForSlugs, canonical, cfg.heading);
  const breadcrumbLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Claimr', item: `${SITE_URL}/` },
      { '@type': 'ListItem', position: 2, name: cfg.heading, item: canonical },
    ],
  };

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <title>${escapeHtml(cfg.title)}</title>
    <meta name="description" content="${escapeHtml(cfg.description)}" />
    <meta name="robots" content="index, follow, max-image-preview:large" />
    <link rel="canonical" href="${escapeHtml(canonical)}" />
    <link rel="sitemap" type="application/xml" title="Sitemap" href="/sitemap.xml" />
    <link rel="alternate" type="application/rss+xml" title="Claimr — Live Free Games Feed" href="${SITE_URL}/rss.xml" />
    <link rel="icon" type="image/png" sizes="64x64" href="/favicon.png?v=claimr_v3" />
    <meta property="og:site_name" content="Claimr" />
    <meta property="og:type" content="website" />
    <meta property="og:title" content="${escapeHtml(cfg.title)}" />
    <meta property="og:description" content="${escapeHtml(cfg.description)}" />
    <meta property="og:url" content="${escapeHtml(canonical)}" />
    <meta property="og:image" content="${SITE_URL}/og-image.png" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtml(cfg.title)}" />
    <meta name="twitter:description" content="${escapeHtml(cfg.description)}" />
    <meta name="twitter:image" content="${SITE_URL}/og-image.png" />
    <script type="application/ld+json">${JSON.stringify(itemListLd).replace(/</g, '\\u003c')}</script>
    <script type="application/ld+json">${JSON.stringify(breadcrumbLd).replace(/</g, '\\u003c')}</script>
    <style>
      * { box-sizing: border-box; }
      body { margin: 0; background: #000; color: #EDEDEB; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.5; -webkit-font-smoothing: antialiased; }
      a { color: inherit; text-decoration: none; }
      .wrap { max-width: 1180px; margin: 0 auto; padding: 0 24px; }
      header { position: sticky; top: 0; z-index: 20; background: rgba(0,0,0,0.9); backdrop-filter: blur(8px); border-bottom: 1px solid #1C1C1E; }
      .bar { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 60px; flex-wrap: wrap; padding: 8px 0; }
      .brand img { height: 18px; display: block; mix-blend-mode: screen; }
      nav { display: flex; gap: 18px; flex-wrap: wrap; align-items: center; }
      nav a { font-size: 12px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #86868B; padding-bottom: 4px; border-bottom: 2px solid transparent; }
      nav a:hover, nav a.on { color: #EDEDEB; border-bottom-color: #34D399; }
      .open-btn { background: #34D399; color: #04140D; font-size: 11.5px; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; padding: 8px 14px; border-radius: 4px; }
      .hero { padding: 48px 0 28px; border-bottom: 1px solid #1C1C1E; }
      .eyebrow { font-size: 11px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: #34D399; margin: 0 0 10px; }
      h1 { font-size: clamp(32px, 5vw, 52px); line-height: 1.05; letter-spacing: -0.03em; margin: 0 0 12px; }
      .intro { color: #A1A1AA; font-size: 16px; max-width: 720px; margin: 0; }
      .count { margin-top: 14px; font-size: 12px; font-weight: 600; color: #86868B; text-transform: uppercase; letter-spacing: 0.08em; }
      .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); gap: 24px; padding: 32px 0 48px; }
      .card { display: flex; flex-direction: column; border-bottom: 1px solid #1C1C1E; padding-bottom: 16px; transition: border-color 150ms ease; }
      .card:hover { border-bottom-color: #34D399; }
      .thumb-wrap { aspect-ratio: 16 / 9; background: #0C0C0E; border: 1px solid #1C1C1E; border-radius: 6px; overflow: hidden; margin-bottom: 12px; }
      .thumb-wrap img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .meta-row { display: flex; justify-content: space-between; gap: 8px; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #86868B; margin-bottom: 6px; }
      .time { color: #F59E0B; }
      .card h2 { font-size: 19px; line-height: 1.2; letter-spacing: -0.015em; margin: 0 0 6px; }
      .desc { color: #A1A1AA; font-size: 13.5px; line-height: 1.45; margin: 0 0 12px; flex: 1; }
      .price-row { display: flex; align-items: baseline; gap: 10px; margin-top: auto; font-size: 13px; }
      .free { color: #34D399; font-weight: 800; letter-spacing: 0.04em; }
      .old { color: #71717A; text-decoration: line-through; }
      .go { margin-left: auto; color: #EDEDEB; font-weight: 600; font-size: 12.5px; }
      .empty { padding: 48px 0; color: #A1A1AA; font-size: 15px; }
      .cta { display: inline-block; margin-top: 12px; color: #34D399; font-weight: 700; }
      .upcoming { padding: 24px 0 36px; border-top: 1px solid #1C1C1E; }
      .upcoming h2 { font-size: 20px; margin: 0 0 14px; }
      .up-list { display: flex; flex-direction: column; }
      .up-row { display: flex; justify-content: space-between; gap: 12px; padding: 12px 0; border-bottom: 1px solid #161618; font-size: 14px; }
      .up-row span { color: #86868B; }
      footer { border-top: 1px solid #1C1C1E; padding: 32px 0 48px; color: #86868B; font-size: 13px; }
      .foot-links { display: flex; flex-wrap: wrap; gap: 16px; margin-bottom: 12px; }
      .foot-links a:hover { color: #34D399; }
      @media (max-width: 720px) { .wrap { padding: 0 16px; } .hero { padding: 32px 0 22px; } }
    </style>
  </head>
  <body>
    <header>
      <div class="wrap bar">
        <a class="brand" href="/" aria-label="Claimr Home"><img src="/claimr-wordmark.png" alt="Claimr" /></a>
        <nav aria-label="Platforms">
          ${navLinks.map((n) => `<a href="${n.href}"${n.href === cfg.path ? ' class="on"' : ''}>${n.label}</a>`).join('')}
        </nav>
        <a class="open-btn" href="/feed">Open App &rarr;</a>
      </div>
    </header>
    <main class="wrap">
      <section class="hero">
        <p class="eyebrow">${escapeHtml(cfg.eyebrow)}</p>
        <h1>${escapeHtml(cfg.heading)}</h1>
        <p class="intro">${escapeHtml(cfg.intro)}</p>
        <div class="count">${deals.length} active ${deals.length === 1 ? 'giveaway' : 'giveaways'} · Available on Web, Android APK &amp; iOS/Desktop PWA</div>
      </section>
      ${cardsHtml}
      ${upcomingHtml}
    </main>
    <footer>
      <div class="wrap">
        <div class="foot-links">
          <a href="/">Overview</a>
          <a href="/home">Spotlight Home</a>
          <a href="/feed">Live App Feed</a>
          <a href="/free-games">All Free Games</a>
          <a href="/epic-games">Epic Games</a>
          <a href="/steam">Steam</a>
          <a href="/gog">GOG</a>
          <a href="/ending-soon">Ending Soon</a>
          <a href="/rss.xml">RSS Feed</a>
          <a href="${APK_URL}">Android APK v1.3</a>
        </div>
        <p style="margin:0;">Claimr is an independent free game giveaway tracker — not affiliated with claimr.io, Valve/Steam, Epic Games, GOG, or any publisher.</p>
      </div>
    </footer>
  </body>
</html>`;
}

export default async function handler(req, res) {
  const rawPage = Array.isArray(req.query?.page) ? req.query.page[0] : req.query?.page;
  const pageKey = String(rawPage || 'free-games').toLowerCase().trim();
  const cfg = PAGES[pageKey] || PAGES['free-games'];
  const canonical = `${SITE_URL}${cfg.path}`;

  const feed = await fetchFeedData();
  const allForSlugs = [...feed.deals, ...feed.primeGames];

  let filtered = allForSlugs
    .filter((d) => d && d.id && !d.isExpired && !d.isNsfw && d.expiryStatus !== 'EXPIRED')
    .filter(cfg.filter);

  if (cfg.sortByExpiry) {
    filtered = filtered.sort((a, b) => parseMs(a.expiresAt || a.endDate) - parseMs(b.expiresAt || b.endDate));
  } else {
    filtered = filtered.sort(
      (a, b) => Number(b.publishedAt || b.createdAt || 0) - Number(a.publishedAt || a.createdAt || 0)
    );
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader(
    'Cache-Control',
    feed.loaded ? 'public, s-maxage=300, stale-while-revalidate=600' : 'public, s-maxage=15, stale-while-revalidate=30'
  );

  if (cfg.mode === 'standalone') {
    const html = renderStandalonePage({
      cfg,
      deals: filtered,
      allForSlugs,
      upcoming: feed.upcoming,
      canonical,
    });
    return res.status(200).send(html);
  }

  // App route pre-render (/home and /feed): keep exact SPA index.html + server-side canonical + live crawlable links
  const baseHtml = await getBaseIndexHtml();
  const itemListLd = buildItemListLd(filtered, allForSlugs, canonical, cfg.heading);
  const linksHtml = filtered
    .slice(0, 25)
    .map((d) => {
      const slug = buildSlugForDeal(d, allForSlugs);
      const title = cleanTitleText(d.title);
      const store = String(d.platform || d.source || 'PC').trim();
      const worth = String(d.originalPrice || d.worth || '').trim();
      return `<li><a href="/game/${encodeURIComponent(slug)}" style="color:#34D399;">${escapeHtml(title)} — Free on ${escapeHtml(store)}${worth ? ` (${escapeHtml(worth)})` : ''}</a></li>`;
    })
    .join('');

  let html = baseHtml;
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(cfg.title)}</title>`);
  html = replaceMeta(html, /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i, `<meta name="description" content="${escapeHtml(cfg.description)}" />`);
  html = replaceMeta(html, /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i, `<link rel="canonical" href="${escapeHtml(canonical)}" />`);
  html = replaceMeta(html, /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:title" content="${escapeHtml(cfg.title)}" />`);
  html = replaceMeta(html, /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:description" content="${escapeHtml(cfg.description)}" />`);
  html = replaceMeta(html, /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:url" content="${escapeHtml(canonical)}" />`);
  html = html.replace(
    '</head>',
    `    <script type="application/ld+json">${JSON.stringify(itemListLd).replace(/</g, '\\u003c')}</script>\n  </head>`
  );
  html = html.replace(
    '<div id="root"></div>',
    `<div id="root"><main style="max-width:860px;margin:0 auto;padding:48px 24px;color:#EDEDEB;line-height:1.6;"><h1>${escapeHtml(cfg.heading)}</h1><p>${escapeHtml(cfg.intro)}</p><ul>${linksHtml}</ul><p><a href="/free-games" style="color:#34D399;">All Free Games</a> · <a href="/epic-games" style="color:#34D399;">Epic Games</a> · <a href="/steam" style="color:#34D399;">Steam</a> · <a href="/gog" style="color:#34D399;">GOG</a> · <a href="/ending-soon" style="color:#34D399;">Ending Soon</a></p></main></div>`
  );

  return res.status(200).send(html);
}
