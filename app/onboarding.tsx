import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, useWindowDimensions } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';
import { Anime, jikanApi } from '../lib/jikan';
import { metadataFromAnime } from '../lib/animeMetadata';
import { markOnboardingPicks, saveGuestEntry } from '../lib/guestList';
import { markOnboardingDone } from '../lib/onboarding';
import { analytics } from '../lib/analytics';

// First run: a new guest picks anime they've watched (saved as completed) and, from the airing row,
// anime they're watching now (saved as watching, so episode reminders have something to fire on).
// Picks go straight into their on-device list, so the app starts with something of theirs. Shown once.
const MIN_PICKS = 3;
const AIRING_TILE_WIDTH = 104;

type PickStatus = 'watching' | 'completed';

export default function OnboardingScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { t } = useLanguage();
  const { width } = useWindowDimensions();
  const numColumns = width >= 768 ? 5 : 3;

  const [animes, setAnimes] = useState<Anime[]>([]);
  const [airing, setAiring] = useState<Anime[]>([]);
  const [loading, setLoading] = useState(true);
  const [picked, setPicked] = useState<Map<number, { anime: Anime; status: PickStatus }>>(new Map());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    analytics.track('onboarding_viewed');
    Promise.allSettled([jikanApi.getPopularAnime(1), jikanApi.getTopAiringAnime(1)])
      .then(([popular, airingNow]) => {
        if (popular.status === 'fulfilled') setAnimes(popular.value.data);
        if (airingNow.status === 'fulfilled') setAiring(airingNow.value.data.slice(0, 15));
      })
      .finally(() => setLoading(false));
  }, []);

  const close = async () => {
    await markOnboardingDone();
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)');
  };

  const toggle = (anime: Anime, status: PickStatus) => {
    setPicked(prev => {
      const next = new Map(prev);
      if (next.has(anime.mal_id)) next.delete(anime.mal_id);
      else next.set(anime.mal_id, { anime, status });
      return next;
    });
  };

  const skip = () => {
    analytics.track('onboarding_skipped', { picked: picked.size });
    close();
  };

  const finish = async () => {
    if (picked.size < MIN_PICKS || saving) return;
    setSaving(true);
    try {
      const picks = [...picked.values()];
      await markOnboardingPicks(picks.map(p => p.anime.mal_id.toString()));
      for (const { anime, status } of picks) {
        await saveGuestEntry({
          anime_id: anime.mal_id.toString(),
          anime_title: anime.title_english || anime.title,
          anime_image: anime.images.jpg.large_image_url,
          status,
          is_favorite: true, // the Favorites tab is the guest's list view
          total_episodes: anime.episodes || 0,
          current_episode: status === 'completed' ? anime.episodes || 0 : 0,
          score: anime.score,
          ...metadataFromAnime(anime),
        });
        analytics.track('anime_list_status_changed', { anime_id: anime.mal_id.toString(), from: null, to: status, source: 'onboarding' });
      }
      analytics.track('onboarding_completed', {
        picked: picks.length,
        picked_airing: picks.filter(p => p.status === 'watching').length,
      });
    } finally {
      setSaving(false);
      close();
    }
  };

  const remaining = Math.max(0, MIN_PICKS - picked.size);
  const tileWidth = (width - 32 - (numColumns - 1) * 10) / numColumns;

  const renderTile = (item: Anime, tile: number, status: PickStatus) => {
    const selected = picked.has(item.mal_id);
    return (
      <TouchableOpacity
        style={{ width: tile }}
        onPress={() => toggle(item, status)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: selected }}
        accessibilityLabel={item.title_english || item.title}
      >
        <View style={[styles.poster, { borderColor: selected ? colors.primary : 'transparent', backgroundColor: colors.card }]}>
          <Image source={{ uri: item.images.jpg.large_image_url }} style={StyleSheet.absoluteFill} contentFit="cover" />
          {selected && (
            <View style={styles.selectedOverlay}>
              <View style={[styles.check, { backgroundColor: colors.primary }]}>
                <Ionicons name="checkmark" size={18} color="#000" />
              </View>
            </View>
          )}
        </View>
        <Text numberOfLines={2} style={[styles.animeTitle, { color: colors.text }]}>
          {item.title_english || item.title}
        </Text>
      </TouchableOpacity>
    );
  };

  const header = airing.length > 0 ? (
    <View style={{ gap: 10, marginBottom: 6 }}>
      <Text style={[styles.sectionTitle, { color: colors.text }]}>{t('onboarding.airingTitle')}</Text>
      <FlatList
        data={airing}
        horizontal
        keyExtractor={item => `airing-${item.mal_id}`}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 10 }}
        renderItem={({ item }) => renderTile(item, AIRING_TILE_WIDTH, 'watching')}
      />
      <Text style={[styles.sectionTitle, { color: colors.text, marginTop: 8 }]}>{t('onboarding.popularTitle')}</Text>
    </View>
  ) : null;

  return (
    <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top + 8 }]}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={skip} hitSlop={12}>
          <Text style={[styles.skipText, { color: colors.subtext }]}>{t('onboarding.skip')}</Text>
        </TouchableOpacity>
      </View>

      <Text style={[styles.title, { color: colors.text }]}>{t('onboarding.title')}</Text>
      <Text style={[styles.subtitle, { color: colors.subtext }]}>{t('onboarding.subtitle', { count: MIN_PICKS })}</Text>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : animes.length === 0 && airing.length === 0 ? (
        <View style={styles.center}>
          <Text style={[styles.subtitle, { color: colors.subtext }]}>{t('onboarding.loadError')}</Text>
        </View>
      ) : (
        <FlatList
          data={animes}
          key={`grid-${numColumns}`}
          numColumns={numColumns}
          keyExtractor={item => item.mal_id.toString()}
          columnWrapperStyle={{ gap: 10 }}
          contentContainerStyle={{ paddingHorizontal: 16, gap: 10, paddingBottom: 120 }}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={header}
          renderItem={({ item }) => renderTile(item, tileWidth, 'completed')}
        />
      )}

      <View style={[styles.footer, { paddingBottom: insets.bottom + 16, backgroundColor: colors.background, borderTopColor: colors.border }]}>
        <TouchableOpacity
          style={[styles.continueButton, { backgroundColor: remaining === 0 ? colors.primary : colors.card }]}
          onPress={finish}
          disabled={remaining > 0 || saving}
        >
          {saving ? (
            <ActivityIndicator color="#000" />
          ) : (
            <Text style={[styles.continueText, { color: remaining === 0 ? '#000' : colors.subtext }]}>
              {remaining === 0
                ? t('onboarding.continue', { count: picked.size })
                : t('onboarding.pickMore', { count: remaining })}
            </Text>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingHorizontal: 20,
    minHeight: 24,
  },
  skipText: {
    fontSize: 15,
    fontFamily: 'Poppins_500Medium',
  },
  title: {
    fontSize: 24,
    fontFamily: 'Poppins_700Bold',
    paddingHorizontal: 20,
    marginTop: 8,
  },
  subtitle: {
    fontSize: 14,
    fontFamily: 'Poppins_500Medium',
    paddingHorizontal: 20,
    marginTop: 4,
    marginBottom: 16,
    textAlign: 'left',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  poster: {
    width: '100%',
    aspectRatio: 2 / 3,
    borderRadius: 12,
    borderWidth: 3,
    overflow: 'hidden',
  },
  selectedOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.35)',
    alignItems: 'flex-end',
    padding: 6,
  },
  check: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionTitle: {
    fontSize: 15,
    fontFamily: 'Poppins_600SemiBold',
  },
  animeTitle: {
    fontSize: 12,
    fontFamily: 'Poppins_500Medium',
    marginTop: 6,
  },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 20,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  continueButton: {
    height: 54,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  continueText: {
    fontSize: 16,
    fontFamily: 'Poppins_600SemiBold',
  },
});
