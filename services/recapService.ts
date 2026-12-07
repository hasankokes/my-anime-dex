import { supabase } from '../lib/supabase';
import { getGuestList } from '../lib/guestList';
import { getCachedListRows } from '../lib/listSync';
import { isNetworkError } from '../lib/connectivity';

/**
 * Year recap ("your year in anime"): computed on the device from the user's list, ratings
 * (reviews) and Arena results. Guests get the same recap from their on-device list.
 *
 * There is no watch history, so the year an entry belongs to is estimated:
 * - completed: finished_at when known (set by imports and, since 2026-12, by a trigger when the
 *   status changes to completed), otherwise when it was added / last changed.
 * - watching / paused / dropped: added or changed during the year.
 * Episode counts and hours are estimates (≈24 min per episode, ≈100 min per movie).
 */

/** The recap is offered from December 1 until the end of January (for the previous year). */
export const getRecapYear = (now = new Date()): number | null => {
    const month = now.getMonth();
    if (month === 11) return now.getFullYear();
    if (month === 0) return now.getFullYear() - 1;
    return null;
};

/** Fewer qualifying anime than this shows a "your list is too small" screen instead. */
export const RECAP_MIN_ANIME = 3;

export interface RecapAnime {
    animeId: string;
    title: string;
    image: string | null;
}

export interface RecapShare {
    name: string;
    count: number;
}

export interface YearRecap {
    year: number;
    /** Anime added to the list during the year (any status) */
    added: number;
    completed: number;
    /** Completed, watching, paused or dropped during the year */
    watched: number;
    episodes: number;
    hours: number;
    /** 0-11, the month the most anime were added in; null without dates */
    busiestMonth: number | null;
    /** Anime added per month (index 0 = January) */
    monthly: number[];
    busiestMonthCount: number;
    topGenres: RecapShare[];
    topStudio: RecapShare | null;
    /** The first anime added during the year, and when */
    firstAnime: RecapAnime | null;
    firstAddedAt: string | null;
    /** Up to 12 poster URLs of anime watched this year (rated best first); added ones only when none was watched */
    posters: string[];
    /** Up to 3 posters of the top studio's anime */
    studioPosters: string[];
    /** The highest rated (1-5) anime rated during the year */
    topRated: (RecapAnime & { rating: number }) | null;
    favorites: number;
    arena: { played: number; champion: RecapAnime | null; championWins: number } | null;
    /** Watched entries of the year still without genre/studio data */
    missingMetadata: number;
}

type Row = {
    anime_id: string;
    anime_title?: string | null;
    anime_image?: string | null;
    status?: string | null;
    is_favorite?: boolean | null;
    current_episode?: number | null;
    total_episodes?: number | null;
    genres?: string[] | null;
    studios?: string[] | null;
    format?: string | null;
    finished_at?: string | null;
    created_at?: string | null;
    updated_at?: string | null;
};

type Review = { anime_id: string | number; rating: number | null; created_at?: string | null; updated_at?: string | null };
type ArenaRow = { winner_id: number | null; winner_name: string | null; winner_image: string | null; created_at: string };

const IN_PROGRESS = new Set(['watching', 'paused', 'dropped']);

/**
 * Year of a timestamp in local time. Date-only values (finished_at is a `date` column) are read
 * as written: `new Date('2026-01-01')` is UTC midnight, which is still 2025 west of UTC.
 */
const yearOf = (value?: string | null) => {
    if (!value) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return Number(value.slice(0, 4));
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.getFullYear();
};

const toAnime = (row: Row): RecapAnime => ({
    animeId: String(row.anime_id),
    title: row.anime_title || '',
    image: row.anime_image || null,
});

const topOf = (lists: string[][], n: number): RecapShare[] => {
    const counts = new Map<string, number>();
    for (const list of lists) {
        for (const name of new Set(list)) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, n)
        .map(([name, count]) => ({ name, count }));
};

export const computeRecap = (year: number, rows: Row[], reviews: Review[], arena: ArenaRow[] | null): YearRecap => {
    const inYear = (value?: string | null) => yearOf(value) === year;
    const addedAt = (r: Row) => r.created_at ?? r.updated_at;

    const completedInYear = (r: Row) =>
        r.status === 'completed' && (r.finished_at ? inYear(r.finished_at) : inYear(addedAt(r)) || inYear(r.updated_at));
    const progressedInYear = (r: Row) =>
        !!r.status && IN_PROGRESS.has(r.status) && (inYear(addedAt(r)) || inYear(r.updated_at));
    // An old completed anime imported this year was not "added" this year in any meaningful way
    const addedInYear = (r: Row) =>
        inYear(addedAt(r)) && !(r.status === 'completed' && r.finished_at && !inYear(r.finished_at));

    const watched = rows.filter(r => completedInYear(r) || progressedInYear(r));
    const added = rows.filter(addedInYear);

    let episodes = 0;
    let minutes = 0;
    for (const r of watched) {
        const current = r.current_episode ?? 0;
        const eps = r.status === 'completed' ? Math.max(current, r.total_episodes ?? 0) : current;
        episodes += eps;
        minutes += eps * (r.format === 'Movie' ? 100 : 24);
    }

    const months = new Array(12).fill(0);
    for (const r of added) {
        const date = new Date(addedAt(r)!);
        if (!Number.isNaN(date.getTime())) months[date.getMonth()] += 1;
    }
    const busiestCount = Math.max(...months);
    const busiestMonth = busiestCount > 0 ? months.indexOf(busiestCount) : null;

    const ratingOf = new Map<string, number>();
    for (const rv of reviews) {
        if (rv.rating != null && inYear(rv.updated_at ?? rv.created_at)) ratingOf.set(String(rv.anime_id), rv.rating);
    }
    const rank = (r: Row) =>
        (ratingOf.get(String(r.anime_id)) ?? 0) * 10 + (r.status === 'completed' ? 2 : 0) + (r.is_favorite ? 1 : 0);
    // Planned anime only fill in when nothing watched has a poster: the grid reads as "what I watched"
    const posterRows = watched.some(r => r.anime_image) ? watched : added;
    const posters = [...new Set(
        posterRows
            .filter(r => r.anime_image)
            .sort((a, b) => rank(b) - rank(a))
            .map(r => r.anime_image!),
    )].slice(0, 12);

    const withMeta = watched.filter(r => r.genres != null);
    const studios = topOf(withMeta.map(r => r.studios ?? []), 1);
    const studioPosters = studios[0]
        ? withMeta.filter(r => r.studios?.includes(studios[0].name) && r.anime_image).sort((a, b) => rank(b) - rank(a)).slice(0, 3).map(r => r.anime_image!)
        : [];

    const firstRow = [...added]
        .filter(r => r.anime_title)
        .sort((a, b) => (addedAt(a) ?? '').localeCompare(addedAt(b) ?? ''))[0];

    // Highest rating given this year; among equals the most recent one
    const byId = new Map(rows.map(r => [String(r.anime_id), r]));
    const rated = reviews
        .filter(rv => rv.rating != null && inYear(rv.updated_at ?? rv.created_at) && byId.get(String(rv.anime_id))?.anime_title)
        .sort((a, b) => (b.rating! - a.rating!) || (b.updated_at ?? b.created_at ?? '').localeCompare(a.updated_at ?? a.created_at ?? ''))[0];

    let arenaRecap: YearRecap['arena'] = null;
    const arenaYear = (arena ?? []).filter(a => inYear(a.created_at));
    if (arenaYear.length) {
        const wins = new Map<string, { count: number; row: ArenaRow }>();
        for (const a of arenaYear) {
            if (!a.winner_name) continue;
            const key = String(a.winner_id ?? a.winner_name);
            const entry = wins.get(key);
            wins.set(key, { count: (entry?.count ?? 0) + 1, row: entry?.row ?? a });
        }
        const best = [...wins.values()].sort((a, b) => b.count - a.count)[0];
        arenaRecap = {
            played: arenaYear.length,
            champion: best ? { animeId: String(best.row.winner_id ?? ''), title: best.row.winner_name!, image: best.row.winner_image } : null,
            championWins: best?.count ?? 0,
        };
    }

    return {
        year,
        added: added.length,
        completed: rows.filter(completedInYear).length,
        watched: watched.length,
        episodes,
        hours: Math.round(minutes / 60),
        busiestMonth,
        busiestMonthCount: busiestCount,
        monthly: months,
        topGenres: topOf(withMeta.map(r => r.genres ?? []), 3),
        topStudio: studios[0] ?? null,
        firstAnime: firstRow ? toAnime(firstRow) : null,
        firstAddedAt: firstRow ? addedAt(firstRow) ?? null : null,
        posters,
        studioPosters,
        topRated: rated ? { ...toAnime(byId.get(String(rated.anime_id))!), rating: rated.rating! } : null,
        favorites: added.filter(r => r.is_favorite).length,
        arena: arenaRecap,
        missingMetadata: watched.length - withMeta.length,
    };
};

/** Number in the app language's format (the device region may differ, e.g. 1.415 in an English UI). */
export const formatCount = (value: number, language: string) => {
    try {
        return value.toLocaleString(language);
    } catch {
        return String(value);
    }
};

/** True when there is enough in the recap to show it. */
export const hasEnoughForRecap = (recap: YearRecap) => Math.max(recap.added, recap.watched) >= RECAP_MIN_ANIME;

const LIST_COLUMNS = 'anime_id, anime_title, anime_image, status, is_favorite, current_episode, total_episodes, genres, studios, format, finished_at, created_at, updated_at';

/** Loads the signed-in user's data (or the guest list when userId is null) and computes the recap. */
export const loadYearRecap = async (year: number, userId: string | null): Promise<YearRecap> => {
    if (!userId) {
        return computeRecap(year, (await getGuestList()) as Row[], [], null);
    }

    const [list, reviews, arena] = await Promise.all([
        supabase.from('user_anime_list').select(LIST_COLUMNS).eq('user_id', userId),
        supabase.from('reviews').select('anime_id, rating, created_at, updated_at').eq('user_id', userId),
        supabase
            .from('arena_results')
            .select('winner_id, winner_name, winner_image, created_at')
            .eq('user_id', userId)
            // A day of slack each side: the bounds are UTC, computeRecap then keeps the local year
            .gte('created_at', `${year - 1}-12-31`)
            .lt('created_at', `${year + 1}-01-02`),
    ]);

    let rows = list.data as Row[] | null;
    if (list.error) {
        // Offline: the list screens' saved copy still gives most of the recap
        if (!isNetworkError(list.error)) throw list.error;
        rows = (await getCachedListRows(userId)) as Row[];
    }
    return computeRecap(year, rows ?? [], (reviews.data ?? []) as Review[], (arena.data ?? []) as ArenaRow[]);
};
