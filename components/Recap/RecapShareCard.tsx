import React, { useEffect, useRef } from 'react';
import { StyleSheet, Text, TextProps, View } from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useLanguage } from '../../context/LanguageContext';
import { genreLabel } from '../Discover/discoverText';
import { upperCase } from '../../lib/textCase';
import { formatCount, YearRecap } from '../../services/recapService';

const GOLD = '#FACC15';

/** Layout size of the card; it's exported at 3× (1080×1920), the Stories / Reels format. */
export const SHARE_CARD_WIDTH = 360;
export const SHARE_CARD_HEIGHT = 640;

const NO_TRACKING = new Set(['ar', 'hi', 'ja', 'th']);

/** The card is a fixed-size picture: system text size must not grow its text out of the layout. */
const T: React.FC<TextProps> = props => <Text allowFontScaling={false} {...props} />;

interface Props {
    recap: YearRecap;
    displayName?: string | null;
    /** Called once the card's images have loaded (or failed), so the capture isn't missing posters */
    onReady?: () => void;
}

/**
 * The share image: a 9:16 story card, always dark so it looks the same in both themes.
 * Text and posters stay between y≈90 and y≈550 so Instagram's top and bottom bars don't cover them.
 */
export const RecapShareCard: React.FC<Props> = ({ recap, displayName, onReady }) => {
    const { t, language } = useLanguage();
    const tracking = NO_TRACKING.has(language) ? null : styles.tracking;

    const posters = recap.posters;
    const grid = posters.length >= 9 ? posters.slice(0, 9) : posters.length >= 6 ? posters.slice(0, 6) : [];
    const fan = grid.length ? [] : posters.slice(0, 3);
    const backdrop = recap.topRated?.image ?? recap.firstAnime?.image ?? posters[0] ?? null;

    // Count images in, then tell the screen the card is ready to be captured
    const expected = grid.length + fan.length + (backdrop ? 1 : 0);
    const loaded = useRef(0);
    const readySent = useRef(false);
    const markLoaded = () => {
        loaded.current += 1;
        if (loaded.current >= expected && !readySent.current) {
            readySent.current = true;
            onReady?.();
        }
    };
    useEffect(() => {
        if (expected === 0 && !readySent.current) {
            readySent.current = true;
            onReady?.();
        }
    }, [expected, onReady]);

    const detail = [
        recap.topGenres.slice(0, 2).map(g => genreLabel(t, g.name)).join(' · '),
        recap.topStudio?.name,
    ].filter(Boolean).join('  ·  ');

    const stat = (value: number, label: string) => (
        <View style={styles.stat}>
            <T style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit>{formatCount(value, language)}</T>
            <T style={styles.statLabel} numberOfLines={1} adjustsFontSizeToFit>{label}</T>
        </View>
    );

    return (
        <View style={styles.card}>
            {backdrop ? (
                <>
                    <Image
                        source={{ uri: backdrop }}
                        style={StyleSheet.absoluteFill}
                        contentFit="cover"
                        blurRadius={36}
                        onLoad={markLoaded}
                        onError={markLoaded}
                    />
                    <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(11,11,15,0.72)' }]} />
                </>
            ) : null}
            <LinearGradient
                colors={['rgba(250,204,21,0.28)', 'rgba(250,204,21,0.04)', 'transparent']}
                locations={[0, 0.35, 0.6]}
                style={StyleSheet.absoluteFill}
            />
            <LinearGradient colors={['transparent', 'rgba(11,11,15,0.9)']} locations={[0.6, 1]} style={StyleSheet.absoluteFill} />

            <T style={[styles.kicker, tracking]}>{upperCase(`MyAnimeDex · ${recap.year}`, language)}</T>

            <View style={styles.head}>
                <T style={styles.title} numberOfLines={2} adjustsFontSizeToFit>{t('recap.summaryTitle', { year: recap.year })}</T>
                {!!displayName && <T style={styles.name} numberOfLines={1}>{displayName}</T>}
            </View>

            {grid.length > 0 && (
                <View style={styles.grid}>
                    {grid.map((uri, i) => (
                        <Image
                            key={`${uri}-${i}`}
                            source={{ uri }}
                            style={[styles.gridTile, i === 0 && styles.gridTileTop]}
                            contentFit="cover"
                            onLoad={markLoaded}
                            onError={markLoaded}
                        />
                    ))}
                </View>
            )}
            {fan.length > 0 && (
                <View style={styles.fan}>
                    {fan.map((uri, i) => {
                        const mid = (fan.length - 1) / 2;
                        return (
                            <Image
                                key={`${uri}-${i}`}
                                source={{ uri }}
                                contentFit="cover"
                                onLoad={markLoaded}
                                onError={markLoaded}
                                style={[
                                    styles.fanPoster,
                                    i === Math.round(mid) && styles.gridTileTop,
                                    {
                                        zIndex: i === Math.round(mid) ? 2 : 1,
                                        transform: [{ rotate: `${(i - mid) * 9}deg` }, { translateY: Math.abs(i - mid) * 10 }],
                                    },
                                ]}
                            />
                        );
                    })}
                </View>
            )}

            <View style={[styles.stats, !grid.length && !fan.length && styles.statsTall]}>
                {stat(recap.watched, t('recap.statWatched'))}
                <View style={styles.statDivider} />
                {stat(recap.episodes, t('recap.statEpisodes'))}
                <View style={styles.statDivider} />
                {stat(recap.hours, t('recap.statHours'))}
            </View>

            {!!detail && <T style={styles.detail} numberOfLines={1} adjustsFontSizeToFit>{detail}</T>}

            <View style={styles.footer}>
                <Image source={require('../../assets/images/icon.png')} style={styles.brandIcon} />
                <T style={styles.footerText} numberOfLines={1} adjustsFontSizeToFit>
                    {t('recap.getYours')} <T style={styles.footerUrl}>myanimedex.com</T>
                </T>
            </View>
        </View>
    );
};

const GRID_TILE_W = 68;
const GRID_TILE_H = 96;

const styles = StyleSheet.create({
    card: {
        width: SHARE_CARD_WIDTH,
        height: SHARE_CARD_HEIGHT,
        overflow: 'hidden',
        backgroundColor: '#0B0B0F',
        alignItems: 'center',
        paddingHorizontal: 28,
    },
    tracking: { letterSpacing: 2 },
    kicker: { color: GOLD, fontFamily: 'Poppins_700Bold', fontSize: 11, marginTop: 40 },
    head: { alignItems: 'center', marginTop: 16, minHeight: 64, justifyContent: 'center' },
    title: { color: '#FFF', fontFamily: 'Poppins_700Bold', fontSize: 26, lineHeight: 32, textAlign: 'center' },
    name: { color: 'rgba(255,255,255,0.7)', fontFamily: 'Poppins_600SemiBold', fontSize: 13, marginTop: 2 },

    grid: {
        width: GRID_TILE_W * 3 + 8 * 2,
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
        marginTop: 12,
    },
    gridTile: {
        width: GRID_TILE_W,
        height: GRID_TILE_H,
        borderRadius: 10,
        backgroundColor: '#1a1a1a',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.12)',
    },
    gridTileTop: { borderWidth: 2, borderColor: GOLD },
    fan: { flexDirection: 'row', justifyContent: 'center', marginTop: 30, marginBottom: 18 },
    fanPoster: { width: 104, height: 148, borderRadius: 12, marginHorizontal: -12, backgroundColor: '#1a1a1a', borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)' },

    stats: {
        flexDirection: 'row',
        alignItems: 'center',
        alignSelf: 'stretch',
        marginTop: 14,
        borderRadius: 18,
        backgroundColor: 'rgba(255,255,255,0.08)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.1)',
        paddingVertical: 8,
    },
    statsTall: { marginTop: 60, paddingVertical: 22 },
    stat: { flex: 1, alignItems: 'center', paddingHorizontal: 4 },
    statDivider: { width: 1, height: 30, backgroundColor: 'rgba(255,255,255,0.12)' },
    statValue: { color: GOLD, fontFamily: 'Poppins_700Bold', fontSize: 24, lineHeight: 30 },
    statLabel: { color: 'rgba(255,255,255,0.7)', fontFamily: 'Poppins_500Medium', fontSize: 11 },
    detail: { color: 'rgba(255,255,255,0.85)', fontFamily: 'Poppins_600SemiBold', fontSize: 13, marginTop: 10, textAlign: 'center' },

    footer: {
        position: 'absolute',
        bottom: 34,
        left: 28,
        right: 28,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
    },
    brandIcon: { width: 22, height: 22, borderRadius: 6 },
    footerText: { color: 'rgba(255,255,255,0.7)', fontFamily: 'Poppins_500Medium', fontSize: 12 },
    footerUrl: { color: '#FFF', fontFamily: 'Poppins_700Bold' },
});
