import React, { useEffect } from 'react';
import { Pressable, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '../../context/ThemeContext';
import { analytics } from '../../lib/analytics';

interface Props {
    year: number;
    onPress: () => void;
    /** Where the banner is shown, for analytics */
    source?: 'home' | 'profile';
    style?: StyleProp<ViewStyle>;
}

/**
 * Entry for the year recap (December / January) on Home and the profile. Dark stage look in both
 * themes; indigo-to-magenta so it doesn't read as the (gold) Arena banner right below it.
 */
export const RecapHomeBanner: React.FC<Props> = ({ year, onPress, source = 'home', style }) => {
    const { t } = useLanguage();
    const { colors, isDark } = useTheme();

    useEffect(() => {
        analytics.track('recap_banner_viewed', { source, year });
    }, [year, source]);

    return (
        <Pressable
            onPress={onPress}
            accessibilityRole="button"
            accessibilityLabel={t('recap.bannerTitle', { year })}
            style={({ pressed }) => [styles.outer, style, !isDark && styles.lightLift, { transform: [{ scale: pressed ? 0.98 : 1 }] }]}
        >
            <View style={[styles.card, { borderColor: isDark ? 'rgba(244,114,182,0.35)' : 'rgba(0,0,0,0.08)' }]}>
                <LinearGradient
                    colors={['#1E1B4B', '#3B0A3A', '#5B1032']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={StyleSheet.absoluteFill}
                />
                <LinearGradient colors={['#FDE68A', '#FACC15', '#D97706']} style={styles.iconTile}>
                    <Ionicons name="sparkles" size={22} color="#111827" />
                </LinearGradient>
                <View style={styles.textCol}>
                    <View style={styles.titleRow}>
                        <Text style={styles.title} numberOfLines={1}>{t('recap.bannerTitle', { year })}</Text>
                        <View style={[styles.newPill, { backgroundColor: colors.primary }]}>
                            <Text style={styles.newText}>{t('arena.new_badge')}</Text>
                        </View>
                    </View>
                    <Text style={styles.subtitle} numberOfLines={1}>{t('recap.bannerSub')}</Text>
                </View>
                <Ionicons name="chevron-forward" size={20} color="rgba(255,255,255,0.8)" />
            </View>
        </Pressable>
    );
};

const styles = StyleSheet.create({
    outer: { marginTop: 12, borderRadius: 18 },
    card: {
        height: 78,
        borderRadius: 18,
        borderWidth: 1,
        overflow: 'hidden',
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 14,
        gap: 12,
        backgroundColor: '#0B0B10',
    },
    lightLift: {
        backgroundColor: '#0B0B10',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.12,
        shadowRadius: 10,
        elevation: 4,
    },
    iconTile: { width: 46, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
    textCol: { flex: 1 },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    title: { color: '#FFF', fontFamily: 'Poppins_700Bold', fontSize: 16, flexShrink: 1 },
    newPill: { paddingHorizontal: 7, paddingVertical: 1, borderRadius: 6 },
    newText: { color: '#111827', fontFamily: 'Poppins_700Bold', fontSize: 10 },
    subtitle: { color: 'rgba(255,255,255,0.75)', fontFamily: 'Poppins_500Medium', fontSize: 12, marginTop: 1 },
});
