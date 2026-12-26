import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  TouchableOpacity,
  Animated,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { theme } from '../constants/theme';
import { soundManager } from '../services/soundService';
import { buzzerService } from '../services/buzzerService';

interface ImageBlurWidgetProps {
  imageUrl: string;
  mediaTitle?: string;
  revealDuration?: number; // Total seconds, default 10
  startedAt?: number;      // Epoch ms when blur started
  frozenAt?: number | null; // Epoch ms when buzzer was pressed
  revealed?: boolean;       // True when host marks answer correct
  buzzedSecond?: number | null;
  pointsValue?: number | null;
  buzzedByName?: string | null;
  isHost?: boolean;
  onManualReveal?: () => void;
}

export const ImageBlurWidget: React.FC<ImageBlurWidgetProps> = ({
  imageUrl,
  mediaTitle,
  revealDuration = 10,
  startedAt,
  frozenAt,
  revealed = false,
  buzzedSecond,
  pointsValue,
  buzzedByName,
  isHost = false,
  onManualReveal,
}) => {
  const [secondsElapsed, setSecondsElapsed] = useState<number>(0);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [hasError, setHasError] = useState<boolean>(false);
  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    setIsLoading(true);
    setHasError(false);
  }, [imageUrl]);

  // Track real-time seconds elapsed with sync
  useEffect(() => {
    if (revealed) {
      setSecondsElapsed(revealDuration);
      return;
    }

    if (frozenAt && startedAt) {
      const elapsed = Math.min(revealDuration, Math.max(0, Math.floor((frozenAt - startedAt) / 1000)));
      setSecondsElapsed(elapsed);
      return;
    }

    if (!startedAt) {
      setSecondsElapsed(0);
      return;
    }

    const updateElapsed = () => {
      const now = buzzerService.getServerNow();
      const elapsed = Math.min(revealDuration, Math.max(0, Math.floor((now - startedAt) / 1000)));
      setSecondsElapsed(elapsed);
      return elapsed;
    };

    updateElapsed();
    const interval = setInterval(() => {
      const elapsed = updateElapsed();
      if (elapsed >= revealDuration) {
        clearInterval(interval);
      }
    }, 250);

    return () => clearInterval(interval);
  }, [startedAt, frozenAt, revealed, revealDuration]);

  // Pulse animation when frozen
  useEffect(() => {
    if (frozenAt && !revealed) {
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, { toValue: 1.05, duration: 400, useNativeDriver: Platform.OS !== 'web' }),
          Animated.timing(pulseAnim, { toValue: 1, duration: 400, useNativeDriver: Platform.OS !== 'web' }),
        ])
      );
      loop.start();
      return () => loop.stop();
    } else {
      pulseAnim.setValue(1);
    }
  }, [frozenAt, revealed]);

  // Calculate blur radius & points
  const currentSec = revealed
    ? revealDuration
    : buzzedSecond ?? secondsElapsed;

  // 3-Stage Blur Schedule:
  // 0-3s: Strong blur (radius 18 on mobile, 8px on web)
  // 4-6s: Medium blur (radius 9 on mobile, 4px on web)
  // 7s+: Clear (0 blur)
  const blurRadius = revealed
    ? 0
    : currentSec <= 3
    ? 8
    : currentSec <= 6
    ? 4
    : 0;

  // On clean, self-hosted optimized JPEGs (30-50KB each), Android Fresco handles blurRadius 18 & 9
  // perfectly without any OOM or black screens!
  const nativeSafeBlur = revealed
    ? 0
    : currentSec <= 3
    ? 18
    : currentSec <= 6
    ? 9
    : 0;

  // Subtle frosted tint (not dark) so the image remains bright and natural
  const overlayOpacity = revealed
    ? 0
    : currentSec <= 3
    ? 0.12
    : currentSec <= 6
    ? 0.05
    : 0;

  // Points tier matching the 3-second stages:
  // sec 0-3: 3 pts, sec 4-6: 2 pts, sec 7+: 1 pt
  const currentPoints = pointsValue ?? (currentSec <= 3 ? 3 : currentSec <= 6 ? 2 : 1);

  return (
    <View style={styles.container}>
      {/* Top Points Tier Badge */}
      <View style={styles.headerRow}>
        <View style={styles.timerBadge}>
          <Text style={{ fontSize: 13, marginRight: 4 }}>⏱️</Text>
          <Text style={styles.timerBadgeText}>
            {revealed ? 'تم الكشف' : `${Math.max(0, revealDuration - currentSec)} ثواني`}
          </Text>
        </View>

        <View
          style={[
            styles.pointsTierBadge,
            currentPoints === 3 && styles.tierGold,
            currentPoints === 2 && styles.tierAmber,
            currentPoints === 1 && styles.tierGreen,
          ]}
        >
          <Text style={styles.pointsTierText}>
            {currentPoints === 3
              ? '🔥 +3 نقاط (ضباب كثيف)'
              : currentPoints === 2
              ? '⚡ +2 نقطة (تخمين سريع)'
              : '✨ +1 نقطة (الصورة اتضحت)'}
          </Text>
        </View>
      </View>

      {/* Image Container with Blur & Overlay */}
      <View
        style={[
          styles.imageWrapper,
          Boolean(frozenAt && !revealed) && styles.imageWrapperFrozen,
          revealed ? styles.imageWrapperRevealed : null,
        ]}
      >
        {isLoading && (
          <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', zIndex: 2 }]}>
            <ActivityIndicator size="large" color={theme.colors.gold} />
          </View>
        )}

        <Image
          source={{ uri: imageUrl }}
          style={[
            styles.image,
            Platform.OS === 'web'
              ? ({ filter: `blur(${blurRadius}px)`, transition: 'filter 0.35s ease' } as any)
              : null,
          ]}
          resizeMode="contain"
          blurRadius={Platform.OS === 'web' ? 0 : nativeSafeBlur}
          onLoad={() => setIsLoading(false)}
          onError={() => {
            setIsLoading(false);
            setHasError(true);
          }}
        />

        {hasError && (
          <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', padding: 16 }]}>
            <Text style={{ fontSize: 28, marginBottom: 6 }}>⚽</Text>
            <Text style={{ color: '#EF4444', fontSize: 13, fontWeight: '700', textAlign: 'center' }}>
              تعذر تحميل الصورة
            </Text>
          </View>
        )}

        {/* Dynamic Dark Vignette & Frosted Tint Overlay */}
        <View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: `rgba(11, 16, 30, ${overlayOpacity})` },
          ]}
          pointerEvents="none"
        />

        {/* Frozen Alert Banner */}
        {frozenAt && !revealed && (
          <Animated.View style={[styles.frozenBanner, { transform: [{ scale: pulseAnim }] }]}>
            <Text style={{ fontSize: 16, marginRight: 4 }}>⏸️</Text>
            <Text style={styles.frozenBannerText}>
              تم التجميد في الثانية {currentSec}
            </Text>
          </Animated.View>
        )}

        {/* Revealed Name Banner */}
        {revealed && (
          <View style={styles.revealedBanner}>
            <Text style={{ fontSize: 18, marginRight: 6 }}>🏆</Text>
            <Text style={styles.revealedBannerText}>
              {mediaTitle || 'إجابة صحيحة!'}
            </Text>
          </View>
        )}
      </View>

      {/* Progress Bar */}
      <View style={styles.progressBarTrack}>
        <View
          style={[
            styles.progressBarFill,
            {
              width: `${Math.min(100, (currentSec / revealDuration) * 100)}%`,
              backgroundColor: currentPoints === 3 ? '#F59E0B' : currentPoints === 2 ? '#3B82F6' : '#10B981',
            },
          ]}
        />
      </View>

      {/* Host Controls */}
      {isHost && !revealed && (
        <View style={styles.hostControlsRow}>
          <TouchableOpacity accessibilityRole="button"
            style={styles.manualRevealBtn}
            onPress={() => {
              soundManager.playChipClick();
              if (onManualReveal) onManualReveal();
            }}
            activeOpacity={0.8}
          >
            <Text style={{ fontSize: 14, marginLeft: 4 }}>👁️</Text>
            <Text style={styles.manualRevealBtnText}>كشف الصورة بالكامل</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
    alignItems: 'center',
    marginVertical: 8,
  },
  headerRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
    paddingHorizontal: 4,
  },
  timerBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(15, 23, 42, 0.85)',
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.4)',
  },
  timerBadgeText: {
    color: '#F59E0B',
    fontSize: 11,
    fontWeight: '800',
    writingDirection: 'rtl',
  },
  pointsTierBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    borderRadius: 10,
    borderWidth: 1,
  },
  tierGold: {
    backgroundColor: 'rgba(245, 158, 11, 0.18)',
    borderColor: '#F59E0B',
  },
  tierAmber: {
    backgroundColor: 'rgba(59, 130, 246, 0.18)',
    borderColor: '#3B82F6',
  },
  tierGreen: {
    backgroundColor: 'rgba(16, 185, 129, 0.18)',
    borderColor: '#10B981',
  },
  pointsTierText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '900',
    writingDirection: 'rtl',
  },
  imageWrapper: {
    width: '100%',
    height: 240,
    borderRadius: 16,
    overflow: 'hidden',
    position: 'relative',
    backgroundColor: '#050811',
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  imageWrapperFrozen: {
    borderColor: '#F59E0B',
    shadowColor: '#F59E0B',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.5,
    shadowRadius: 12,
    elevation: 8,
  },
  imageWrapperRevealed: {
    borderColor: '#10B981',
    shadowColor: '#10B981',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.6,
    shadowRadius: 14,
    elevation: 10,
  },
  image: {
    width: '100%',
    height: '100%',
  },
  frozenBanner: {
    position: 'absolute',
    bottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F59E0B',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.4,
    shadowRadius: 6,
    elevation: 6,
  },
  frozenBannerText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '900',
    writingDirection: 'rtl',
  },
  revealedBanner: {
    position: 'absolute',
    bottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(15, 23, 42, 0.92)',
    borderWidth: 1.5,
    borderColor: '#10B981',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 20,
    shadowColor: '#10B981',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.5,
    shadowRadius: 8,
  },
  revealedBannerText: {
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '900',
    writingDirection: 'rtl',
  },
  progressBarTrack: {
    width: '100%',
    height: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: 2,
    marginTop: 6,
    overflow: 'hidden',
  },
  progressBarFill: {
    height: '100%',
    borderRadius: 2,
  },
  hostControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  manualRevealBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F59E0B',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 10,
  },
  manualRevealBtnText: {
    color: '#0F172A',
    fontSize: 11.5,
    fontWeight: '900',
    writingDirection: 'rtl',
  },
});
