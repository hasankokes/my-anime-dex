import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    PixelRatio,
    Platform,
    Pressable,
    Share,
    StyleSheet,
    Text,
    TextStyle,
    TouchableOpacity,
    useWindowDimensions,
    View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { FadeIn, FadeInDown, FadeInUp, useReducedMotion, ZoomIn } from 'react-native-reanimated';
import ViewShot from 'react-native-view-shot';
import * as Sharing from 'expo-sharing';
import * as Haptics from 'expo-haptics';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthProvider';
import { supabase } from '../lib/supabase';
import { analytics } from '../lib/analytics';
import { isOnlineNow } from '../lib/connectivity';
import { backfillListMetadata } from '../lib/animeMetadata';
import { genreLabel } from '../components/Discover/discoverText';
import { upperCase } from '../lib/textCase';
import { RecapShareCard, SHARE_CARD_HEIGHT, SHARE_CARD_WIDTH } from '../components/Recap/RecapShareCard';
import { Confetti, GlowBackground, PosterBackdrop, PosterWall, Sparkles, useCountUp } from '../components/Recap/RecapEffects';
import { useRecapYear } from '../hooks/useRecapYear';
import {
    formatCount,
    getRecapYear,
    hasEnoughForRecap,
    loadYearRecap,
    RECAP_MIN_ANIME,
    YearRecap,
} from '../services/recapService';

type SlideId = 'intro' | 'count' | 'time' | 'genres' | 'studio' | 'first' | 'top_rated' | 'arena' | 'summary';

const GOLD = '#FACC15';

// The story is an always-dark stage in both themes (like the Arena result card), so its colours are
// fixed on purpose instead of coming from useTheme(); only the loading / error / too-small states follow the theme.
// Two glow colours per slide over the dark stage; the poster slides use the blurred poster instead
const GLOWS: Record<SlideId, [string, string]> = {
    intro: ['#A16207', '#4C1D95'],
    count: ['#4338CA', '#DB2777'],
    time: ['#BE185D', '#EA580C'],
    genres: ['#047857', '#0E7490'],
    studio: ['#1D4ED8', '#0891B2'],
    first: ['#C2410C', '#7C2D12'],
    top_rated: ['#A16207', '#7C2D12'],
    arena: ['#6D28D9', '#A16207'],
    summary: ['#A16207', '#4338CA'],
};

/** Scripts where added letter spacing breaks the glyphs (joined or stacked letters) */
const NO_TRACKING = new Set(['ar', 'hi', 'ja', 'th']);

/** Studios with fewer anime than this don't get their own slide */
const STUDIO_MIN_COUNT = 3;

/** Wait at most this long for missing genre/studio data before showing the recap anyway */
const BACKFILL_WAIT_MS = 12000;
/** ...and at most this long for posters to download before the intro wall */
const PREFETCH_WAIT_MS = 2500;
/** The share button waits for the card's posters, but never longer than this */
const CARD_READY_TIMEOUT_MS = 3000;

/** Clipboard API first; when the browser refuses it, the older execCommand copy. */
const copyTextOnWeb = async (text: string) => {
    try {
        await navigator.clipboard.writeText(text);
        return;
    } catch {
        // permission denied or no Clipboard API: try the legacy way below
    }
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    if (!ok) throw new Error('Copy failed');
};

const haptic = (kind: 'select' | 'success') => {
    if (Platform.OS === 'web') return;
    (kind === 'select'
        ? Haptics.selectionAsync()
        : Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    ).catch(() => { });
};

/** Largest Poppins Bold size at which `chars` digits fit the slide width (side padding 28 each). */
const displaySizeFor = (screenWidth: number, chars: number) => Math.floor((screenWidth - 64) / (chars * 0.62));

/**
 * A big number that counts up when it appears. Sized by its length rather than with
 * adjustsFontSizeToFit, which on iOS clips the top of the digits when it shrinks the text.
 */
const CountUp: React.FC<{ value: number; animate: boolean; language: string; style: TextStyle }> = ({ value, animate, language, style }) => {
    const shown = useCountUp(value, animate);
    const { width } = useWindowDimensions();
    const length = formatCount(value, language).length;
    const fontSize = Math.min(
        length <= 2 ? 140 : length === 3 ? 120 : length <= 5 ? 96 : 76,
        displaySizeFor(width, length),
    );
    return (
        <Text
            style={[style, { fontSize, marginVertical: -fontSize * 0.17 }]}
            numberOfLines={1}
            maxFontSizeMultiplier={1}
        >
            {formatCount(shown, language)}
        </Text>
    );
};

export default function RecapScreen() {
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const { width: screenW, height: screenH } = useWindowDimensions();
    const { colors } = useTheme();
    const { t, language } = useLanguage();
    const { user } = useAuth();
    const params = useLocalSearchParams<{ source?: string }>();
    const reduceMotion = useReducedMotion();
    const animate = !reduceMotion;
    const offeredYear = useRecapYear();
    const year = offeredYear ?? getRecapYear() ?? new Date().getFullYear();

    const [recap, setRecap] = useState<YearRecap | null>(null);
    const [displayName, setDisplayName] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);
    const [index, setIndex] = useState(0);
    const [sharing, setSharing] = useState(false);
    const [copied, setCopied] = useState(false);
    const [cardReady, setCardReady] = useState(false);
    const shotRef = useRef<ViewShot>(null);
    const trackedSlides = useRef(new Set<string>());
    const confettiShown = useRef(false);

    const tracking = NO_TRACKING.has(language) ? null : styles.tracking;
    const rtl = language === 'ar';

    const load = useCallback(async () => {
        setError(false);
        setLoading(true);
        try {
            const userId = user?.id ?? null;
            let next = await loadYearRecap(year, userId);
            // Older entries have no genre/studio data yet: fetch it (bounded wait), then recompute
            if (userId && next.missingMetadata > 0 && isOnlineNow()) {
                const filled = await Promise.race([
                    backfillListMetadata(userId).catch(() => 0),
                    new Promise<number>(resolve => setTimeout(() => resolve(0), BACKFILL_WAIT_MS)),
                ]);
                if (filled > 0) next = await loadYearRecap(year, userId);
            }
            // Posters appear on most slides and on the share image: download them up front
            const images = [
                ...next.posters,
                next.firstAnime?.image,
                next.topRated?.image,
                next.arena?.champion?.image,
            ].filter((uri): uri is string => !!uri);
            if (images.length) {
                await Promise.race([
                    Image.prefetch([...new Set(images)]).catch(() => false),
                    new Promise(resolve => setTimeout(resolve, PREFETCH_WAIT_MS)),
                ]);
            }
            setRecap(next);
            analytics.track(hasEnoughForRecap(next) ? 'recap_viewed' : 'recap_too_small', {
                source: params.source ?? 'unknown',
                year,
                watched: next.watched,
                count: Math.max(next.added, next.watched),
                has_genres: next.topGenres.length > 0,
            });
        } catch (e) {
            console.error('Recap load failed:', e);
            setError(true);
        } finally {
            setLoading(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user?.id, year]);

    useEffect(() => {
        load();
    }, [load]);

    useEffect(() => {
        if (!user) return;
        supabase.from('profiles').select('username').eq('id', user.id).single()
            .then(({ data }) => setDisplayName(data?.username ?? null), () => { });
    }, [user]);

    const slides = useMemo<SlideId[]>(() => {
        if (!recap) return [];
        const list: SlideId[] = ['intro', 'count'];
        if (recap.episodes > 0) list.push('time');
        if (recap.topGenres.length) list.push('genres');
        if (recap.topStudio && recap.topStudio.count >= STUDIO_MIN_COUNT) list.push('studio');
        if (recap.firstAnime) list.push('first');
        if (recap.topRated && recap.topRated.animeId !== recap.firstAnime?.animeId) list.push('top_rated');
        if (recap.arena?.champion) list.push('arena');
        list.push('summary');
        return list;
    }, [recap]);

    const slide = slides[index];
    const isSummary = slide === 'summary';

    useEffect(() => {
        if (!slide || trackedSlides.current.has(slide)) return;
        trackedSlides.current.add(slide);
        analytics.track('recap_slide_viewed', { slide, index });
        if (slide === 'summary') analytics.track('recap_completed', { slides: slides.length });
    }, [slide, index, slides.length]);

    useEffect(() => {
        if (!slide || index === 0) return;
        haptic(isSummary ? 'success' : 'select');
    }, [slide, index, isSummary]);

    // Confetti plays on the first visit to the summary only: leaving it marks the burst as shown
    const summarySeen = useRef(false);
    useEffect(() => {
        if (isSummary) summarySeen.current = true;
        else if (summarySeen.current) confettiShown.current = true;
    }, [isSummary]);
    const showConfetti = isSummary && animate && !confettiShown.current;

    // The share card's posters may still be loading: enable sharing when they're in, or after a timeout
    useEffect(() => {
        if (!isSummary || cardReady) return;
        const timer = setTimeout(() => setCardReady(true), CARD_READY_TIMEOUT_MS);
        return () => clearTimeout(timer);
    }, [isSummary, cardReady]);

    const go = (delta: number) => setIndex(i => Math.min(Math.max(i + delta, 0), slides.length - 1));

    const close = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)'));

    const monthName = (month: number, style: 'long' | 'narrow' = 'long') => {
        try {
            return new Intl.DateTimeFormat(language, { month: style }).format(new Date(year, month, 1));
        } catch {
            return String(month + 1);
        }
    };

    const dayName = (iso: string) => {
        try {
            return new Intl.DateTimeFormat(language, { day: 'numeric', month: 'long' }).format(new Date(iso));
        } catch {
            return iso.slice(0, 10);
        }
    };

    const handleShare = async () => {
        if (!recap) return;
        setSharing(true);
        try {
            // Web shares text: no image capture there, and skipping it keeps the copy close to the tap
            const uri = Platform.OS === 'web' ? null : await shotRef.current?.capture?.().catch(() => null) ?? null;
            if (uri && await Sharing.isAvailableAsync()) {
                await Sharing.shareAsync(uri, {
                    mimeType: 'image/jpeg',
                    UTI: 'public.jpeg',
                    dialogTitle: t('recap.summaryTitle', { year }),
                });
                analytics.track('recap_shared', { method: 'image' });
            } else {
                const message = `${t('recap.shareText', { year, watched: recap.watched, episodes: recap.episodes })}\nhttps://myanimedex.com`;
                const nav = Platform.OS === 'web' && typeof navigator !== 'undefined' ? navigator : null;
                if (nav && !nav.share) {
                    // Most desktop browsers have no share sheet: copy the text instead and say so
                    await copyTextOnWeb(message);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2500);
                    analytics.track('recap_shared', { method: 'clipboard' });
                } else {
                    const result = await Share.share({ message });
                    if (result.action === Share.sharedAction) analytics.track('recap_shared', { method: 'text' });
                }
            }
        } catch (e) {
            console.error('Recap share failed:', e);
        } finally {
            setSharing(false);
        }
    };

    // ------------------------------------------------------------------ states before the story

    if (loading || error || !recap) {
        return (
            <View style={[styles.center, { backgroundColor: colors.background, paddingTop: insets.top }]}>
                <TouchableOpacity onPress={close} style={[styles.closeAbsolute, { top: insets.top + 8 }]} accessibilityLabel={t('common.close')}>
                    <Ionicons name="close" size={26} color={colors.text} />
                </TouchableOpacity>
                {loading ? (
                    <>
                        <ActivityIndicator size="large" color={colors.primary} />
                        <Text style={[styles.stateText, { color: colors.subtext }]}>{t('recap.preparing')}</Text>
                    </>
                ) : (
                    <>
                        <Ionicons name="cloud-offline-outline" size={56} color={colors.border} />
                        <Text style={[styles.stateText, { color: colors.subtext }]}>{t('recap.loadError')}</Text>
                        <TouchableOpacity onPress={load} style={[styles.primaryButton, { backgroundColor: colors.primary }]}>
                            <Text style={styles.primaryButtonText}>{t('calendar.tryAgain')}</Text>
                        </TouchableOpacity>
                    </>
                )}
            </View>
        );
    }

    if (!hasEnoughForRecap(recap)) {
        return (
            <View style={[styles.center, { backgroundColor: colors.background, paddingTop: insets.top }]}>
                <TouchableOpacity onPress={close} style={[styles.closeAbsolute, { top: insets.top + 8 }]} accessibilityLabel={t('common.close')}>
                    <Ionicons name="close" size={26} color={colors.text} />
                </TouchableOpacity>
                <Ionicons name="tv-outline" size={56} color={colors.primary} />
                <Text style={[styles.stateTitle, { color: colors.text }]}>{t('recap.tooSmallTitle')}</Text>
                <Text style={[styles.stateText, { color: colors.subtext }]}>
                    {t('recap.tooSmallBody', { count: RECAP_MIN_ANIME, year })}
                </Text>
                <TouchableOpacity
                    onPress={() => router.replace('/recommendations')}
                    style={[styles.primaryButton, { backgroundColor: colors.primary }]}
                >
                    <Text style={styles.primaryButtonText}>{t('recap.tooSmallCta')}</Text>
                </TouchableOpacity>
            </View>
        );
    }

    // ------------------------------------------------------------------ slides

    const yearSize = Math.min(112, displaySizeFor(screenW, 4));

    const kicker = (key: string) => (
        <Text style={[styles.kicker, tracking]}>{upperCase(t(key), language)}</Text>
    );

    const heroPoster = (uri: string | null, gold = false) => {
        if (!uri) return null;
        const image = <Image source={{ uri }} style={styles.heroPoster} contentFit="cover" transition={200} />;
        return (
            <Animated.View entering={ZoomIn.springify().damping(14)} style={styles.posterStage}>
                {gold ? (
                    <>
                        <View style={styles.halo}>
                            <View style={styles.haloMid} />
                            <View style={styles.haloCore} />
                        </View>
                        <LinearGradient colors={['#FDE68A', GOLD, '#B45309']} style={styles.goldFrame}>
                            {image}
                        </LinearGradient>
                    </>
                ) : (
                    <View style={styles.posterShadow}>{image}</View>
                )}
            </Animated.View>
        );
    };

    const renderSlide = (id: SlideId) => {
        switch (id) {
            case 'intro':
                return (
                    <View style={styles.introContent}>
                        <Text style={[styles.introBrand, tracking]}>MYANIMEDEX</Text>
                        <Animated.Text
                            entering={FadeInUp.duration(600)}
                            style={[styles.introYear, { fontSize: yearSize, marginVertical: -yearSize * 0.16 }]}
                            numberOfLines={1}
                            maxFontSizeMultiplier={1}
                        >
                            {year}
                        </Animated.Text>
                        <Text style={styles.introTitle}>{t('recap.introTitle')}</Text>
                        <Text style={styles.body}>{t('recap.introSub')}</Text>
                    </View>
                );
            case 'count': {
                const maxMonth = Math.max(...recap.monthly, 1);
                const tiles = [
                    { icon: 'checkmark-circle' as const, color: '#34D399', value: recap.completed, label: t('recap.tileCompleted') },
                    { icon: 'add-circle' as const, color: '#60A5FA', value: recap.added, label: t('recap.tileAdded') },
                    ...(recap.favorites > 0
                        ? [{ icon: 'heart' as const, color: '#F472B6', value: recap.favorites, label: t('recap.tileFavorites') }]
                        : []),
                ];
                return (
                    <>
                        {kicker('recap.countTitle')}
                        <CountUp value={recap.watched} animate={animate} language={language} style={styles.bigNumber} />
                        <Text style={styles.bigLabel}>{t('recap.watchedLabel')}</Text>
                        <View style={styles.tiles}>
                            {tiles.map((tile, i) => (
                                <Animated.View key={tile.icon} entering={FadeInDown.delay(300 + i * 120)} style={styles.tile}>
                                    <Ionicons name={tile.icon} size={22} color={tile.color} />
                                    <Text style={styles.tileValue} numberOfLines={1} adjustsFontSizeToFit>{formatCount(tile.value, language)}</Text>
                                    <Text style={styles.tileLabel} numberOfLines={1} adjustsFontSizeToFit>{tile.label}</Text>
                                </Animated.View>
                            ))}
                        </View>
                        {recap.busiestMonth != null && recap.busiestMonthCount > 1 && (
                            <Animated.View entering={FadeIn.delay(650)} style={styles.monthsBlock}>
                                <View style={styles.months}>
                                    {recap.monthly.map((count, m) => (
                                        <View key={m} style={styles.monthCol}>
                                            <View style={styles.monthTrack}>
                                                <View
                                                    style={[
                                                        styles.monthBar,
                                                        {
                                                            height: count ? Math.max(4, (count / maxMonth) * 64) : 2,
                                                            backgroundColor: m === recap.busiestMonth ? GOLD : 'rgba(255,255,255,0.28)',
                                                        },
                                                    ]}
                                                />
                                            </View>
                                            <Text style={[styles.monthLetter, m === recap.busiestMonth && { color: GOLD }]}>
                                                {monthName(m, 'narrow')}
                                            </Text>
                                        </View>
                                    ))}
                                </View>
                                <Text style={styles.bodySmall}>{t('recap.busiestMonth', { month: monthName(recap.busiestMonth) })}</Text>
                            </Animated.View>
                        )}
                    </>
                );
            }
            case 'time': {
                const days = Math.floor(recap.hours / 24);
                return (
                    <>
                        {kicker('recap.timeTitle')}
                        <CountUp value={recap.episodes} animate={animate} language={language} style={styles.bigNumber} />
                        <Text style={styles.bigLabel}>{t('recap.episodesLabel')}</Text>
                        <Animated.View entering={FadeInDown.delay(400)} style={styles.timePill}>
                            <Ionicons name="time" size={20} color={GOLD} />
                            <Text style={styles.timePillText}>{t('recap.hoursLine', { hours: formatCount(recap.hours, language) })}</Text>
                        </Animated.View>
                        {days >= 1 && <Text style={styles.body}>{t('recap.daysLine', { days })}</Text>}
                        <Text style={styles.footnote}>{t('recap.estimateNote')}</Text>
                    </>
                );
            }
            case 'genres': {
                const top = recap.topGenres[0]?.count || 1;
                return (
                    <>
                        {kicker('recap.genresTitle')}
                        <View style={styles.rankList}>
                            {recap.topGenres.map((g, i) => (
                                <Animated.View key={g.name} entering={FadeInDown.delay(200 + i * 250)} style={styles.rankRow}>
                                    <Text style={[styles.rankNumber, i === 0 && { color: GOLD }]}>{i + 1}</Text>
                                    <View style={styles.rankBody}>
                                        <Text style={[styles.rankName, i === 0 && styles.rankNameTop]} numberOfLines={1} adjustsFontSizeToFit>
                                            {genreLabel(t, g.name)}
                                        </Text>
                                        <View style={styles.rankTrack}>
                                            <View
                                                style={[
                                                    styles.rankBar,
                                                    { width: `${Math.max(8, (g.count / top) * 100)}%`, backgroundColor: i === 0 ? GOLD : 'rgba(255,255,255,0.45)' },
                                                ]}
                                            />
                                        </View>
                                        <Text style={styles.rankMeta}>{t('recap.animeCount', { count: g.count })}</Text>
                                    </View>
                                </Animated.View>
                            ))}
                        </View>
                    </>
                );
            }
            case 'studio':
                return (
                    <>
                        {kicker('recap.studioTitle')}
                        {recap.studioPosters.length > 0 && (
                            <Animated.View entering={ZoomIn.springify().damping(14)} style={styles.fan}>
                                {recap.studioPosters.map((uri, i, all) => {
                                    const mid = (all.length - 1) / 2;
                                    return (
                                        <Image
                                            key={uri}
                                            source={{ uri }}
                                            contentFit="cover"
                                            style={[
                                                styles.fanPoster,
                                                {
                                                    zIndex: i === Math.round(mid) ? 2 : 1,
                                                    marginHorizontal: -14,
                                                    transform: [{ rotate: `${(i - mid) * 9}deg` }, { translateY: Math.abs(i - mid) * 10 }],
                                                },
                                            ]}
                                        />
                                    );
                                })}
                            </Animated.View>
                        )}
                        <Text style={styles.heroTitle} numberOfLines={2} adjustsFontSizeToFit>{recap.topStudio!.name}</Text>
                        <Text style={styles.body}>{t('recap.studioLine', { count: recap.topStudio!.count })}</Text>
                    </>
                );
            case 'first':
                return (
                    <>
                        {kicker('recap.firstTitle')}
                        {heroPoster(recap.firstAnime!.image)}
                        <Text style={styles.animeTitle} numberOfLines={3} adjustsFontSizeToFit>{recap.firstAnime!.title}</Text>
                        {recap.firstAddedAt && (
                            <View style={styles.datePill}>
                                <Ionicons name="calendar" size={14} color={GOLD} />
                                <Text style={styles.datePillText}>{t('recap.firstAddedOn', { date: dayName(recap.firstAddedAt) })}</Text>
                            </View>
                        )}
                        <Text style={styles.bodySmall}>{t('recap.firstSub')}</Text>
                    </>
                );
            case 'top_rated': {
                const rating = recap.topRated!.rating;
                return (
                    <>
                        {kicker('recap.topRatedTitle')}
                        {heroPoster(recap.topRated!.image)}
                        <Text style={styles.animeTitle} numberOfLines={3} adjustsFontSizeToFit>{recap.topRated!.title}</Text>
                        <View style={styles.stars}>
                            {Array.from({ length: 5 }, (_, i) => (
                                <Animated.View key={i} entering={ZoomIn.delay(450 + i * 90)}>
                                    <Ionicons name={i < rating ? 'star' : 'star-outline'} size={30} color={GOLD} />
                                </Animated.View>
                            ))}
                        </View>
                    </>
                );
            }
            case 'arena':
                return (
                    <>
                        {kicker('recap.arenaTitle')}
                        <Animated.View entering={FadeInDown.delay(250)}>
                            <MaterialCommunityIcons name="crown" size={44} color={GOLD} />
                        </Animated.View>
                        {heroPoster(recap.arena!.champion!.image, true)}
                        <Text style={styles.animeTitle} numberOfLines={3} adjustsFontSizeToFit>{recap.arena!.champion!.title}</Text>
                        <Text style={styles.body}>
                            {t('recap.arenaLine', { wins: recap.arena!.championWins, played: recap.arena!.played })}
                        </Text>
                    </>
                );
            case 'summary':
                return null;
        }
    };

    // ------------------------------------------------------------------ summary: the share card, scaled to fit

    const chromeHeight = insets.top + 52;
    const actionsHeight = 96 + insets.bottom;
    const cardScale = Math.min(
        (screenH - chromeHeight - actionsHeight - 16) / SHARE_CARD_HEIGHT,
        (screenW - 40) / SHARE_CARD_WIDTH,
        1.2,
    );
    const shotOptions = Platform.OS === 'ios'
        // iOS sizes the capture in points (then multiplies by the screen scale): ask for 1080×1920 pixels
        ? { format: 'jpg' as const, quality: 0.92, width: 1080 / PixelRatio.get(), height: 1920 / PixelRatio.get() }
        : { format: 'jpg' as const, quality: 0.92, width: 1080, height: 1920 };

    const backdropUri =
        slide === 'first' ? recap.firstAnime?.image
            : slide === 'top_rated' ? recap.topRated?.image
                : slide === 'arena' ? recap.arena?.champion?.image
                    : null;

    return (
        <View style={styles.container}>
            {backdropUri ? <PosterBackdrop key={backdropUri} uri={backdropUri} /> : <GlowBackground colors={GLOWS[slide]} />}
            {slide === 'intro' && <PosterWall posters={recap.posters} animate={animate} />}
            {slide === 'intro' && animate && <Sparkles />}

            {/* Tap zones: one third goes back (right third in Arabic), the rest forward */}
            <View style={StyleSheet.absoluteFill}>
                <Pressable style={[styles.tapBack, rtl ? { right: 0 } : { left: 0 }]} onPress={() => go(-1)} accessibilityLabel={t('common.back')} />
                <Pressable style={[styles.tapNext, rtl ? { left: 0 } : { right: 0 }]} onPress={() => go(1)} accessibilityLabel={t('recap.tapHint')} />
            </View>

            {isSummary ? (
                <View style={[styles.summary, { paddingTop: chromeHeight, paddingBottom: insets.bottom + 16 }]} pointerEvents="box-none">
                    <View style={styles.summaryCardArea} pointerEvents="none">
                        <Animated.View
                            entering={ZoomIn.springify().damping(16)}
                            style={[styles.cardFrame, { width: SHARE_CARD_WIDTH * cardScale, height: SHARE_CARD_HEIGHT * cardScale }]}
                        >
                            <View
                                style={{
                                    position: 'absolute',
                                    left: (SHARE_CARD_WIDTH * cardScale - SHARE_CARD_WIDTH) / 2,
                                    top: (SHARE_CARD_HEIGHT * cardScale - SHARE_CARD_HEIGHT) / 2,
                                    transform: [{ scale: cardScale }],
                                }}
                            >
                                <ViewShot ref={shotRef} options={shotOptions} style={styles.shot}>
                                    <RecapShareCard recap={recap} displayName={displayName} onReady={() => setCardReady(true)} />
                                </ViewShot>
                            </View>
                        </Animated.View>
                    </View>
                    <TouchableOpacity
                        onPress={handleShare}
                        disabled={sharing || !cardReady}
                        style={[styles.primaryButton, styles.shareButton, { backgroundColor: GOLD, opacity: cardReady ? 1 : 0.6 }]}
                    >
                        {sharing || !cardReady ? (
                            <ActivityIndicator color="#111827" />
                        ) : (
                            <>
                                <Ionicons name={copied ? 'checkmark' : 'share-social'} size={18} color="#111827" />
                                <Text style={styles.primaryButtonText} maxFontSizeMultiplier={1.3}>{copied ? t('recap.copied') : t('recap.share')}</Text>
                            </>
                        )}
                    </TouchableOpacity>
                </View>
            ) : (
                <Animated.View
                    key={slide}
                    entering={FadeIn.duration(250)}
                    style={[
                        styles.slide,
                        slide === 'intro' && styles.slideIntro,
                        { paddingTop: chromeHeight + 12, paddingBottom: insets.bottom + 56 },
                    ]}
                    pointerEvents="none"
                >
                    <Animated.View entering={FadeInDown.duration(450)} style={styles.slideContent}>
                        {renderSlide(slide)}
                    </Animated.View>
                </Animated.View>
            )}

            {showConfetti && <Confetti key="confetti" />}

            {/* Chrome: progress, brand and close on every slide, over a scrim so it reads on posters */}
            <LinearGradient
                colors={['rgba(0,0,0,0.55)', 'transparent']}
                style={[styles.scrim, { height: insets.top + 90 }]}
                pointerEvents="none"
            />
            <View style={[styles.topBar, { paddingTop: insets.top + 8 }]} pointerEvents="box-none">
                <View style={styles.progress} pointerEvents="none">
                    {slides.map((s, i) => (
                        <View key={s} style={styles.progressTrack}>
                            <View style={[styles.progressFill, { width: i <= index ? '100%' : '0%' }]} />
                        </View>
                    ))}
                </View>
                <View style={styles.topRow} pointerEvents="box-none">
                    <View style={styles.brand} pointerEvents="none">
                        <Image source={require('../assets/images/icon.png')} style={styles.brandIcon} />
                        <Text style={styles.brandText}>MyAnimeDex · {year}</Text>
                    </View>
                    <TouchableOpacity onPress={close} style={styles.iconButton} accessibilityLabel={t('common.close')}>
                        <Ionicons name="close" size={26} color="#FFF" />
                    </TouchableOpacity>
                </View>
            </View>

            {index === 0 && (
                <Text style={[styles.tapHint, { bottom: insets.bottom + 20 }]} pointerEvents="none">
                    {rtl ? `← ${t('recap.tapHint')}` : `${t('recap.tapHint')} →`}
                </Text>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: '#0B0B0F' },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, paddingHorizontal: 32 },
    closeAbsolute: { position: 'absolute', right: 16, padding: 6 },
    stateTitle: { fontFamily: 'Poppins_700Bold', fontSize: 20, textAlign: 'center' },
    stateText: { fontFamily: 'Poppins_500Medium', fontSize: 14, lineHeight: 21, textAlign: 'center' },
    primaryButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        paddingHorizontal: 24,
        paddingVertical: 12,
        borderRadius: 14,
        marginTop: 6,
    },
    primaryButtonText: { fontFamily: 'Poppins_700Bold', fontSize: 15, color: '#111827' },

    tapBack: { position: 'absolute', top: 0, bottom: 0, width: '33%' },
    tapNext: { position: 'absolute', top: 0, bottom: 0, width: '67%' },

    scrim: { position: 'absolute', left: 0, right: 0, top: 0 },
    topBar: { position: 'absolute', left: 0, right: 0, top: 0, paddingHorizontal: 12, zIndex: 2 },
    progress: { flexDirection: 'row', gap: 4 },
    progressTrack: { flex: 1, height: 2.5, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.25)', overflow: 'hidden' },
    progressFill: { height: 2.5, backgroundColor: '#FFF' },
    topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 },
    brand: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 4 },
    brandIcon: { width: 22, height: 22, borderRadius: 6 },
    brandText: { color: 'rgba(255,255,255,0.85)', fontFamily: 'Poppins_600SemiBold', fontSize: 13 },
    iconButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },

    slide: { flex: 1, paddingHorizontal: 28, justifyContent: 'center' },
    slideIntro: { justifyContent: 'flex-end' },
    slideContent: { gap: 10, alignItems: 'center' },

    tracking: { letterSpacing: 2 },
    kicker: { color: GOLD, fontFamily: 'Poppins_700Bold', fontSize: 13, textAlign: 'center' },
    heroTitle: { color: '#FFF', fontFamily: 'Poppins_700Bold', fontSize: 40, lineHeight: 48, textAlign: 'center' },
    body: { color: 'rgba(255,255,255,0.82)', fontFamily: 'Poppins_500Medium', fontSize: 17, lineHeight: 25, textAlign: 'center' },
    bodySmall: { color: 'rgba(255,255,255,0.7)', fontFamily: 'Poppins_500Medium', fontSize: 14, lineHeight: 20, textAlign: 'center' },
    footnote: { color: 'rgba(255,255,255,0.45)', fontFamily: 'Poppins_500Medium', fontSize: 12, marginTop: 8, textAlign: 'center' },

    introContent: { alignItems: 'center', gap: 6, width: '100%' },
    introBrand: { color: 'rgba(255,255,255,0.7)', fontFamily: 'Poppins_700Bold', fontSize: 13 },
    // No lineHeight or adjustsFontSizeToFit on the big numbers: both clip the top of the digits on iOS
    introYear: { color: GOLD, fontFamily: 'Poppins_700Bold', textAlign: 'center', alignSelf: 'stretch' },
    introTitle: { color: '#FFF', fontFamily: 'Poppins_700Bold', fontSize: 32, lineHeight: 40, textAlign: 'center' },

    bigNumber: { color: '#FFF', fontFamily: 'Poppins_700Bold', textAlign: 'center', alignSelf: 'stretch' },
    bigLabel: { color: '#FFF', fontFamily: 'Poppins_600SemiBold', fontSize: 24, textAlign: 'center' },

    tiles: { flexDirection: 'row', gap: 10, marginTop: 18, alignSelf: 'stretch', justifyContent: 'center' },
    tile: {
        flex: 1,
        maxWidth: 110,
        alignItems: 'center',
        gap: 2,
        paddingVertical: 12,
        paddingHorizontal: 6,
        borderRadius: 18,
        backgroundColor: 'rgba(255,255,255,0.08)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.1)',
    },
    tileValue: { color: '#FFF', fontFamily: 'Poppins_700Bold', fontSize: 22, marginTop: 2 },
    tileLabel: { color: 'rgba(255,255,255,0.65)', fontFamily: 'Poppins_500Medium', fontSize: 12 },

    monthsBlock: { alignItems: 'center', gap: 10, marginTop: 22 },
    months: { flexDirection: 'row', gap: 6, alignItems: 'flex-end' },
    monthCol: { alignItems: 'center', gap: 4 },
    monthTrack: { height: 64, justifyContent: 'flex-end' },
    monthBar: { width: 14, borderRadius: 4 },
    monthLetter: { color: 'rgba(255,255,255,0.5)', fontFamily: 'Poppins_600SemiBold', fontSize: 10 },

    timePill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        marginTop: 14,
        paddingHorizontal: 18,
        paddingVertical: 10,
        borderRadius: 999,
        backgroundColor: 'rgba(250,204,21,0.12)',
        borderWidth: 1,
        borderColor: 'rgba(250,204,21,0.35)',
    },
    timePillText: { color: GOLD, fontFamily: 'Poppins_700Bold', fontSize: 20 },

    rankList: { alignSelf: 'stretch', maxWidth: 360, width: '100%', gap: 18, marginTop: 14 },
    rankRow: { flexDirection: 'row', alignItems: 'center', gap: 16 },
    rankNumber: { color: 'rgba(255,255,255,0.45)', fontFamily: 'Poppins_700Bold', fontSize: 44, width: 36, textAlign: 'center' },
    rankBody: { flex: 1, gap: 4 },
    rankName: { color: '#FFF', fontFamily: 'Poppins_700Bold', fontSize: 24 },
    rankNameTop: { fontSize: 32 },
    rankTrack: { height: 8, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.1)', overflow: 'hidden' },
    rankBar: { height: 8, borderRadius: 4 },
    rankMeta: { color: 'rgba(255,255,255,0.6)', fontFamily: 'Poppins_500Medium', fontSize: 13 },

    fan: { flexDirection: 'row', justifyContent: 'center', marginVertical: 18 },
    fanPoster: { width: 120, height: 170, borderRadius: 14, borderWidth: 2, borderColor: 'rgba(255,255,255,0.15)', backgroundColor: '#1a1a1a' },

    posterStage: { alignItems: 'center', justifyContent: 'center', marginVertical: 14 },
    posterShadow: {
        borderRadius: 20,
        shadowColor: '#000',
        shadowOpacity: 0.6,
        shadowRadius: 24,
        shadowOffset: { width: 0, height: 12 },
        elevation: 16,
    },
    heroPoster: { width: 230, height: 326, borderRadius: 18, backgroundColor: '#1a1a1a' },
    goldFrame: { padding: 4, borderRadius: 22 },
    halo: {
        position: 'absolute',
        width: 380,
        height: 380,
        borderRadius: 190,
        backgroundColor: 'rgba(250,204,21,0.05)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    haloMid: { position: 'absolute', width: 310, height: 310, borderRadius: 155, backgroundColor: 'rgba(250,204,21,0.07)' },
    haloCore: { position: 'absolute', width: 250, height: 250, borderRadius: 125, backgroundColor: 'rgba(250,204,21,0.1)' },
    animeTitle: { color: '#FFF', fontFamily: 'Poppins_700Bold', fontSize: 26, lineHeight: 32, textAlign: 'center' },
    stars: { flexDirection: 'row', gap: 6, marginTop: 4 },
    datePill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 999,
        backgroundColor: 'rgba(0,0,0,0.35)',
    },
    datePillText: { color: '#FFF', fontFamily: 'Poppins_600SemiBold', fontSize: 13 },

    // The exported image (JPEG, 1080×1920)
    shot: { width: SHARE_CARD_WIDTH, height: SHARE_CARD_HEIGHT, backgroundColor: '#0B0B0F' },
    // On screen only: the exported image itself stays square-cornered
    cardFrame: { borderRadius: 22, overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
    summary: { flex: 1, alignItems: 'center', paddingHorizontal: 20 },
    summaryCardArea: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    shareButton: { width: '100%', maxWidth: 360, paddingVertical: 15, borderRadius: 16 },

    tapHint: {
        position: 'absolute',
        alignSelf: 'center',
        color: 'rgba(255,255,255,0.6)',
        fontFamily: 'Poppins_500Medium',
        fontSize: 13,
    },
});
