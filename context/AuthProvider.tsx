import React, { createContext, useContext, useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import * as Linking from 'expo-linking';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { authIntent } from '../lib/authIntent';
import { pendingArenaResult } from '../lib/pendingArenaResult';
import { recommendationService } from '../services/recommendationService';
import { analytics } from '../lib/analytics';
import { signOutGoogleNative } from '../lib/googleAuth';
import { migrateGuestList } from '../lib/guestList';
import { isNetworkError, isOnlineNow, subscribeConnectivity } from '../lib/connectivity';
import { clearListCaches, onSessionRefreshed, setListSyncUser } from '../lib/listSync';
import { isUsingStoredSession, markStoredSession, readStoredSession, removeStoredSession } from '../lib/session';

// How long app start waits for Supabase before trusting the saved session (offline with an
// expired token, getSession keeps retrying the refresh for ~25 s)
const SESSION_STARTUP_TIMEOUT_MS = 2500;

// A sign-in within this window of account creation counts as the sign-up (covers email confirmation delays)
const NEW_ACCOUNT_WINDOW_MS = 30 * 60 * 1000;
const trackedSignIns = new Set<string>();

const trackSignIn = (user: User) => {
    if (trackedSignIns.has(user.id)) return;
    trackedSignIns.add(user.id);
    analytics.identify(user);
    const isNew = Date.now() - new Date(user.created_at).getTime() < NEW_ACCOUNT_WINDOW_MS;
    analytics.track(isNew ? 'signup_completed' : 'login_completed', {
        method: user.app_metadata?.provider ?? 'email',
        trigger_reason: analytics.takePendingAuthReason() ?? 'direct',
    });
};

export type AuthStatus = 'loading' | 'guest' | 'authenticated';

// Removes everything cached for the previous user (keys are per-user, e.g. favorites_cache_<id>)
const clearUserCaches = async () => {
    authIntent.clear();
    recommendationService.clearCache();
    await pendingArenaResult.clear();
    await clearListCaches();
    try {
        const keys = await AsyncStorage.getAllKeys();
        const userKeys = keys.filter(k => k.startsWith('favorites_cache_') || k.startsWith('custom_lists_cache_') || k.startsWith('avatar_cache_'));
        if (userKeys.length) await AsyncStorage.multiRemove(userKeys);
    } catch {
        // ignore
    }
};

type AuthContextType = {
    session: Session | null;
    user: User | null;
    status: AuthStatus;
    loading: boolean;
    signIn: (email: string) => Promise<void>;
    signOut: () => Promise<void>;
    signUp: (email: string) => Promise<void>;
    avatarUrl: string | null;
    /** profiles.is_pro — written only by the RevenueCat webhook; the premium source on web */
    serverIsPro: boolean;
    refreshProfile: () => Promise<void>;
};

const AuthContext = createContext<AuthContextType>({
    session: null,
    user: null,
    status: 'loading',
    loading: true,
    signIn: async () => { },
    signOut: async () => { },
    signUp: async () => { },
    avatarUrl: null,
    serverIsPro: false,
    refreshProfile: async () => { },
});

export const useAuth = () => useContext(AuthContext);

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
    const [session, setSession] = useState<Session | null>(null);
    const [loading, setLoading] = useState(true);
    const [avatarUrl, setAvatarUrl] = useState<string | null>(null); // State for avatarUrl
    const [serverIsPro, setServerIsPro] = useState(false);
    // True while `session` is the saved copy that couldn't be refreshed offline
    const usingStoredSession = React.useRef(false);
    const setStoredSessionMode = (active: boolean) => {
        const wasActive = usingStoredSession.current;
        usingStoredSession.current = active;
        markStoredSession(active);
        // Refreshed after starting offline: reload the list copy and send queued changes
        if (wasActive && !active) onSessionRefreshed();
    };

    const signIn = async (email: string) => {
        const { error } = await supabase.auth.signInWithOtp({ email });
        if (error) throw error;
    };

    const signOut = async () => {
        analytics.track('logout');
        setSession(null);
        setAvatarUrl(null);
        setServerIsPro(false);
        const { error } = await supabase.auth.signOut();
        // Offline, Supabase gives up before removing the saved session: remove it here, or the
        // user would come back signed in once the connection returns
        if (error && isNetworkError(error)) await removeStoredSession();
        setStoredSessionMode(false);
        await signOutGoogleNative();
    };

    const signUp = async (email: string) => {
        const { error } = await supabase.auth.signInWithOtp({ email });
        if (error) throw error;
    };

    const fetchProfile = async (userId: string, metadataAvatar?: string) => {
        const avatarCacheKey = `avatar_cache_${userId}`;
        // The avatar from last time right away: offline (or while an expired token is being
        // refreshed) the profile query below can take a long time or fail
        const cachedAvatar = await AsyncStorage.getItem(avatarCacheKey).catch(() => null);
        if (cachedAvatar) setAvatarUrl(cachedAvatar);
        if (!isOnlineNow() || isUsingStoredSession()) {
            if (!cachedAvatar && metadataAvatar) setAvatarUrl(metadataAvatar);
            return;
        }

        const { data, error } = await supabase
            .from('profiles')
            .select('avatar_url, is_pro')
            .eq('id', userId)
            .single();

        if (error && isNetworkError(error)) {
            if (!cachedAvatar && metadataAvatar) setAvatarUrl(metadataAvatar);
            return;
        }
        if (data?.avatar_url) AsyncStorage.setItem(avatarCacheKey, data.avatar_url).catch(() => { });

        setServerIsPro(!!data?.is_pro);

        if (data?.avatar_url) {
            setAvatarUrl(data.avatar_url);
        } else if (metadataAvatar) {
            // Fallback to Google metadata if no profile avatar exists
            setAvatarUrl(metadataAvatar);
        }
    };

    const refreshProfile = async () => {
        if (session?.user) {
            await fetchProfile(session.user.id);
        }
    };

    useEffect(() => {
        // Offline with an expired token getSession takes ~25 s: don't keep the app waiting on it
        let settled = false;
        const startupTimer = setTimeout(async () => {
            if (settled) return;
            const stored = await readStoredSession();
            if (settled) return;
            if (stored) {
                setStoredSessionMode(true);
                setSession(stored);
                fetchProfile(stored.user.id, stored.user.user_metadata?.avatar_url);
            }
            setLoading(false);
        }, SESSION_STARTUP_TIMEOUT_MS);

        // Check active sessions and set the user
        supabase.auth.getSession().then(async ({ data: { session }, error }) => {
            settled = true;
            clearTimeout(startupTimer);
            if (error && isNetworkError(error)) {
                // Offline with an expired token: stay signed in, refresh once the connection is back
                const stored = await readStoredSession();
                if (stored) {
                    setStoredSessionMode(true);
                    setSession(stored);
                    fetchProfile(stored.user.id, stored.user.user_metadata?.avatar_url);
                }
            } else if (error) {
                console.error("AuthProvider: Error getting session:", error.message);
                if (error.message.includes("Refresh Token")) {
                    console.log("AuthProvider: tailored sign out for invalid refresh token");
                    // Force sign out to clear invalid tokens from storage
                    supabase.auth.signOut();
                    setSession(null);
                    setAvatarUrl(null);
                }
            } else {
                if (session) setStoredSessionMode(false);
                setSession(session);
                if (session?.user) {
                    // Always fetch from DB first, passing metadata as fallback
                    fetchProfile(session.user.id, session.user.user_metadata?.avatar_url);
                }
            }
            setLoading(false);
        });

        // Listen for changes to auth state
        const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
            if (event === 'INITIAL_SESSION' && !session) {
                // Same offline case as above: a saved session that couldn't be refreshed yet
                const stored = await readStoredSession();
                if (stored) {
                    setStoredSessionMode(true);
                    setSession(stored);
                    setLoading(false);
                    return;
                }
            }
            if (session) setStoredSessionMode(false);
            if (event === 'SIGNED_IN' && session?.user) trackSignIn(session.user);
            // A guest's on-device list moves into the account (INITIAL_SESSION retries a failed move).
            // Started before setSession so list screens refetching on the new user can wait for it.
            if (session?.user && (event === 'SIGNED_IN' || event === 'INITIAL_SESSION')) {
                migrateGuestList(session.user.id).catch(() => { });
            }
            setSession(session);
            if (session?.user) {
                // Always fetch from DB first, passing metadata as fallback
                fetchProfile(session.user.id, session.user.user_metadata?.avatar_url);
            } else {
                setAvatarUrl(null);
                setServerIsPro(false);
            }
            setLoading(false);
        });

        return () => {
            clearTimeout(startupTimer);
            subscription.unsubscribe();
        };
    }, []);

    // Handle deep links for Supabase Auth on Native
    useEffect(() => {
        if (Platform.OS === 'web') return;

        const handleDeepLink = async (event: { url: string }) => {
            const urlStr = event.url;
            if (!urlStr) return;

            try {
                const url = new URL(urlStr);
                const code = url.searchParams.get('code');
                const fragment = url.hash.substring(1);
                const params = new URLSearchParams(fragment);
                const access_token = params.get('access_token');
                const refresh_token = params.get('refresh_token');

                if (code) {
                    await supabase.auth.exchangeCodeForSession(code);
                } else if (access_token && refresh_token) {
                    await supabase.auth.setSession({
                        access_token,
                        refresh_token,
                    });
                }
            } catch (e) {

            }
        };

        Linking.getInitialURL().then((url) => {
            if (url) handleDeepLink({ url });
        });

        const sub = Linking.addEventListener('url', handleDeepLink);
        return () => sub.remove();
    }, []);

    // When a signed-in user becomes a guest (logout, expired/revoked session), drop their caches
    const userId = session?.user?.id ?? null;
    const prevUserId = React.useRef<string | null>(null);
    useEffect(() => {
        if (prevUserId.current && prevUserId.current !== userId) {
            clearUserCaches();
        }
        prevUserId.current = userId;
    }, [userId]);

    // The list sync queue sends this user's offline changes
    useEffect(() => {
        setListSyncUser(userId);
    }, [userId]);

    // Offline, the token auto-refresh only queues up failing retries: pause it until we're back.
    // Back online after starting offline: refresh the saved session (emits TOKEN_REFRESHED).
    useEffect(() => {
        return subscribeConnectivity(online => {
            if (!online) {
                supabase.auth.stopAutoRefresh();
                return;
            }
            if (AppState.currentState === 'active') supabase.auth.startAutoRefresh();
            if (usingStoredSession.current) supabase.auth.getSession().catch(() => { });
        });
    }, []);

    // Retry a guest list move that failed (e.g. offline at sign-in) whenever the app comes back
    useEffect(() => {
        if (!userId) return;
        const sub = AppState.addEventListener('change', state => {
            if (state === 'active') migrateGuestList(userId).catch(() => { });
        });
        return () => sub.remove();
    }, [userId]);

    const status: AuthStatus = loading ? 'loading' : session ? 'authenticated' : 'guest';

    const contextValue = React.useMemo(() => ({
        session,
        user: session?.user ?? null,
        status,
        loading,
        signIn,
        signOut,
        signUp,
        avatarUrl,
        serverIsPro,
        refreshProfile
    }), [session, status, loading, avatarUrl, serverIsPro]);

    return (
        <AuthContext.Provider value={contextValue}>
            {children}
        </AuthContext.Provider>
    );
};
