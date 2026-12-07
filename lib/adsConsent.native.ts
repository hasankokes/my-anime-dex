import { analytics } from './analytics';

// Google's consent (UMP) for ads: in the EEA, UK and Switzerland the "MyAnimeDex GDPR" message set
// up in AdMob > Privacy & messaging is shown once; elsewhere this resolves without showing anything.
// Every ad request (interstitial and native) waits for it, because without consent Google serves
// almost no ads in those regions.

let consent: Promise<boolean> | null = null;

const sdk = () => require('react-native-google-mobile-ads');

/** Asks for consent if it is needed and not yet given; true when ads may be requested. */
export const ensureAdsConsent = (): Promise<boolean> => {
    consent ??= (async () => {
        try {
            const info = await sdk().AdsConsent.gatherConsent();
            analytics.track('ads_consent_result', { status: info.status, can_request_ads: info.canRequestAds });
            return !!info.canRequestAds;
        } catch (e) {
            // Usually offline: use what the last session stored, and ask again next time
            consent = null;
            try {
                return !!(await sdk().AdsConsent.getConsentInfo()).canRequestAds;
            } catch {
                return false;
            }
        }
    })();
    return consent;
};

/** Whether the user must be able to reopen the consent choices (EEA/UK/CH users who saw the message). */
export const adsPrivacyOptionsRequired = async (): Promise<boolean> => {
    try {
        const info = await sdk().AdsConsent.getConsentInfo();
        return info.privacyOptionsRequirementStatus === 'REQUIRED';
    } catch {
        return false;
    }
};

/** Reopens the consent choices (required by Google for users who got the message). */
export const showAdsPrivacyOptions = async () => {
    try {
        await sdk().AdsConsent.showPrivacyOptionsForm();
    } catch (e) {
        console.warn('Privacy options form failed:', e);
    }
};
