import React, { useState, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  Dimensions,
  Modal,
  ScrollView,
  Image,
  TextInput,
  Keyboard,
  useWindowDimensions
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather, Ionicons } from '@expo/vector-icons';
import { supabase } from '../../lib/supabase';
import { AnimeListItem } from '../../types';
import { useFocusEffect, useRouter } from 'expo-router';
import { useTheme } from '../../context/ThemeContext';
import { HeaderAvatar } from '../../components/HeaderAvatar';
import { useAuth } from '../../context/AuthProvider'; // Added useAuth import
import { useRequireAuth } from '../../hooks/useRequireAuth';
import { getGuestList, waitForGuestMigration } from '../../lib/guestList';
import { GuestListBanner } from '../../components/GuestListBanner';
import { useLanguage } from '../../context/LanguageContext';
import { useWalkthroughTargets, useWalkthroughAutoStart } from '../../context/WalkthroughContext';
import { AnimeCard } from '../../components/AnimeCard';
import { useOnReconnect } from '../../context/NetworkContext';
import { cacheListRows, flushListOutbox, getCachedListRows, ListRow, withPendingChanges } from '../../lib/listSync';
import { isOnlineNow } from '../../lib/connectivity';
import { getSessionOfflineAware, isUsingStoredSession } from '../../lib/session';
import { useFeature } from '../../hooks/usePremium';
import { AdvancedFilterSheet } from '../../components/ListTools/AdvancedFilterSheet';
import { AdvancedFilters, applyAdvancedFilters, countActiveFilters, distinctValues, EMPTY_FILTERS } from '../../lib/listFilters';
import { backfillListMetadata } from '../../lib/animeMetadata';
import { analytics } from '../../lib/analytics';

// Move SORT_OPTIONS inside the component for localization support

export default function FavoritesScreen() {
  const router = useRouter();
  const { colors, toggleTheme, isDark } = useTheme();
  const { avatarUrl, session: authSession } = useAuth(); // Added avatarUrl from auth context
  const requireAuth = useRequireAuth();
  const insets = useSafeAreaInsets();
  const { t } = useLanguage();
  const { width: screenWidth } = useWindowDimensions();
  const numColumns = screenWidth >= 1024 ? 4 : screenWidth >= 768 ? 3 : 2;

  const [activeFilter, setActiveFilter] = useState('all');
  const [favorites, setFavorites] = useState<AnimeListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Search State
  const [isSearchVisible, setIsSearchVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = React.useRef<TextInput>(null);

  // Sorting State
  const [modalVisible, setModalVisible] = useState(false);
  const [sortBy, setSortBy] = useState('updated_at');
  const [sortAscending, setSortAscending] = useState(false);

  // Premium combined filters
  const listTools = useFeature('premium_list_tools');
  const [advancedFilters, setAdvancedFilters] = useState<AdvancedFilters>(EMPTY_FILTERS);
  const [filterSheetVisible, setFilterSheetVisible] = useState(false);
  const activeAdvancedCount = countActiveFilters(advancedFilters);

  const sortOptions = React.useMemo(() => [
    { label: t('favorites.sort.newest'), value: 'updated_at', ascending: false },
    { label: t('favorites.sort.oldest'), value: 'updated_at', ascending: true },
    { label: t('favorites.sort.titleAZ'), value: 'anime_title', ascending: true },
    { label: t('favorites.sort.titleZA'), value: 'anime_title', ascending: false },
    { label: t('favorites.sort.score'), value: 'score', ascending: false },
  ], [t]);

  const flatListRef = React.useRef<FlatList>(null);

  // Walkthrough
  const sortButtonRef = React.useRef<View>(null);
  const advancedFilterRef = React.useRef<View>(null);
  const filterTabsRef = React.useRef<View>(null);
  useWalkthroughTargets('favorites', {
    sortButton: sortButtonRef,
    advancedFilter: advancedFilterRef,
    filterTabs: filterTabsRef,
  });
  useWalkthroughAutoStart('favorites', !loading);

  const fetchFavorites = async () => {
    try {
      const session = await getSessionOfflineAware();

      if (!session) {
        // Guest: their on-device list only, never a previous user's data
        const guestList = await getGuestList();
        setFavorites(guestList.filter(item => item.is_favorite) as AnimeListItem[]);
        setLoading(false);
        setRefreshing(false);
        return;
      }

      const userId = session.user.id;
      const isFavorite = (row: ListRow) => !!row.is_favorite;

      // Saved copy first: the tab opens instantly and works offline
      const cached = await getCachedListRows(userId, isFavorite);
      const canQueryServer = isOnlineNow() && !isUsingStoredSession();
      if (cached.length || !canQueryServer) {
        setFavorites(cached as AnimeListItem[]);
        setLoading(false);
      }
      if (!canQueryServer) return;

      await waitForGuestMigration();
      // Queued offline changes go first, so the server's answer already includes them
      await flushListOutbox(userId).catch(() => { });

      // Fetch ALL favorites (no filtering by status or sort in DB)
      const { data, error } = await supabase
        .from('user_anime_list')
        .select('*')
        .eq('user_id', userId)
        .eq('is_favorite', true);

      if (error) throw error;

      await cacheListRows(userId, data || [], isFavorite);
      setFavorites((await withPendingChanges(userId, data || [], isFavorite)) as AnimeListItem[]);
    } catch (error) {
      console.error('Error fetching favorites:', error);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useFocusEffect(
    useCallback(() => {
      fetchFavorites();

      return () => {
        setIsSearchVisible(false);
        setSearchQuery('');
        Keyboard.dismiss();
      };
    }, []) // Removed dependencies to prevent re-fetching on local state changes
  );

  // Refetch when the user signs in or out while this tab is mounted (focus handles the first load)
  const lastUserIdRef = React.useRef(authSession?.user?.id);
  useEffect(() => {
    if (lastUserIdRef.current === authSession?.user?.id) return;
    lastUserIdRef.current = authSession?.user?.id;
    fetchFavorites();
  }, [authSession?.user?.id]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchFavorites();
  };

  useOnReconnect(() => fetchFavorites());

  const filters = [
    { label: t('favorites.filters.all'), value: 'all' },
    { label: t('favorites.filters.watching'), value: 'watching' },
    { label: t('favorites.filters.completed'), value: 'completed' },
    { label: t('favorites.filters.planToWatch'), value: 'plan_to_watch' }
  ];

  const filteredFavorites = React.useMemo(() => {
    let result = [...favorites];

    // 1. Status Filter
    if (activeFilter !== 'all') {
      result = result.filter(item => item.status === activeFilter);
    }

    // 2. Search Filter
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      result = result.filter(item => item.anime_title.toLowerCase().includes(q));
    }

    // 3. Combined filters (premium)
    if (listTools.enabled && !listTools.locked) {
      result = applyAdvancedFilters(result, advancedFilters);
    }

    // 4. Sorting
    result.sort((a: any, b: any) => {
      let valA = a[sortBy];
      let valB = b[sortBy];

      // Handle nulls/undefined safely
      if (valA === undefined || valA === null) valA = '';
      if (valB === undefined || valB === null) valB = '';

      if (typeof valA === 'string') valA = valA.toLowerCase();
      if (typeof valB === 'string') valB = valB.toLowerCase();

      if (valA < valB) return sortAscending ? -1 : 1;
      if (valA > valB) return sortAscending ? 1 : -1;
      return 0;
    });

    return result;
  }, [favorites, activeFilter, searchQuery, sortBy, sortAscending, advancedFilters, listTools.enabled, listTools.locked]);

  const genreOptions = React.useMemo(() => distinctValues(favorites.map(f => f.genres)), [favorites]);
  const tagOptions = React.useMemo(() => distinctValues(favorites.map(f => f.tags)), [favorites]);

  const openFilterSheet = () => {
    setFilterSheetVisible(true);
    // Year / genre filters need the cached metadata: fill older entries first (one AniList request per 50)
    const userId = authSession?.user?.id;
    if (userId && !listTools.locked && favorites.some(f => f.genres == null)) {
      backfillListMetadata(userId)
        .then(count => { if (count > 0) fetchFavorites(); })
        .catch(e => console.warn('Metadata backfill failed:', e));
    }
  };

  const applyFilters = (next: AdvancedFilters) => {
    setAdvancedFilters(next);
    analytics.track('list_filters_applied', { active: countActiveFilters(next) });
  };

  const handleCardPress = (id: string) => {
    router.push(`/anime/${id}`);
  };

  const applySort = (field: string, ascending: boolean) => {
    setSortBy(field);
    setSortAscending(ascending);
    setModalVisible(false);
  };

  const renderFilter = ({ item }: { item: { label: string, value: string } }) => {
    const isActive = activeFilter === item.value;
    return (
      <TouchableOpacity
        style={[
          styles.filterPill,
          {
            backgroundColor: isActive ? '#FACC15' : colors.card,
            borderColor: isActive ? '#FACC15' : colors.border
          }
        ]}
        onPress={() => {
          // setLoading(true); // No longer needed for local filtering
          setActiveFilter(item.value);
        }}
      >
        <Text style={[
          styles.filterText,
          { color: isActive ? '#000000' : colors.subtext, fontWeight: isActive ? '700' : '500' }
        ]}>
          {item.label}
        </Text>
      </TouchableOpacity>
    );
  };

  const renderCard = ({ item }: { item: AnimeListItem }) => {
    const animeAdapter: any = {
      mal_id: item.anime_id,
      title: item.anime_title,
      title_english: item.anime_title,
      images: { jpg: { large_image_url: item.anime_image } },
      episodes: item.total_episodes,
      score: item.score,
      type: 'TV'
    };
    return (
      <AnimeCard
        anime={animeAdapter as any}
        onPress={() => handleCardPress(item.anime_id)}
        numColumns={numColumns}
      />
    );
  };

  // --- Fixed Header Logic ---
  const toggleSearch = () => {
    if (isSearchVisible) {
      setIsSearchVisible(false);
      setSearchQuery('');
      Keyboard.dismiss();
    } else {
      setIsSearchVisible(true);
      setTimeout(() => searchInputRef.current?.focus(), 100);
    }
  };

  const scrollToTop = () => {
    flatListRef.current?.scrollToOffset({ offset: 0, animated: true });
  };

  const FixedHeader = () => (
    <View style={[styles.fixedHeader, { paddingTop: insets.top + 2, backgroundColor: colors.background, paddingBottom: 0 }]}>
      {isSearchVisible ? (
        <View style={styles.searchHeaderContainer}>
          <View style={[styles.searchBar, { backgroundColor: colors.card, shadowColor: '#000' }]}>
            <Ionicons name="search-outline" size={20} color={colors.subtext} style={{ marginRight: 8 }} />
            <TextInput
              ref={searchInputRef}
              style={[styles.searchInput, { color: colors.text }]}
              placeholder={t('favorites.searchPlaceholder')}
              placeholderTextColor={colors.subtext}
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
            <TouchableOpacity onPress={toggleSearch} style={{ padding: 4 }}>
              <Ionicons name="close" size={24} color={colors.text} />
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <>
          <TouchableOpacity style={styles.headerLeft} onPress={scrollToTop}>
            <Image
              source={require('../../assets/images/header-logo.png')}
              style={styles.headerLogo}
              resizeMode="contain"
            />
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={[styles.headerBrandText, { color: colors.text, marginLeft: 0 }]}>FAVORI</Text>
              <Text style={[styles.headerBrandText, { color: '#FACC15', marginLeft: 0 }]}>TES</Text>
            </View>
          </TouchableOpacity>

          <View style={styles.headerRight}>
            <TouchableOpacity style={styles.iconButton} onPress={toggleSearch}>
              <Ionicons name="search-outline" size={24} color={colors.text} />
            </TouchableOpacity>
            <TouchableOpacity style={styles.iconButton} onPress={toggleTheme}>
              <Ionicons name={isDark ? "sunny-outline" : "moon-outline"} size={24} color={colors.text} />
            </TouchableOpacity>
            <TouchableOpacity style={styles.profileButton} onPress={() => requireAuth('profile', () => router.push('/(tabs)/profile'))}>
              <HeaderAvatar uri={avatarUrl} />
            </TouchableOpacity>
          </View>
        </>
      )}
    </View>
  );

  const getSortLabel = () => {
    const opt = sortOptions.find(o => o.value === sortBy && o.ascending === sortAscending);
    return opt ? opt.label : t('favorites.sort.title');
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {FixedHeader()}

      {/* Sort & Filter Section (Above Tabs) */}
      <View style={{ paddingTop: 10 }}>
        {/* Sort Row */}
        <View style={styles.sortRowContainer}>
          <Text style={[styles.sectionTitle, { color: colors.text, flex: 1 }]}>{t('favorites.lists')}</Text>
          <TouchableOpacity
            ref={sortButtonRef as any}
            {...({ collapsable: false } as any)}
            style={[styles.sortButton, { borderColor: colors.border, backgroundColor: colors.card }]}
            onPress={() => setModalVisible(true)}
          >
            <Feather name="filter" size={14} color={colors.subtext} />
            <Text style={[styles.sortButtonText, { color: colors.subtext }]}>{getSortLabel()}</Text>
            <Feather name="chevron-down" size={14} color={colors.subtext} />
          </TouchableOpacity>
          {listTools.enabled && !!authSession && (
            <TouchableOpacity
              ref={advancedFilterRef as any}
              {...({ collapsable: false } as any)}
              style={[
                styles.advancedFilterButton,
                { borderColor: activeAdvancedCount ? colors.primary : colors.border, backgroundColor: colors.card },
              ]}
              onPress={openFilterSheet}
              accessibilityLabel={t('listTools.filtersTitle')}
            >
              <Ionicons name="options-outline" size={18} color={activeAdvancedCount ? colors.primary : colors.subtext} />
              {activeAdvancedCount > 0 && (
                <View style={[styles.filterBadge, { backgroundColor: colors.primary }]}>
                  <Text style={styles.filterBadgeText}>{activeAdvancedCount}</Text>
                </View>
              )}
            </TouchableOpacity>
          )}
        </View>

        {/* Filter Tabs */}
        <View ref={filterTabsRef} collapsable={false} style={styles.filterContainer}>
          <FlatList
            data={filters}
            renderItem={renderFilter}
            keyExtractor={(item) => item.value}
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 20 }}
          />
        </View>
      </View>

      {/* Grid Content */}
      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#FACC15" />
        </View>
      ) : (
        <FlatList
          ref={flatListRef}
          data={filteredFavorites}
          renderItem={renderCard}
          key={`grid-${numColumns}`}
          keyExtractor={(item) => item.id}
          numColumns={numColumns}
          columnWrapperStyle={styles.columnWrapper}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#FACC15" />
          }
          ListHeaderComponent={!authSession && favorites.length > 0 ? <GuestListBanner /> : null}
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Ionicons name={searchQuery ? "search" : "heart-dislike-outline"} size={48} color={colors.subtext} />
              <Text style={[styles.emptyText, { color: colors.subtext }]}>
                {searchQuery ? t('favorites.noFavoritesFound') : t('favorites.noFavoritesYet')}
              </Text>
              {!searchQuery && (
                <Text style={[styles.emptySubText, { color: colors.subtext }]}>{t('favorites.addFavoritesDesc')}</Text>
              )}
            </View>
          }
        />
      )}

      <AdvancedFilterSheet
        visible={filterSheetVisible}
        value={advancedFilters}
        genreOptions={genreOptions}
        tagOptions={tagOptions}
        onApply={applyFilters}
        onClose={() => setFilterSheetVisible(false)}
      />

      {/* Sorting Modal */}
      <Modal
        visible={modalVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setModalVisible(false)}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setModalVisible(false)}
        >
          <View style={[styles.modalContent, { backgroundColor: colors.card }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.text }]}>{t('favorites.sort.title')}</Text>
              <TouchableOpacity onPress={() => setModalVisible(false)}>
                <Ionicons name="close" size={24} color={colors.text} />
              </TouchableOpacity>
            </View>

            {sortOptions.map((option, index) => {
              const isActive = sortBy === option.value && sortAscending === option.ascending;
              return (
                <TouchableOpacity
                  key={index}
                  style={[
                    styles.sortOption,
                    isActive && { backgroundColor: '#FEF9C3' }
                  ]}
                  onPress={() => applySort(option.value, option.ascending)}
                >
                  <Text style={[
                    styles.sortOptionText,
                    { color: isActive ? '#000' : colors.text }
                  ]}>
                    {option.label}
                  </Text>
                  {isActive && <Ionicons name="checkmark" size={20} color="#CA8A04" />}
                </TouchableOpacity>
              );
            })}
          </View>
        </TouchableOpacity>
      </Modal>

    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  fixedHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingLeft: 4,
    paddingRight: 20,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(0,0,0,0.05)',
    zIndex: 10,
    // Removed fixed height to match index.tsx mechanics
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: 0,
  },
  headerLogo: {
    width: 110,
    height: 70,
    marginRight: -20,
    marginLeft: -10, // Reverted to match Home exactly
  },
  headerBrandText: {
    fontFamily: 'Poppins_700Bold',
    fontSize: 20,
    letterSpacing: 0.5,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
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
  searchHeaderContainer: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    height: '100%',
    paddingVertical: 10,
    paddingLeft: 12,
  },
  searchBar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    borderRadius: 12,
    paddingHorizontal: 12,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  searchInput: {
    flex: 1,
    fontFamily: 'Poppins_500Medium',
    fontSize: 14,
    height: '100%',
  },

  // Sort & Filter Styles
  sortRowContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 18,
    fontFamily: 'Poppins_700Bold',
  },
  sortButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    gap: 6,
  },
  advancedFilterButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  filterBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  filterBadgeText: {
    fontSize: 10,
    fontFamily: 'Poppins_700Bold',
    color: '#111827',
  },
  sortButtonText: {
    fontSize: 12,
    fontFamily: 'Poppins_500Medium',
  },
  filterContainer: {
    marginBottom: 8,
    height: 40,
  },
  filterPill: {
    paddingHorizontal: 20,
    paddingVertical: 8,
    borderRadius: 20,
    marginRight: 10,
    borderWidth: 1,
  },
  filterText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 13,
  },

  listContent: {
    paddingHorizontal: 20,
    paddingBottom: 120,
    minHeight: 300,
    paddingTop: 10,
  },
  columnWrapper: {
    justifyContent: 'space-between',
  },
  signInButton: {
    marginTop: 16,
    paddingHorizontal: 28,
    paddingVertical: 12,
    borderRadius: 24,
  },
  signInButtonText: {
    color: '#000',
    fontSize: 15,
    fontFamily: 'Poppins_600SemiBold',
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 60,
  },
  emptyText: {
    fontSize: 18,
    fontFamily: 'Poppins_600SemiBold',
    marginTop: 12,
  },
  emptySubText: {
    fontSize: 14,
    fontFamily: 'Poppins_500Medium',
    textAlign: 'center',
    marginTop: 4,
    maxWidth: 250,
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
    maxHeight: '50%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
  },
  modalTitle: {
    fontSize: 18,
    fontFamily: 'Poppins_600SemiBold',
  },
  sortOption: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  sortOptionText: {
    fontSize: 16,
    fontFamily: 'Poppins_500Medium',
  },
});
