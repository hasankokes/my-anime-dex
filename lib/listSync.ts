import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import { supabase } from './supabase';
import { isNetworkError, isOnlineNow, subscribeConnectivity } from './connectivity';
import { isGuestEntryId } from './guestList';
import { isUsingStoredSession } from './session';

// Offline support for a signed-in user's anime list (user_anime_list):
//  - a local copy of the rows the list screens have loaded, so they open without a connection
//  - an outbox of list changes made offline (or that failed for lack of network), saved on disk and
//    sent when the connection is back. Changes to the same anime are merged into one, last one wins.
// Guests don't need this: their list lives on the device already (lib/guestList.ts).

export type ListRow = Record<string, any> & { anime_id: string };

type OutboxOp = 'upsert' | 'update' | 'delete';
type OutboxItem = {
    anime_id: string;
    op: OutboxOp;
    row: ListRow;
    queued_at: string;
    attempts: number;
    /** Removed and added again offline: delete the old row first, so its notes/tags/score go too */
    deleteFirst?: boolean;
};

const CACHE_PREFIX = 'user_list_cache_v1_';
const OUTBOX_PREFIX = 'list_outbox_v1_';
/** A change the server keeps rejecting (not a network problem) is dropped after this many tries */
const MAX_ATTEMPTS = 3;

// ---------------------------------------------------------------------------
// Storage helpers. Every read-modify-write runs one at a time.
// ---------------------------------------------------------------------------
let chain: Promise<unknown> = Promise.resolve();
const serialize = <T>(task: () => Promise<T>): Promise<T> => {
    const run = chain.then(task, task);
    chain = run.catch(() => { });
    return run;
};

const readJson = async <T>(key: string, fallback: T): Promise<T> => {
    try {
        const raw = await AsyncStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch {
        return fallback;
    }
};

const writeJson = async (key: string, value: unknown) => {
    try {
        await AsyncStorage.setItem(key, JSON.stringify(value));
    } catch {
        // storage unavailable: the app keeps working online
    }
};

const readCache = (userId: string) => readJson<Record<string, ListRow>>(CACHE_PREFIX + userId, {});
const readOutbox = (userId: string) => readJson<Record<string, OutboxItem>>(OUTBOX_PREFIX + userId, {});

/** Only real columns go to the server: no local markers, no on-device guest ids */
const toServerRow = (row: ListRow, userId: string) => {
    const clean: Record<string, any> = {};
    for (const [key, value] of Object.entries(row)) {
        if (key.startsWith('__')) continue;
        if (key === 'id' && (isGuestEntryId(value) || !value)) continue;
        clean[key] = value;
    }
    clean.user_id = userId;
    return clean;
};

// ---------------------------------------------------------------------------
// Sync state, for the offline indicator
// ---------------------------------------------------------------------------
export type SyncState = { pending: number; failed: number };
type SyncListener = (state: SyncState) => void;
type SyncedListener = (count: number) => void;

let activeUserId: string | null = null;
let syncState: SyncState = { pending: 0, failed: 0 };
const stateListeners = new Set<SyncListener>();
const syncedListeners = new Set<SyncedListener>();

const emitState = (next: Partial<SyncState>) => {
    syncState = { ...syncState, ...next };
    stateListeners.forEach(listener => listener(syncState));
};

export const getSyncState = () => syncState;

export const subscribeSyncState = (listener: SyncListener) => {
    stateListeners.add(listener);
    return () => { stateListeners.delete(listener); };
};

/** Called with how many queued changes reached the server, after the outbox empties. */
export const subscribeSynced = (listener: SyncedListener) => {
    syncedListeners.add(listener);
    return () => { syncedListeners.delete(listener); };
};

const refreshPendingCount = async (userId: string) => {
    if (userId !== activeUserId) return;
    emitState({ pending: Object.keys(await readOutbox(userId)).length });
};

// ---------------------------------------------------------------------------
// Local copy of the list
// ---------------------------------------------------------------------------

/** Pending changes laid over rows (from the server or the local copy), marked __pending. */
const applyOutbox = (rows: ListRow[], outbox: Record<string, OutboxItem>): ListRow[] => {
    const byId = new Map(rows.map(row => [row.anime_id, row]));
    for (const item of Object.values(outbox)) {
        if (item.op === 'delete') {
            byId.delete(item.anime_id);
        } else if (byId.has(item.anime_id) || item.op === 'upsert') {
            byId.set(item.anime_id, { ...byId.get(item.anime_id), ...item.row, __pending: true });
        }
    }
    return [...byId.values()];
};

/**
 * Saves rows the server just returned. `scope` says which rows the query covered (e.g. "status is
 * watching"): cached rows in that scope that the server no longer returned are removed.
 */
export const cacheListRows = (userId: string, rows: ListRow[], scope?: (row: ListRow) => boolean) =>
    serialize(async () => {
        const cache = await readCache(userId);
        if (scope) {
            for (const [animeId, row] of Object.entries(cache)) {
                if (scope(row)) delete cache[animeId];
            }
        }
        for (const row of rows) cache[row.anime_id] = row;
        await writeJson(CACHE_PREFIX + userId, cache);
    });

/** The saved rows (with changes not yet sent), optionally filtered. For reading offline. */
export const getCachedListRows = async (userId: string, filter?: (row: ListRow) => boolean): Promise<ListRow[]> => {
    const [cache, outbox] = await Promise.all([readCache(userId), readOutbox(userId)]);
    const rows = applyOutbox(Object.values(cache), outbox);
    return filter ? rows.filter(filter) : rows;
};

export const getCachedListEntry = async (userId: string, animeId: string): Promise<ListRow | null> =>
    (await getCachedListRows(userId, row => row.anime_id === animeId))[0] ?? null;

/** Lays changes that haven't reached the server yet over freshly fetched rows, then filters again. */
export const withPendingChanges = async (userId: string, rows: ListRow[], filter?: (row: ListRow) => boolean) => {
    const outbox = await readOutbox(userId);
    if (!Object.keys(outbox).length) return rows;
    const merged = applyOutbox(rows, outbox);
    return filter ? merged.filter(filter) : merged;
};

export const clearListCaches = async () => {
    try {
        const keys = await AsyncStorage.getAllKeys();
        const cacheKeys = keys.filter(k => k.startsWith(CACHE_PREFIX));
        if (cacheKeys.length) await AsyncStorage.multiRemove(cacheKeys);
    } catch {
        // ignore
    }
};

// ---------------------------------------------------------------------------
// Outbox
// ---------------------------------------------------------------------------
const enqueue = (userId: string, animeId: string, op: OutboxOp, row: ListRow) =>
    serialize(async () => {
        const outbox = await readOutbox(userId);
        const previous = outbox[animeId];
        const fresh: OutboxItem = { anime_id: animeId, op, row, queued_at: new Date().toISOString(), attempts: 0 };
        let next: OutboxItem;
        if (!previous || op === 'delete') {
            // A delete wins over earlier changes
            next = fresh;
        } else if (previous.op === 'delete') {
            // Re-added after a delete: delete the old row, then add the new one.
            // An update can't revive a deleted entry, so it is ignored.
            next = op === 'upsert' ? { ...fresh, deleteFirst: true } : previous;
        } else {
            // Merge: an update folded into a queued upsert stays an upsert
            next = {
                ...previous,
                op: previous.op === 'upsert' || op === 'upsert' ? 'upsert' : 'update',
                row: { ...previous.row, ...row },
                queued_at: new Date().toISOString(),
                attempts: 0,
            };
        }
        outbox[animeId] = next;
        await writeJson(OUTBOX_PREFIX + userId, outbox);

        // Keep the local copy in step so every list screen shows the change
        const cache = await readCache(userId);
        if (next.op === 'delete') delete cache[animeId];
        else if (next.deleteFirst && op === 'upsert') cache[animeId] = { ...row };
        else if (cache[animeId] || op === 'upsert') cache[animeId] = { ...cache[animeId], ...row };
        await writeJson(CACHE_PREFIX + userId, cache);
    }).then(() => refreshPendingCount(userId));

const hasQueuedChange = async (userId: string, animeId: string) => !!(await readOutbox(userId))[animeId];

type SendResult = { error: any; status?: number };

const sendItem = async (userId: string, item: OutboxItem): Promise<SendResult> => {
    const row = toServerRow(item.row, userId);
    const table = () => supabase.from('user_anime_list');
    if (item.op === 'delete' || item.deleteFirst) {
        const res = await table().delete().eq('user_id', userId).eq('anime_id', item.anime_id);
        if (res.error || item.op === 'delete') return { error: res.error, status: res.status };
    }
    if (item.op === 'update') {
        const { user_id, anime_id, id, ...patch } = row;
        const res = await table().update(patch).eq('user_id', userId).eq('anime_id', item.anime_id);
        return { error: res.error, status: res.status };
    }
    const { id, ...upsertRow } = row;
    const res = await table().upsert(item.deleteFirst ? upsertRow : row, { onConflict: 'user_id, anime_id' });
    return { error: res.error, status: res.status };
};

/** Failures worth retrying later as they are: no network, server trouble, an expired token. */
const isTemporaryFailure = ({ error, status }: SendResult) =>
    isNetworkError(error) ||
    (status !== undefined && (status === 0 || status === 408 || status === 429 || status >= 500)) ||
    ['PGRST301', 'PGRST302', 'PGRST303'].includes(error?.code) ||
    String(error?.message ?? '').toLowerCase().includes('jwt');

const flushing = new Map<string, Promise<void>>();
// Right after the connection returns, the first requests often still fail: try again a few times
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let networkRetries = 0;
const RETRY_DELAY_MS = 5000;
const MAX_NETWORK_RETRIES = 4;

const scheduleRetry = (userId: string) => {
    if (retryTimer || networkRetries >= MAX_NETWORK_RETRIES) return;
    networkRetries++;
    retryTimer = setTimeout(() => {
        retryTimer = null;
        flushListOutbox(userId).catch(() => { });
    }, RETRY_DELAY_MS);
};

/** Sends queued changes. Stops at the first temporary failure; the rest wait for the next try. */
export const flushListOutbox = (userId: string | null = activeUserId): Promise<void> => {
    if (!userId) return Promise.resolve();
    const running = flushing.get(userId);
    if (running) return running;
    const run = (async () => {
        const outbox = await readOutbox(userId);
        const items = Object.values(outbox).sort((a, b) => a.queued_at.localeCompare(b.queued_at));
        if (!items.length) return;

        // Only with a real, refreshed session: with an expired one requests go out with the anon
        // key, and RLS would make them silently do nothing. (Offline this returns quickly: the
        // network check comes first.)
        if (!isOnlineNow()) return;
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user?.id !== userId) {
            scheduleRetry(userId);
            return;
        }

        let sent = 0;
        let failed = 0;
        let temporaryFailure = false;
        for (const item of items) {
            let result: SendResult;
            try {
                result = await sendItem(userId, item);
            } catch (e) {
                result = { error: e };
            }
            if (result.error && isTemporaryFailure(result)) {
                temporaryFailure = true;
                break;
            }

            await serialize(async () => {
                const current = await readOutbox(userId);
                const stored = current[item.anime_id];
                // Changed again while sending: leave the newer version for the next run
                if (!stored || stored.queued_at !== item.queued_at) return;
                if (!result.error) {
                    delete current[item.anime_id];
                    sent++;
                } else if (stored.attempts + 1 >= MAX_ATTEMPTS) {
                    console.warn('[listSync] dropping a change the server keeps rejecting:', result.error?.message);
                    delete current[item.anime_id];
                    failed++;
                } else {
                    current[item.anime_id] = { ...stored, attempts: stored.attempts + 1 };
                }
                await writeJson(OUTBOX_PREFIX + userId, current);
            });
        }

        if (temporaryFailure) scheduleRetry(userId);
        else networkRetries = 0;

        await refreshPendingCount(userId);
        if (failed) emitState({ failed: syncState.failed + failed });
        if (sent && syncState.pending === 0) syncedListeners.forEach(listener => listener(sent));
    })().finally(() => { flushing.delete(userId); });
    flushing.set(userId, run);
    return run;
};

// ---------------------------------------------------------------------------
// Whole-list copy, so any entry (not only watching/favorites) is there offline
// ---------------------------------------------------------------------------
const FULL_REFRESH_INTERVAL_MS = 10 * 60 * 1000;
let lastFullRefresh: { userId: string; at: number } | null = null;

export const refreshListCache = async (userId: string, force = false) => {
    if (!isOnlineNow() || isUsingStoredSession()) return;
    if (!force && lastFullRefresh?.userId === userId && Date.now() - lastFullRefresh.at < FULL_REFRESH_INTERVAL_MS) return;
    lastFullRefresh = { userId, at: Date.now() };
    // Send pending changes first, so the fresh copy already includes them
    await flushListOutbox(userId).catch(() => { });
    const { data, error } = await supabase.from('user_anime_list').select('*').eq('user_id', userId);
    if (error || !data) {
        lastFullRefresh = null;
        return;
    }
    await cacheListRows(userId, data, () => true);
};

// ---------------------------------------------------------------------------
// Write paths used by the screens
// ---------------------------------------------------------------------------

/**
 * Whether a write can go straight to the server. Not while offline, not with an unrefreshed
 * session, and not while an older change to the same anime is still queued (it would arrive
 * later and overwrite this one).
 */
const canWriteDirectly = async (userId: string, animeId: string) =>
    isOnlineNow() && !isUsingStoredSession() && !(await hasQueuedChange(userId, animeId));

/** After queueing while online (a request failed, or an older change was waiting): send soon. */
const queueAndFlush = async (userId: string, animeId: string, op: OutboxOp, row: ListRow) => {
    await enqueue(userId, animeId, op, row);
    if (isOnlineNow()) {
        await flushListOutbox(userId).catch(() => { });
        if (await hasQueuedChange(userId, animeId)) scheduleRetry(userId);
    }
};

/**
 * Adds or replaces the user's entry for an anime. Online it goes straight to the server; without a
 * connection it is queued and the merged local row comes back (marked __pending).
 */
export const saveListRow = async (userId: string, row: ListRow): Promise<ListRow> => {
    if (await canWriteDirectly(userId, row.anime_id)) {
        const { data, error, status } = await supabase
            .from('user_anime_list')
            .upsert(toServerRow(row, userId), { onConflict: 'user_id, anime_id' })
            .select()
            .single();
        if (!error && data) {
            await cacheListRows(userId, [data]);
            return data;
        }
        if (!isTemporaryFailure({ error, status })) throw error;
    }
    await queueAndFlush(userId, row.anime_id, 'upsert', row);
    const local = await getCachedListEntry(userId, row.anime_id);
    return local ?? { ...row, user_id: userId, __pending: true };
};

/** Changes some fields of an entry the user already has (e.g. episode progress). True when queued. */
export const updateListRow = async (userId: string, animeId: string, patch: Record<string, any>): Promise<boolean> => {
    if (await canWriteDirectly(userId, animeId)) {
        const { data, error, status } = await supabase
            .from('user_anime_list')
            .update(patch)
            .eq('user_id', userId)
            .eq('anime_id', animeId)
            .select();
        if (!error) {
            if (data?.length) await cacheListRows(userId, data);
            return false;
        }
        if (!isTemporaryFailure({ error, status })) throw error;
    }
    await queueAndFlush(userId, animeId, 'update', { anime_id: animeId, ...patch });
    return hasQueuedChange(userId, animeId);
};

/** Removes the anime from the user's list. */
export const deleteListRow = async (userId: string, animeId: string): Promise<void> => {
    if (await canWriteDirectly(userId, animeId)) {
        const { error, status } = await supabase
            .from('user_anime_list')
            .delete()
            .eq('user_id', userId)
            .eq('anime_id', animeId);
        if (!error) {
            await serialize(async () => {
                const cache = await readCache(userId);
                delete cache[animeId];
                await writeJson(CACHE_PREFIX + userId, cache);
            });
            return;
        }
        if (!isTemporaryFailure({ error, status })) throw error;
    }
    await queueAndFlush(userId, animeId, 'delete', { anime_id: animeId });
};

// ---------------------------------------------------------------------------
// Wiring: AuthProvider tells us who is signed in; we flush on reconnect and app foreground
// ---------------------------------------------------------------------------
export const setListSyncUser = (userId: string | null) => {
    if (userId === activeUserId) return;
    activeUserId = userId;
    emitState({ pending: 0, failed: 0 });
    if (userId) {
        refreshPendingCount(userId);
        refreshListCache(userId, true).catch(() => { });
    }
};

/** Called by AuthProvider when a session refresh succeeded (e.g. after starting offline). */
export const onSessionRefreshed = () => {
    if (activeUserId) refreshListCache(activeUserId, true).catch(() => { });
};

/** Clears the "couldn't sync" notice once the user has seen it. */
export const acknowledgeSyncFailures = () => emitState({ failed: 0 });

subscribeConnectivity(online => {
    if (!online || !activeUserId) return;
    networkRetries = 0;
    refreshListCache(activeUserId, true).catch(() => { });
});

AppState.addEventListener('change', state => {
    if (state !== 'active' || !activeUserId) return;
    networkRetries = 0;
    flushListOutbox(activeUserId).catch(() => { });
    refreshListCache(activeUserId).catch(() => { });
});
