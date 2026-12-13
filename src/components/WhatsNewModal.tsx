import React from 'react';
import { StyleSheet, View, Text, Pressable } from 'react-native';
import { ContainedModal } from './ContainedModal';
import { COLORS, FONTS, RADIUS } from '../theme/theme';
import { hapticFeedback } from '../utils/haptics';

interface WhatsNewModalProps {
  visible: boolean;
  onClose: () => void;
}

const RELEASE_DATE = 'Nov 8, 2026 · 2:00 AM';

const BULLET_POINTS = [
  'Added direct store button on website',
  'Added option to disable haptics in settings',
];

export default function WhatsNewModal({ visible, onClose }: WhatsNewModalProps) {
  if (!visible) return null;

  const handleClose = () => {
    hapticFeedback.light();
    onClose();
  };

  return (
    <ContainedModal visible={visible} transparent animationType="fade" onRequestClose={handleClose}>
      <Pressable style={styles.overlay} onPress={handleClose}>
        <Pressable style={styles.dialog} onPress={(e) => e.stopPropagation()}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.topRow}>
              <Text style={styles.title}>What's New</Text>
              <Text style={styles.dateText}>{RELEASE_DATE}</Text>
            </View>
          </View>

          {/* Simple Bullet Points */}
          <View style={styles.bulletList}>
            {BULLET_POINTS.map((point, idx) => (
              <View key={idx} style={styles.bulletRow}>
                <Text style={styles.bulletDot}>•</Text>
                <Text style={styles.bulletText}>{point}</Text>
              </View>
            ))}
          </View>

          {/* Action Button */}
          <Pressable onPress={handleClose} style={styles.closeBtn}>
            <Text style={styles.closeBtnText}>Got it</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </ContainedModal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  dialog: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#0F0F10',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: '#262629',
    padding: 22,
  },
  header: {
    marginBottom: 16,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
  },
  title: {
    fontFamily: FONTS.bold,
    fontSize: 18,
    color: '#EDEDEB',
    letterSpacing: -0.3,
  },
  dateText: {
    fontFamily: FONTS.mono,
    fontSize: 11,
    color: '#86868B',
  },
  bulletList: {
    gap: 12,
    marginBottom: 20,
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  bulletDot: {
    color: '#EDEDEB',
    fontSize: 14,
    lineHeight: 20,
  },
  bulletText: {
    flex: 1,
    fontFamily: FONTS.regular,
    fontSize: 14,
    lineHeight: 20,
    color: '#D1D1D6',
  },
  closeBtn: {
    width: '100%',
    backgroundColor: '#EDEDEB',
    paddingVertical: 11,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
  },
  closeBtnText: {
    fontFamily: FONTS.bold,
    fontSize: 13,
    color: '#000000',
  },
});
