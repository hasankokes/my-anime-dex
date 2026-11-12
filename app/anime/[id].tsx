import React, { useEffect, useState, useCallback } from 'react';
import { PosterImage } from '../../components/PosterImage';
import { ScrollView, TouchableOpacity, ActivityIndicator, Dimensions, Modal, Alert, Platform, TextInput, FlatList, KeyboardAvoidingView, View, Text, StyleSheet, Share } from 'react-native';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Anime, jikanApi } from '../../lib/jikan';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import { supabase } from '../../lib/supabase';
import { metadataFromAnime } from '../../lib/animeMetadata';
import { useFeature } from '../../hooks/usePremium';
import { PremiumGate } from '../../components/Premium/PremiumGate';
import { TagNoteEditor } from '../../components/ListTools/TagNoteEditor';
import { useTheme } from '../../context/ThemeContext';
import { ReviewSection } from '../../components/ReviewSection';
import { maybeRequestReview } from '../../lib/reviewPrompt';

import { useInterstitialAd } from '@/hooks/useInterstitialAd';
import { useLanguage } from '../../context/LanguageContext';
import { useAuth } from '../../context/AuthProvider';
import { useRequireAuth } from '../../hooks/useRequireAuth';
import { useReminderPrompt } from '../../hooks/useReminderPrompt';
import { useWalkthroughTargets, useWalkthroughAutoStart } from '../../context/WalkthroughContext';
import { getGuestEntry, isGuestEntryId, removeGuestEntry, saveGuestEntry, shouldPromptGuestSignup, waitForGuestMigration } from '../../lib/guestList';
import { translateText } from '../../lib/translation';
import { deleteListRow, getCachedListEntry, saveListRow } from '../../lib/listSync';
import { isNetworkError, isOnlineNow } from '../../lib/connectivity';
import { getSessionOfflineAware, isUsingStoredSession } from '../../lib/session';
import { useNetwork, useOnReconnect } from '../../context/NetworkContext';
import { analytics } from '../../lib/analytics';
import { WebView } from 'react-native-webview';
import YoutubePlayer from "react-native-youtube-iframe";

import { ThemedSwitch } from '../../components/ThemedSwitch';
const { width, height } = Dimensions.get('window');

// Status options for the modal
const STATUS_OPTIONS = [
  { label: 'Watching', value: 'watching', icon: 'play-circle-outline' },
  { label: 'Completed', value: 'completed', icon: 'checkmark-circle-outline' },
  { label: 'Plan to Watch', value: 'plan_to_watch', icon: 'calendar-outline' },
  { label: 'On Hold', value: 'paused', icon: 'pause-circle-outline' },
  { label: 'Dropped', value: 'dropped', icon: 'close-circle-outline' },
  { label: 'Remove from List', value: 'remove', icon: 'trash-outline', color: '#EF4444' },
];

// Helper to extract video ID
const getVideoId = (url: string) => {
  if (!url) return null;
  const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*).*/;
  const match = url.match(regExp);
  return (match && match[2].length === 11) ? match[2] : null;
};




  const logPulseActivity = async (actionStatus: string, currentStatus: string | undefined, session: any, animeData: any) => {
    if (actionStatus !== 'watching' && actionStatus !== 'completed') return;
    if (actionStatus === currentStatus) return; // Prevent duplicate logs for same status

    try {
      // Fire and forget, don't await to block UI
      supabase.from('profiles').select('username').eq('id', session.user.id).single().then(({ data: profile }) => {
        const username = profile?.username || session.user.user_metadata?.username || 'Anime Fan';
        supabase.from('watch_activity').insert({
          user_id: session.user.id,
          username: username,
          anime_id: animeData.mal_id,
          anime_title: animeData.title_english || animeData.title,
          anime_image: animeData.images.jpg.large_image_url,
          action_type: actionStatus,
        }).then(({error}) => {
          if(error) console.error("Pulse Insert Error:", error);
        });
      });
    } catch (e) {
      // ignore
    }
  };

const AnimeDetailsScreen = () => {
  const { id, title: paramTitle, image: paramImage } = useLocalSearchParams<{ id: string; title?: string; image?: string }>();
  const { isOnline } = useNetwork();
  // Why the anime couldn't load: no connection (and no saved copy) vs. anything else
  const [loadFailedOffline, setLoadFailedOffline] = useState(false);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();

  const [anime, setAnime] = useState<Anime | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [userEntry, setUserEntry] = useState<any>(null); // Status from DB
  const listTools = useFeature('premium_list_tools');
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [episodeInput, setEpisodeInput] = useState('0'); // Local state for modal input
  const [showListModal, setShowListModal] = useState(false);
  const { showAdIfNeeded } = useInterstitialAd();
  const { language, t } = useLanguage();
  const [translatedSynopsis, setTranslatedSynopsis] = useState<string>('');
  const [isTranslating, setIsTranslating] = useState(false);
  const [showTrailerModal, setShowTrailerModal] = useState(false);
  const { session: authSession } = useAuth();
  const requireAuth = useRequireAuth();
  const askForReminders = useReminderPrompt();

  // One-time tip on the first anime page a user opens: point at "Add to list"
  const addButtonRef = React.useRef<View>(null);
  const scrollViewRef = React.useRef<ScrollView>(null);
  const scrollYRef = React.useRef(0);
  useWalkthroughTargets('detail', { addToList: addButtonRef }, (dy) => {
    const y = Math.max(0, scrollYRef.current + dy);
    if (Math.abs(y - scrollYRef.current) < 1) return false;
    // Not animated: the tour measures the button right after scrolling, so it must already be in place
    scrollViewRef.current?.scrollTo({ y, animated: false });
    scrollYRef.current = y;
    return true;
  });
  useWalkthroughAutoStart('detail', !loading && !!anime && !userEntry?.status, 900);

  useEffect(() => {
    const translateSynopsis = async () => {
      if (!anime?.synopsis) return;

      if (language === 'en') {
        setTranslatedSynopsis(anime.synopsis);
        return;
      }

      try {
        setIsTranslating(true);
        const translated = await translateText(anime.synopsis, language, anime.mal_id.toString());
        setTranslatedSynopsis(translated);
      } catch (error) {
        setTranslatedSynopsis(anime.synopsis);
      } finally {
        setIsTranslating(false);
      }
    };

    if (anime) {
      translateSynopsis();
    }
  }, [anime, language]);

  const fetchData = useCallback(async () => {
    if (!id) return;
    try {
      setLoading(true);
      setFetchError(null);
      setLoadFailedOffline(false);
      // 1. Fetch Anime Details from Jikan / AniList
      const { data: animeData } = await jikanApi.getAnimeDetails(id as string);
      setAnime(animeData);
      analytics.track('anime_viewed', {
        anime_id: String(id),
        anime_title: animeData.title_english || animeData.title,
        genres: animeData.genres?.map((g: { name: string }) => g.name).slice(0, 5),
        anime_score: animeData.score,
        airing: animeData.airing,
        from_screen: analytics.previousScreen(),
      });

      // 2. Fetch User Entry from Supabase (guests: from the on-device list)
      const session = await getSessionOfflineAware();
      if (!session) {
        const guestEntry = await getGuestEntry(String(id));
        setUserEntry(guestEntry);
        setEpisodeInput(guestEntry?.current_episode?.toString() || '0');
      } else if (!isOnlineNow() || isUsingStoredSession()) {
        // Offline: the saved copy of the list, including changes waiting to sync
        const cachedEntry = await getCachedListEntry(session.user.id, String(id));
        setUserEntry(cachedEntry);
        setEpisodeInput(cachedEntry?.current_episode?.toString() || '0');
      } else {
        await waitForGuestMigration();
        const { data: entry, error } = await supabase
          .from('user_anime_list')
          .select('*')
          .eq('user_id', session.user.id)
          .eq('anime_id', id)
          .maybeSingle();

        if (error && isNetworkError(error)) {
          const cachedEntry = await getCachedListEntry(session.user.id, String(id));
          setUserEntry(cachedEntry);
          setEpisodeInput(cachedEntry?.current_episode?.toString() || '0');
        }

        if (entry) {
          setUserEntry(entry);
          setEpisodeInput(entry.current_episode?.toString() || '0');

          // --- Self-Healing Logic: Check for stale data and update silently ---
          const needsUpdate =
            (animeData.episodes && entry.total_episodes !== animeData.episodes) ||
            (animeData.score && entry.score !== animeData.score) ||
            (animeData.images?.jpg?.large_image_url && entry.anime_image !== animeData.images.jpg.large_image_url) ||
            entry.genres == null;

          if (needsUpdate) {
            supabase
              .from('user_anime_list')
              .update({
                total_episodes: animeData.episodes || entry.total_episodes,
                score: animeData.score || entry.score,
                anime_image: animeData.images?.jpg?.large_image_url || entry.anime_image,
                anime_title: animeData.title_english || animeData.title || entry.anime_title,
                ...metadataFromAnime(animeData),
                updated_at: new Date().toISOString(),
              })
              .eq('id', entry.id)
              .then(({ error: updateError }) => {
                if (updateError) {
                  console.error('[AnimeDetails] Failed to heal metadata:', updateError);
                }
              });
          }
        }
      }
    } catch (error: any) {
      const offline = !isOnlineNow() || isNetworkError(error);
      // Offline is expected, not a bug: keep it out of the dev error overlay
      (offline ? console.warn : console.error)('Error fetching data:', error);
      if (!offline) analytics.track('anime_load_failed', { anime_id: String(id), error: error?.message });
      setLoadFailedOffline(offline);
      setFetchError(error?.message || 'Failed to load anime details.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Opened offline without a saved copy: load as soon as the connection is back
  useOnReconnect(() => {
    if (!anime) fetchData();
  });

  // Re-reads this anime's list entry from the DB (used after a guest signs in, so a
  // resumed action works on the user's real saved state instead of the guest's empty one)
  const reloadUserEntry = useCallback(async () => {
    const session = await getSessionOfflineAware();
    if (!id) return null;
    if (!session) {
      const guestEntry = await getGuestEntry(String(id));
      setUserEntry(guestEntry);
      setEpisodeInput(guestEntry?.current_episode?.toString() || '0');
      return guestEntry;
    }
    await waitForGuestMigration();
    const { data: fetched, error } = isOnlineNow() && !isUsingStoredSession()
      ? await supabase
        .from('user_anime_list')
        .select('*')
        .eq('user_id', session.user.id)
        .eq('anime_id', id)
        .maybeSingle()
      : { data: null, error: { message: 'Network request failed' } };
    const entry = error && isNetworkError(error)
      ? await getCachedListEntry(session.user.id, String(id))
      : fetched;
    setUserEntry(entry ?? null);
    setEpisodeInput(entry?.current_episode?.toString() || '0');
    return entry ?? null;
  }, [id]);

  // Sign-in / sign-out while this screen is open: refresh the user's entry
  const lastUserIdRef = React.useRef(authSession?.user?.id);
  useEffect(() => {
    if (lastUserIdRef.current === authSession?.user?.id) return;
    lastUserIdRef.current = authSession?.user?.id;
    reloadUserEntry();
  }, [authSession?.user?.id, reloadUserEntry]);

  // Signed in: upsert into user_anime_list. Guest: keep it on this device until they sign in (lib/guestList).
  // Offline the change is saved on the device and sent when the connection is back (lib/listSync).
  const saveEntry = async (session: any, row: Record<string, any> & { anime_id: string }) => {
    if (!session) return saveGuestEntry(row);
    return saveListRow(session.user.id, row);
  };

  // A guest who has saved a few anime is asked once to create an account, so the list isn't lost.
  // Returns true when the prompt was shown (callers then skip the store review dialog).
  const maybePromptGuestSignup = async () => {
    if (!(await shouldPromptGuestSignup())) return false;
    analytics.track('guest_signup_prompt_shown');
    Alert.alert(t('guest.list_prompt_title'), t('guest.list_prompt_message'), [
      { text: t('guest.list_prompt_later'), style: 'cancel' },
      {
        text: t('guest.list_prompt_signup'),
        onPress: () => {
          analytics.track('guest_signup_prompt_accepted');
          requireAuth('guest_list');
        },
      },
    ]);
    return true;
  };

  // The link opens this screen when the app is installed, otherwise a preview page on the website.
  const shareAnime = async () => {
    if (!anime) return;
    const url = `https://myanimedex.com/a/${anime.mal_id}`;
    try {
      const result = await Share.share({ message: `${t('share.anime', { title: anime.title_english || anime.title })}\n${url}` });
      if (result.action === Share.sharedAction) {
        analytics.track('anime_shared', { anime_id: anime.mal_id.toString() });
      }
    } catch { }
  };

  // base: entry to build on (defaults to current state); forceValue: set instead of toggle
  const toggleFavorite = async (base: any = userEntry, forceValue?: boolean) => {
    if (!anime) return;
    try {
      const session = await getSessionOfflineAware();

      const newIsFavorite = forceValue ?? !base?.is_favorite;
      if (!!base?.is_favorite === newIsFavorite) return; // already in the requested state
      const optimisticEntry = { ...base, is_favorite: newIsFavorite };
      setUserEntry(optimisticEntry); // Optimistic update

      const payload = {
        anime_id: anime.mal_id.toString(),
        anime_title: anime.title_english || anime.title,
        anime_image: anime.images.jpg.large_image_url,
        is_favorite: newIsFavorite,
        total_episodes: anime.episodes || base?.total_episodes || 0,
        score: anime.score,
        ...metadataFromAnime(anime),
        updated_at: new Date().toISOString(),
      };

      await saveEntry(session, { ...base, ...payload });
      analytics.track(newIsFavorite ? 'anime_favorited' : 'anime_unfavorited', { anime_id: anime.mal_id.toString(), source: 'detail', from_screen: analytics.previousScreen() });
      if (newIsFavorite && !(await askForReminders(anime)) && !session) maybePromptGuestSignup();

    } catch (error) {
      console.error('Error toggling favorite:', error);
      setUserEntry(base); // Revert on error
      Alert.alert(t('common.error'), t('offline.updateFailed'));
    }
  };

  const handleEpisodeUpdate = async () => {
    if (!anime) return;
    const newEp = parseInt(episodeInput, 10);
    const totalepisodes = anime.episodes || 0;

    if (isNaN(newEp)) {
      setEpisodeInput(userEntry?.current_episode?.toString() || '0');
      return;
    }

    // Validate
    let validatedEp = newEp;
    if (validatedEp < 0) validatedEp = 0;
    if (totalepisodes > 0 && validatedEp > totalepisodes) validatedEp = totalepisodes;

    // Auto Status Logic
    let newStatus = userEntry?.status || 'watching';
    if (totalepisodes > 0 && validatedEp === totalepisodes) {
      newStatus = 'completed';
    } else if (validatedEp > 0 && validatedEp < totalepisodes && newStatus !== 'watching') {
      newStatus = 'watching';
    }

    setEpisodeInput(validatedEp.toString());

    // Only update if changed
    if (validatedEp === userEntry?.current_episode && newStatus === userEntry?.status && userEntry?.is_favorite) return;

    try {
      const session = await getSessionOfflineAware();

      const payload = {
        anime_id: anime.mal_id.toString(),
        anime_title: anime.title_english || anime.title,
        anime_image: anime.images.jpg.large_image_url,
        status: newStatus,
        is_favorite: true, // Auto-favorite on manual update
        total_episodes: anime.episodes || 0,
        current_episode: validatedEp,
        score: anime.score,
        ...metadataFromAnime(anime),
        updated_at: new Date().toISOString(),
      };

      const newEntry = await saveEntry(session, { ...userEntry, ...payload });
      setUserEntry(newEntry);
      if (session) logPulseActivity(newStatus, userEntry?.status, session, anime);
      analytics.track('anime_episode_progress', {
        anime_id: anime.mal_id.toString(),
        episode: validatedEp,
        total_episodes: totalepisodes,
        status: newStatus,
      });
      const prompted = !session && (await maybePromptGuestSignup());
      if (!prompted && newStatus === 'completed' && userEntry?.status !== 'completed') maybeRequestReview('completed');

    } catch (error) {
      console.error('Error updating episode:', error);
      setEpisodeInput(userEntry?.current_episode?.toString() || '0');
      Alert.alert(t('common.error'), t('offline.updateFailed'));
    }
  };

  const updateStatus = async (status: string) => {
    if (!anime) return;
    setShowStatusModal(false);

    try {
      setActionLoading(true);
      const session = await getSessionOfflineAware();

      const payload = {
        anime_id: anime.mal_id.toString(),
        anime_title: anime.title_english || anime.title,
        anime_image: anime.images.jpg.large_image_url,
        status: status === 'remove' ? null : status,
        is_favorite: userEntry?.is_favorite || (!userEntry?.status && status !== 'remove'),
        total_episodes: anime.episodes || 0,
        score: anime.score,
        ...metadataFromAnime(anime),
        updated_at: new Date().toISOString(),
      };

      if (status === 'remove' && !userEntry?.is_favorite) {
        if (session) {
          await deleteListRow(session.user.id, anime.mal_id.toString());
        } else {
          await removeGuestEntry(anime.mal_id.toString());
        }
        setUserEntry(null);
        setEpisodeInput('0');
        analytics.track('anime_list_status_changed', { anime_id: anime.mal_id.toString(), from: userEntry?.status ?? null, to: 'remove', source: 'detail', from_screen: analytics.previousScreen() });
      } else {
        const newEntry = await saveEntry(session, {
          ...userEntry,
          ...payload,
          // If manual status update, keep existing episode count unless 'completed' -> max
          current_episode: status === 'completed' ? (anime.episodes || 0) : (userEntry?.current_episode || 0),
        });

        setUserEntry(newEntry);
        setEpisodeInput(newEntry.current_episode?.toString() || '0');
        if (session) logPulseActivity(status, userEntry?.status, session, anime);
        analytics.track('anime_list_status_changed', { anime_id: anime.mal_id.toString(), from: userEntry?.status ?? null, to: status, source: 'detail', from_screen: analytics.previousScreen() });

        // Dropping is not a positive moment
        const isPositive = status !== 'remove' && status !== 'dropped' && status !== userEntry?.status;
        if (isPositive && (await askForReminders(anime))) {
          // The one-time reminder question replaces the ad and the other prompts for this action
        } else if (!session) {
          // Guests see no ads; the sign-up prompt takes the place of the review dialog when it shows
          if (!(await maybePromptGuestSignup()) && isPositive) maybeRequestReview(status === 'completed' ? 'completed' : 'list_add');
        } else if (status !== 'remove') {
          // Never stack the review dialog on top of an interstitial
          showAdIfNeeded().then(adShown => {
            if (!adShown && isPositive) maybeRequestReview(status === 'completed' ? 'completed' : 'list_add');
          });
        }
      }
    } catch (error) {
      console.error('Error updating status:', error);
      Alert.alert(t('common.error'), t('offline.updateFailed'));
    } finally {
      setActionLoading(false);
    }
  };

  if (loading) {
    return (
      <View style={[styles.container, styles.center, { backgroundColor: colors.background }]}>
        <Stack.Screen options={{ headerShown: false }} />
        <ActivityIndicator size="large" color="#FACC15" />
      </View>
    );
  }

  if (!anime) {
    const offline = loadFailedOffline || !isOnline;
    return (
      <View style={[styles.container, styles.center, { backgroundColor: colors.background, paddingHorizontal: 28 }]}>
        <Stack.Screen options={{ headerShown: false }} />
        {offline && paramImage ? (
          <PosterImage
            uri={paramImage}
            style={{ width: 120, height: 170, borderRadius: 14, marginBottom: 16, opacity: 0.85 }}
          />
        ) : (
          <Ionicons
            name={offline ? 'cloud-offline-outline' : 'alert-circle-outline'}
            size={56}
            color={offline ? colors.subtext : '#EF4444'}
            style={{ marginBottom: 12 }}
          />
        )}
        {offline && !!paramTitle && (
          <Text style={{ fontSize: 17, fontFamily: 'Poppins_600SemiBold', color: colors.text, textAlign: 'center', marginBottom: 6 }} numberOfLines={2}>
            {paramTitle}
          </Text>
        )}
        <Text style={{ fontSize: 14, fontFamily: 'Poppins_500Medium', color: offline ? colors.subtext : colors.text, textAlign: 'center', lineHeight: 20, marginBottom: 8 }}>
          {offline ? t('offline.detailUnavailable') : t('offline.loadFailed')}
        </Text>
        <View style={{ flexDirection: 'row', gap: 12, marginTop: 12 }}>
          <TouchableOpacity
            style={{ paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border }}
            onPress={() => router.back()}
          >
            <Text style={{ color: colors.text, fontFamily: 'Poppins_500Medium' }}>{t('offline.goBack')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={{ paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10, backgroundColor: '#FACC15' }}
            onPress={fetchData}
          >
            <Text style={{ color: '#000', fontFamily: 'Poppins_600SemiBold' }}>{t('offline.retry')}</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  const getStatusLabel = (value: string) => {
    switch (value) {
      case 'watching': return t('favorites.filters.watching');
      case 'completed': return t('favorites.filters.completed');
      case 'plan_to_watch': return t('favorites.filters.planToWatch');
      case 'paused': return t('stats.paused');
      case 'dropped': return t('stats.dropped');
      case 'remove': return t('animeDetail.removeFromList');
      default: return t('animeDetail.addToList');
    }
  };

  const currentStatus = userEntry?.status;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ headerShown: false }} />

      <ScrollView
        ref={scrollViewRef}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
        onScroll={e => { scrollYRef.current = e.nativeEvent.contentOffset.y; }}
        scrollEventThrottle={64}
      >
        {/* Hero Image Section */}
        <View style={styles.heroContainer}>
          <PosterImage
            uri={anime.images.jpg.large_image_url}
            style={styles.heroImage}
            posterInset={{ top: insets.top, bottom: 36 }}
            transition={500}
          />
          <LinearGradient
            colors={['transparent', 'transparent', 'rgba(0,0,0,0.4)', colors.background]}
            locations={[0, 0.55, 0.85, 1]}
            style={styles.heroGradient}
            pointerEvents="none"
          />

          {/* Back Button */}
          <TouchableOpacity
            style={[styles.backButton, { top: insets.top + 10 }]}
            onPress={() => router.back()}
          >
            <BlurView intensity={80} tint={isDark ? "light" : "dark"} style={styles.blurButton}>
              <Ionicons name="arrow-back" size={24} color={isDark ? "#000" : "#FFF"} />
            </BlurView>
          </TouchableOpacity>

          {/* Share Button */}
          <TouchableOpacity
            style={[styles.shareButton, { top: insets.top + 10 }]}
            onPress={shareAnime}
            accessibilityLabel={t('share.button')}
          >
            <BlurView intensity={80} tint={isDark ? "light" : "dark"} style={styles.blurButton}>
              <Ionicons name="share-outline" size={22} color={isDark ? "#000" : "#FFF"} />
            </BlurView>
          </TouchableOpacity>

          {/* Favorite Button */}
          <TouchableOpacity
            style={[styles.favButton, { top: insets.top + 10 }]}
            onPress={() => toggleFavorite()}
          >
            <BlurView intensity={80} tint={isDark ? "light" : "dark"} style={styles.blurButton}>
              <Ionicons
                name={userEntry?.is_favorite ? "heart" : "heart-outline"}
                size={24}
                color={userEntry?.is_favorite ? "#EF4444" : (isDark ? "#000" : "#FFF")}
              />
            </BlurView>
          </TouchableOpacity>
        </View>

        {/* Content Section */}
        <View style={[styles.contentContainer, { backgroundColor: colors.background }]}>
          <View style={styles.headerRow}>
            <View style={styles.titleColumn}>
              <Text style={[styles.title, { color: colors.text }]}>{anime.title_english || anime.title}</Text>
              {anime.title_japanese && (
                <Text style={[styles.jpTitle, { color: colors.subtext }]}>{anime.title_japanese}</Text>
              )}
            </View>
            <View style={[styles.scoreBox, { backgroundColor: anime.score && anime.score >= 8 ? '#10B981' : '#F59E0B' }]}>
              <Text style={styles.scoreText}>{anime.score || 'N/A'}</Text>
            </View>
          </View>

          {/* Meta Tags */}
          <View style={styles.tagsContainer}>
            <View style={[styles.tag, { backgroundColor: isDark ? '#1F2937' : '#F3F4F6' }]}>
              <Text style={[styles.tagText, { color: colors.subtext }]}>{anime.type}</Text>
            </View>
            {anime.season && (
              <View style={[styles.tag, { backgroundColor: isDark ? '#1F2937' : '#F3F4F6' }]}>
                <Text style={[styles.tagText, { color: colors.subtext }]}>{anime.season} {anime.year}</Text>
              </View>
            )}
            <View style={[styles.tag, { backgroundColor: isDark ? '#1F2937' : '#F3F4F6' }]}>
              <Text style={[styles.tagText, { color: colors.subtext }]}>{anime.status}</Text>
            </View>
            <View style={[styles.tag, { backgroundColor: isDark ? '#1F2937' : '#F3F4F6' }]}>
              <Text style={[styles.tagText, { color: colors.subtext }]}>{anime.episodes ? `${anime.episodes} Eps` : 'Unknown Eps'}</Text>
            </View>
          </View>

          {/* Genres */}
          <View style={styles.genresContainer}>
            {anime.genres.map((genre) => (
              <Text key={genre.name} style={styles.genreText}>#{genre.name}</Text>
            ))}
          </View>

          {/* Episode Progress & Trailer */}
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>{t('animeDetail.episodesWatched')}</Text>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={[styles.episodeInputContainer, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <TextInput
                  style={[styles.episodeInput, { color: colors.text }]}
                  value={episodeInput}
                  onChangeText={setEpisodeInput}
                  onEndEditing={handleEpisodeUpdate}
                  keyboardType="number-pad"
                  placeholder="0"
                  placeholderTextColor={colors.subtext}
                  returnKeyType="done"
                  onSubmitEditing={handleEpisodeUpdate}
                />
                <Text style={{ color: colors.subtext, fontSize: 16 }}>
                  / {anime.episodes || '?'}
                </Text>
              </View>

              {/* Trailer Box */}
              <TouchableOpacity
                style={[
                  styles.trailerBox,
                  { backgroundColor: colors.card, borderColor: colors.border },
                  !anime.trailer?.embed_url && { opacity: 0.7 }
                ]}
                onPress={async () => {
                  if (anime.trailer?.embed_url) {
                    analytics.track('anime_trailer_played', { anime_id: anime.mal_id.toString() });
                    // Ad first; the trailer modal opens after it closes (both cannot be presented at once)
                    await showAdIfNeeded('trailer');
                    setShowTrailerModal(true);
                  }
                }}
                disabled={!anime.trailer?.embed_url}
              >
                <Ionicons
                  name={anime.trailer?.embed_url ? "logo-youtube" : "videocam-off-outline"}
                  size={24}
                  color={anime.trailer?.embed_url ? "#FF0000" : colors.subtext}
                />
                <Text style={[styles.trailerText, { color: anime.trailer?.embed_url ? colors.text : colors.subtext }]}>
                  {anime.trailer?.embed_url ? "Watch Trailer" : "No Trailer"}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Synopsis */}
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>{t('animeDetail.synopsis')}</Text>
            <Text
              style={[styles.synopsisText, { color: colors.subtext }]}
              numberOfLines={isExpanded ? undefined : 4}
            >
              {translatedSynopsis || anime.synopsis || 'No synopsis available.'}
            </Text>
            {anime.synopsis && anime.synopsis.length > 200 && (
              <TouchableOpacity onPress={() => setIsExpanded(!isExpanded)} style={{ marginTop: 8 }}>
                <Text style={{ color: colors.primary, fontFamily: 'Poppins_600SemiBold' }}>
                  {isExpanded ? t('animeDetail.readLess') : t('animeDetail.readMore')}
                </Text>
              </TouchableOpacity>
            )}
          </View>

          {/* Info Grid */}
          <View style={[styles.infoGrid, { backgroundColor: colors.card }]}>
            <View style={styles.infoItem}>
              <Text style={[styles.infoLabel, { color: colors.subtext }]}>{t('animeDetail.rank')}</Text>
              <Text style={[styles.infoValue, { color: colors.text }]}>{anime.rank ? `#${anime.rank}` : '—'}</Text>
            </View>
            <View style={styles.infoItem}>
              <Text style={[styles.infoLabel, { color: colors.subtext }]}>{t('animeDetail.popularity')}</Text>
              <Text style={[styles.infoValue, { color: colors.text }]}>{anime.popularity ? `#${anime.popularity}` : '—'}</Text>
            </View>
            <View style={styles.infoItem}>
              <Text style={[styles.infoLabel, { color: colors.subtext }]}>{t('animeDetail.members')}</Text>
              <Text style={[styles.infoValue, { color: colors.text }]}>{anime.scored_by?.toLocaleString()}</Text>
            </View>
          </View>

          {/* Action Button */}
          <TouchableOpacity
            ref={addButtonRef as any}
            {...({ collapsable: false } as any)}
            style={[
              styles.actionButton,
              currentStatus ? styles.actionButtonActive : null
            ]}
            onPress={() => setShowStatusModal(true)}
            disabled={actionLoading}
          >
            {actionLoading ? (
              <ActivityIndicator color={currentStatus ? "#FFF" : "#000"} />
            ) : (
              <>
                <Ionicons
                  name={currentStatus ? "checkmark-circle" : "add"}
                  size={24}
                  color={currentStatus ? "#FFF" : "#000"}
                />
                <Text style={[
                  styles.actionButtonText,
                  currentStatus ? { color: '#FFF' } : null
                ]}>
                  {currentStatus ? getStatusLabel(currentStatus) : t('animeDetail.addToList')}
                </Text>
              </>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.actionButton, { marginTop: 12, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border }]}
            onPress={() => requireAuth('custom_list', () => setShowListModal(true))}
          >
            <Ionicons name="list" size={20} color={colors.text} />
            <Text style={[styles.actionButtonText, { color: colors.text }]}>{t('animeDetail.saveToCustomList')}</Text>
          </TouchableOpacity>

          {/* Tags & note (premium) — only for anime that are in the user's list */}
          {listTools.enabled && userEntry?.id && !isGuestEntryId(userEntry.id) && (
            <PremiumGate
              feature="premium_list_tools"
              source="anime_tags"
              description={t('listTools.locked')}
              style={{ marginTop: 16 }}
            >
              <TagNoteEditor entry={userEntry} onSaved={setUserEntry} />
            </PremiumGate>
          )}

          <View style={{ height: 24 }} />

          {/* Reviews Section */}
          <ReviewSection animeId={id as string} />

        </View>
      </ScrollView>

      {/* Status Selection Modal */}
      <Modal
        visible={showStatusModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowStatusModal(false)}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setShowStatusModal(false)}
        >
          <View style={[styles.modalContent, { backgroundColor: colors.card }]}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>{t('animeDetail.updateListStatus')}</Text>
            {STATUS_OPTIONS.map((option) => (
              <TouchableOpacity
                key={option.value}
                style={[styles.modalOption, { borderBottomColor: colors.border }]}
                onPress={() => updateStatus(option.value)}
              >
                <Ionicons
                  name={option.icon as any}
                  size={22}
                  color={option.color || colors.subtext}
                  style={{ marginRight: 12 }}
                />
                <Text style={[
                  styles.modalOptionText,
                  { color: option.color || colors.text }
                ]}>{
                    option.value === 'watching' ? t('favorites.filters.watching') :
                      option.value === 'completed' ? t('favorites.filters.completed') :
                        option.value === 'plan_to_watch' ? t('favorites.filters.planToWatch') :
                          option.value === 'remove' ? t('animeDetail.removeFromList') :
                            option.value === 'paused' || option.value === 'dropped' ? getStatusLabel(option.value) :
                              option.label
                  }</Text>

                {currentStatus === option.value && (
                  <Ionicons name="checkmark" size={20} color="#FACC15" style={{ marginLeft: 'auto' }} />
                )}
              </TouchableOpacity>
            ))}


          </View>
        </TouchableOpacity>
      </Modal>

      <CustomListModal
        visible={showListModal}
        onClose={() => setShowListModal(false)}
        anime={anime}
        showAdIfNeeded={showAdIfNeeded}
      />

      {/* Trailer Modal */}
      <Modal
        visible={showTrailerModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowTrailerModal(false)}
      >
        <View style={styles.trailerModalContainer}>
          <View style={styles.trailerModalContent}>
            <TouchableOpacity
              style={styles.closeTrailerButton}
              onPress={() => setShowTrailerModal(false)}
            >
              <Ionicons name="close-circle" size={36} color="#FFF" />
            </TouchableOpacity>
            {anime?.trailer?.embed_url ? (
              <YoutubePlayer
                height={(width - 32) * 9 / 16} // Force 16:9 aspect ratio
                width={width - 32}
                play={true}
                videoId={getVideoId(anime.trailer.embed_url) || ''}
                webViewProps={{
                  androidLayerType: 'hardware',
                }}
              />
            ) : (
              <View style={styles.center}>
                <Text style={{ color: '#FFF' }}>Error loading trailer</Text>
              </View>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}



export default AnimeDetailsScreen;

// --- Custom List Modal Component ---
function CustomListModal({ visible, onClose, anime, showAdIfNeeded }: { visible: boolean, onClose: () => void, anime: Anime, showAdIfNeeded: () => Promise<boolean> }) {
  const { colors } = useTheme();
  const router = useRouter();
  const { t } = useLanguage();
  const [lists, setLists] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [isCreating, setIsCreating] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [newListDescription, setNewListDescription] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [createLoading, setCreateLoading] = useState(false);

  useEffect(() => {
    if (visible) {
      fetchLists();
      setIsCreating(false);
      setNewListName('');
      setNewListDescription('');
      setIsPublic(true);
    }
  }, [visible]);

  const fetchLists = async () => {
    try {
      setLoading(true);
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      // 1. Fetch owned lists
      const { data: ownedLists, error: ownedError } = await supabase
        .from('lists')
        .select('*')
        .eq('user_id', session.user.id)
        .order('created_at', { ascending: false });

      if (ownedError) throw ownedError;

      // 2. Fetch lists where user is a collaborator
      const { data: collabLists, error: collabError } = await supabase
        .from('list_collaborators')
        .select('lists(*)')
        .eq('user_id', session.user.id);

      if (collabError) throw collabError;

      // Format collaborative lists (unwrap from lists object)
      const formattedCollabLists = collabLists
        ?.map((item: any) => item.lists)
        .filter((list: any) => list !== null) || [];

      // Combine and remove duplicates (though IDs should be unique between owned/collab)
      const allLists = [...(ownedLists || []), ...formattedCollabLists];

      // Sort combined lists by created_at desc
      allLists.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

      setLists(allLists);
    } catch (error) {
      console.error('Error fetching lists:', error);
    } finally {
      setLoading(false);
    }
  }

  const createNewList = async () => {
    if (!newListName.trim()) return;

    try {
      setCreateLoading(true);
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      const { data, error } = await supabase
        .from('lists')
        .insert({
          user_id: session.user.id,
          title: newListName.trim(),
          description: newListDescription.trim() || null,
          is_public: isPublic
        })
        .select()
        .single();

      if (error) throw error;

      analytics.track('list_created', { source: 'anime_detail', is_public: isPublic });
      // Add the new list to local state immediately
      setLists([data, ...lists]);
      setNewListName('');
      setNewListDescription('');
      setIsPublic(true);
      setIsCreating(false);

      // Optionally auto-add the anime to this new list
      // await addToList(data.id); 

    } catch (error) {
      console.error('Error creating list:', error);
      Alert.alert(t('common.error'), t('common.error'));
    } finally {
      setCreateLoading(false);
    }
  };

  const addToList = async (listId: string) => {
    try {
      const { error } = await supabase
        .from('list_items')
        .insert({
          list_id: listId,
          anime_id: anime.mal_id.toString(),
          anime_title: anime.title_english || anime.title,
          anime_image: anime.images.jpg.large_image_url,
          score: anime.score, // Save global score
        });

      if (error) {
        if (error.code === '23505') { // Unique violation
          Alert.alert('Info', t('animeDetail.alreadyInList'));
        } else {
          throw error;
        }
      } else {
        analytics.track('list_item_added', { list_id: listId, anime_id: anime.mal_id.toString(), source: 'anime_detail' });
        onClose();
        // The ad waits for the modal to dismiss; the success alert follows the ad (or a short delay)
        const shown = await showAdIfNeeded();
        setTimeout(() => {
          Alert.alert(t('common.success'), t('animeDetail.addedToList'));
        }, shown ? 0 : 300);
      }
    } catch (error) {
      Alert.alert(t('common.error'), t('animeDetail.failedToAdd'));
    }
  }

  return (
    <Modal
      visible={visible}
      transparent={true}
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={onClose}
        >
          <TouchableOpacity
            activeOpacity={1}
            style={[styles.modalContent, { backgroundColor: colors.card, maxHeight: '80%' }]}
          >
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <Text style={[styles.modalTitle, { color: colors.text, marginBottom: 0 }]}>{t('animeDetail.addToList')}</Text>
              {!isCreating && (
                <TouchableOpacity onPress={() => setIsCreating(true)}>
                  <Text style={{ color: colors.primary, fontFamily: 'Poppins_600SemiBold', fontSize: 14 }}>
                    + {t('animeDetail.createNewList')}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {isCreating && (
              <View style={{ marginBottom: 16, padding: 12, backgroundColor: colors.background, borderRadius: 12 }}>
                <Text style={{ color: colors.subtext, fontSize: 12, marginBottom: 4 }}>{t('animeDetail.enterListName')}</Text>
                <TextInput
                  style={{
                    backgroundColor: colors.card,
                    borderWidth: 1,
                    borderColor: colors.border,
                    borderRadius: 8,
                    padding: 10,
                    color: colors.text,
                    fontFamily: 'Poppins_400Regular',
                    marginBottom: 12
                  }}
                  value={newListName}
                  onChangeText={setNewListName}
                  placeholder={t('animeDetail.enterListName')}
                  placeholderTextColor={colors.subtext}
                  autoFocus
                />

                <Text style={{ color: colors.subtext, fontSize: 12, marginBottom: 4 }}>{t('animeDetail.listDescription')}</Text>
                <TextInput
                  style={{
                    backgroundColor: colors.card,
                    borderWidth: 1,
                    borderColor: colors.border,
                    borderRadius: 8,
                    padding: 10,
                    color: colors.text,
                    fontFamily: 'Poppins_400Regular',
                    marginBottom: 12,
                    height: 60
                  }}
                  value={newListDescription}
                  onChangeText={setNewListDescription}
                  placeholder={t('animeDetail.listDescription')}
                  placeholderTextColor={colors.subtext}
                  multiline
                  numberOfLines={3}
                />

                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
                  <View style={{ flex: 1, marginRight: 10 }}>
                    <Text style={{ color: colors.text, fontFamily: 'Poppins_600SemiBold', fontSize: 14 }}>{t('animeDetail.publicList')}</Text>
                    <Text style={{ color: colors.subtext, fontSize: 10 }}>{t('animeDetail.publicListDesc')}</Text>
                  </View>
                  <ThemedSwitch
                    value={isPublic}
                    onValueChange={setIsPublic}
                  />
                </View>

                <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10 }}>
                  <TouchableOpacity onPress={() => setIsCreating(false)} style={{ padding: 8 }}>
                    <Text style={{ color: colors.subtext, fontFamily: 'Poppins_500Medium' }}>{t('common.cancel')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={createNewList}
                    disabled={!newListName.trim() || createLoading}
                    style={{ backgroundColor: colors.primary, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 8, opacity: !newListName.trim() ? 0.5 : 1 }}
                  >
                    {createLoading ? (
                      <ActivityIndicator size="small" color="#000" />
                    ) : (
                      <Text style={{ color: '#000', fontFamily: 'Poppins_600SemiBold' }}>{t('animeDetail.create')}</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {loading ? (
              <ActivityIndicator color="#FACC15" />
            ) : lists.length > 0 ? (
              <FlatList
                data={lists}
                keyExtractor={item => item.id}
                contentContainerStyle={{ paddingBottom: 20 }}
                renderItem={({ item }) => (
                  <TouchableOpacity
                    style={[styles.modalOption, { borderBottomColor: colors.border }]}
                    onPress={() => addToList(item.id)}
                  >
                    <Ionicons name="list" size={20} color={colors.subtext} style={{ marginRight: 12 }} />
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.modalOptionText, { color: colors.text }]} numberOfLines={1}>{item.title}</Text>
                      {item.description && (
                        <Text style={{ color: colors.subtext, fontSize: 10 }} numberOfLines={1}>{item.description}</Text>
                      )}
                    </View>
                    <Ionicons name="add-circle-outline" size={20} color={colors.subtext} style={{ marginLeft: 'auto' }} />
                  </TouchableOpacity>
                )}
              />
            ) : (
              !isCreating && (
                <View style={{ alignItems: 'center', padding: 20 }}>
                  <Text style={{ color: colors.subtext, marginBottom: 10 }}>{t('animeDetail.noListsFound')}</Text>
                </View>
              )
            )}
          </TouchableOpacity>
        </TouchableOpacity>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  center: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  scrollContent: {
    paddingBottom: 40,
  },
  heroContainer: {
    height: height * 0.35, // Reduced from 0.45
    width: '100%',
    position: 'relative',
  },
  heroImage: {
    width: '100%',
    height: '100%',
  },
  heroGradient: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '100%',
    justifyContent: 'flex-end',
  },
  backButton: {
    position: 'absolute',
    left: 20,
    borderRadius: 22,
    zIndex: 10,
  },
  favButton: {
    position: 'absolute',
    right: 20,
    borderRadius: 22,
    zIndex: 10,
  },
  shareButton: {
    position: 'absolute',
    right: 76,
    borderRadius: 22,
    zIndex: 10,
  },
  blurButton: {
    width: 44, // Increased from 40 for better touch target and presence
    height: 44, // Increased from 40
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.3)',
    borderRadius: 22,
    overflow: 'hidden',
  },
  contentContainer: {
    marginTop: -30, // Adjusted overlap
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    paddingHorizontal: 20, // Reduced padding
    paddingTop: 24, // Reduced padding
    minHeight: 500,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12, // Reduced margin
  },
  titleColumn: {
    flex: 1,
    marginRight: 12,
  },
  title: {
    fontSize: 20, // Slightly smaller
    fontFamily: 'Poppins_700Bold',
    lineHeight: 26,
  },
  jpTitle: {
    fontSize: 13,
    fontFamily: 'Poppins_500Medium',
    marginTop: 2,
  },
  scoreBox: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  scoreText: {
    color: '#FFFFFF',
    fontFamily: 'Poppins_700Bold',
    fontSize: 14,
  },
  tagsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6, // Reduced gap
    marginBottom: 12, // Reduced margin
  },
  tag: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  tagText: {
    fontSize: 11,
    fontFamily: 'Poppins_500Medium',
  },
  genresContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 16, // Reduced margin
  },
  genreText: {
    fontSize: 12,
    fontFamily: 'Poppins_500Medium',
    color: '#FACC15',
  },
  section: {
    marginBottom: 16, // Reduced margin
  },
  sectionTitle: {
    fontSize: 16,
    fontFamily: 'Poppins_600SemiBold',
    marginBottom: 6,
  },
  synopsisText: {
    fontSize: 14,
    fontFamily: 'Poppins_500Medium',
    lineHeight: 22,
  },
  infoGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderRadius: 16,
    padding: 12, // Reduced padding
    marginBottom: 24, // Reduced margin
  },
  infoItem: {
    alignItems: 'center',
    flex: 1,
  },
  infoLabel: {
    fontSize: 11,
    fontFamily: 'Poppins_500Medium',
    marginBottom: 2,
  },
  infoValue: {
    fontSize: 13,
    fontFamily: 'Poppins_600SemiBold',
  },
  actionButton: {
    flexDirection: 'row',
    backgroundColor: '#FACC15',
    height: 50, // Reduced height
    borderRadius: 25,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: "#FACC15",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  actionButtonActive: {
    backgroundColor: '#111827',
    shadowColor: "#000",
  },
  actionButtonText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 15,
    color: '#000000',
    marginLeft: 8,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    paddingBottom: 40,
  },
  modalTitle: {
    fontSize: 18,
    fontFamily: 'Poppins_600SemiBold',
    marginBottom: 16,
  },
  modalOption: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 16,
    borderBottomWidth: 1,
  },
  modalOptionText: {
    fontSize: 16,
    fontFamily: 'Poppins_500Medium',
  },
  modalInput: {
    // Removed
  },
  episodeInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 16,
    height: 44,
    // maxWidth: 200, // Removed to allow full width
    alignSelf: 'flex-start', // Keep it from stretching full width if not needed, but allow growth
    minWidth: 120,
  },
  episodeInput: {
    fontSize: 16,
    fontFamily: 'Poppins_600SemiBold',
    minWidth: 30,
    marginRight: 4,
    padding: 0, // Remove default padding
    textAlignVertical: 'center', // Android alignment
    includeFontPadding: false, // Android font padding
    height: '100%',
  },
  trailerBox: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    gap: 12,
    height: 44,
  },
  trailerText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 12,
  },
  trailerModalContainer: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.9)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  trailerModalContent: {
    width: '100%',
    // height removed to let children determine height
    alignItems: 'center',
    justifyContent: 'center',
  },
  webView: {
    flex: 1,
    backgroundColor: '#000',
  },
  closeTrailerButton: {
    position: 'absolute',
    top: -50,
    right: 20,
    zIndex: 20,
  }
});
