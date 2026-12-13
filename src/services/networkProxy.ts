import { Platform } from 'react-native';
import { BACKEND_URL } from '../config/backend';

/**
 * Universal proxy-enabled fetch for Web and Native.
 * On Native: uses direct fetch with browser headers.
 * On Web: uses Vercel /api/proxy (or deployed production proxy on localhost) with public CORS fallback.
 */
export const fetchWithProxy = async (targetUrl: string, timeoutMs = 5000, init?: RequestInit): Promise<Response> => {
  const isWeb = Platform.OS === 'web';
  // Hosts known to return Access-Control-Allow-Origin: * headers to browser clients (only the JSON API, NOT /open/ redirects)
  const corsSupportedHosts = [
    'gamerpower.com/api/',
    'freetokeep.gg',
    'arctic-shift.photon-reddit.com',
    'cheapshark.com/api/',
  ];
  const isCorsHost = corsSupportedHosts.some((h) => targetUrl.toLowerCase().includes(h));

  // 1. Try direct fetch on Native, or on Web ONLY if host explicitly supports browser CORS
  if (!isWeb || isCorsHost) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 8000));
      const directRes = await fetch(targetUrl, {
        ...(init || {}),
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          ...(init?.headers || {}),
        },
      });
      clearTimeout(timer);
      if (directRes.ok) {
        return directRes;
      }
    } catch {
      // If direct fetch fails, proceed to proxy chain below
    }
  }

  const isBrowser = typeof window !== 'undefined' && !!window.location;
  const isLocalhost = isBrowser && (
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    window.location.hostname.startsWith('192.168.') ||
    window.location.hostname.startsWith('10.')
  );

  const localProxyUrl = isLocalhost ? `http://localhost:3001/api/proxy?url=${encodeURIComponent(targetUrl)}` : null;
  // Route primary proxy traffic through configured backend to avoid burning Vercel Hobby Function/CPU limits;
  // keep Vercel /api/proxy only as fallback.
  const renderProxyUrl = BACKEND_URL ? `${BACKEND_URL}/api/proxy?url=${encodeURIComponent(targetUrl)}` : null;
  const sameOriginProxy = isBrowser ? `/api/proxy?url=${encodeURIComponent(targetUrl)}` : null;
  const vercelProxy = `https://claimr-app.vercel.app/api/proxy?url=${encodeURIComponent(targetUrl)}`;

  const isPost = init?.method === 'POST';
  const proxies = [
    ...(localProxyUrl ? [localProxyUrl] : []),
    ...(renderProxyUrl ? [renderProxyUrl] : []),
    ...(sameOriginProxy && !isLocalhost ? [sameOriginProxy] : []),
    ...(!isBrowser ? [vercelProxy] : []),
    ...(!isPost && isWeb
      ? [
        `https://api.allorigins.win/raw?url=${encodeURIComponent(targetUrl)}`,
        `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(targetUrl)}`,
      ]
      : []),
  ];

  for (const proxyUrl of proxies) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const res = await fetch(proxyUrl, {
        ...(init || {}),
        signal: controller.signal,
        headers: {
          Accept: '*/*',
          ...(init?.headers || {}),
        },
      });
      clearTimeout(timer);
      if (res.ok) {
        // Prevent SPA fallback HTML pages (like Metro dev server index.html) from poisoning JSON API responses
        const contentType = res.headers.get('content-type') || '';
        const expectsJson =
          targetUrl.includes('/api/') ||
          targetUrl.includes('.json') ||
          targetUrl.includes('/IUserReviewsService/');

        if (expectsJson && contentType.toLowerCase().includes('text/html')) {
          continue; // SPA fallback HTML error, try next proxy
        }
        return res;
      }
    } catch {
      // Continue to next proxy fallback
    }
  }

  throw new Error(`All CORS proxies failed for: ${targetUrl}`);
};

