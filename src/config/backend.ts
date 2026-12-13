/**
 * Optional backend URL for unified feed, web push, analytics, and proxy routing.
 * Leave EXPO_PUBLIC_BACKEND_URL unset/blank in public or self-hosted builds to run
 * purely with client-side deal fetching and without calling the official backend.
 */
const rawBackendUrl = (process.env.EXPO_PUBLIC_BACKEND_URL ?? '').trim();

export const BACKEND_URL = rawBackendUrl.replace(/\/+$/, '');

export function hasConfiguredBackend(): boolean {
  return BACKEND_URL.length > 0;
}
