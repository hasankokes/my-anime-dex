import React, { useState, useCallback, useRef, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Image,
  TouchableOpacity,
  Dimensions,
  ActivityIndicator,
  RefreshControl,
  TextInput,
  Alert,
  Keyboard
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../../lib/supabase';
import { AnimeListItem } from '../../types';
import { useFocusEffect, useRouter } from 'expo-router';
import { useTheme } from '../../context/ThemeContext';
import { HeaderAvatar } from '../../components/HeaderAvatar';
import { useWalkthroughTargets, useWalkthroughAutoStart } from '../../context/WalkthroughContext';
import { useAuth } from '../../context/AuthProvider';
import { useLanguage } from '../../context/LanguageContext';
import { useRequireAuth } from '../../hooks/useRequireAuth';
import { getGuestList, saveGuestEntry, waitForGuestMigration } from '../../lib/guestList';
import { GuestListBanner } from '../../components/GuestListBanner';
import { cacheListRows, flushListOutbox, getCachedListRows, ListRow, updateListRow, withPendingChanges } from '../../lib/listSync';
import { isOnlineNow } from '../../lib/connectivity';
import { getSessionOfflineAware, isUsingStoredSession } from '../../lib/session';
import { useOnReconnect } from '../../context/NetworkContext';

const { width } = Dimensions.get('window');

const WatchingListItem = ({
  item,
  onPress,
  onIncrement,
  onDecrement,
  episodeControlsRef,
}: {
  item: AnimeListItem;
  onPress: () => void;
  onIncrement: () => void;
  onDecrement: () => void;
  episodeControlsRef?: React.RefObject<View | null>;
}) => {
  const { colors } = useTheme();

  const percentage = item.total_episodes > 0
    ? Math.round((item.current_episode / item.total_episodes) * 100)
    : 0;

  return (
    <TouchableOpacity
      style={[styles.card, { backgroundColor: colors.card }]}
      activeOpacity={0.9}
      onPress={onPress}
    >
      <Image source={{ uri: item.anime_image }} style={styles.cardImage} />

      <View style={styles.cardContent}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={[styles.title, { color: colors.text, flexShrink: 1 }]} numberOfLines={1}>{item.anime_title}</Text>
          {(item as any).__pending && (
            // Saved on this device, waiting for a connection to sync
            <View style={styles.pendingBadge} accessibilityLabel="pending sync">
              <Ionicons name="cloud-upload-outline" size={14} color="#000" />
            </View>
          )}
        </View>
        <Text style={styles.episodeInfo} numberOfLines={1}>
          Ep {item.current_episode} / {item.total_episodes || '?'}
        </Text>

        <View style={styles.progressRow}>
          <View ref={episodeControlsRef} collapsable={false} style={{ flexDirection: 'row', alignItems: 'center' }}>
            <TouchableOpacity
              onPress={onDecrement}
              style={styles.controlButton}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <Ionicons name="remove-circle-outline" size={24} color={colors.text} />
            </TouchableOpacity>

            <Text style={[styles.currentEpisode, { color: colors.text, marginHorizontal: 8 }]}>
              Episode {item.current_episode}
            </Text>

            <TouchableOpacity
              onPress={onIncrement}
              style={styles.controlButton}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <Ionicons name="add-circle-outline" size={24} color={colors.text} />
            </TouchableOpacity>
          </View>
          <Text style={[styles.percentage, { color: colors.subtext }]}>{percentage}%</Text>
        </View>

        <View style={[styles.progressBarBackground, { backgroundColor: colors.border }]}>
          <View style={[styles.progressBarFill, { width: `${percentage}%` }]} />
        </View>
      </View>
    </TouchableOpacity>
  );
};

export default function WatchingScreen() {
  const router = useRouter();
  const { colors, toggleTheme, isDark } = useTheme(); // Added toggleTheme, isDark
  const insets = useSafeAreaInsets(); // Added insets
  const { session: authSession } = useAuth();
  const { t } = useLanguage();
  const requireAuth = useRequireAuth();
  const [watchingList, setWatchingList] = useState<AnimeListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const flatListRef = React.useRef<FlatList>(null); // Added ref
  // Search State
  const [isSearchVisible, setIsSearchVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = React.useRef<TextInput>(null);

  // Walkthrough (only once there is a card to point at)
  const episodeControlsRef = useRef<View>(null);
  useWalkthroughTargets('watching', { episodeControls: episodeControlsRef });
  useWalkthroughAutoStart('watching', !loading && watchingList.length > 0);

  // Filtered List
  const filteredList = watchingList.filter(item =>
    item.anime_title.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const toggleSearch = () => {
    if (isSearchVisible) {
      // Close search
      setIsSearchVisible(false);
      setSearchQuery('');
      Keyboard.dismiss();
    } else {
      // Open search
      setIsSearchVisible(true);
      // Wait for render then focus
      setTimeout(() => searchInputRef.current?.focus(), 100);
    }
  };

  const fetchData = async () => {
    try {
      const session = await getSessionOfflineAware();
      if (!session) {
        // Guest: their on-device list only, never a previous user's data
        const guestList = await getGuestList();
        setWatchingList(guestList.filter(item => item.status === 'watching') as AnimeListItem[]);
        setAvatarUrl(null);
        return;
      }

      const userId = session.user.id;
      const isWatching = (row: ListRow) => row.status === 'watching';
      const byRecent = (a: any, b: any) => String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? ''));

      // Saved copy first: the tab opens instantly and works offline
      const cached = await getCachedListRows(userId, isWatching);
      const canQueryServer = isOnlineNow() && !isUsingStoredSession();
      if (cached.length || !canQueryServer) setWatchingList((cached as AnimeListItem[]).sort(byRecent));
      if (!canQueryServer) return;

      await waitForGuestMigration();
      // Queued offline changes go first, so the server's answer already includes them
      await flushListOutbox(userId).catch(() => { });
      const { data: animeData, error: animeError } = await supabase
        .from('user_anime_list')
        .select('*')
        .eq('user_id', userId)
        .eq('status', 'watching')
        .order('updated_at', { ascending: false });

      if (animeError) throw animeError;
      await cacheListRows(userId, animeData || [], isWatching);
      const rows = await withPendingChanges(userId, animeData || [], isWatching);
      setWatchingList((rows as AnimeListItem[]).sort(byRecent));

      const { data: profileData } = await supabase
        .from('profiles')
        .select('avatar_url')
        .eq('id', session.user.id)
        .single();

      if (profileData) {
        setAvatarUrl(profileData.avatar_url);
      }
    } catch (error) {
      console.error('Error fetching watching list:', error);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  // Refetch when the user signs in or out while this tab is mounted (focus handles the first load)
  const lastUserIdRef = React.useRef(authSession?.user?.id);
  useEffect(() => {
    if (lastUserIdRef.current === authSession?.user?.id) return;
    lastUserIdRef.current = authSession?.user?.id;
    fetchData();
  }, [authSession?.user?.id]);

  useFocusEffect(
    useCallback(() => {
      fetchData();

      return () => {
        setIsSearchVisible(false);
        setSearchQuery('');
        Keyboard.dismiss();
      };
    }, [])
  );

  const onRefresh = () => {
    setRefreshing(true);
    fetchData();
  };

  useOnReconnect(() => fetchData());

  const handleCardPress = (item: AnimeListItem) => {
    router.push({
      pathname: '/anime/[id]',
      params: {
        id: item.anime_id,
        title: item.anime_title,
        image: item.anime_image,
        totalEpisodes: item.total_episodes
      }
    });
  };

  const updateEpisode = async (item: AnimeListItem, change: number) => {
    const newEpisode = item.current_episode + change;

    // Validation
    if (newEpisode < 0) return;
    if (item.total_episodes && newEpisode > item.total_episodes) return;

    const isCompleted = item.total_episodes && newEpisode === item.total_episodes;

    // Optimistic Update
    const oldList = [...watchingList];

    if (isCompleted) {
      setWatchingList(prev => prev.filter(i => i.id !== item.id));
    } else {
      setWatchingList(prev => prev.map(i =>
        i.id === item.id
          ? { ...i, current_episode: newEpisode }
          : i
      ));
    }

    try {
      const updateData: any = {
        current_episode: newEpisode,
        updated_at: new Date().toISOString()
      };

      if (isCompleted) {
        updateData.status = 'completed';
      }

      if (!authSession) {
        await saveGuestEntry({ anime_id: item.anime_id, ...updateData });
        return;
      }

      // Without a connection the change is queued and sent later (lib/listSync)
      const queued = await updateListRow(authSession.user.id, item.anime_id, updateData);
      // Saved on the device only for now: show the "waiting to sync" mark on the card
      if (queued && !isCompleted) {
        setWatchingList(prev => prev.map(i => (i.id === item.id ? { ...i, __pending: true } as AnimeListItem : i)));
      }
    } catch (error) {
      console.error('Error updating episode:', error);
      Alert.alert(t('common.error'), t('offline.updateFailed'));
      setWatchingList(oldList); // Revert
    }
  };

  const renderItem = ({ item, index }: { item: AnimeListItem; index: number }) => {
    return (
      <WatchingListItem
        item={item}
        onPress={() => handleCardPress(item)}
        onIncrement={() => updateEpisode(item, 1)}
        onDecrement={() => updateEpisode(item, -1)}
        episodeControlsRef={index === 0 ? episodeControlsRef : undefined}
      />
    );
  };

  const scrollToTop = () => {
    flatListRef.current?.scrollToOffset({ offset: 0, animated: true });
  };

  // --- Fixed Header Component ---
  const FixedHeader = () => (
    <View style={[styles.fixedHeader, { paddingTop: insets.top + 2, backgroundColor: colors.background, paddingBottom: 0 }]}>
      {isSearchVisible ? (
        // Search Mode Header
        <View style={styles.searchHeaderContainer}>
          <View style={[styles.searchBar, { backgroundColor: colors.card, shadowColor: '#000' }]}>
            <Ionicons name="search-outline" size={20} color={colors.subtext} style={{ marginRight: 8 }} />
            <TextInput
              ref={searchInputRef}
              style={[styles.searchInput, { color: colors.text }]}
              placeholder="Search watching..."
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
          {/* Left: Logo + Brand */}
          <TouchableOpacity style={styles.headerLeft} onPress={scrollToTop}>
            <Image
              source={require('../../assets/images/header-logo.png')}
              style={styles.headerLogo}
              resizeMode="contain"
            />
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={[styles.headerBrandText, { color: colors.text, marginLeft: 0 }]}>WATCH</Text>
              <Text style={[styles.headerBrandText, { color: '#FACC15', marginLeft: 0 }]}>ING</Text>
            </View>
          </TouchableOpacity>

          {/* Right: Controls */}
          <View style={styles.headerRight}>
            {/* Search Icon */}
            <TouchableOpacity style={styles.iconButton} onPress={toggleSearch}>
              <Ionicons name="search-outline" size={24} color={colors.text} />
            </TouchableOpacity>

            {/* Theme Toggle */}
            <TouchableOpacity style={styles.iconButton} onPress={toggleTheme}>
              <Ionicons name={isDark ? "sunny-outline" : "moon-outline"} size={24} color={colors.text} />
            </TouchableOpacity>

            {/* Profile */}
            <TouchableOpacity style={styles.profileButton} onPress={() => requireAuth('profile', () => router.push('/(tabs)/profile'))}>
              <HeaderAvatar uri={avatarUrl} />
            </TouchableOpacity>
          </View>
        </>
      )}
    </View>
  );

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {FixedHeader()}

      {/* List */}
      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#FACC15" />
        </View>
      ) : (
        <FlatList
          ref={flatListRef}
          data={filteredList} // Use filtered list
          renderItem={renderItem}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#FACC15" />
          }
          ListHeaderComponent={!authSession && watchingList.length > 0 ? <GuestListBanner /> : null}
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Ionicons name={searchQuery ? "search" : "play-circle-outline"} size={48} color={colors.subtext} />
              <Text style={[styles.emptyText, { color: colors.subtext }]}>
                {searchQuery ? t('watchingTab.noResults') : t('watchingTab.emptyTitle')}
              </Text>
              {!searchQuery && (
                <Text style={[styles.emptySubText, { color: colors.subtext }]}>{t('watchingTab.emptyDesc')}</Text>
              )}
            </View>
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  pendingBadge: {
    backgroundColor: '#FACC15',
    borderRadius: 10,
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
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
    // Removed fixed height to match index.tsx mechanics (padding + content)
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
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: 0,
  },
  headerLogo: {
    width: 110,
    height: 70,
    marginRight: -20,
    marginLeft: -10, // Reverted to -10 now that padding is corrected
  },
  headerBrandText: {
    fontFamily: 'Poppins_700Bold',
    fontSize: 20, // Matched to Home screen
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
  listContent: {
    paddingHorizontal: 20,
    paddingBottom: 120,
    minHeight: 300,
    paddingTop: 10,
  },
  card: {
    flexDirection: 'row',
    borderRadius: 24,
    padding: 12,
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 12,
    elevation: 3,
    alignItems: 'center',
  },
  cardImage: {
    width: 100,
    height: 100,
    borderRadius: 16,
    backgroundColor: '#374151',
  },
  cardContent: {
    flex: 1,
    marginLeft: 16,
    justifyContent: 'center',
    paddingRight: 4,
  },
  controlButton: {
    padding: 0,
  },
  title: {
    fontSize: 14,
    fontFamily: 'Poppins_600SemiBold',
    marginBottom: 4,
  },
  episodeInfo: {
    fontSize: 12,
    fontFamily: 'Poppins_500Medium',
    color: '#FACC15',
    marginBottom: 12,
  },
  progressRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  currentEpisode: {
    fontSize: 12,
    fontFamily: 'Poppins_600SemiBold',
    marginRight: 8,
  },
  percentage: {
    fontSize: 12,
    fontFamily: 'Poppins_500Medium',
  },
  progressBarBackground: {
    height: 6,
    borderRadius: 3,
    width: '100%',
    overflow: 'hidden',
  },
  progressBarFill: {
    height: '100%',
    backgroundColor: '#FACC15',
    borderRadius: 3,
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
});
