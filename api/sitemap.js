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

function baseSlugFromTitle(raw) {
  return String(raw || '')
    .replace(/^\[[^\]]+\]\s*/g, '')
    .replace(/^\([^)]+\)\s*/g, '')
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

function toIsoDate(raw, fallback) {
  if (!raw) return fallback;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return fallback;
  return d.toISOString().split('T')[0];
}

export default async function handler(req, res) {
  const today = new Date().toISOString().split('T')[0];
  const entries = [
    { loc: `${SITE_URL}/`, lastmod: today, changefreq: 'hourly', priority: '1.0' },
    { loc: `${SITE_URL}/free-games`, lastmod: today, changefreq: 'hourly', priority: '0.95' },
    { loc: `${SITE_URL}/epic-games`, lastmod: today, changefreq: 'daily', priority: '0.9' },
    { loc: `${SITE_URL}/steam`, lastmod: today, changefreq: 'hourly', priority: '0.9' },
    { loc: `${SITE_URL}/gog`, lastmod: today, changefreq: 'daily', priority: '0.85' },
    { loc: `${SITE_URL}/ending-soon`, lastmod: today, changefreq: 'hourly', priority: '0.85' },
    { loc: `${SITE_URL}/home`, lastmod: today, changefreq: 'hourly', priority: '0.85' },
    { loc: `${SITE_URL}/feed`, lastmod: today, changefreq: 'hourly', priority: '0.9' },
  ];

  const seen = new Set(entries.map((e) => e.loc));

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
      const all = [...deals, ...prime];

      for (const d of all) {
        if (!d || !d.id || d.isNsfw) continue;
        const slug = buildSlugForDeal(d, all);
        const loc = `${SITE_URL}/game/${encodeURIComponent(slug)}`;
        if (seen.has(loc)) continue;
        seen.add(loc);
        entries.push({
          loc,
          lastmod: toIsoDate(d.updatedAt || d.publishedAt || d.createdAt, today),
          changefreq: d.isExpired || d.expiryStatus === 'EXPIRED' ? 'monthly' : 'daily',
          priority: d.isExpired || d.expiryStatus === 'EXPIRED' ? '0.4' : '0.7',
        });
      }
    }
  } catch (_) {
    // Gracefully return the 3 core URLs if backend temporarily times out
  }

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    entries
      .map(
        (e) =>
          `  <url>\n` +
          `    <loc>${escapeXml(e.loc)}</loc>\n` +
          `    <lastmod>${escapeXml(e.lastmod)}</lastmod>\n` +
          `    <changefreq>${escapeXml(e.changefreq)}</changefreq>\n` +
          `    <priority>${escapeXml(e.priority)}</priority>\n` +
          `  </url>`
      )
      .join('\n') +
    `\n</urlset>\n`;

  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=1800');
  return res.status(200).send(xml);
}
