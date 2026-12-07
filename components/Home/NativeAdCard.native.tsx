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
    const mediaHeight = cardWidth * 1.5;

    return (
        <NativeAdView nativeAd={nativeAd} style={[styles.container, { width: cardWidth }]}>
            <View style={[styles.mediaBox, { height: mediaHeight, backgroundColor: isDark ? '#1F2937' : '#f0f0f0' }]}>
                {/* NativeMediaView adds the ad's own aspectRatio (16:9 for video) to its style; with
                    percentage sizes Yoga then widened the media view past the card (461pt in a 173pt
                    card), which AdMob's validator flags as "assets outside native ad view". Exact
                    numbers plus the box's own ratio keep it inside; resizeMode fits the media. */}
                <NativeMediaView
                    style={{ width: cardWidth, height: mediaHeight, aspectRatio: cardWidth / mediaHeight }}
                    resizeMode="contain"
                />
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
        // 4 less than AnimeCard's 24: info's paddingBottom makes up the difference
        marginBottom: 20,
    },
    mediaBox: {
        width: '100%',
        borderRadius: 16,
        overflow: 'hidden',
        marginBottom: 12,
        justifyContent: 'center',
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
        // The CTA is the last asset and its bottom edge landed 0.33pt below the ad view after
        // pixel rounding, which the validator also counts as "outside". The space has to be
        // here, not as padding on NativeAdView: the library sizes Google's ad view to the RN
        // view's content box, so padding there doesn't make the ad view any taller.
        paddingBottom: 4,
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
