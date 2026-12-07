import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
    Easing,
    useAnimatedStyle,
    useSharedValue,
    withDelay,
    withRepeat,
    withTiming,
} from 'react-native-reanimated';

/**
 * Motion pieces of the year recap. All of them are pure JS / Reanimated (no new native module)
 * and are switched off by the caller when the device asks for reduced motion. Colours are fixed: the
 * recap is an always-dark stage in both themes, so these don't read useTheme().
 */

/** Counts from 0 up to `target` (ease-out), or returns `target` right away when `animate` is false. */
export const useCountUp = (target: number, animate: boolean, duration = 900) => {
    const [value, setValue] = useState(animate ? 0 : target);
    useEffect(() => {
        if (!animate || target <= 0) {
            setValue(target);
            return;
        }
        let frame = 0;
        const start = Date.now();
        const tick = () => {
            const t = Math.min((Date.now() - start) / duration, 1);
            setValue(Math.round(target * (1 - Math.pow(1 - t, 3))));
            if (t < 1) frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [target, animate, duration]);
    return value;
};

// ---------------------------------------------------------------------------
// Background: a dark base with two soft colour glows in the middle of the screen
// ---------------------------------------------------------------------------

export const GlowBackground: React.FC<{ colors: [string, string] }> = ({ colors }) => (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <View style={[StyleSheet.absoluteFill, { backgroundColor: '#0B0B0F' }]} />
        <LinearGradient
            colors={[`${colors[0]}8C`, `${colors[0]}26`, 'transparent']}
            locations={[0, 0.45, 0.8]}
            start={{ x: 0, y: 0.1 }}
            end={{ x: 0.9, y: 0.75 }}
            style={StyleSheet.absoluteFill}
        />
        <LinearGradient
            colors={[`${colors[1]}73`, `${colors[1]}1F`, 'transparent']}
            locations={[0, 0.4, 0.8]}
            start={{ x: 1, y: 1 }}
            end={{ x: 0.15, y: 0.3 }}
            style={StyleSheet.absoluteFill}
        />
    </View>
);

/** A poster blurred over the whole screen, darkened so text on top stays readable. */
export const PosterBackdrop: React.FC<{ uri: string }> = ({ uri }) => (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <View style={[StyleSheet.absoluteFill, { backgroundColor: '#0B0B0F' }]} />
        <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={40} transition={250} />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(11,11,15,0.55)' }]} />
        <LinearGradient colors={['transparent', '#0B0B0F']} locations={[0.55, 1]} style={StyleSheet.absoluteFill} />
    </View>
);

// ---------------------------------------------------------------------------
// Intro: three columns of the user's posters drifting up and down, tilted
// ---------------------------------------------------------------------------

const TILE_W = 96;
const TILE_H = 136;
const GAP = 10;

const PosterColumn: React.FC<{ posters: string[]; direction: 1 | -1; animate: boolean }> = ({ posters, direction, animate }) => {
    // The column is drawn twice so the loop is seamless
    const loopHeight = posters.length * (TILE_H + GAP);
    const offset = useSharedValue(direction === 1 ? -loopHeight : 0);

    useEffect(() => {
        if (!animate) return;
        offset.value = withRepeat(
            withTiming(direction === 1 ? 0 : -loopHeight, { duration: 24000, easing: Easing.linear }),
            -1,
            false,
        );
    }, [animate, direction, loopHeight, offset]);

    const style = useAnimatedStyle(() => ({ transform: [{ translateY: offset.value }] }));

    return (
        <Animated.View style={[styles.column, style]}>
            {[...posters, ...posters].map((uri, i) => (
                <Image key={i} source={{ uri }} style={styles.wallTile} contentFit="cover" />
            ))}
        </Animated.View>
    );
};

export const PosterWall: React.FC<{ posters: string[]; animate: boolean }> = ({ posters, animate }) => {
    const columns = useMemo(() => {
        // At least 4 per column so the wall is never sparse; short lists repeat
        const pool = posters.length ? posters : [];
        const pick = (offset: number) => Array.from({ length: 5 }, (_, i) => pool[(i * 3 + offset) % pool.length]);
        return pool.length ? [pick(0), pick(1), pick(2)] : [];
    }, [posters]);

    if (!columns.length) return null;
    return (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
            <View style={styles.wall}>
                {columns.map((col, i) => (
                    <PosterColumn key={i} posters={col} direction={i % 2 === 0 ? -1 : 1} animate={animate} />
                ))}
            </View>
            <LinearGradient
                colors={['rgba(11,11,15,0.35)', 'rgba(11,11,15,0.55)', '#0B0B0F']}
                locations={[0, 0.35, 0.68]}
                style={StyleSheet.absoluteFill}
            />
        </View>
    );
};

// ---------------------------------------------------------------------------
// Sparkles: slow gold dust drifting up (intro)
// ---------------------------------------------------------------------------

const SPARKLE_COLORS = ['#FACC15', '#FDE68A', '#FFFFFF'];

const Sparkle: React.FC<{ x: number; y: number; size: number; delay: number; duration: number; color: string }> = ({ x, y, size, delay, duration, color }) => {
    const progress = useSharedValue(0);
    useEffect(() => {
        progress.value = withDelay(delay, withRepeat(withTiming(1, { duration, easing: Easing.inOut(Easing.quad) }), -1, false));
    }, [delay, duration, progress]);
    const style = useAnimatedStyle(() => ({
        opacity: Math.sin(progress.value * Math.PI) * 0.6,
        transform: [{ translateY: -50 * progress.value }, { rotate: `${progress.value * 90}deg` }],
    }));
    return (
        <Animated.View
            style={[
                { position: 'absolute', left: x, top: y, width: size, height: size, borderRadius: size > 4 ? 1 : size / 2, backgroundColor: color },
                style,
            ]}
        />
    );
};

export const Sparkles: React.FC<{ count?: number }> = ({ count = 16 }) => {
    const { width, height } = useWindowDimensions();
    const items = useMemo(
        () =>
            Array.from({ length: count }, (_, i) => ({
                x: Math.random() * width,
                y: height * (0.15 + Math.random() * 0.75),
                size: i % 4 === 0 ? 6 : 2 + Math.random() * 2,
                delay: Math.random() * 4000,
                duration: 6000 + Math.random() * 3000,
                color: SPARKLE_COLORS[i % SPARKLE_COLORS.length],
            })),
        [count, width, height],
    );
    return (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
            {items.map((item, i) => <Sparkle key={i} {...item} />)}
        </View>
    );
};

// ---------------------------------------------------------------------------
// Confetti: one burst when the summary appears
// ---------------------------------------------------------------------------

const CONFETTI_COLORS = ['#FACC15', '#FFFFFF', '#F472B6', '#818CF8', '#34D399'];

const ConfettiPiece: React.FC<{ startX: number; drift: number; delay: number; duration: number; color: string; height: number; wide: boolean }> = ({ startX, drift, delay, duration, color, height, wide }) => {
    const t = useSharedValue(0);
    useEffect(() => {
        t.value = withDelay(delay, withTiming(1, { duration, easing: Easing.in(Easing.quad) }));
    }, [delay, duration, t]);
    const style = useAnimatedStyle(() => ({
        opacity: t.value === 0 ? 0 : 1 - Math.max(0, t.value - 0.8) * 5,
        transform: [
            { translateX: drift * t.value },
            { translateY: -40 + (height + 80) * t.value },
            { rotate: `${t.value * 720}deg` },
        ],
    }));
    return (
        <Animated.View
            style={[{ position: 'absolute', top: 0, left: startX, width: wide ? 10 : 6, height: wide ? 6 : 10, borderRadius: 1.5, backgroundColor: color }, style]}
        />
    );
};

export const Confetti: React.FC<{ pieces?: number }> = ({ pieces = 40 }) => {
    const { width, height } = useWindowDimensions();
    const items = useMemo(
        () =>
            Array.from({ length: pieces }, (_, i) => ({
                startX: Math.random() * width,
                drift: (Math.random() - 0.5) * 120,
                delay: Math.random() * 350,
                duration: 1400 + Math.random() * 800,
                color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
                wide: i % 2 === 0,
            })),
        [pieces, width],
    );
    return (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
            {items.map((item, i) => <ConfettiPiece key={i} {...item} height={height} />)}
        </View>
    );
};

const styles = StyleSheet.create({
    wall: {
        position: 'absolute',
        top: -120,
        left: -60,
        right: -60,
        bottom: -120,
        flexDirection: 'row',
        justifyContent: 'center',
        gap: GAP,
        transform: [{ rotate: '-8deg' }],
        opacity: 0.9,
    },
    column: { gap: GAP },
    wallTile: { width: TILE_W, height: TILE_H, borderRadius: 12, backgroundColor: '#1a1a1a' },
});
