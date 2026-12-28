// Claimr Web PWA Service Worker (App Shell Cache, Stale-While-Revalidate Feed, Offline Fallback)
const SHELL_CACHE_NAME = 'claimr-shell-v31';
const FEED_CACHE_NAME = 'claimr-feed-v3';

const APP_SHELL_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.png',
  '/claimr-wordmark.png',
  '/Icon_Latest.png',
  '/icon-192.png',
  '/icon-192-maskable.png',
  '/icon-512.png',
  '/icon-512-maskable.png',
];

// 1. Install Event: Pre-cache App Shell & immediately take over
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE_NAME).then((cache) => {
      return cache.addAll(APP_SHELL_ASSETS).catch((err) => {
        console.warn('[SW] App shell pre-caching partial failure:', err);
      });
    })
  );
  self.skipWaiting();
});

// 2. Activate Event: Clean up outdated caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== SHELL_CACHE_NAME && key !== FEED_CACHE_NAME) {
            console.log('[SW] Deleting stale cache:', key);
            return caches.delete(key);
          }
        })
      );
    })
  );
  return self.clients.claim();
});

// 3. User-triggered update message handler
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// 4. Fetch Handler: Strategy routing
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  // Only handle http: and https: requests (bypass chrome-extension:, about:, etc.)
  if (!req.url.startsWith('http://') && !req.url.startsWith('https://')) return;

  const url = new URL(req.url);

  // Bypass localhost / dev tools, hot updates, and WebSocket debuggers so local development is always 100% fresh
  if (
    url.hostname === 'localhost' ||
    url.hostname === '127.0.0.1' ||
    url.pathname.includes('hot-update') ||
    url.pathname.includes('_expo/ws') ||
    url.pathname.includes('.bundle') ||
    url.protocol === 'ws:' ||
    url.protocol === 'wss:'
  ) {
    return;
  }

  // A. API & Proxy Requests: Cache-First within TTL (avoids redundant serverless hits), then Stale-While-Revalidate
  if (url.pathname.startsWith('/api/proxy') || url.hostname.includes('reddit.com') || url.hostname.includes('gamerpower.com')) {
    const reqLower = req.url.toLowerCase();
    const ttlMs = (
      reqLower.includes('appdetails') ||
      reqLower.includes('appreviews') ||
      reqLower.includes('storesearch') ||
      reqLower.includes('steamspy') ||
      reqLower.includes('gog.com') ||
      reqLower.includes('content%2fproducts') ||
      reqLower.includes('content/products')
    ) ? 60 * 60 * 1000 : 5 * 60 * 1000;

    event.respondWith(
      caches.open(FEED_CACHE_NAME).then(async (cache) => {
        const cachedResponse = await cache.match(req);

        if (cachedResponse) {
          const cachedAtStr = cachedResponse.headers.get('x-claimr-cached-at');
          if (cachedAtStr) {
            const ageMs = Date.now() - Date.parse(cachedAtStr);
            if (!isNaN(ageMs) && ageMs >= 0 && ageMs < ttlMs) {
              return cachedResponse;
            }
          }
        }

        const fetchPromise = fetch(req)
          .then(async (networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              try {
                const cloned = networkResponse.clone();
                const buf = await cloned.arrayBuffer();
                const headers = new Headers(networkResponse.headers);
                headers.set('x-claimr-cached-at', new Date().toISOString());
                await cache.put(req, new Response(buf, {
                  status: networkResponse.status,
                  statusText: networkResponse.statusText,
                  headers,
                }));
              } catch {}
            }
            return networkResponse;
          })
          .catch(() => {
            if (cachedResponse) {
              return cachedResponse;
            }
            return new Response(JSON.stringify({ error: 'Network unavailable', offline: true }), {
              status: 503,
              statusText: 'Service Unavailable',
              headers: { 'Content-Type': 'application/json' },
            });
          });

        // Return cached immediately if available, otherwise wait for network
        return cachedResponse || fetchPromise;
      })
    );
    return;
  }

  // B. Navigation Requests (SPA): Network-First, fallback to cached index.html
  if (req.mode === 'navigate' || req.destination === 'document' || (url.origin === self.location.origin && url.pathname === '/')) {
    event.respondWith(
      fetch(req)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const copy = networkResponse.clone();
            caches.open(SHELL_CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return networkResponse;
        })
        .catch(async () => {
          const cachedDoc = await caches.match(req);
          if (cachedDoc) return cachedDoc;
          const fallback = (await caches.match('/index.html')) || (await caches.match('/'));
          if (fallback) return fallback;
          return new Response('<!DOCTYPE html><html><body>Claimr is currently offline.</body></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          });
        })
    );
    return;
  }

  // C. App Shell & Static Assets: Cache-First, fallback to network
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(req).then((cachedResponse) => {
        if (cachedResponse) return cachedResponse;

        return fetch(req)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
              const copy = networkResponse.clone();
              caches.open(SHELL_CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
            }
            return networkResponse;
          })
          .catch(() => {
            return new Response('', { status: 404, statusText: 'Not Found' });
          });
      })
    );
    return;
  }

  // D. External assets (fonts, images): Stale-While-Revalidate with guaranteed Response fallback
  event.respondWith(
    caches.match(req).then(async (cached) => {
      try {
        const netRes = await fetch(req);
        if (netRes && netRes.status === 200) {
          const copy = netRes.clone();
          caches.open(SHELL_CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return netRes;
      } catch {
        if (cached) return cached;
        // Never resolve undefined to event.respondWith
        return new Response('', { status: 404, statusText: 'Resource Not Available' });
      }
    })
  );
});

// Helper to strip any emojis from notification title & body
function stripEmojis(str) {
  if (!str) return '';
  return str
    .replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F191}-\u{1F251}\u{1F004}\u{1F0CF}\u{1F170}-\u{1F171}\u{1F17E}-\u{1F17F}\u{1F18E}\u{3030}\u{2B50}\u{2B55}\u{2934}-\u{2935}\u{2B05}-\u{2B07}\u{2B1B}-\u{2B1C}\u{3297}\u{3299}\u{FE0F}]/gu, '')
    .replace(/^[🆓🎁🎮📢🔥⚡✨👀\s]+/u, '')
    .replace(/[🆓🎁🎮📢🔥⚡✨👀]+/u, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const STORE_DOMAINS = [
  'store.steampowered.com',
  'steampowered.com',
  'epicgames.com',
  'store.epicgames.com',
  'gog.com',
  'itch.io',
  'ubisoft.com',
  'store.ubisoft.com',
  'ea.com',
  'store.playstation.com',
  'playstation.com',
  'xbox.com',
  'microsoft.com',
  'battle.net',
  'stove.co.kr',
  'page.onstove.com',
  'indiegala.com',
  'fanatical.com',
  'humblebundle.com',
  'primegaming.com',
  'gaming.amazon.com',
];

const THIRD_PARTY_TASK_HOSTS = [
  { match: 'gleam.io', name: 'Gleam' },
  { match: 'gleam', name: 'Gleam' },
  { match: 'givee.club', name: 'Givee.Club' },
  { match: 'givee', name: 'Givee.Club' },
  { match: 'alienwarearena.com', name: 'Alienware Arena' },
  { match: 'alienware', name: 'Alienware Arena' },
  { match: 'gaming.lenovo.com', name: 'Lenovo Legion' },
  { match: 'steelseries', name: 'SteelSeries' },
  { match: 'keylol', name: 'Keylol' },
  { match: 'grabfreegame', name: 'GrabFreeGames' },
  { match: 'opiumpulses', name: 'Opium Pulses' },
  { match: 'gamehag', name: 'Gamehag' },
  { match: 'giveaway.su', name: 'Giveaway.su' },
  { match: 'giveawaysu', name: 'Giveaway.su' },
  { match: 'simplo.gg', name: 'Simplo' },
];

function isStoreHostUrl(giveawayUrl) {
  if (!giveawayUrl) return false;
  let hostname = '';
  try {
    const parsed = new URL(giveawayUrl);
    hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    const match = giveawayUrl.match(/https?:\/\/(?:www\.)?([^\/\s]+)/i);
    hostname = match ? match[1].toLowerCase() : '';
  }
  if (!hostname) return false;
  return STORE_DOMAINS.some((domain) => hostname === domain || hostname.endsWith('.' + domain));
}

function resolveGiveawayHost(url, platform, rawTitle) {
  const urlLower = (url || '').toLowerCase();
  for (const item of THIRD_PARTY_TASK_HOSTS) {
    if (urlLower.includes(item.match)) return item.name;
  }
  if (urlLower.includes('steampowered.com') || urlLower.includes('steamcommunity.com')) return 'Steam';
  if (urlLower.includes('epicgames.com')) return 'Epic Games';
  if (urlLower.includes('gog.com')) return 'GOG';
  if (urlLower.includes('itch.io')) return 'itch.io';
  if (urlLower.includes('ubisoft.com')) return 'Ubisoft';
  if (urlLower.includes('xbox.com')) return 'Xbox';
  if (urlLower.includes('playstation.com')) return 'PlayStation';
  if (urlLower.includes('ea.com')) return 'EA';
  if (urlLower.includes('stove') || urlLower.includes('onstove')) return 'Stove';
  if (urlLower.includes('amazon') || urlLower.includes('primegaming')) return 'Prime Gaming';

  const titleLower = (rawTitle || '').toLowerCase();
  for (const item of THIRD_PARTY_TASK_HOSTS) {
    if (titleLower.includes(item.match)) return item.name;
  }

  if (platform && platform.toLowerCase() !== 'pc' && platform.toLowerCase() !== 'unknown') {
    return platform;
  }
  return 'Steam';
}

function resolveIsTask(url, rawTitle, explicitTask) {
  if (typeof explicitTask === 'boolean') return explicitTask;
  const str = `${url || ''} ${rawTitle || ''}`.toLowerCase();
  for (const item of THIRD_PARTY_TASK_HOSTS) {
    if (str.includes(item.match)) return true;
  }
  if (str.includes('task') || str.includes('actions required') || str.includes('entries required') || str.includes('gleam') || str.includes('givee')) {
    return true;
  }
  if (url && !isStoreHostUrl(url)) {
    return true;
  }
  return false;
}

function cleanGameTitleText(raw) {
  if (!raw) return '';
  return raw
    .replace(/^\[[^\]]+\]\s*/, '')
    .replace(/^\([^)]+\)\s*/, '')
    .replace(/\s*-\s*Gleam.*$/i, '')
    .replace(/\s*-\s*Givee.*$/i, '')
    .replace(/\s*-\s*Alienware.*$/i, '')
    .trim();
}

function cleanTitleForMatching(t) {
  if (!t) return '';
  return String(t)
    .toLowerCase()
    .replace(/\[[^\]]+\]/g, '')
    .replace(/\([^)]+\)/g, '')
    .replace(/\b(steam|gog|epicgames|epic|itchio|itch|playstation|xbox|pc|dlc|key|giveaway|free|game|pack|bundle)\b/g, '')
    .replace(/[^a-z0-9]/gi, '')
    .trim();
}

function getCanonicalPlatform(plat) {
  const s = String(plat || '').toLowerCase();
  if (s.includes('steam')) return 'steam';
  if (s.includes('epic')) return 'epic';
  if (s.includes('gog')) return 'gog';
  if (/\bitch(?:\.io)?\b/i.test(s)) return 'itch';
  if (s.includes('ubisoft') || s.includes('uplay')) return 'ubisoft';
  if (s.includes('stove')) return 'stove';
  if (s.includes('alienware')) return 'alienware';
  if (s.includes('prime') || s.includes('amazon')) return 'prime';
  if (s.includes('playstation') || s.includes('ps4') || s.includes('ps5') || s.includes('psn')) return 'playstation';
  if (s.includes('xbox')) return 'xbox';
  if (s.includes('indiegala') || s.includes('gala')) return 'indiegala';
  return s.replace(/[^a-z0-9]/g, '') || 'pc';
}

// Persist incoming push alerts to Cache API so PWA Alerts screen can sync them on launch.
// Also returns { duplicate: boolean } using 7-day normalized title + canonical platform checks
// (mirroring Android's handleRemoteMessage dedupe).
async function savePushAlertToCache(data) {
  try {
    const cache = await caches.open('claimr-alerts-cache');
    const existingRes = await cache.match('/__claimr_alerts.json');
    let alerts = [];
    if (existingRes) {
      try {
        alerts = await existingRes.json();
      } catch {}
    }
    const id = data.postId ? String(data.postId) : `notif_${Date.now()}`;
    const isAdminManual = Boolean(data.isManualPush) || id.startsWith('custom_');
    const incomingTitleClean = cleanTitleForMatching(data.gameTitle || data.displayTitle || '');
    const incomingPlatCanon = getCanonicalPlatform(data.actualHost || data.platform || 'Steam');
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;

    const isDuplicate = alerts.some((a) => {
      if (a.id === id) return true;
      if (isAdminManual || data.isAnnouncement || a.isAnnouncement) return false;
      const aTitleClean = cleanTitleForMatching(a.title || '');
      const aPlatCanon = getCanonicalPlatform(a.platform || '');
      const isRecent = Math.abs(Date.now() - (a.timestamp || 0)) < sevenDaysMs;
      return Boolean(incomingTitleClean && aTitleClean && incomingTitleClean === aTitleClean && incomingPlatCanon === aPlatCanon && isRecent);
    });

    if (!isDuplicate) {
      alerts.unshift({
        id: id,
        title: data.gameTitle || data.displayTitle || 'New Freebie Alert',
        description: data.displayBody || 'Free giveaway available now.',
        timestamp: Date.now(),
        platform: data.actualHost || data.platform || 'Steam',
        isLive: true,
        isAnnouncement: Boolean(data.isAnnouncement),
        actionUrl: data.url,
        coverImage: data.image || undefined,
      });
      alerts = alerts.slice(0, 50);
      await cache.put(
        '/__claimr_alerts.json',
        new Response(JSON.stringify(alerts), {
          headers: { 'Content-Type': 'application/json' },
        })
      );
    }
    return { duplicate: isDuplicate };
  } catch (err) {
    console.warn('[SW] Error caching push alert:', err);
    return { duplicate: false };
  }
}

// Notify any currently open Claimr tabs/windows about the new push
async function notifyOpenClients(data) {
  try {
    const windowClients = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windowClients) {
      client.postMessage({
        type: 'CLAIMR_PUSH_RECEIVED',
        data: data,
      });
    }
  } catch (err) {
    console.warn('[SW] Error notifying open clients of push:', err);
  }
}

// 5. Push Notification Listener (Clean handler matching native Android app)
self.addEventListener('push', (event) => {
  let parsed = {};
  if (event.data) {
    try {
      parsed = event.data.json();
    } catch {
      parsed = { body: event.data.text() };
    }
  }

  const rawUrl = parsed.url || '';
  const rawReddit = parsed.redditTitle || '';
  const rawTitle = parsed.title || '';
  const rawBody = parsed.body || '';
  const platform = parsed.platform || 'Steam';
  const rawType = (parsed.type || '').toLowerCase();

  const isAnnouncement = Boolean(parsed.isAnnouncement || rawType === 'announcement');
  const gameTitle = stripEmojis(parsed.gameTitle || cleanGameTitleText(rawReddit) || cleanGameTitleText(rawTitle) || 'Free Game');
  const isDirect = isStoreHostUrl(rawUrl);
  const isTask = isAnnouncement ? false : resolveIsTask(rawUrl, `${rawReddit} ${rawTitle} ${rawBody}`, parsed.isTask);
  const actualHost = isAnnouncement ? 'Claimr' : resolveGiveawayHost(rawUrl, platform, rawReddit || rawTitle);

  const isDlc = !isAnnouncement && (rawType.includes('dlc') || rawReddit.toLowerCase().includes('dlc') || rawTitle.toLowerCase().includes('dlc'));
  const isBeta = !isAnnouncement && (rawType.includes('beta') || rawReddit.toLowerCase().includes('beta') || rawTitle.toLowerCase().includes('beta'));

  let storeLabel = '';
  let compactLabel = '';
  if (isAnnouncement) {
    storeLabel = 'Claimr';
    compactLabel = 'Claimr';
  } else if (!isDirect && isTask) {
    const keyPrefix = (platform && platform.toLowerCase() !== 'pc' && platform.toLowerCase() !== actualHost.toLowerCase())
      ? `${platform} `
      : '';
    if (isDlc) {
      storeLabel = `${keyPrefix}DLC Key on ${actualHost}`;
      compactLabel = `${keyPrefix}DLC Key`;
    } else if (isBeta) {
      storeLabel = `${keyPrefix}Beta on ${actualHost}`;
      compactLabel = `${keyPrefix}Beta`;
    } else {
      storeLabel = `${keyPrefix}Key on ${actualHost}`;
      compactLabel = `${keyPrefix}Key`;
    }
  } else {
    const displayHost = isDirect ? actualHost : (actualHost || platform || 'Steam');
    const shortHost = displayHost.replace(/^Epic Games$/i, 'Epic').replace(/^Epic Games Mobile$/i, 'Epic Mobile').replace(/^PlayStation$/i, 'PS');
    if (isDlc) {
      storeLabel = `Free DLC on ${displayHost}`;
      compactLabel = `DLC · ${shortHost}`;
    } else if (isBeta) {
      storeLabel = `Beta on ${displayHost}`;
      compactLabel = `Beta · ${shortHost}`;
    } else {
      storeLabel = `Free on ${displayHost}`;
      compactLabel = `Free · ${shortHost}`;
    }
  }

  function buildLockscreenTitle(name, fullSuffix, shortSuffix, maxLen = 44) {
    const cleanName = String(name || '').trim();
    const full = `${cleanName} · ${fullSuffix}`;
    if (full.length <= maxLen) return full;
    const withShort = `${cleanName} · ${shortSuffix}`;
    if (withShort.length <= maxLen) return withShort;
    const avail = Math.max(12, maxLen - shortSuffix.length - 4); // " · " + "…"
    let trimmed = cleanName.slice(0, avail);
    const lastSpace = trimmed.lastIndexOf(' ');
    if (lastSpace >= Math.floor(avail * 0.55)) trimmed = trimmed.slice(0, lastSpace);
    return `${trimmed.replace(/[\s,;:–—-]+$/, '')}… · ${shortSuffix}`;
  }

  function clampBodyText(text, suffix = '', maxLen = 110) {
    const cleanText = String(text || '').trim();
    const room = Math.max(20, maxLen - suffix.length);
    if (cleanText.length <= room) return cleanText + suffix;
    let trimmed = cleanText.slice(0, room - 1);
    const lastSpace = trimmed.lastIndexOf(' ');
    if (lastSpace >= Math.floor(room * 0.6)) trimmed = trimmed.slice(0, lastSpace);
    return trimmed.replace(/[\s,;:–—-]+$/, '') + '…' + suffix;
  }

  // Title leads with the game name + store badge; Body shows the rich AI tagline / quick take / verified price
  const richBodyCandidate = stripEmojis(rawBody || parsed.pushTagline || parsed.quickTake || '');
  const isDuplicateTitleBody = Boolean(
    richBodyCandidate &&
    cleanTitleForMatching(richBodyCandidate) &&
    cleanTitleForMatching(richBodyCandidate) === cleanTitleForMatching(gameTitle)
  );
  const hasRichBody = Boolean(richBodyCandidate && !isDuplicateTitleBody);

  let displayTitle = '';
  if (isAnnouncement) {
    displayTitle = stripEmojis(rawTitle || gameTitle || 'Claimr');
  } else if (hasRichBody) {
    displayTitle = buildLockscreenTitle(gameTitle, storeLabel, compactLabel, 44);
  } else {
    displayTitle = storeLabel;
  }

  let displayBody = '';
  const needsTasksSuffix = Boolean(!isAnnouncement && isTask && !(hasRichBody ? richBodyCandidate : gameTitle).toLowerCase().includes('task') && !(hasRichBody ? richBodyCandidate : gameTitle).toLowerCase().includes('quest'));
  const tasksSuffix = needsTasksSuffix ? ' · Tasks required' : '';
  if (isAnnouncement) {
    displayBody = stripEmojis(rawBody || gameTitle);
  } else if (hasRichBody) {
    displayBody = clampBodyText(richBodyCandidate, tasksSuffix, 110);
  } else {
    displayBody = clampBodyText(gameTitle, tasksSuffix, 110);
  }

  const normTagTitle = cleanTitleForMatching(gameTitle);
  const normTagPlat = getCanonicalPlatform(actualHost || platform);
  const isAdminManualPush = Boolean(parsed.isManualPush) || String(parsed.postId || '').startsWith('custom_');
  const dedupeTag = isAdminManualPush
    ? `claimr-manual-${parsed.postId || Date.now()}-${Date.now()}`
    : (!isAnnouncement && normTagTitle && normTagTitle.length >= 2
      ? `claimr-${normTagTitle}-${normTagPlat}`
      : (parsed.postId ? `claimr-${parsed.postId}` : 'claimr-deal'));

  const notifOptions = {
    body: displayBody,
    icon: parsed.image || '/Icon_Latest.png',
    badge: '/favicon.png',
    tag: dedupeTag,
    renotify: isAdminManualPush || isAnnouncement,
    data: {
      url: rawUrl,
      postId: parsed.postId,
      dealId: parsed.postId,
      gameTitle: gameTitle,
      redditTitle: rawReddit || '',
      platform: platform,
      type: parsed.type || '',
      isTask: isTask,
      isAnnouncement: isAnnouncement,
      isManualPush: isAdminManualPush,
      actualHost: actualHost,
      image: parsed.image || '',
      displayTitle: displayTitle,
      displayBody: displayBody,
    },
  };
  if (parsed.image) {
    notifOptions.image = parsed.image;
  }

  event.waitUntil((async () => {
    const { duplicate } = await savePushAlertToCache(notifOptions.data);
    await self.registration.showNotification(displayTitle, notifOptions);
    if (!duplicate) {
      await notifyOpenClients(notifOptions.data);
    }
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = event.notification.data || {};
  const postId = notifData.postId || notifData.dealId;

  const params = new URLSearchParams();
  if (postId) params.set('dealId', postId);
  if (notifData.gameTitle) params.set('title', notifData.gameTitle);
  if (notifData.url) params.set('url', notifData.url);
  if (notifData.platform) params.set('platform', notifData.platform);
  if (notifData.isTask !== undefined) params.set('isTask', notifData.isTask ? '1' : '0');
  if (notifData.image) params.set('image', notifData.image);

  const targetUrl = '/?' + params.toString();

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          client.postMessage({
            type: 'CLAIMR_NOTIFICATION_CLICK',
            data: notifData,
          });
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
