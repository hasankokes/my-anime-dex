// The app-wide "are we online?" flag, readable outside React (data layer, sync queue).
// NetworkProvider (context/NetworkContext.tsx) is the only writer.

type Listener = (online: boolean) => void;

let online = true;
const listeners = new Set<Listener>();

export const isOnlineNow = () => online;

export const setOnline = (next: boolean) => {
    if (next === online) return;
    online = next;
    listeners.forEach(listener => listener(next));
};

/** Called with the new state whenever the app goes offline or comes back online. */
export const subscribeConnectivity = (listener: Listener): (() => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

/** True for errors that mean "the request never reached the server" (offline, DNS, timeout). */
export const isNetworkError = (error: unknown): boolean => {
    if (!error) return false;
    const e = error as { name?: string; message?: string; code?: string; details?: string };
    if (e.name === 'AuthRetryableFetchError' || e.name === 'AbortError') return true;
    const text = `${e.message ?? ''} ${e.details ?? ''}`.toLowerCase();
    return (
        text.includes('network request failed') ||
        text.includes('failed to fetch') ||
        text.includes('network error') ||
        text.includes('networkerror') ||
        text.includes('timed out') ||
        text.includes('the internet connection appears to be offline') ||
        text.includes('could not connect')
    );
};
