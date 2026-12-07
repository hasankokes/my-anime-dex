import React from 'react';
import { View, Text, StyleSheet, useWindowDimensions } from 'react-native';
import { NativeAd, NativeAdView, NativeAsset, NativeAssetType, NativeMediaView } from 'react-native-google-mobile-ads';
import { useTheme } from '../../context/ThemeContext';
import { useLanguage } from '../../context/LanguageContext';

/**
 * A native ad sized like an AnimeCard so it sits in the home grid. Google's rules: it must be
 * labelled as an ad, show the ad's own media and headline unaltered (media is fitted, never
 * cropped or stretched), and keep the AdChoices icon the SDK adds to the corner.
 */
export function NativeAdCard({ nativeAd, numColumns }: { nativeAd: NativeAd; numColumns: number }) {
    const { width } = useWindowDimensions();
    const { colors, isDark } = useTheme();
    const { t } = useLanguage();
    // Same sizing as AnimeCard: 40 = horizontal padding, 16 = gap between columns
    const cardWidth = (width - 40 - 16 * (numColumns - 1)) / numColumns;

    return (
        <NativeAdView nativeAd={nativeAd} style={[styles.container, { width: cardWidth }]}>
            <View style={[styles.mediaBox, { height: cardWidth * 1.5, backgroundColor: isDark ? '#1F2937' : '#f0f0f0' }]}>
                <NativeMediaView style={styles.media} resizeMode="contain" />
                <View style={[styles.adBadge, { backgroundColor: colors.primary }]}>
                    <Text style={styles.adBadgeText}>{t('ads.label')}</Text>
                </View>
            </View>
            <View style={styles.info}>
                <NativeAsset assetType={NativeAssetType.HEADLINE}>
                    <Text style={[styles.title, { color: colors.text }]} numberOfLines={2}>
                        {nativeAd.headline}
                    </Text>
                </NativeAsset>
                {!!nativeAd.callToAction && (
                    <NativeAsset assetType={NativeAssetType.CALL_TO_ACTION}>
                        <Text style={[styles.cta, { color: colors.primary, borderColor: colors.primary }]} numberOfLines={1}>
                            {nativeAd.callToAction}
                        </Text>
                    </NativeAsset>
                )}
            </View>
        </NativeAdView>
    );
}

const styles = StyleSheet.create({
    container: {
        marginBottom: 24,
    },
    mediaBox: {
        width: '100%',
        borderRadius: 16,
        overflow: 'hidden',
        marginBottom: 12,
        justifyContent: 'center',
    },
    media: {
        width: '100%',
        height: '100%',
    },
    adBadge: {
        position: 'absolute',
        top: 10,
        left: 10,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 6,
    },
    adBadgeText: {
        color: '#000',
        fontSize: 11,
        fontFamily: 'Poppins_600SemiBold',
    },
    info: {
        paddingHorizontal: 4,
        gap: 6,
    },
    title: {
        fontSize: 14,
        fontFamily: 'Poppins_600SemiBold',
        lineHeight: 20,
    },
    cta: {
        alignSelf: 'flex-start',
        fontSize: 12,
        fontFamily: 'Poppins_600SemiBold',
        borderWidth: 1,
        borderRadius: 8,
        paddingHorizontal: 10,
        paddingVertical: 4,
        overflow: 'hidden',
    },
});
