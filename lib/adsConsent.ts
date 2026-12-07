// Web / fallback: no ads, so no ads consent (see adsConsent.native.ts).
export const ensureAdsConsent = async (): Promise<boolean> => false;

export const adsPrivacyOptionsRequired = async (): Promise<boolean> => false;

export const showAdsPrivacyOptions = async () => { };
