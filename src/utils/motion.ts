import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

let cachedReduceMotion: boolean | null = null;
const reduceMotionListeners = new Set<(enabled: boolean) => void>();
let globalListenerInitialized = false;

function ensureGlobalReduceMotionListener() {
  if (globalListenerInitialized) return;
  globalListenerInitialized = true;
  checkIsReduceMotionEnabled().then((val) => {
    cachedReduceMotion = val;
    reduceMotionListeners.forEach((l) => l(val));
  });
  subscribeToReduceMotion((val) => {
    cachedReduceMotion = val;
    reduceMotionListeners.forEach((l) => l(val));
  });
}

/**
 * Shared reduce-motion hook backed by a single app-wide listener.
 * Avoids allocating per-card async checks and event subscriptions across lists.
 */
export function useReduceMotion(): boolean {
  const [enabled, setEnabled] = useState<boolean>(() => {
    if (cachedReduceMotion !== null) return cachedReduceMotion;
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.matchMedia) {
      cachedReduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      return cachedReduceMotion;
    }
    return false;
  });

  useEffect(() => {
    ensureGlobalReduceMotionListener();
    if (cachedReduceMotion !== null && cachedReduceMotion !== enabled) {
      setEnabled(cachedReduceMotion);
    }
    reduceMotionListeners.add(setEnabled);
    return () => {
      reduceMotionListeners.delete(setEnabled);
    };
  }, []);

  return enabled;
}

/**
 * Crash-safe utility to check reduce motion preference across platforms and engine versions.
 */
export function checkIsReduceMotionEnabled(): Promise<boolean> {
  try {
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.matchMedia) {
        return Promise.resolve(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      }
      return Promise.resolve(false);
    }
    // On iOS and Web, reduceMotion accurately reflects user intent.
    // On Android, AccessibilityInfo.isReduceMotionEnabled() frequently false-positives
    // when any 3rd-party accessibility service (password manager, autofill) is running,
    // which inadvertently turns off all 60fps native UI-thread animations.
    if (Platform.OS === 'ios' && AccessibilityInfo && typeof AccessibilityInfo.isReduceMotionEnabled === 'function') {
      return AccessibilityInfo.isReduceMotionEnabled().catch(() => false);
    }
  } catch {}
  return Promise.resolve(false);
}

/**
 * Crash-safe listener for reduce motion preference changes.
 */
export function subscribeToReduceMotion(onChange: (enabled: boolean) => void): () => void {
  try {
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.matchMedia) {
        const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
        const handler = (e: MediaQueryListEvent) => onChange(e.matches);
        mql.addEventListener?.('change', handler);
        return () => mql.removeEventListener?.('change', handler);
      }
      return () => {};
    }
    if (Platform.OS === 'ios' && AccessibilityInfo && typeof AccessibilityInfo.addEventListener === 'function') {
      const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', onChange);
      return () => {
        try {
          if (sub && typeof sub.remove === 'function') {
            sub.remove();
          } else if (typeof (AccessibilityInfo as any).removeEventListener === 'function') {
            (AccessibilityInfo as any).removeEventListener('reduceMotionChanged', onChange);
          }
        } catch {}
      };
    }
  } catch {}
  return () => {};
}
