// Development-only: pretend the device is offline, to test offline behavior on a simulator
// (which shares the Mac's connection and can't simply be put in airplane mode).
//   on:  myanimedex://dev-offline/on      off: myanimedex://dev-offline/off
//   expire the saved session (to test starting offline with an expired token):
//        myanimedex://dev-offline/expire
//   xcrun simctl openurl booted myanimedex://dev-offline/on
// Every request except the Metro bundler then fails like a dropped connection, and
// NetworkProvider reports offline. The switch survives a reload/restart (to test starting
// offline) until turned off. Does nothing in release builds.

import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = 'dev_offline_forced';

type Listener = (offline: boolean) => void;

let forced = false;
// Kept on the global object so a hot reload of this module can't lose the original fetch
const g = global as any;
const realFetch = (): typeof fetch => g.__devOfflineRealFetch ?? global.fetch;
const listeners = new Set<Listener>();

export const DEV_OFFLINE_PATH = /^(?:myanimedex:\/\/)?\/?dev-offline\/(on|off|expire)/i;

export const isDevOfflineForced = () => forced;

export const subscribeDevOffline = (listener: Listener) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

const isMetroRequest = (input: any) => {
    const url = String(typeof input === 'string' ? input : input?.url ?? '');
    return /^https?:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2|192\.168\.)/.test(url);
};

export const setDevOffline = (on: boolean) => {
    if (!__DEV__ || on === forced) return;
    forced = on;
    if (on) {
        g.__devOfflineRealFetch = realFetch();
        global.fetch = ((input: any, init?: any) =>
            isMetroRequest(input)
                ? g.__devOfflineRealFetch(input, init)
                : Promise.reject(new TypeError('Network request failed'))) as typeof fetch;
    } else if (g.__devOfflineRealFetch) {
        global.fetch = g.__devOfflineRealFetch;
        g.__devOfflineRealFetch = undefined;
    }
    console.log(`[devOffline] simulated offline ${on ? 'ON' : 'OFF'}`);
    (on ? AsyncStorage.setItem(STORAGE_KEY, '1') : AsyncStorage.removeItem(STORAGE_KEY)).catch(() => { });
    listeners.forEach(listener => listener(on));
};

if (__DEV__) {
    AsyncStorage.getItem(STORAGE_KEY)
        .then(value => { if (value) setDevOffline(true); })
        .catch(() => { });
}

/** Marks the saved Supabase session as expired (the refresh token stays valid). */
export const expireStoredSessionForTesting = async (storageKey: string | undefined) => {
    if (!__DEV__ || !storageKey) return;
    try {
        const raw = await AsyncStorage.getItem(storageKey);
        if (!raw) return;
        const session = JSON.parse(raw);
        session.expires_at = Math.floor(Date.now() / 1000) - 3600;
        await AsyncStorage.setItem(storageKey, JSON.stringify(session));
        console.log('[devOffline] saved session marked expired; restart the app to test');
    } catch { }
};
