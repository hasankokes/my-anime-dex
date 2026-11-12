import { Platform } from 'react-native';

// Native Google sign-in: the account picker opens inside the app, no browser hop.
// Needs the OAuth client IDs below (see app.config.js for the iOS URL scheme); until they are set,
// the login screen keeps using the browser flow.
const WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
const IOS_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;

let configured = false;

const getSdk = () => {
    try {
        return require('@react-native-google-signin/google-signin');
    } catch {
        return null; // binary built before the module was added
    }
};

export const isNativeGoogleAvailable = () =>
    !!WEB_CLIENT_ID && (Platform.OS !== 'ios' || !!IOS_CLIENT_ID) && !!getSdk();

const configuredSdk = () => {
    const sdk = getSdk();
    if (!configured) {
        sdk.GoogleSignin.configure({ webClientId: WEB_CLIENT_ID, iosClientId: IOS_CLIENT_ID });
        configured = true;
    }
    return sdk;
};

/** Returns Google's ID token for Supabase, or null when the user cancels. */
export const signInWithGoogleNative = async (): Promise<string | null> => {
    const { GoogleSignin, isErrorWithCode, statusCodes } = configuredSdk();

    try {
        if (Platform.OS === 'android') {
            await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
        }
        const response = await GoogleSignin.signIn();
        if (response.type === 'cancelled') return null;

        const idToken = response.data.idToken;
        if (!idToken) throw new Error('No ID token received from Google');
        return idToken;
    } catch (e: any) {
        if (isErrorWithCode(e) && e.code === statusCodes.SIGN_IN_CANCELLED) return null;
        throw e;
    }
};

/** Forgets the picked Google account so the next sign-in shows the account picker again. */
export const signOutGoogleNative = async () => {
    if (!isNativeGoogleAvailable()) return;
    try {
        await configuredSdk().GoogleSignin.signOut();
    } catch { }
};
