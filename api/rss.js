const SITE_URL = 'https://claimr-app.vercel.app';
const BACKEND_URL = (
  process.env.EXPO_PUBLIC_BACKEND_URL ||
  process.env.BACKEND_URL ||
  'https://lootquest-backend.onrender.com'
).replace(/\/+$/, '');

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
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

function toRfc822(raw) {
  const d = raw ? new Date(raw) : new Date();
  return Number.isNaN(d.getTime()) ? new Date().toUTCString() : d.toUTCString();
}

export default async function handler(req, res) {
  let items = [];
  let allForSlugs = [];

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(`${BACKEND_URL}/api/feed`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (resp.ok) {
      const data = await resp.json();
      const deals = Array.isArray(data?.deals) ? data.deals : [];
      const prime = Array.isArray(data?.primeGames) ? data.primeGames : [];
      allForSlugs = [...deals, ...prime];
      items = deals
        .filter((d) => d && d.id && !d.isExpired && !d.isNsfw && d.expiryStatus !== 'EXPIRED')
        .sort((a, b) => Number(b.publishedAt || b.createdAt || 0) - Number(a.publishedAt || a.createdAt || 0))
        .slice(0, 40);
    }
  } catch (_) {
    items = [];
  }

  const now = new Date().toUTCString();
  const itemsXml = items
    .map((d) => {
      const title = cleanTitleText(d.title);
      const store = String(d.platform || d.source || 'PC').trim();
      const worth = String(d.originalPrice || d.worth || '').trim();
      const link = `${SITE_URL}/game/${encodeURIComponent(buildSlugForDeal(d, allForSlugs))}`;
      const summary = String(d.quickTake || d.aboutGame || d.description || '')
        .replace(/\s+/g, ' ')
        .trim();
      const desc = [
        `Free on ${store}${worth ? ` (normally ${worth})` : ''}.`,
        d.timeLeft ? `${d.timeLeft}.` : '',
        summary,
      ]
        .filter(Boolean)
        .join(' ');
      const itemTitle = `${title} — Free on ${store}${worth ? ` (${worth})` : ''}`;

      return (
        `    <item>\n` +
        `      <title>${escapeXml(itemTitle)}</title>\n` +
        `      <link>${escapeXml(link)}</link>\n` +
        `      <guid isPermaLink="true">${escapeXml(link)}</guid>\n` +
        `      <pubDate>${escapeXml(toRfc822(d.publishedAt || d.createdAt))}</pubDate>\n` +
        `      <category>${escapeXml(store)}</category>\n` +
        `      <description>${escapeXml(desc)}</description>\n` +
        `    </item>`
      );
    })
    .join('\n');

  const rss =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">\n` +
    `  <channel>\n` +
    `    <title>Claimr — Live Free Games Feed</title>\n` +
    `    <link>${SITE_URL}/feed</link>\n` +
    `    <description>Verified 100% free-to-keep PC and console game giveaways across Steam, Epic Games Store, GOG, Prime Gaming, and more.</description>\n` +
    `    <language>en-us</language>\n` +
    `    <lastBuildDate>${now}</lastBuildDate>\n` +
    `    <atom:link href="${SITE_URL}/rss.xml" rel="self" type="application/rss+xml" />\n` +
    (itemsXml ? `${itemsXml}\n` : '') +
    `  </channel>\n` +
    `</rss>\n`;

  res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=1200');
  return res.status(200).send(rss);
}
