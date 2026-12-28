import fs from 'fs';
import path from 'path';

const SITE_URL = 'https://claimr-app.vercel.app';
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

function formatDate(raw) {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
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
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Claimr — Free Game Giveaway</title></head><body style="background:#000;color:#EDEDEB;font-family:sans-serif;"><div id="root"></div></body></html>`;
}

async function fetchFeedDeals() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${BACKEND_URL}/api/feed`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) return { loaded: false, deals: [] };
    const data = await res.json();
    const deals = Array.isArray(data?.deals) ? data.deals : [];
    const prime = Array.isArray(data?.primeGames) ? data.primeGames : [];
    return { loaded: true, deals: [...deals, ...prime] };
  } catch (_) {
    return { loaded: false, deals: [] };
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req, res) {
  const rawId = Array.isArray(req.query?.id) ? req.query.id[0] : req.query?.id;
  let dealId = String(rawId || '').split(/[?#]/)[0].trim();
  try { dealId = decodeURIComponent(dealId); } catch (_) {}

  const [baseHtml, feedResult] = await Promise.all([
    getBaseIndexHtml(),
    dealId ? fetchFeedDeals() : Promise.resolve({ loaded: true, deals: [] }),
  ]);
  const allDeals = feedResult.deals;

  const targetLow = dealId.toLowerCase();
  const deal = dealId
    ? allDeals.find((d) => {
        if (!d) return false;
        if (String(d.id || '') === dealId) return true;
        if (buildSlugForDeal(d, allDeals) === targetLow) return true;
        if (baseSlugFromTitle(d.title) === targetLow) return true;
        return false;
      })
    : null;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');

  if (!deal) {
    // Return real HTTP 404 when the feed loaded cleanly and no game matched (fixes soft-404 SEO issue).
    // If the backend itself briefly timed out, return 200 with a short 10s cache so React can still retry client-side.
    const isRealNotFound = Boolean(feedResult.loaded);
    res.setHeader(
      'Cache-Control',
      isRealNotFound ? 'public, s-maxage=60, stale-while-revalidate=120' : 'public, s-maxage=10, stale-while-revalidate=20'
    );
    const canonical = dealId
      ? `${SITE_URL}/game/${encodeURIComponent(dealId)}`
      : `${SITE_URL}/feed`;
    const fallbackTitle = isRealNotFound
      ? 'Giveaway Not Found or Ended | Claimr'
      : 'Giveaway Deal & Live Free Games | Claimr';
    const fallbackDesc = 'This giveaway may have ended or does not exist. Browse currently active 100% free games on Steam, Epic Games Store, GOG, and Prime Gaming on Claimr.';
    let html = baseHtml;
    html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(fallbackTitle)}</title>`);
    html = replaceMeta(html, /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i, `<meta name="description" content="${escapeHtml(fallbackDesc)}" />`);
    html = replaceMeta(html, /<meta\s+name="robots"\s+content="[^"]*"\s*\/?>/i, `<meta name="robots" content="${isRealNotFound ? 'noindex, follow' : 'index, follow'}" />`);
    html = replaceMeta(html, /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i, `<link rel="canonical" href="${escapeHtml(canonical)}" />`);
    html = replaceMeta(html, /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:title" content="${escapeHtml(fallbackTitle)}" />`);
    html = replaceMeta(html, /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:description" content="${escapeHtml(fallbackDesc)}" />`);
    html = replaceMeta(html, /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:url" content="${escapeHtml(canonical)}" />`);
    html = html.replace(
      '<div id="root"></div>',
      `<div id="root"><main style="max-width:720px;margin:0 auto;padding:48px 24px;color:#EDEDEB;line-height:1.6;"><h1>${isRealNotFound ? 'Giveaway Not Found or Ended' : 'Loading Giveaway'}</h1><p>${escapeHtml(fallbackDesc)}</p><p><a href="/free-games" style="color:#34D399;">All Free Games</a> · <a href="/epic-games" style="color:#34D399;">Epic Games</a> · <a href="/steam" style="color:#34D399;">Steam</a> · <a href="/gog" style="color:#34D399;">GOG</a> · <a href="/feed" style="color:#34D399;">Open Live Feed &rarr;</a></p></main></div>`
    );
    return res.status(isRealNotFound ? 404 : 200).send(html);
  }

  const title = cleanTitleText(deal.title);
  const store = String(deal.platform || deal.source || 'PC').trim();
  const worth = String(deal.originalPrice || deal.worth || '').trim();
  const expired = Boolean(deal.isExpired || deal.expiryStatus === 'EXPIRED');
  const endDateStr = formatDate(deal.expiresAt || deal.endDate);
  const pubDateStr = formatDate(deal.publishedAt || deal.createdAt);
  const summaryRaw = String(deal.quickTake || deal.aboutGame || deal.description || '').replace(/\s+/g, ' ').trim();
  const genres = Array.isArray(deal.genres) ? deal.genres.filter(Boolean).slice(0, 5) : [];
  const claimSteps = Array.isArray(deal.claimSteps) ? deal.claimSteps.filter(Boolean).slice(0, 5) : [];
  const cleanSlug = buildSlugForDeal(deal, allDeals);
  const canonical = `${SITE_URL}/game/${encodeURIComponent(cleanSlug)}`;
  const ogImage = safeHttpsUrl(deal.resolvedImage || deal.image || deal.bannerImage);

  const pageTitle = expired
    ? `${title} (Expired Giveaway) — ${store} | Claimr`
    : `${title} — Free on ${store}${worth ? ` (Was ${worth})` : ''} | Claimr`;

  const descParts = [];
  if (expired) {
    descParts.push(`${title} giveaway on ${store} has ended${endDateStr ? ` (${endDateStr})` : ''}.`);
  } else {
    descParts.push(`Claim ${title} free to keep on ${store}${worth ? ` (normally ${worth})` : ''}${endDateStr ? ` until ${endDateStr}` : ''}.`);
  }
  if (summaryRaw) descParts.push(summaryRaw);
  const pageDesc = descParts.join(' ').slice(0, 158);

  // Build Offer JSON-LD (unique per giveaway)
  const offerLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: title,
    description: summaryRaw || pageDesc,
    image: ogImage,
    category: genres.length ? genres.join(', ') : 'Video Game',
    offers: {
      '@type': 'Offer',
      url: canonical,
      price: '0.00',
      priceCurrency: 'USD',
      availability: expired
        ? 'https://schema.org/Discontinued'
        : 'https://schema.org/InStock',
      ...(deal.expiresAt || deal.endDate ? { priceValidUntil: new Date(deal.expiresAt || deal.endDate).toISOString().split('T')[0] } : {}),
      seller: {
        '@type': 'Organization',
        name: store,
      },
    },
  };

  let html = baseHtml;
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(pageTitle)}</title>`);
  html = replaceMeta(html, /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i, `<meta name="description" content="${escapeHtml(pageDesc)}" />`);
  html = replaceMeta(html, /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i, `<link rel="canonical" href="${escapeHtml(canonical)}" />`);
  html = replaceMeta(html, /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:title" content="${escapeHtml(pageTitle)}" />`);
  html = replaceMeta(html, /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:description" content="${escapeHtml(pageDesc)}" />`);
  html = replaceMeta(html, /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:url" content="${escapeHtml(canonical)}" />`);
  html = replaceMeta(html, /<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:image" content="${escapeHtml(ogImage)}" />`);
  html = replaceMeta(html, /<meta\s+property="og:image:secure_url"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:image:secure_url" content="${escapeHtml(ogImage)}" />`);
  html = replaceMeta(html, /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i, `<meta name="twitter:title" content="${escapeHtml(pageTitle)}" />`);
  html = replaceMeta(html, /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i, `<meta name="twitter:description" content="${escapeHtml(pageDesc)}" />`);
  html = replaceMeta(html, /<meta\s+name="twitter:image"\s+content="[^"]*"\s*\/?>/i, `<meta name="twitter:image" content="${escapeHtml(ogImage)}" />`);
  html = html.replace(
    '</head>',
    `    <script type="application/ld+json">${JSON.stringify(offerLd).replace(/</g, '\\u003c')}</script>\n  </head>`
  );

  // Readable initial HTML for crawlers & AI agents (replaced seamlessly once React mounts)
  const stepsHtml = claimSteps.length
    ? `<h2>How to Claim</h2><ol>${claimSteps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ol>`
    : '';
  const genreLine = genres.length ? `<p><strong>Genres:</strong> ${escapeHtml(genres.join(' · '))}</p>` : '';
  const statusBanner = expired
    ? `<p style="color:#F59E0B;"><strong>Expired Giveaway</strong>${pubDateStr || endDateStr ? ` — Originally free${pubDateStr ? ` from ${escapeHtml(pubDateStr)}` : ''}${endDateStr ? ` to ${escapeHtml(endDateStr)}` : ''}.` : ''}</p>`
    : `<p style="color:#34D399;"><strong>Free to keep on ${escapeHtml(store)}</strong>${worth ? ` · Originally ${escapeHtml(worth)}` : ''}${endDateStr ? ` · Ends ${escapeHtml(endDateStr)}` : ''}</p>`;

  const ssrFallback = `<div id="root"><main style="max-width:760px;margin:0 auto;padding:48px 24px;color:#EDEDEB;line-height:1.6;"><h1>${escapeHtml(title)} — ${expired ? 'Expired' : 'Free on'} ${escapeHtml(store)}</h1>${statusBanner}<img src="${escapeHtml(ogImage)}" alt="${escapeHtml(title)}" style="width:100%;max-width:680px;border-radius:8px;margin:16px 0;" />${summaryRaw ? `<p>${escapeHtml(summaryRaw)}</p>` : ''}${genreLine}${stepsHtml}<p style="margin-top:24px;"><a href="/feed" style="color:#34D399;">Browse more active free games on Claimr &rarr;</a></p></main></div>`;
  html = html.replace('<div id="root"></div>', ssrFallback);

  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
  return res.status(200).send(html);
}
