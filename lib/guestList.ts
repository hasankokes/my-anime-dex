import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './supabase';
import { analytics } from './analytics';
import type { AnimeListItem } from '../types';

// A guest's anime list (statuses, favorites, episode progress), kept on the device in the same
// shape as user_anime_list rows. On sign-in, AuthProvider copies it into the account
// (migrateGuestList) and clears it, so a guest never has to sign in just to save an anime.

const STORAGE_KEY = 'guest_anime_list_v1';
const PROMPT_KEY = 'guest_list_signup_prompted';
const BANNER_DISMISSED_KEY = 'guest_list_banner_dismissed';
// anime_ids picked on the first-run screen: not the guest's own saves, so they don't count
// toward the sign-up prompt or the banner
const ONBOARDING_PICKS_KEY = 'guest_list_onboarding_picks';
/** After this many anime the guest saved themselves, they are asked once to create an account */
const SIGNUP_PROMPT_AT = 3;

export type GuestEntry = Partial<AnimeListItem> & {
    id: string;
    anime_id: string;
    updated_at: string;
    [key: string]: any;
};

const guestId = (animeId: string) => `guest_${animeId}`;
export const isGuestEntryId = (id?: string | null) => !!id && id.startsWith('guest_');

const readAll = async (): Promise<Record<string, GuestEntry>> => {
    try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        return raw ? JSON.parse(raw) : {};
    } catch {
        return {};
    }
};

const writeAll = (entries: Record<string, GuestEntry>) =>
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(entries));

// Every change reads the whole list and writes it back, so changes run one at a time:
// two taps close together would otherwise overwrite each other
let queue: Promise<unknown> = Promise.resolve();
const serialize = <T>(change: () => Promise<T>): Promise<T> => {
    const run = queue.then(change, change);
    queue = run.catch(() => { });
    return run;
};

/** All saved entries, most recently updated first */
export const getGuestList = async (): Promise<GuestEntry[]> =>
    Object.values(await readAll()).sort((a, b) => b.updated_at.localeCompare(a.updated_at));

export const getGuestEntry = async (animeId: string): Promise<GuestEntry | null> =>
    (await readAll())[animeId] ?? null;

/** Merges the fields into the anime's entry (creating it) and returns the saved entry. */
export const saveGuestEntry = (fields: Record<string, any> & { anime_id: string }): Promise<GuestEntry> => serialize(async () => {
    const entries = await readAll();
    const { user_id, ...rest } = fields;
    const entry: GuestEntry = {
        ...entries[fields.anime_id],
        ...rest,
        id: guestId(fields.anime_id),
        updated_at: new Date().toISOString(),
    };
    entries[fields.anime_id] = entry;
    await writeAll(entries);
    return entry;
});

export const removeGuestEntry = (animeId: string) => serialize(async () => {
    const entries = await readAll();
    delete entries[animeId];
    await writeAll(entries);
});

/** Remembers which entries came from the first-run picks (see ONBOARDING_PICKS_KEY). */
export const markOnboardingPicks = async (animeIds: string[]) => {
    try {
        await AsyncStorage.setItem(ONBOARDING_PICKS_KEY, JSON.stringify(animeIds));
    } catch { }
};

/** How many anime the guest saved themselves (first-run picks excluded). */
const ownSaveCount = async () => {
    const [entries, picksRaw] = await Promise.all([readAll(), AsyncStorage.getItem(ONBOARDING_PICKS_KEY)]);
    const picks = new Set<string>(picksRaw ? JSON.parse(picksRaw) : []);
    return Object.keys(entries).filter(id => !picks.has(id)).length;
};

/** True once, when the guest has saved enough anime to be worth asking them to sign up. */
export const shouldPromptGuestSignup = async (): Promise<boolean> => {
    try {
        if (await AsyncStorage.getItem(PROMPT_KEY)) return false;
        if ((await ownSaveCount()) < SIGNUP_PROMPT_AT) return false;
        await AsyncStorage.setItem(PROMPT_KEY, '1');
        return true;
    } catch {
        return false;
    }
};

/** The "your list is only on this device" banner: after the guest's own saves, until dismissed. */
export const shouldShowGuestBanner = async (): Promise<boolean> => {
    try {
        if (await AsyncStorage.getItem(BANNER_DISMISSED_KEY)) return false;
        return (await ownSaveCount()) >= SIGNUP_PROMPT_AT;
    } catch {
        return false;
    }
};

export const dismissGuestBanner = async () => {
    try {
        await AsyncStorage.setItem(BANNER_DISMISSED_KEY, '1');
    } catch { }
};

let migration: Promise<number> | null = null;

/** Resolves once a running migration has finished, so list screens read the merged list. */
export const waitForGuestMigration = async () => {
    try {
        await migration;
    } catch { }
};

/**
 * Copies the guest list into the signed-in user's user_anime_list, then removes what it copied.
 * Anime already in the account keep their saved status; the guest adds a favorite or a
 * status the account did not have, and the higher episode count wins.
 */
export const migrateGuestList = (userId: string): Promise<number> => {
    if (migration) return migration;
    migration = (async () => {
        const entries = Object.values(await readAll());
        if (!entries.length) return 0;

        const { data: existing, error: readError } = await supabase
            .from('user_anime_list')
            .select('anime_id, status, is_favorite, current_episode')
            .eq('user_id', userId)
            .in('anime_id', entries.map(e => e.anime_id));
        if (readError) throw readError;
        const saved = new Map((existing ?? []).map(row => [row.anime_id, row]));

        // New anime are inserted whole; anime the account already has only get the merged fields,
        // so nothing else on the saved row is overwritten
        const newRows = entries
            .filter(entry => !saved.has(entry.anime_id))
            .map(({ id, ...entry }) => ({ ...entry, user_id: userId }));
        if (newRows.length) {
            const { error } = await supabase
                .from('user_anime_list')
                .upsert(newRows, { onConflict: 'user_id, anime_id', ignoreDuplicates: true });
            if (error) throw error;
        }

        const updates = entries.filter(entry => saved.has(entry.anime_id)).map(entry => {
            const row = saved.get(entry.anime_id)!;
            return supabase
                .from('user_anime_list')
                .update({
                    status: row.status ?? entry.status ?? null,
                    is_favorite: !!row.is_favorite || !!entry.is_favorite,
                    current_episode: Math.max(row.current_episode ?? 0, entry.current_episode ?? 0),
                    updated_at: new Date().toISOString(),
                })
                .eq('user_id', userId)
                .eq('anime_id', entry.anime_id);
        });
        for (const { error } of await Promise.all(updates)) {
            if (error) throw error;
        }

        // Drop only what was copied: an entry changed while copying stays for the next run
        await serialize(async () => {
            const current = await readAll();
            for (const entry of entries) {
                if (current[entry.anime_id]?.updated_at === entry.updated_at) delete current[entry.anime_id];
            }
            if (Object.keys(current).length) await writeAll(current);
            else await AsyncStorage.multiRemove([STORAGE_KEY, ONBOARDING_PICKS_KEY]);
        });
        analytics.track('guest_list_migrated', { count: entries.length, merged: saved.size });
        return entries.length;
    })();
    migration
        .catch(e => console.error('Guest list migration failed (kept on device, retried when the app is opened again):', e))
        .finally(() => { migration = null; });
    return migration;
};
