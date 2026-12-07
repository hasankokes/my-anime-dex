import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { isNetworkError, isOnlineNow } from './connectivity';

// While Supabase can't refresh an expired session (no connection, auth server unreachable),
// supabase-js sends requests with the anon key. RLS then answers with empty results instead of
// errors, so screens and the list sync must not treat those as the user's data.
let storedCopyActive = false;

/** True while the signed-in user is only known from the saved session (not refreshed yet). */
export const isUsingStoredSession = () => storedCopyActive;

const storageKey = () => (supabase.auth as any).storageKey as string | undefined;

/**
 * The session saved on the device, read directly. Offline with an expired access token, Supabase
 * can't refresh it and reports "no session" although the user never signed out; until the refresh
 * works we keep the user signed in with this copy (requests wait for the connection anyway).
 * A refresh token the server really rejects is removed by Supabase, so this then returns null.
 */
export const readStoredSession = async (): Promise<Session | null> => {
    try {
        const key = storageKey();
        if (!key) return null;
        const raw = await AsyncStorage.getItem(key);
        const stored = raw ? JSON.parse(raw) : null;
        return stored?.user && stored?.refresh_token ? (stored as Session) : null;
    } catch {
        return null;
    }
};

/** Signing out offline: Supabase gives up before removing the saved session, so remove it here. */
export const removeStoredSession = async () => {
    storedCopyActive = false;
    const key = storageKey();
    if (!key) return;
    try {
        await AsyncStorage.multiRemove([key, `${key}-user`, `${key}-code-verifier`]);
    } catch {
        // ignore
    }
};

/**
 * supabase.auth.getSession(), but without a connection it answers from the saved session at once:
 * with an expired token, getSession would otherwise retry the refresh for ~25 s per call.
 */
export const getSessionOfflineAware = async (): Promise<Session | null> => {
    if (!isOnlineNow()) {
        const stored = await readStoredSession();
        // A session that is still valid works for requests as soon as the connection is back
        storedCopyActive = !!stored && (stored.expires_at ?? 0) * 1000 < Date.now();
        return stored;
    }
    const { data: { session }, error } = await supabase.auth.getSession();
    if (session) {
        storedCopyActive = false;
        return session;
    }
    if (error && isNetworkError(error)) {
        const stored = await readStoredSession();
        storedCopyActive = !!stored;
        return stored;
    }
    storedCopyActive = false;
    return null;
};

/** For AuthProvider: the stored copy is in use / has been replaced by a refreshed session. */
export const markStoredSession = (active: boolean) => {
    storedCopyActive = active;
};
