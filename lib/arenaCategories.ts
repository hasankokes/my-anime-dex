// Arena categories come from Supabase (public.arena_categories) so they can be added, hidden,
// reordered or relabeled without an app release. The last good list is cached on disk; the
// bundled ARENA_CATEGORIES in components/Arena/arenaTheme.ts is the first-run / offline fallback.
import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from './supabase';
import i18n from './i18n';
import { ARENA_CATEGORIES, ARENA_GOLD, ARENA_GOLD_DEEP, ArenaCategory } from '../components/Arena/arenaTheme';

const CACHE_KEY = 'arena_categories_v1';
// Re-fetch at most this often (the setup screen asks on every focus)
const REFRESH_INTERVAL_MS = 60 * 1000;
const HEX = /^#[0-9A-Fa-f]{6}$/;

interface CategoryRow {
  id: string;
  icon: string | null;
  color: string | null;
  gradient_from: string | null;
  gradient_to: string | null;
  labels: Record<string, string> | null;
  sort_order: number | null;
  is_active: boolean | null;
}

// All known categories, inactive ones included (history rows still need their label and color)
let allCategories: ArenaCategory[] = ARENA_CATEGORIES;
let hydrated: Promise<void> | null = null;
let lastFetch = 0;
const listeners = new Set<(cats: ArenaCategory[]) => void>();

const setCategories = (next: ArenaCategory[]) => {
  allCategories = next;
  listeners.forEach(l => l(next));
};

const parseRows = (rows: CategoryRow[]): ArenaCategory[] =>
  rows
    .filter(r => r && typeof r.id === 'string' && r.id)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    .map(r => {
      const color = r.color && HEX.test(r.color) ? r.color : ARENA_GOLD;
      const from = r.gradient_from && HEX.test(r.gradient_from) ? r.gradient_from : color;
      const to = r.gradient_to && HEX.test(r.gradient_to) ? r.gradient_to : ARENA_GOLD_DEEP;
      const icon = r.icon && r.icon in Ionicons.glyphMap ? r.icon : 'trophy';
      const labels = r.labels && typeof r.labels === 'object' ? r.labels : {};
      return { id: r.id, icon, color, gradient: [from, to] as const, labels, isActive: r.is_active !== false };
    });

const hydrate = () => {
  if (!hydrated) {
    hydrated = AsyncStorage.getItem(CACHE_KEY)
      .then(raw => {
        if (!raw) return;
        const cached = parseRows(JSON.parse(raw));
        if (cached.length) setCategories(cached);
      })
      .catch(() => { });
  }
  return hydrated;
};

export async function refreshArenaCategories(force = false): Promise<void> {
  await hydrate();
  if (!force && Date.now() - lastFetch < REFRESH_INTERVAL_MS) return;
  lastFetch = Date.now();
  try {
    const { data, error } = await supabase
      .from('arena_categories')
      .select('id, icon, color, gradient_from, gradient_to, labels, sort_order, is_active')
      .order('sort_order', { ascending: true });
    if (error) throw error;
    const parsed = parseRows((data ?? []) as CategoryRow[]);
    // An empty table would leave the arena with nothing to pick; keep the previous list instead
    if (!parsed.length) return;
    setCategories(parsed);
    AsyncStorage.setItem(CACHE_KEY, JSON.stringify(data)).catch(() => { });
  } catch (e) {
    lastFetch = 0; // retry on the next focus
    console.warn('Arena categories fetch failed:', e);
  }
}

/** Categories offered in the picker (active only), refreshed from Supabase when the hook mounts. */
export function useArenaCategories(): ArenaCategory[] {
  const [cats, setCats] = useState(allCategories);
  useEffect(() => {
    listeners.add(setCats);
    setCats(allCategories);
    refreshArenaCategories();
    return () => { listeners.delete(setCats); };
  }, []);
  return cats.filter(c => c.isActive !== false);
}

/** Looks up any category, including hidden ones; unknown ids get a neutral gold placeholder. */
export const getArenaCategory = (id?: string | null): ArenaCategory => {
  const found = allCategories.find(c => c.id === id) ?? ARENA_CATEGORIES.find(c => c.id === id);
  if (found) return found;
  if (!id) return allCategories.find(c => c.isActive !== false) ?? ARENA_CATEGORIES[0];
  return {
    id,
    icon: 'trophy',
    color: ARENA_GOLD,
    gradient: [ARENA_GOLD, ARENA_GOLD_DEEP],
    labels: { en: id.replace(/_/g, ' ').toUpperCase() },
  };
};

/** Title in the current app language, falling back to English, then the bundled i18n key. */
export const getArenaCategoryLabel = (cat: ArenaCategory): string =>
  cat.labels?.[i18n.locale] || cat.labels?.en || (cat.labelKey ? i18n.t(cat.labelKey) : cat.id);
