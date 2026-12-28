import { useState, useEffect, useCallback } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  getNotificationPermissionStatus,
  requestNotificationPermissions,
  registerWebPushSubscription,
} from '../services/notificationService';
import { sendDailyPing } from '../services/usageAnalytics';
import { hapticFeedback } from './haptics';

export function useNotifBanner() {
  const [hasNotifPermission, setHasNotifPermission] = useState(true);
  const [isNotifBannerDismissed, setIsNotifBannerDismissed] = useState(true);

  useEffect(() => {
    let isMounted = true;
    async function checkNotifStatus() {
      try {
        if (Platform.OS === 'web' && typeof window !== 'undefined') {
          try {
            localStorage.removeItem('claimr_dismissed_notif_banner');
            localStorage.removeItem('lootquest_dismissed_notif_banner');
            await AsyncStorage.removeItem('claimr_dismissed_notif_banner');
          } catch {}
          if (localStorage.getItem('claimr_notifications_enabled') === 'true') {
            if (isMounted) setIsNotifBannerDismissed(true);
            return;
          }
          if (sessionStorage.getItem('claimr_dismissed_notif_banner_session') === 'true') {
            if (isMounted) setIsNotifBannerDismissed(true);
            return;
          }
        } else {
          const dismissed = await AsyncStorage.getItem('claimr_dismissed_notif_banner');
          if (dismissed === 'true') {
            if (isMounted) setIsNotifBannerDismissed(true);
            return;
          }
        }
        const status = await getNotificationPermissionStatus();
        if (!isMounted) return;
        if (status === 'granted') {
          setHasNotifPermission(true);
          setIsNotifBannerDismissed(true);
          if (Platform.OS === 'web' && typeof window !== 'undefined') {
            registerWebPushSubscription().then((ok) => {
              if (ok) {
                try { localStorage.setItem('claimr_notifications_enabled', 'true'); } catch {}
                sendDailyPing(true);
              }
            }).catch(() => {});
          } else {
            await AsyncStorage.setItem('claimr_dismissed_notif_banner', 'true');
          }
        } else {
          setHasNotifPermission(false);
          setIsNotifBannerDismissed(false);
        }
      } catch {}
    }
    checkNotifStatus();
    return () => {
      isMounted = false;
    };
  }, []);

  const handleEnableNotifications = useCallback(async () => {
    hapticFeedback.light();
    if (Platform.OS === 'web' && typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'denied') {
      window.alert('Notifications are blocked by your browser settings.\n\n1. Click the Lock (🔒) icon next to the website address.\n2. Set Notifications to "Allow".\n3. Reload the page to activate alerts.');
      setIsNotifBannerDismissed(true);
      try { sessionStorage.setItem('claimr_dismissed_notif_banner_session', 'true'); } catch {}
      return;
    }
    const granted = await requestNotificationPermissions();
    if (granted) {
      setHasNotifPermission(true);
      setIsNotifBannerDismissed(true);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        const subOk = await registerWebPushSubscription().catch(() => false);
        if (subOk) {
          try { localStorage.setItem('claimr_notifications_enabled', 'true'); } catch {}
          sendDailyPing(true);
        }
      } else {
        await AsyncStorage.setItem('claimr_dismissed_notif_banner', 'true');
        sendDailyPing(true);
      }
    } else {
      setIsNotifBannerDismissed(true);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        try { sessionStorage.setItem('claimr_dismissed_notif_banner_session', 'true'); } catch {}
      } else {
        await AsyncStorage.setItem('claimr_dismissed_notif_banner', 'true');
      }
    }
  }, []);

  const handleDismissNotifBanner = useCallback(async () => {
    hapticFeedback.light();
    setIsNotifBannerDismissed(true);
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        sessionStorage.setItem('claimr_dismissed_notif_banner_session', 'true');
      } catch {}
    } else {
      await AsyncStorage.setItem('claimr_dismissed_notif_banner', 'true');
    }
  }, []);

  return {
    hasNotifPermission,
    isNotifBannerDismissed,
    handleEnableNotifications,
    handleDismissNotifBanner,
  };
}
