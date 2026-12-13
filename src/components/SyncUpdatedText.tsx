import React, { useMemo } from 'react';
import { Text, StyleProp, TextStyle } from 'react-native';
import { useAppClockMinutes } from '../services/appClock';
import { dealsStore } from '../services/dealsStore';

interface SyncUpdatedTextProps {
  style?: StyleProp<TextStyle>;
  lastSyncOverride?: number;
}

/**
 * Leaf-level sync timestamp label. Isolates the 1-minute app clock subscription
 * so parent screens (HomeScreen, FeedScreen) never re-render on clock ticks.
 */
export const SyncUpdatedText: React.FC<SyncUpdatedTextProps> = React.memo(({ style, lastSyncOverride }) => {
  const nowMs = useAppClockMinutes();
  const lastSync = lastSyncOverride ?? dealsStore.getLastSyncTimestamp();

  const text = useMemo(() => {
    if (!lastSync) return 'Updated just now';
    const diffMins = Math.floor((nowMs - lastSync) / 60000);
    if (diffMins <= 0) return 'Updated just now';
    if (diffMins === 1) return 'Updated 1 min ago';
    if (diffMins < 60) return `Updated ${diffMins} min ago`;
    const diffHours = Math.floor(diffMins / 60);
    return `Updated ${diffHours} hr ago`;
  }, [nowMs, lastSync]);

  return <Text style={style}>{text}</Text>;
});

export default SyncUpdatedText;
