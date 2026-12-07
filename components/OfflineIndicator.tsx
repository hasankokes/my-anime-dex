import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import Animated, { FadeInDown, FadeOutDown, LinearTransition } from 'react-native-reanimated';
import { useSegments } from 'expo-router';
import { useNetwork } from '../context/NetworkContext';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import {
    acknowledgeSyncFailures,
    getSyncState,
    subscribeSynced,
    subscribeSyncState,
    SyncState,
} from '../lib/listSync';

// Connectivity status as a small pill above the tab bar, instead of a red bar over the header.
// Offline: "Offline · showing saved data" (or "· 3 changes will sync"), shrinks to an icon after a
// few seconds; tap it for what works offline. Back online: "Back online · 3 changes synced", then
// it goes away. A change the server rejected stays visible until tapped.

const COLLAPSE_AFTER_MS = 4000;
const BACK_ONLINE_MS = 2500;
// The floating tab bar: bottom 15 + height 70 (app/(tabs)/_layout.tsx)
const TAB_BAR_CLEARANCE = 15 + 70 + 10;

type Mode = 'hidden' | 'offline' | 'backOnline' | 'synced' | 'failed';

export const OfflineIndicator = () => {
    const { isOnline } = useNetwork();
    const { t } = useLanguage();
    const { colors, isDark } = useTheme();
    const insets = useSafeAreaInsets();
    const segments = useSegments();

    const [sync, setSync] = useState<SyncState>(getSyncState);
    const [syncedCount, setSyncedCount] = useState(0);
    const [mode, setMode] = useState<Mode>('hidden');
    const [expanded, setExpanded] = useState(true);
    const [showDetails, setShowDetails] = useState(false);
    const wasOffline = useRef(false);
    const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => subscribeSyncState(setSync), []);
    useEffect(() => subscribeSynced(count => {
        setSyncedCount(count);
        setMode(current => (current === 'offline' || current === 'backOnline' ? current : 'synced'));
    }), []);

    // Offline → show; back online → brief confirmation (only if the user saw the offline state)
    useEffect(() => {
        if (!isOnline) {
            wasOffline.current = true;
            setSyncedCount(0);
            setExpanded(true);
            setShowDetails(false);
            setMode('offline');
        } else if (wasOffline.current) {
            wasOffline.current = false;
            setMode('backOnline');
        }
    }, [isOnline]);

    // A rejected change outranks everything but the offline state
    useEffect(() => {
        if (sync.failed > 0 && isOnline) setMode('failed');
    }, [sync.failed, isOnline]);

    // Timers: collapse the offline pill, hide the confirmations
    useEffect(() => {
        if (hideTimer.current) clearTimeout(hideTimer.current);
        if (mode === 'offline' && expanded && !showDetails) {
            hideTimer.current = setTimeout(() => setExpanded(false), COLLAPSE_AFTER_MS);
        } else if (mode === 'backOnline' || mode === 'synced') {
            // Give queued changes a moment to go out so the confirmation can count them
            hideTimer.current = setTimeout(() => setMode('hidden'), sync.pending === 0 ? BACK_ONLINE_MS : 8000);
        }
        return () => {
            if (hideTimer.current) clearTimeout(hideTimer.current);
        };
    }, [mode, expanded, showDetails, sync.pending, syncedCount]);

    const label = (() => {
        switch (mode) {
            case 'offline':
                return sync.pending > 0
                    ? `${t('offline.title')} · ${t('offline.pending', { count: sync.pending })}`
                    : `${t('offline.title')} · ${t('offline.savedData')}`;
            case 'backOnline':
                return syncedCount > 0
                    ? `${t('offline.backOnline')} · ${t('offline.synced', { count: syncedCount })}`
                    : t('offline.backOnline');
            case 'synced':
                return t('offline.synced', { count: syncedCount });
            case 'failed':
                return t('offline.syncFailed', { count: sync.failed });
            default:
                return '';
        }
    })();

    // Screen readers hear each change once, without moving focus
    useEffect(() => {
        if (mode !== 'hidden' && label && Platform.OS === 'ios') {
            AccessibilityInfo.announceForAccessibility(label);
        }
    }, [mode, label]);

    if (mode === 'hidden') return null;

    const onPress = () => {
        if (mode === 'failed') {
            acknowledgeSyncFailures();
            setMode('hidden');
            return;
        }
        if (mode !== 'offline') return;
        if (!expanded) {
            setExpanded(true);
            setShowDetails(true);
        } else {
            setShowDetails(d => !d);
        }
    };

    const icon: { name: keyof typeof Ionicons.glyphMap; color: string } =
        mode === 'offline'
            ? { name: 'cloud-offline-outline', color: colors.subtext }
            : mode === 'failed'
                ? { name: 'alert-circle-outline', color: isDark ? '#F87171' : '#DC2626' }
                : { name: 'checkmark-circle', color: isDark ? '#4ADE80' : '#16A34A' };

    const inTabs = segments[0] === '(tabs)';
    const bottom = (inTabs ? TAB_BAR_CLEARANCE : 16) + (Platform.OS === 'android' || !inTabs ? insets.bottom : 0);
    const compact = mode === 'offline' && !expanded;

    return (
        <View pointerEvents="box-none" style={[styles.wrapper, { bottom }, compact && styles.wrapperCompact]}>
            <Animated.View
                entering={FadeInDown.duration(250)}
                exiting={FadeOutDown.duration(200)}
                layout={LinearTransition.duration(200)}
            >
                <Pressable
                    onPress={onPress}
                    accessibilityRole="button"
                    accessibilityLabel={compact ? `${label}. ${t('offline.details')}` : label}
                    accessibilityLiveRegion="polite"
                    hitSlop={8}
                    style={[
                        styles.pill,
                        compact && styles.pillCompact,
                        {
                            backgroundColor: isDark ? '#111827' : '#FFFFFF',
                            // Compact: a clear outline so it doesn't blend into posters and chips
                            borderColor: compact ? colors.primary : colors.border,
                            borderWidth: compact ? 1.5 : StyleSheet.hairlineWidth,
                        },
                    ]}
                >
                    <View style={styles.row}>
                        <Ionicons name={icon.name} size={compact ? 20 : 16} color={compact ? colors.primary : icon.color} />
                        {compact && sync.pending > 0 && (
                            <View style={styles.badge}>
                                <Text style={styles.badgeText}>{sync.pending}</Text>
                            </View>
                        )}
                        {!compact && (
                            <Text style={[styles.label, { color: colors.text }]} numberOfLines={1}>
                                {label}
                            </Text>
                        )}
                    </View>
                    {showDetails && mode === 'offline' && (
                        <Text style={[styles.details, { color: colors.subtext }]}>{t('offline.details')}</Text>
                    )}
                </Pressable>
            </Animated.View>
        </View>
    );
};

const styles = StyleSheet.create({
    wrapper: {
        position: 'absolute',
        left: 16,
        right: 16,
        alignItems: 'center',
        zIndex: 9999,
    },
    pill: {
        minHeight: 36,
        maxWidth: 420,
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 18,
        borderWidth: StyleSheet.hairlineWidth,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.18,
        shadowRadius: 10,
        elevation: 6,
        justifyContent: 'center',
    },
    // Compact icon sits in the right corner, out of the way of the content in the middle
    wrapperCompact: {
        alignItems: 'flex-end',
    },
    pillCompact: {
        width: 40,
        height: 40,
        minHeight: 40,
        paddingHorizontal: 0,
        paddingVertical: 0,
        borderRadius: 20,
        alignItems: 'center',
    },
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
    },
    label: {
        fontFamily: 'Poppins_500Medium',
        fontSize: 13,
        flexShrink: 1,
    },
    details: {
        fontFamily: 'Poppins_500Medium',
        fontSize: 12,
        lineHeight: 17,
        marginTop: 6,
        textAlign: 'center',
    },
    badge: {
        position: 'absolute',
        top: -12,
        right: -14,
        minWidth: 18,
        height: 18,
        borderRadius: 9,
        paddingHorizontal: 4,
        backgroundColor: '#FACC15',
        alignItems: 'center',
        justifyContent: 'center',
    },
    badgeText: {
        fontFamily: 'Poppins_600SemiBold',
        fontSize: 10,
        color: '#000',
    },
});
