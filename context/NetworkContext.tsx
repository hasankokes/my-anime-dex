import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import NetInfo from '@react-native-community/netinfo';
import { setOnline } from '../lib/connectivity';
import { isDevOfflineForced, subscribeDevOffline } from '../lib/devOffline';

type NetworkContextType = {
    /** Settled connectivity: false only after the device has been offline for OFFLINE_DELAY_MS */
    isOnline: boolean;
    isConnected: boolean | null;
    isInternetReachable: boolean | null;
    type: string;
};

const NetworkContext = createContext<NetworkContextType>({
    isOnline: true,
    isConnected: true,
    isInternetReachable: true,
    type: 'unknown',
});

export const useNetwork = () => useContext(NetworkContext);

// Elevators, tunnels and Wi-Fi handovers drop the connection for a moment: only treat the app
// as offline once it has lasted this long, so nothing flickers. Coming back online is immediate.
const OFFLINE_DELAY_MS = 2000;

// isInternetReachable starts as null (unknown): only an explicit false counts as offline
const rawOffline = (isConnected: boolean | null, isInternetReachable: boolean | null) =>
    isConnected === false || isInternetReachable === false;

/** Runs the callback each time the app comes back online (not on first mount). */
export const useOnReconnect = (callback: () => void) => {
    const { isOnline } = useNetwork();
    const callbackRef = useRef(callback);
    callbackRef.current = callback;
    const wasOnline = useRef(isOnline);
    useEffect(() => {
        if (isOnline && !wasOnline.current) callbackRef.current();
        wasOnline.current = isOnline;
    }, [isOnline]);
};

export const NetworkProvider = ({ children }: { children: React.ReactNode }) => {
    const [state, setState] = useState<Omit<NetworkContextType, 'isOnline'>>({
        isConnected: true, // Optimistic default
        isInternetReachable: null, // Unknown initially
        type: 'unknown',
    });
    const [isOnline, setIsOnline] = useState(true);
    const offlineTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        let last = { isConnected: true as boolean | null, isInternetReachable: null as boolean | null };

        const apply = () => {
            // In development the connection can be switched off on purpose (lib/devOffline.ts)
            if (isDevOfflineForced() || rawOffline(last.isConnected, last.isInternetReachable)) {
                if (!offlineTimer.current) {
                    offlineTimer.current = setTimeout(() => {
                        offlineTimer.current = null;
                        // The data layer's flag changes before React re-renders, so screens
                        // reacting to the change (useOnReconnect) already see the new state
                        setOnline(false);
                        setIsOnline(false);
                    }, OFFLINE_DELAY_MS);
                }
            } else {
                if (offlineTimer.current) {
                    clearTimeout(offlineTimer.current);
                    offlineTimer.current = null;
                }
                setOnline(true);
                setIsOnline(true);
            }
        };

        const unsubscribe = NetInfo.addEventListener((netState) => {
            setState({
                isConnected: netState.isConnected,
                isInternetReachable: netState.isInternetReachable,
                type: netState.type,
            });
            last = { isConnected: netState.isConnected, isInternetReachable: netState.isInternetReachable };
            apply();
        });
        const unsubscribeDev = subscribeDevOffline(apply);

        return () => {
            unsubscribe();
            unsubscribeDev();
            if (offlineTimer.current) clearTimeout(offlineTimer.current);
        };
    }, []);

    const value = React.useMemo(() => ({ ...state, isOnline }), [state, isOnline]);

    return (
        <NetworkContext.Provider value={value}>
            {children}
        </NetworkContext.Provider>
    );
};
