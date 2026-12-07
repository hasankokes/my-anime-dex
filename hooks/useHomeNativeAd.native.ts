import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import Constants from 'expo-constants';
import type { NativeAd } from 'react-native-google-mobile-ads';
import { useRevenueCat } from '../context/RevenueCatProvider';
import { ensureAdsConsent } from '../lib/adsConsent';
import { needsOnboarding } from '../lib/onboarding';
import { analytics } from '../lib/analytics';
import { NATIVE_AD_UNIT_ID } from '../lib/adUnits';

// One native ad for the home grid (components/Home/NativeAdCard). Shown to everyone except premium
// users, guests included: unlike an interstitial it interrupts nothing. Loaded only after the
// first-run screen, so the consent message never lands on top of onboarding.
const REFRESH_MS = 30 * 60 * 1000;
// After a failed request (usually no fill), wait before asking again: home gets focus often
const RETRY_AFTER_FAIL_MS = 10 * 60 * 1000;

export function useHomeNativeAd(signedIn: boolean): NativeAd | null {
    const { isPro, isReady } = useRevenueCat();
    const [ad, setAd] = useState<NativeAd | null>(null);
    const adRef = useRef<NativeAd | null>(null);
    const loadedAt = useRef(0);
    const failedAt = useRef(0);
    const loading = useRef(false);
    const eligible = isReady && !isPro && Constants.appOwnership !== 'expo';

    const load = useCallback(async () => {
        if (!eligible || loading.current) return;
        if (adRef.current && Date.now() - loadedAt.current < REFRESH_MS) return;
        if (Date.now() - failedAt.current < RETRY_AFTER_FAIL_MS) return;
        if (await needsOnboarding(signedIn)) return;

        loading.current = true;
        try {
            if (!(await ensureAdsConsent())) return;
            const { NativeAd: NativeAdClass, NativeAdEventType, TestIds } = require('react-native-google-mobile-ads');
            const { getTrackingPermissionsAsync } = require('expo-tracking-transparency');
            const { status } = await getTrackingPermissionsAsync();
            const next: NativeAd = await NativeAdClass.createForAdRequest(
                __DEV__ ? TestIds.NATIVE : NATIVE_AD_UNIT_ID,
                status === 'granted' ? {} : { requestNonPersonalizedAdsOnly: true },
            );
            next.addAdEventListener(NativeAdEventType.IMPRESSION, () => {
                analytics.track('native_ad_shown', { placement: 'home_grid' });
            });
            adRef.current?.destroy();
            adRef.current = next;
            loadedAt.current = Date.now();
            setAd(next);
        } catch (e: any) {
            failedAt.current = Date.now();
            analytics.track('native_ad_failed', { placement: 'home_grid', error: e?.code ?? e?.message ?? 'unknown' });
        } finally {
            loading.current = false;
        }
    }, [eligible, signedIn]);

    useFocusEffect(useCallback(() => { load(); }, [load]));

    // Became premium (or signed out of it): drop or allow the ad
    useEffect(() => {
        if (eligible || !adRef.current) return;
        adRef.current.destroy();
        adRef.current = null;
        setAd(null);
    }, [eligible]);

    useEffect(() => () => adRef.current?.destroy(), []);

    return eligible ? ad : null;
}
