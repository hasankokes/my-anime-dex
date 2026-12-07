import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  Dimensions,
  TextInput,
  Keyboard,
  StatusBar,
  ScrollView,
  Alert,
  useWindowDimensions,
} from 'react-native';
import { Image } from 'expo-image';
import { useRouter, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Anime, jikanApi } from '../../lib/jikan';
import { getCurrentSeason } from '../../services/anilist/api';
import { AnimeCard } from '../../components/AnimeCard';
import { ForYouHeroCard } from '../../components/Home/ForYouHeroCard';
import { AnimePulse } from '../../components/Home/AnimePulse';
import { DiceRollModal } from '../../components/Home/DiceRollModal';
import { ArenaHomeBanner } from '../../components/Arena/ArenaHomeBanner';
import { RecapHomeBanner } from '../../components/Recap/RecapHomeBanner';
import { useRecapYear } from '../../hooks/useRecapYear';
import { ContentCardSlot } from '../../components/ContentCard/ContentCardSlot';
import { useTheme } from '../../context/ThemeContext';
import { HeaderAvatar } from '../../components/HeaderAvatar';
import { LinearGradient } from 'expo-linear-gradient';
import { useOnReconnect } from '../../context/NetworkContext';
import { isNetworkError, isOnlineNow } from '../../lib/connectivity';
import { useAuth } from '../../context/AuthProvider';
import { supabase } from '../../lib/supabase';
import { useLanguage } from '../../context/LanguageContext';
import { useWalkthroughStatus, useWalkthroughTargets } from '../../context/WalkthroughContext';
import { recommendationService } from '../../services/recommendationService';
import { useRequireAuth } from '../../hooks/useRequireAuth';
import { useAniListStatus } from '../../hooks/useAniListStatus';
import { analytics, queryShape } from '../../lib/analytics';
import { needsOnboarding } from '../../lib/onboarding';
import { useHomeNativeAd } from '../../hooks/useHomeNativeAd';
import { NativeAdCard } from '../../components/Home/NativeAdCard';

// The grid under Trending starts on a category drawn once per app launch ("All" included), so it
// isn't the same list every time. Horror stays out of the draw: not a first impression to force on anyone.
const RANDOM_CATEGORY_POOL: (number | null)[] = [null, 1, 2, 4, 8, 10, 24, 22, 36];
const launchCategory = RANDOM_CATEGORY_POOL[Math.floor(Math.random() * RANDOM_CATEGORY_POOL.length)];

// The home grid's native ad takes this position (the 7th card), once there are cards after it
const NATIVE_AD_INDEX = 6;
const NATIVE_AD_SLOT = { nativeAdSlot: true } as const;

export default function HomeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors, isDark, toggleTheme } = useTheme();
  // Why the grid is empty: no connection (and nothing saved) vs. any other failure
  const [gridError, setGridError] = useState<'offline' | 'failed' | null>(null);
  const { session, avatarUrl, status: authStatus } = useAuth();
  const requireAuth = useRequireAuth();
  const { t } = useLanguage();
  const recapYear = useRecapYear();
  const { isActive: walkthroughActive, activeWalkthroughId } = useWalkthroughStatus();
  const flatListRef = useRef<FlatList>(null);

  // Responsive columns: 2 for phones, 3 for tablets, 4 for large tablets
  const { width: screenWidth } = useWindowDimensions();
  const numColumns = screenWidth >= 1024 ? 4 : screenWidth >= 768 ? 3 : 2;

  // Walkthrough refs
  const logoRef = useRef<View>(null);
  const pulseRef = useRef<View>(null);
  const myListsRef = useRef<View>(null);
  const discoverRef = useRef<View>(null);
  const rollDiceRef = useRef<View>(null);
  const trendingRef = useRef<View>(null);
  const themeToggleRef = useRef<View>(null);
  const profileRef = useRef<View>(null);

  const searchButtonRef = useRef<View>(null);
  const arenaRef = useRef<View>(null);
  const trendingToggleRef = useRef<View>(null);
  const scrollOffsetRef = useRef(0);

  useWalkthroughTargets(
    'home',
    {
      logo: logoRef, search: searchButtonRef, themeToggle: themeToggleRef, profile: profileRef,
      pulse: pulseRef, myLists: myListsRef, discover: discoverRef, rollDice: rollDiceRef,
      arena: arenaRef, trending: trendingRef, trendingToggle: trendingToggleRef,
    },
    (dy) => {
      const offset = Math.max(0, scrollOffsetRef.current + dy);
      if (Math.abs(offset - scrollOffsetRef.current) < 1) return false;
      flatListRef.current?.scrollToOffset({ offset, animated: true });
      return true;
    },
  );
  // First launch: a new guest picks anime they've watched (app/onboarding.tsx). The home tour no
  // longer starts by itself (most people skipped it on the first card); it stays in Help & Support.
  useFocusEffect(
    useCallback(() => {
      if (authStatus === 'loading') return;
      let cancelled = false;
      needsOnboarding(authStatus === 'authenticated').then(need => {
        if (!cancelled && need) router.push('/onboarding');
      });
      return () => { cancelled = true; };
    }, [authStatus]) // eslint-disable-line react-hooks/exhaustive-deps
  );

  // The tour walks the header top-down, so start it from the top of the feed
  useEffect(() => {
    if (walkthroughActive && activeWalkthroughId === 'home') {
      flatListRef.current?.scrollToOffset({ offset: 0, animated: false });
    }
  }, [walkthroughActive, activeWalkthroughId]);

  // Categories
  const CATEGORIES = [
    { id: null, name: t('home.cats.all') },
    { id: 1, name: t('home.cats.action') },
    { id: 2, name: t('home.cats.adventure') },
    { id: 4, name: t('home.cats.comedy') },
    { id: 8, name: t('home.cats.drama') },
    { id: 10, name: t('home.cats.fantasy') },
    { id: 24, name: t('home.cats.scifi') },
    { id: 14, name: t('home.cats.horror') },
    { id: 22, name: t('home.cats.romance') },
    { id: 36, name: t('home.cats.sliceOfLife') },
  ];

  const [animes, setAnimes] = useState<Anime[]>([]);
  const nativeAd = useHomeNativeAd(authStatus === 'authenticated');
  const [trendingAnimes, setTrendingAnimes] = useState<Anime[]>([]); // Trending State
  const [trendingMode, setTrendingMode] = useState<'trending' | 'season' | 'upcoming'>('trending');
  const [seasonAnimes, setSeasonAnimes] = useState<Anime[]>([]);
  const [infiniteSeason, setInfiniteSeason] = useState<Anime[]>([]);
  const [seasonLoading, setSeasonLoading] = useState(false);
  const [upcomingAnimes, setUpcomingAnimes] = useState<Anime[]>([]);
  const [infiniteUpcoming, setInfiniteUpcoming] = useState<Anime[]>([]);
  const [upcomingLoading, setUpcomingLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [trendingLoading, setTrendingLoading] = useState(true); // Trending Loading
  const [refreshing, setRefreshing] = useState(false);
  const [page, setPage] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  // States for Recommendations
  const [isDiceModalVisible, setIsDiceModalVisible] = useState(false);
  const [userListCount, setUserListCount] = useState(0);
  const [topGenre, setTopGenre] = useState<string | undefined>(undefined);

  // Focus effect to reset search when navigating away and check user lists
  useFocusEffect(
    useCallback(() => {
      // Reset search state when navigating away from home screen
      return () => {
        setSearchText('');
        setActiveQuery('');
        setIsSearching(false);
      };
    }, [])
  );

  // Search State
  const [searchText, setSearchText] = useState(''); // Text in input
  const [activeQuery, setActiveQuery] = useState(''); // Text actually searched
  const [isSearching, setIsSearching] = useState(false); // UI mode
  const [isPulseVisible, setIsPulseVisible] = useState(false); // Visibility of community pulse
  const [selectedCategory, setSelectedCategory] = useState<number | null>(launchCategory);
  // Whether the grid's category is this launch's draw or one the user picked (for analytics)
  const [categorySource, setCategorySource] = useState<'random' | 'user'>('random');
  const categoriesScrollRef = useRef<ScrollView>(null);
  const scrolledToLaunchCategory = useRef(false);
  const searchInputRef = useRef<TextInput>(null);

  // Fetch Logic
  const fetchAnimes = async (pageNum: number, shouldRefresh = false, query = activeQuery, currCategory = selectedCategory) => {
    if (!shouldRefresh && !hasNextPage) return;

    // Offline, saved results still come back (services/anilist/client.ts serves the last good copy)
    try {
      if (shouldRefresh) {
        setRefreshing(true);
      } else if (pageNum > 1) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }


      let response;
      // Priority: Search Query > Category Filter > Top Anime
      if (query.trim().length > 0) {
        const genreParam = currCategory ? currCategory.toString() : undefined;
        response = await jikanApi.searchAnime(query, pageNum, genreParam);
      } else if (currCategory) {
        response = await jikanApi.searchAnime('', pageNum, currCategory.toString());
      } else {
        response = await jikanApi.getTopAnime(pageNum);
      }

      const { data, pagination } = response;
      setGridError(null);

      // Tracked once results are in, so searches that find nothing show up as result_count 0
      if (query.trim().length > 0 && pageNum === 1) {
        analytics.track('search_performed', {
          source: 'home',
          ...queryShape(query),
          category_id: currCategory,
          result_count: pagination?.items?.total ?? data.length,
        });
      }

      if (shouldRefresh) {
        setAnimes(data);
      } else {
        setAnimes(prev => {
          const existingIds = new Set(prev.map((a: any) => a.mal_id));
          const newItems = data.filter((a: any) => !existingIds.has(a.mal_id));
          return [...prev, ...newItems];
        });
      }

      setHasNextPage(pagination?.has_next_page || false);
      setPage(pageNum);

    } catch (error) {
      console.warn('Error fetching animes:', error);
      setHasNextPage(false); // To prevent infinite loadMore loops on error
      if (pageNum === 1) {
        // Never leave the previous list on screen as if it were these results
        if (shouldRefresh) setAnimes([]);
        setGridError(!isOnlineNow() || isNetworkError(error) ? 'offline' : 'failed');
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
      setLoadingMore(false);
    }
  };

  const [infiniteTrending, setInfiniteTrending] = useState<Anime[]>([]);

  // Fisher-Yates Shuffle
  const shuffleArray = (array: Anime[]) => {
    const newArr = [...array];
    for (let i = newArr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [newArr[i], newArr[j]] = [newArr[j], newArr[i]];
    }
    return newArr;
  };

  // Helper to process infinite logic
  const processInfiniteData = (data: Anime[]) => {
    const top20 = (data || []).slice(0, 20);
    const shuffled = shuffleArray(top20);
    const repeated = Array(50).fill(shuffled).flat();
    return { shuffled, repeated };
  };

  // Fetch Trending Logic
  const fetchTrending = async () => {
    try {
      setTrendingLoading(true);
      const response = await jikanApi.getTopAiringAnime(1);
      const { shuffled, repeated } = processInfiniteData(response.data);
      setTrendingAnimes(shuffled);
      setInfiniteTrending(repeated);
    } catch (error) {
      console.warn('Error fetching trending:', error);
    } finally {
      setTrendingLoading(false);
    }
  };

  // Fetch current season (computed from today's date, so it rolls over automatically)
  const fetchCurrentSeason = async () => {
    try {
      setSeasonLoading(true);
      const { season, year } = getCurrentSeason();
      const response = await jikanApi.getSeasonAnime(year, season, 1);
      const { shuffled, repeated } = processInfiniteData(response.data);
      setSeasonAnimes(shuffled);
      setInfiniteSeason(repeated);
    } catch (error) {
      console.warn('Error fetching season anime:', error);
    } finally {
      setSeasonLoading(false);
    }
  };

  // Fetch Upcoming Logic
  const fetchUpcoming = async () => {
    try {
      setUpcomingLoading(true);
      const response = await jikanApi.getUpcomingAnime(1);
      const { shuffled, repeated } = processInfiniteData(response.data);
      setUpcomingAnimes(shuffled);
      setInfiniteUpcoming(repeated);
    } catch (error) {
      console.warn('Error fetching upcoming anime:', error);
    } finally {
      setUpcomingLoading(false);
    }
  };

  const currentSeason = getCurrentSeason();
  const seasonTitle = t(`home.seasons.${currentSeason.season.toLowerCase()}`, { year: currentSeason.year });

  const toggleTrendingMode = () => {
    if (trendingMode === 'trending') {
      setTrendingMode('season');
      if (seasonAnimes.length === 0) fetchCurrentSeason();
    } else if (trendingMode === 'season') {
      setTrendingMode('upcoming');
      if (upcomingAnimes.length === 0) fetchUpcoming();
    } else {
      setTrendingMode('trending');
    }
  };

  // Initial load
  useEffect(() => {
    checkInitialData();
  }, [session]); // reconnecting is handled by useOnReconnect below

  useEffect(() => {
    const fetchUserListCountAndProfile = async () => {
      if (!session) {
        // Guest (or just logged out): show the default, non-personal state
        setUserListCount(0);
        setTopGenre(undefined);
        return;
      }
      try {
        const { count } = await supabase
          .from('user_anime_list')
          .select('*', { count: 'exact', head: true })
          .eq('user_id', session.user.id);
        setUserListCount(count || 0);

        if (count && count > 0) {
          const { profile } = await recommendationService.getUserProfile(session.user.id);
          if (profile.topGenres.length > 0) {
            setTopGenre(profile.topGenres[0].name);
          }
        }
      } catch (error) {
        // ignore
      }
    };
    fetchUserListCountAndProfile();
  }, [session]);

  const checkInitialData = async () => {
    fetchAnimes(1);
    fetchTrending();
  };

  const onRefresh = useCallback(() => {
    fetchAnimes(1, true, activeQuery, selectedCategory);
    fetchTrending(); // Refresh trending too
  }, [activeQuery, selectedCategory]);

  // Reload automatically once AniList comes back after an outage
  const aniListStatus = useAniListStatus();
  const prevAniListStatus = useRef(aniListStatus);
  useEffect(() => {
    if (prevAniListStatus.current === 'down' && aniListStatus === 'ok') {
      onRefresh();
    }
    prevAniListStatus.current = aniListStatus;
  }, [aniListStatus, onRefresh]);

  // Title and poster go along, so the detail screen has something to show if it can't load offline
  const openAnime = (item: Anime) => router.push({
    pathname: '/anime/[id]',
    params: {
      id: String(item.mal_id),
      title: item.title_english || item.title,
      image: item.images?.jpg?.large_image_url || item.images?.jpg?.image_url || '',
    },
  });

  // Back online: replace saved/empty content with fresh data
  useOnReconnect(() => {
    setHasNextPage(true);
    onRefresh();
  });

  const loadMore = () => {
    if (!loadingMore && !loading && hasNextPage) {
      fetchAnimes(page + 1, false, activeQuery, selectedCategory);
    }
  };

  const handleTextChange = (text: string) => {
    setSearchText(text);
  };

  const performSearch = () => {
    const query = searchText.trim();
    if (query === activeQuery) return;

    Keyboard.dismiss();
    setActiveQuery(query);

    if (query.length > 0) {
      setIsSearching(true);
      setPage(1);
      setHasNextPage(true);
      fetchAnimes(1, true, query, selectedCategory);
    } else {
      cancelSearch();
    }
  };

  const cancelSearch = () => {
    Keyboard.dismiss();
    setSearchText('');
    setActiveQuery('');
    setIsSearching(false);
    setPage(1);
    setHasNextPage(true);
    fetchAnimes(1, true, '', selectedCategory);
  };

  const handleCategorySelect = (categoryId: number | null) => {
    if (selectedCategory === categoryId) return;
    analytics.track('home_section_clicked', { section: 'category_filter', category_id: categoryId });

    setSelectedCategory(categoryId);
    setCategorySource('user');
    setPage(1);
    setHasNextPage(true);
    fetchAnimes(1, true, activeQuery, categoryId);
  };

  const scrollToTop = () => {
    flatListRef.current?.scrollToOffset({ offset: 0, animated: true });
  };

  // --- Fixed Header Component ---
  const FixedHeader = () => (
    <View style={[styles.fixedHeader, { paddingTop: insets.top + 2, backgroundColor: colors.background, paddingBottom: 0 }]}>
      {/* Left: Logo + Brand */}
      <TouchableOpacity
        ref={logoRef as any}
        {...({ collapsable: false } as any)}
        style={styles.headerLeft}
        onPress={scrollToTop}
      >
        <Image
          source={require('../../assets/images/header-logo.png')}
          style={styles.headerLogo}
          contentFit="contain"
        />
        {/* One Text so it can shrink on narrow phones instead of pushing the header icons off screen */}
        <Text style={[styles.headerBrandText, { color: colors.text, flexShrink: 1 }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
          MYANIME<Text style={{ color: '#FACC15' }}>DEX</Text>
        </Text>
      </TouchableOpacity>

      {/* Right: Controls */}
      <View style={styles.headerRight}>
        {/* Theme Toggle */}
        <TouchableOpacity
          ref={themeToggleRef as any}
          {...({ collapsable: false } as any)}
          style={styles.iconButton}
          onPress={toggleTheme}
        >
          {/* Changed to nicer outline icons based on user feedback */}
          <Ionicons name={isDark ? "sunny-outline" : "moon-outline"} size={24} color={colors.text} />
        </TouchableOpacity>

        {/* Profile */}
        <TouchableOpacity
          ref={profileRef as any}
          {...({ collapsable: false } as any)}
          style={styles.profileButton}
          onPress={() => requireAuth('profile', () => router.push('/(tabs)/profile'))}
        >
          <HeaderAvatar uri={avatarUrl} />
        </TouchableOpacity>
      </View>
    </View>
  );


  const renderHeader = () => (
    <View style={styles.headerContainer} collapsable={false}>

      {/* Search Bar (always visible at the top) */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 }}>
        <View
          ref={searchButtonRef}
          collapsable={false}
          style={[styles.searchBar, { backgroundColor: colors.inputBg, flex: 1 }]}
        >
          <TouchableOpacity onPress={performSearch}>
            <Ionicons name="search" size={20} color={colors.subtext} style={{ marginRight: 8 }} />
          </TouchableOpacity>

          <TextInput
            ref={searchInputRef}
            placeholder={t('home.searchPlaceholder')}
            placeholderTextColor={colors.subtext}
            style={[styles.searchInput, { color: colors.text }]}
            value={searchText}
            onChangeText={handleTextChange}
            onSubmitEditing={performSearch}
            returnKeyType="search"
            autoCapitalize="none"
          />

          {(searchText.length > 0 || isSearching) && (
            <TouchableOpacity onPress={() => {
              if (isSearching) {
                cancelSearch();
              } else {
                setSearchText('');
              }
            }}>
              <Ionicons name="close-circle" size={20} color={colors.subtext} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Pulse & My Lists Row */}
      {!isSearching && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 0, zIndex: 10 }}>
          {/* Community Pulse Button */}
          <TouchableOpacity
            style={{
              flex: 1,
              height: 50,
              borderRadius: 16,
              backgroundColor: isPulseVisible ? 'rgba(239, 68, 68, 0.1)' : colors.card,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'flex-start',
              paddingLeft: 14,
              paddingRight: 12,
              borderWidth: 1,
              borderColor: isPulseVisible ? '#EF4444' : colors.border,
              gap: 12
            }}
            onPress={() => setIsPulseVisible(!isPulseVisible)}
            ref={pulseRef as any}
            {...({ collapsable: false } as any)}
          >
            <Ionicons name="pulse" size={20} color="#EF4444" />
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text 
                numberOfLines={1} 
                style={{ 
                  flexShrink: 1,
                  fontFamily: 'Poppins_600SemiBold', 
                  fontSize: 13, 
                  color: isPulseVisible ? '#EF4444' : colors.text 
                }}
              >
                {t('pulse.title') || 'Community Pulse'}
              </Text>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#EF4444' }} />
            </View>
            <Ionicons name={isPulseVisible ? "chevron-up" : "chevron-down"} size={16} color={isPulseVisible ? '#EF4444' : colors.subtext} />
          </TouchableOpacity>

          {/* My Lists Button */}
          <TouchableOpacity
            ref={myListsRef as any}
            {...({ collapsable: false } as any)}
            style={{
              height: 50,
              width: 135,
              borderRadius: 16,
              backgroundColor: colors.card,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'flex-start',
              paddingLeft: 14,
              borderWidth: 1,
              borderColor: colors.border,
              gap: 12
            }}
            onPress={() => requireAuth('lists', () => router.push('/lists'))}
          >
            <Ionicons name="albums" size={20} color="#FACC15" />
            <Text style={{ fontFamily: 'Poppins_600SemiBold', fontSize: 13, color: colors.text }}>
              {t('profile.myLists')}
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {!isSearching && isPulseVisible && (
        <AnimePulse />
      )}

      {!isSearching && (
        <View style={{ zIndex: 50, elevation: 50 }}>
          <ForYouHeroCard
            userListCount={userListCount}
            topGenre={topGenre}
            onPress={() => {
              analytics.track('home_section_clicked', { section: 'for_you' });
              // Guests can discover too: they pick genres instead of using a list
              router.push('/recommendations');
            }}
            onDicePress={() => {
              analytics.track('home_section_clicked', { section: 'dice' });
              setIsDiceModalVisible(true);
            }}
            discoverRef={discoverRef}
            rollDiceRef={rollDiceRef}
          />
        </View>
      )}

      {!isSearching && <ContentCardSlot placement="home" style={{ marginTop: 12 }} />}

      {!isSearching && recapYear != null && (
        <RecapHomeBanner
          year={recapYear}
          onPress={() => {
            analytics.track('home_section_clicked', { section: 'recap_banner' });
            router.push({ pathname: '/recap', params: { source: 'home' } });
          }}
        />
      )}

      {!isSearching && (
        <View ref={arenaRef} collapsable={false}>
          <ArenaHomeBanner
            onPress={() => {
              analytics.track('home_section_clicked', { section: 'arena_banner' });
              router.push('/arena/setup');
            }}
          />
        </View>
      )}

      {isSearching && (
        <Text style={[styles.sectionTitle, { color: colors.text }]}>
          Results for "{activeQuery}"
        </Text>
      )}

      {/* Trending Now Section */}
      {!isSearching && (
        <View
          ref={trendingRef as any}
          collapsable={false}
          style={styles.trendingContainer}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12, marginTop: 4, gap: 10 }}>
            <Text style={[styles.sectionTitle, { color: colors.text, marginTop: 0 }]}>
              {trendingMode === 'trending' ? t('home.trending') :
                trendingMode === 'season' ? seasonTitle :
                  t('home.upcoming')}
            </Text>
            <TouchableOpacity
              ref={trendingToggleRef as any}
              {...({ collapsable: false } as any)}
              onPress={toggleTrendingMode}
              style={{ padding: 4 }}
            >
              <Ionicons name="swap-horizontal" size={20} color="#FACC15" />
            </TouchableOpacity>
          </View>

          {(trendingLoading || seasonLoading || upcomingLoading) ? (
            <ActivityIndicator size="small" color="#FACC15" style={{ height: 200 }} />
          ) : (
            <FlatList
              data={trendingMode === 'trending' ? infiniteTrending :
                trendingMode === 'season' ? infiniteSeason :
                  infiniteUpcoming}
              keyExtractor={(item, index) => `trending-${item.mal_id}-${index}-${trendingMode}`}
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 12, paddingRight: 20 }}
              initialNumToRender={5}
              maxToRenderPerBatch={10}
              windowSize={5}
              renderItem={({ item, index }) => (
                <TouchableOpacity
                  style={[styles.trendingCard, { backgroundColor: colors.card }]}
                  onPress={() => {
                    analytics.track('home_section_clicked', { section: trendingMode, anime_id: String(item.mal_id), position: index });
                    openAnime(item);
                  }}
                >
                  <Image
                    source={{ uri: item.images.jpg.large_image_url }}
                    style={styles.trendingImage}
                    contentFit="cover"
                    transition={500}
                  />
                  <LinearGradient
                    colors={['transparent', 'rgba(0,0,0,0.8)']}
                    style={styles.trendingGradient}
                  />
                  <View style={styles.trendingInfo}>
                    <Text style={styles.trendingTitle} numberOfLines={2}>
                      {item.title_english || item.title}
                    </Text>
                    <View style={styles.trendingMeta}>
                      <Ionicons name="star" size={12} color="#FACC15" />
                      <Text style={styles.trendingScore}>{item.score}</Text>
                    </View>
                  </View>
                </TouchableOpacity>
              )}
            />
          )}
        </View>
      )}

      {/* Categories */}
      <View style={styles.categoriesContainer}>
        <Text style={[styles.sectionTitle, { color: colors.text, marginBottom: 12, marginTop: 0 }]}>
          {t('home.categories')}
        </Text>
        <ScrollView
          ref={categoriesScrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.categoriesContent}
        >
          {CATEGORIES.map((cat) => (
            <TouchableOpacity
              key={cat.id || 'all'}
              onPress={() => handleCategorySelect(cat.id)}
              onLayout={cat.id === launchCategory ? (e) => {
                // Bring the drawn category's chip into view once, so it's clear what the grid shows
                if (scrolledToLaunchCategory.current) return;
                scrolledToLaunchCategory.current = true;
                categoriesScrollRef.current?.scrollTo({ x: Math.max(0, e.nativeEvent.layout.x - 20), animated: false });
              } : undefined}
              style={[
                styles.categoryTab,
                {
                  backgroundColor: selectedCategory === cat.id ? '#FACC15' : colors.card,
                  borderColor: selectedCategory === cat.id ? '#FACC15' : colors.border
                }
              ]}
            >
              <Text
                style={[
                  styles.categoryText,
                  {
                    color: selectedCategory === cat.id ? '#000000' : colors.subtext,
                    fontWeight: selectedCategory === cat.id ? '700' : '400'
                  }
                ]}
              >
                {cat.name}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>
    </View >
  );

  const renderFooter = () => {
    if (!loadingMore) return <View style={{ height: 20 }} />;
    return (
      <View style={styles.footerLoader}>
        <ActivityIndicator size="small" color="#FACC15" />
      </View>
    );
  };

  if (loading && !refreshing) {
    return (
      <View style={[styles.container, styles.center, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color="#FACC15" />
      </View>
    );
  }

  // Browsing the grid (not search results) with enough cards: one native ad at NATIVE_AD_INDEX
  const showGridAd = !!nativeAd && !isSearching && animes.length > NATIVE_AD_INDEX;
  const gridItems: (Anime | typeof NATIVE_AD_SLOT)[] = showGridAd
    ? [...animes.slice(0, NATIVE_AD_INDEX), NATIVE_AD_SLOT, ...animes.slice(NATIVE_AD_INDEX)]
    : animes;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {FixedHeader()}
      <FlatList
        ref={flatListRef}
        key={`grid-${numColumns}`}
        data={gridItems}
        renderItem={({ item, index }) => {
          if ('nativeAdSlot' in item) {
            return nativeAd ? <NativeAdCard nativeAd={nativeAd} numColumns={numColumns} /> : null;
          }
          // Positions count anime only, as before the ad slot existed
          const position = showGridAd && index > NATIVE_AD_INDEX ? index - 1 : index;
          return (
            <AnimeCard
              anime={item}
              onPress={() => {
                if (isSearching) {
                  analytics.track('search_result_clicked', { source: 'home', anime_id: String(item.mal_id), position, ...queryShape(activeQuery) });
                } else {
                  analytics.track('home_section_clicked', { section: 'grid', category_id: selectedCategory, category_source: categorySource, anime_id: String(item.mal_id), position });
                }
                openAnime(item);
              }}
              numColumns={numColumns}
            />
          );
        }}
        keyExtractor={(item) => ('nativeAdSlot' in item ? 'native-ad' : item.mal_id.toString())}
        numColumns={numColumns}
        columnWrapperStyle={styles.columnWrapper}
        contentContainerStyle={[styles.listContent, { paddingTop: 0 }]}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={renderHeader()}
        ListFooterComponent={renderFooter}
        ListEmptyComponent={gridError ? (
          <View style={styles.gridMessage}>
            <Ionicons
              name={gridError === 'offline' ? 'cloud-offline-outline' : 'alert-circle-outline'}
              size={40}
              color={colors.subtext}
            />
            <Text style={[styles.gridMessageText, { color: colors.subtext }]}>
              {gridError === 'offline'
                ? (isSearching || selectedCategory ? t('offline.searchUnavailable') : t('offline.needsConnection'))
                : t('offline.loadFailed')}
            </Text>
            <TouchableOpacity style={styles.gridRetry} onPress={onRefresh}>
              <Text style={styles.gridRetryText}>{t('offline.retry')}</Text>
            </TouchableOpacity>
          </View>
        ) : null}
        onEndReached={loadMore}
        onEndReachedThreshold={0.5}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#FACC15" />
        }
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        onScroll={(e) => { scrollOffsetRef.current = e.nativeEvent.contentOffset.y; }}
        scrollEventThrottle={32}
      />
      <DiceRollModal
        visible={isDiceModalVisible}
        onClose={() => setIsDiceModalVisible(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  gridMessage: {
    alignItems: 'center',
    paddingHorizontal: 32,
    paddingVertical: 40,
    gap: 12,
  },
  gridMessageText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  gridRetry: {
    backgroundColor: '#FACC15',
    borderRadius: 12,
    paddingHorizontal: 18,
    paddingVertical: 9,
  },
  gridRetryText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 13,
    color: '#000',
  },
  center: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  fixedHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingLeft: 4, // Reduced to near zero (small buffer)
    paddingRight: 20,
    // Removed paddingVertical to rely on specific paddings
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(0,0,0,0.05)',
    zIndex: 10,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: 0,
    flexShrink: 1,
    marginRight: 8,
  },
  headerLogo: {
    width: 110,
    height: 70,
    marginRight: -20,
    marginLeft: -10,
  },
  headerBrandText: {
    fontFamily: 'Poppins_700Bold',
    fontSize: 20,
    letterSpacing: 0.5,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4, // Reduced gap between icons
  },
  iconButton: {
    padding: 4,
  },
  profileButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  headerProfileImage: {
    width: '100%',
    height: '100%',
  },
  listContent: {
    paddingHorizontal: 20,
    paddingBottom: 120, // Increased to clear floating tab bar
  },
  headerContainer: {
    marginBottom: 20,
    marginTop: 10,
    zIndex: 20,
  },
  // branding styles removed (greeting, appName etc) as they are now in FixedHeader
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    paddingHorizontal: 16,
    height: 50,
  },
  searchInput: {
    flex: 1,
    height: '100%',
    fontFamily: 'Poppins_500Medium',
    fontSize: 15,
  },
  sectionTitle: {
    marginTop: 16,
    fontSize: 18,
    fontFamily: 'Poppins_600SemiBold',
  },
  columnWrapper: {
    justifyContent: 'space-between',
  },
  footerLoader: {
    paddingVertical: 20,
    alignItems: 'center',
  },
  categoriesContainer: {
    marginTop: 16,
  },
  categoriesContent: {
    paddingRight: 16,
    gap: 8,
  },
  categoryTab: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
  },
  categoryText: {
    fontSize: 14,
    fontFamily: 'Poppins_500Medium',
  },
  trendingContainer: {
    marginTop: 8,
    marginBottom: 8,
  },
  trendingCard: {
    width: 140,
    height: 220,
    borderRadius: 16,
    overflow: 'hidden',
    position: 'relative',
  },
  trendingImage: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  trendingGradient: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 80,
  },
  trendingInfo: {
    position: 'absolute',
    bottom: 12,
    left: 12,
    right: 12,
  },
  trendingTitle: {
    color: '#FFF',
    fontSize: 13,
    fontFamily: 'Poppins_600SemiBold',
    textShadowColor: 'rgba(0, 0, 0, 0.75)',
    textShadowOffset: { width: -1, height: 1 },
    textShadowRadius: 10,
    marginBottom: 4,
  },
  trendingMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  trendingScore: {
    color: '#FFF',
    fontSize: 12,
    fontFamily: 'Poppins_600SemiBold',
  },
});
