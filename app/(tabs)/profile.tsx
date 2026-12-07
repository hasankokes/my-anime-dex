import React, { useState, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Image,
  ScrollView,
  Alert,
  Modal,
  TextInput,
  ActivityIndicator,
  Platform,
  KeyboardAvoidingView
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import { supabase } from '../../lib/supabase';
import { Profile, UserAnimeStats } from '../../types';
import { useTheme } from '../../context/ThemeContext';
import * as ImagePicker from 'expo-image-picker';
import { LinearGradient } from 'expo-linear-gradient';
import { getRank } from '../../lib/levelSystem';
import { LevelProgress, LevelUpModal, RankBadge, RankLadderSheet } from '../../components/Level/LevelComponents';
import { useLevelUp } from '../../hooks/useLevelUp';
import { useLanguage } from '../../context/LanguageContext';
import { useAuth } from '../../context/AuthProvider';
import { useFeature, usePremium } from '../../hooks/usePremium';
import { loadUserStats, parseStatsCard, UserStats } from '../../services/statsService';
import { ProfileStatsCard } from '../../components/Stats/ProfileStatsCard';
import { useCosmetics } from '../../context/CosmeticsProvider';
import { useAppConfig } from '../../context/AppConfigProvider';
import { AvatarCutout, AvatarFrame, CUTOUT_WIDTH, DecoratedName, hasBanner, ProfileBanner } from '../../components/Profile/ProfileDecorations';
import { Top10Showcase } from '../../components/Profile/Top10Showcase';
import { ContentCardSlot } from '../../components/ContentCard/ContentCardSlot';
import { analytics } from '../../lib/analytics';
import { signOutGoogleNative } from '../../lib/googleAuth';
import { openStoreReviewPage } from '../../lib/reviewPrompt';
import { adsPrivacyOptionsRequired, showAdsPrivacyOptions } from '../../lib/adsConsent';

import { ThemedSwitch } from '../../components/ThemedSwitch';
import { RecapHomeBanner } from '../../components/Recap/RecapHomeBanner';
import { useRecapYear } from '../../hooks/useRecapYear';
export default function ProfileScreen() {
  const router = useRouter();
  const { colors, isDark, toggleTheme } = useTheme();
  const { t, language } = useLanguage();
  const { signOut, refreshProfile, status } = useAuth();
  const { isPremium, openPaywall } = usePremium();
  const statsFeature = useFeature('premium_stats');
  // EEA/UK/CH users who got the ads consent message must be able to change their choice
  const [adsPrivacyRow, setAdsPrivacyRow] = useState(false);
  useEffect(() => { adsPrivacyOptionsRequired().then(setAdsPrivacyRow); }, []);
  const recapYear = useRecapYear();
  const cosmetics = useCosmetics();
  const { config: appConfig } = useAppConfig();
  const decor = cosmetics.myDecor;
  // Premium avatar ring only when a frame is picked (the old purple ring is the "Amethyst" frame now)
  const frameColors = isPremium ? decor.frameColors : null;
  const FRAME_WIDTH = 8;
  const bannerOn = hasBanner(decor);
  // Avatar block height; the banner overlaps half of it (+ the info container's top margin)
  const avatarBlock = 100 + (frameColors ? FRAME_WIDTH * 2 : 0) + (bannerOn ? CUTOUT_WIDTH * 2 : 0);
  const [cardStats, setCardStats] = useState<UserStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [stats, setStats] = useState<UserAnimeStats>({
    watched_count: 0,
    watching_count: 0,
    favorites_count: 0,
    days_watched: 0
  });

  // Edit State
  const [isEditing, setIsEditing] = useState(false);
  const [isAvatarModalVisible, setIsAvatarModalVisible] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [uploading, setUploading] = useState(false);
  const [randomAvatars, setRandomAvatars] = useState<string[]>([]);
  const [loadingAvatars, setLoadingAvatars] = useState(false);
  const [rankLadderVisible, setRankLadderVisible] = useState(false);
  const levelUp = useLevelUp();

  useFocusEffect(
    useCallback(() => {
      fetchProfile();
    }, [])
  );

  // Profile is for signed-in users only: after logout, account deletion or an expired session
  // the user continues as a guest on Home.
  useEffect(() => {
    if (status === 'guest') router.replace('/(tabs)');
  }, [status]);



  const fetchProfile = async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();

      if (!session) {
        setProfile({
          id: 'mock-id',
          username: 'Otaku_King_99',
          avatar_url: 'https://images.unsplash.com/photo-1565588383637-643334c4d9fa?q=80&w=400&auto=format&fit=crop',
          level: 42,
          xp: 1870, // Mock XP
          member_since: new Date().toISOString(),
          is_pro: false // Default to false for mock
        });
        setStats({
          watched_count: 1240,
          watching_count: 5,
          favorites_count: 35,
          days_watched: 12
        });
        setLoading(false);
        return;
      }

      const { data: profileData, error: profileError } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', session.user.id)
        .single();

      if (profileError && profileError.code !== 'PGRST116') throw profileError;

      const { count: watchedCount } = await supabase
        .from('user_anime_list')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', session.user.id)
        .eq('status', 'completed');

      const { count: watchingCount } = await supabase
        .from('user_anime_list')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', session.user.id)
        .eq('status', 'watching');

      const { count: favCount } = await supabase
        .from('user_anime_list')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', session.user.id)
        .eq('is_favorite', true);

      if (profileData) {
        setProfile(profileData);
        levelUp.check(session.user.id, profileData.level || 1);
        if (parseStatsCard(profileData.stats_card).enabled) {
          loadUserStats(session.user.id).then(setCardStats).catch(() => setCardStats(null));
        } else {
          setCardStats(null);
        }
        setStats({
          watched_count: watchedCount || 0,
          watching_count: watchingCount || 0,
          favorites_count: favCount || 0,
          days_watched: 12
        });
      }
    } catch (error) {
      if (error instanceof Error) {

      }
    } finally {
      setLoading(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await signOut(); // Use the context signOut which clears local state immediately
      router.replace('/(tabs)'); // Continue as a guest on Home
    } catch (error) {
      if (error instanceof Error) {
        Alert.alert('Error', error.message);
      }
    }
  };

  const startEditing = () => {
    setNewUsername(profile?.username || '');
    setIsEditing(true);
  };

  const pickImage = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });

      if (!result.canceled) {
        setIsAvatarModalVisible(false); // Close modal if open
        uploadAvatar(result.assets[0].uri);
      }
    } catch (error) {
      Alert.alert('Error', 'Error picking image');
    }
  };

  const takePhoto = async () => {
    try {
      const permissionResult = await ImagePicker.requestCameraPermissionsAsync();

      if (permissionResult.granted === false) {
        Alert.alert('Permission Required', 'You need to allow access to your camera to take photos.');
        return;
      }

      const result = await ImagePicker.launchCameraAsync({
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });

      if (!result.canceled) {
        setIsAvatarModalVisible(false);
        uploadAvatar(result.assets[0].uri);
      }
    } catch (error) {
      Alert.alert('Error', 'Error taking photo');
    }
  };

  const fetchRandomCharacters = async () => {
    try {
      setLoadingAvatars(true);
      // Random page between 1 and 50 (top 1000 characters) to ensure quality
      const randomPage = Math.floor(Math.random() * 50) + 1;

      const { fetchCharacterImages } = await import('../../services/anilist/api');
      const characters = await fetchCharacterImages(randomPage, 20);
      setRandomAvatars(characters.slice(0, 9));
    } catch (error) {
      console.warn('[Profile] Error fetching character avatars:', error);
    } finally {
      setLoadingAvatars(false);
    }
  };

  const openAvatarModal = () => {
    setIsAvatarModalVisible(true);
    fetchRandomCharacters();
  };

  const selectPredefinedAvatar = async (url: string) => {
    try {
      setUploading(true);
      setIsAvatarModalVisible(false);
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('No user on the session!');

      // Update profile with new avatar URL
      const { error: updateError } = await supabase
        .from('profiles')
        .update({ avatar_url: url })
        .eq('id', session.user.id);

      if (updateError) throw updateError;

      analytics.track('profile_edited', { field: 'avatar', avatar_source: 'predefined' });
      setProfile(prev => prev ? { ...prev, avatar_url: url } : null);
      await refreshProfile(); // Refresh global state
      Alert.alert('Success', 'Profile picture updated!');

    } catch (error) {
      Alert.alert('Error', (error as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const uploadAvatar = async (uri: string) => {
    try {
      setUploading(true);
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('No user on the session!');

      const response = await fetch(uri);
      const blob = await response.blob();
      const arrayBuffer = await new Response(blob).arrayBuffer();

      const fileExt = uri.split('.').pop()?.toLowerCase() || 'jpg';
      const fileName = `${session.user.id}/${Date.now()}.${fileExt}`;
      const filePath = `${fileName}`;

      const { error: uploadError } = await supabase.storage
        .from('avatars')
        .upload(filePath, arrayBuffer, {
          contentType: blob.type,
          upsert: true,
        });

      if (uploadError) throw uploadError;

      const { data } = supabase.storage.from('avatars').getPublicUrl(filePath);

      // Update profile with new avatar URL
      const { error: updateError } = await supabase
        .from('profiles')
        .update({ avatar_url: data.publicUrl })
        .eq('id', session.user.id);

      if (updateError) throw updateError;

      analytics.track('profile_edited', { field: 'avatar', avatar_source: 'upload' });
      setProfile(prev => prev ? { ...prev, avatar_url: data.publicUrl } : null);
      await refreshProfile(); // Refresh global state
      Alert.alert('Success', 'Profile picture updated!');

    } catch (error) {
      Alert.alert('Error', (error as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const saveProfile = async () => {
    try {
      setLoading(true);
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('No user!');

      if (newUsername.length < 3) {
        Alert.alert('Error', 'Username must be at least 3 characters');
        return;
      }

      const { error } = await supabase
        .from('profiles')
        .update({ username: newUsername })
        .eq('id', session.user.id);

      if (error) throw error;

      analytics.track('profile_edited', { field: 'username' });
      setProfile(prev => prev ? { ...prev, username: newUsername } : null);
      setIsEditing(false);
      Alert.alert('Success', 'Profile updated!');

    } catch (error) {
      Alert.alert('Error', (error as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteAccount = async () => {
    const performDelete = async () => {
      try {
        setLoading(true);
        const { error } = await supabase.rpc('delete_user_account');

        if (error) throw error;
        analytics.track('account_deleted');
        await analytics.flushNow();

        // Force sign out locally to clear session
        await supabase.auth.signOut();
        await signOutGoogleNative();

        if (Platform.OS === 'web') {
          window.alert('Account deleted successfully. We are sorry to see you go.');
        } else {
          Alert.alert('Account Deleted', 'Your account has been permanently deleted.');
        }
        // The status effect above sends the (now guest) user to Home
      } catch (error) {
        if (Platform.OS === 'web') {
          window.alert(`Error: ${(error as Error).message}`);
        } else {
          Alert.alert('Error', (error as Error).message);
        }
        setLoading(false);
      }
    };

    if (Platform.OS === 'web') {
      if (window.confirm('CRITICAL: Are you sure you want to delete your account? This action is PERMANENT and CANNOT be undone. All your data will be lost forever.')) {
        performDelete();
      }
    } else {
      Alert.alert(
        'Delete Account',
        'CRITICAL: Are you sure you want to delete your account? This action is PERMANENT and CANNOT be undone. All your data will be lost forever.',
        [
          {
            text: 'Cancel',
            style: 'cancel'
          },
          {
            text: 'Delete Account',
            style: 'destructive',
            onPress: performDelete
          }
        ]
      );
    }
  };

  const handleResetProgress = async () => {


    const performReset = async () => {
      try {
        setLoading(true);
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) return;

        const { error } = await supabase
          .from('user_anime_list')
          .delete()
          .eq('user_id', session.user.id);

        if (error) throw error;
        analytics.track('progress_reset');

        if (Platform.OS === 'web') {
          window.alert('Success: Your progress has been reset.');
        } else {
          Alert.alert('Success', 'Your progress has been reset.');
        }
        fetchProfile(); // Refresh stats
      } catch (error) {
        if (Platform.OS === 'web') {
          window.alert(`Error: ${(error as Error).message}`);
        } else {
          Alert.alert('Error', (error as Error).message);
        }
      } finally {
        setLoading(false);
      }
    };

    if (Platform.OS === 'web') {
      if (window.confirm('Are you sure you want to delete all your progress? This will remove all anime from your list, including scores and status. This action cannot be undone.')) {
        performReset();
      }
    } else {
      Alert.alert(
        'Reset Progress',
        'Are you sure you want to delete all your progress? This will remove all anime from your list, including scores and status. This action cannot be undone.',
        [
          {
            text: 'Cancel',
            style: 'cancel'
          },
          {
            text: 'Reset',
            style: 'destructive',
            onPress: performReset
          }
        ]
      );
    }
  };

  const seedSampleData = async () => {
    try {
      setLoading(true);
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        Alert.alert('Error', 'You must be logged in to seed data.');
        return;
      }

      const { count } = await supabase
        .from('user_anime_list')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', session.user.id);

      if (count && count > 0) {
        Alert.alert('Info', 'You already have data in your list.');
        setLoading(false);
        return;
      }

      const sampleData = [
        {
          user_id: session.user.id,
          anime_id: '1',
          anime_title: 'Jujutsu Kaisen',
          anime_image: 'https://images.unsplash.com/photo-1519074069444-1ba4fff66d16?q=80&w=600&auto=format&fit=crop',
          status: 'watching',
          is_favorite: true,
          current_episode: 14,
          total_episodes: 23
        },
        {
          user_id: session.user.id,
          anime_id: '2',
          anime_title: 'Demon Slayer',
          anime_image: 'https://images.unsplash.com/photo-1531746020798-e6953c6e8e04?q=80&w=600&auto=format&fit=crop',
          status: 'watching',
          is_favorite: false,
          current_episode: 5,
          total_episodes: 12
        },
        {
          user_id: session.user.id,
          anime_id: '3',
          anime_title: 'Spy x Family',
          anime_image: 'https://images.unsplash.com/photo-1559583109-3e7968136c99?q=80&w=600&auto=format&fit=crop',
          status: 'watching',
          is_favorite: true,
          current_episode: 22,
          total_episodes: 25
        },
        {
          user_id: session.user.id,
          anime_id: '4',
          anime_title: 'Attack on Titan',
          anime_image: 'https://images.unsplash.com/photo-1541562232579-512a21360020?q=80&w=600&auto=format&fit=crop',
          status: 'completed',
          is_favorite: true,
          current_episode: 89,
          total_episodes: 89
        },
        {
          user_id: session.user.id,
          anime_id: '5',
          anime_title: 'Chainsaw Man',
          anime_image: 'https://images.unsplash.com/photo-1620336655052-b57972f3a260?q=80&w=600&auto=format&fit=crop',
          status: 'plan_to_watch',
          is_favorite: false,
          current_episode: 0,
          total_episodes: 12
        }
      ];

      const { error } = await supabase.from('user_anime_list').insert(sampleData);
      if (error) throw error;
      Alert.alert('Success', 'Sample data added! Check your Favorites and Watching tabs.');
      fetchProfile();
    } catch (error) {
      Alert.alert('Error', (error as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const level = profile?.level || 1;
  const xp = profile?.xp || 0;
  const rank = getRank(level);
  const openRankLadder = () => {
    setRankLadderVisible(true);
    analytics.track('rank_ladder_viewed', { level, rank: rank.id });
  };

  if (loading) {
    return (
      <View style={[styles.loadingContainer, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top']}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>

        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.iconButton}>
            <Ionicons name="chevron-back" size={24} color={colors.text} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: colors.text }]}>{t('tabs.profile')}</Text>

        </View>

        {/* Profile Info */}
        <ProfileBanner decor={decor} overlap={avatarBlock / 2 + 10} />
        <View style={styles.profileInfoContainer}>
          <TouchableOpacity onPress={openAvatarModal} disabled={uploading} style={styles.avatarWrapper}>
            <AvatarCutout active={bannerOn} color={colors.background}>
            <AvatarFrame colors={frameColors} size={FRAME_WIDTH} animation={decor.frameAnimation} animate>
              <View style={[
                styles.avatarContainer,
                {
                  backgroundColor: colors.card,
                  borderColor: rank.colorHex,
                  borderWidth: rank.borderWidth,
                  shadowColor: colors.primary,
                },
                // A premium frame replaces the level ring and the inner gap (the rank badge below still shows the level)
                frameColors && styles.avatarInFrame,
              ]}>
                {uploading ? (
                  <ActivityIndicator size="small" color={colors.primary} style={{ flex: 1 }} />
                ) : (
                  <Image
                    source={{ uri: profile?.avatar_url || 'https://via.placeholder.com/150' }}
                    style={styles.avatar}
                  />
                )}
              </View>
            </AvatarFrame>
            </AvatarCutout>
            <View style={[styles.editBadge, { backgroundColor: colors.border, borderColor: colors.card }]}>
              <MaterialIcons name="camera-alt" size={14} color="#FFFFFF" />
            </View>
          </TouchableOpacity>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <DecoratedName
              name={profile?.username || 'User'}
              decor={decor}
              defaultColor={colors.text}
              style={styles.username}
              badgeSize="md"
            />
            <TouchableOpacity onPress={startEditing}>
              <MaterialIcons name="edit" size={18} color={colors.subtext} />
            </TouchableOpacity>
          </View>

          <View style={{ alignItems: 'center', width: '100%', paddingHorizontal: 40, marginTop: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
              <RankBadge level={level} showLevel onPress={openRankLadder} />
              <TouchableOpacity
                onPress={() => router.push('/leaderboard')}
                style={[styles.leaderboardButton, { backgroundColor: colors.card, borderColor: colors.border }]}
                accessibilityRole="button"
                accessibilityLabel={t('leaderboard.title')}
              >
                <Ionicons name="podium" size={16} color={rank.colorHex} />
              </TouchableOpacity>
            </View>
            <LevelProgress xp={xp} level={level} />
          </View>
        </View>

        {/* Stats card (opens My Stats when that module is on) */}
        <TouchableOpacity
          style={[
            styles.statsContainer,
            statsFeature.enabled && [styles.statsCard, { backgroundColor: colors.card, borderColor: colors.border }],
          ]}
          onPress={() => router.push('/stats')}
          disabled={!statsFeature.enabled}
          activeOpacity={0.7}
          accessibilityRole={statsFeature.enabled ? 'button' : undefined}
          accessibilityLabel={statsFeature.enabled ? t('stats.openCta') : undefined}
        >
          <View style={styles.statsRow}>
          <View style={styles.statItem}>
            <Text style={[styles.statValue, { color: colors.text }]}>{stats.watching_count}</Text>
            <Text style={[styles.statLabel, { color: colors.subtext }]}>{t('profile.stats_watching')}</Text>
          </View>
          <View style={[styles.statDivider, { backgroundColor: colors.border }]} />
          <View style={styles.statItem}>
            <Text style={[styles.statValue, { color: colors.text }]}>{stats.watched_count.toLocaleString()}</Text>
            <Text style={[styles.statLabel, { color: colors.subtext }]}>{t('profile.stats_watched')}</Text>
          </View>
          <View style={[styles.statDivider, { backgroundColor: colors.border }]} />
          <View style={styles.statItem}>
            <Text style={[styles.statValue, { color: colors.text }]}>{stats.favorites_count}</Text>
            <Text style={[styles.statLabel, { color: colors.subtext }]}>{t('profile.stats_favs')}</Text>
          </View>
          </View>
          {statsFeature.enabled && (
            <View style={[styles.statsCta, { borderTopColor: colors.border }]}>
              <View style={styles.statsCtaIcon}>
                <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.primary, opacity: 0.15, borderRadius: 15 }]} />
                <Ionicons name="stats-chart" size={16} color={colors.primary} />
              </View>
              <Text style={[styles.statsCtaText, { color: colors.primary }]}>{t('stats.openCta')}</Text>
              <Ionicons name="chevron-forward" size={18} color={colors.primary} />
            </View>
          )}
        </TouchableOpacity>

        {statsFeature.enabled && isPremium && cardStats && profile && (
          <ProfileStatsCard stats={cardStats} items={parseStatsCard(profile.stats_card).items} />
        )}

        {recapYear != null && (
          <RecapHomeBanner
            year={recapYear}
            source="profile"
            style={{ marginHorizontal: 20, marginTop: 0, marginBottom: 24 }}
            onPress={() => router.push({ pathname: '/recap', params: { source: 'profile' } })}
          />
        )}

        <ContentCardSlot placement="profile" style={{ marginHorizontal: 20, marginBottom: 24 }} />

        {cosmetics.enabled && isPremium && (
          <Top10Showcase entries={cosmetics.top10} onEdit={() => router.push('/profile/top10')} />
        )}



        {/* Subscription Card */}
        {!isPremium && (
          <View style={[styles.subscriptionCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={styles.subHeader}>
              <Ionicons name="star" size={20} color="#FACC15" style={{ marginRight: 8 }} />
              <Text style={[styles.subTitle, { color: colors.text }]}>{t('profile.upgradeTitle')}</Text>
            </View>

            <Text style={[styles.subDescription, { color: colors.subtext }]}>
              {t('profile.upgradeDesc')}
            </Text>

            <TouchableOpacity
              style={styles.upgradeButton}
              onPress={() => openPaywall('profile')}
            >
              <Ionicons name="diamond-outline" size={18} color="#111827" style={{ marginRight: 8 }} />
              <Text style={styles.upgradeButtonText}>{t('profile.upgradeButton')}</Text>
            </TouchableOpacity>


            <View style={styles.decorativeCircle} />
          </View>
        )}

        {/* My Library */}
        <Text style={[styles.sectionHeader, { color: colors.text }]}>{t('profile.myLibrary')}</Text>

        <View style={[styles.settingsContainer, { backgroundColor: colors.card }]}>
          <TouchableOpacity
            style={styles.settingItem}
            onPress={() => router.push('/lists')}
          >
            <View style={styles.settingLeft}>
              <View style={[styles.settingIconContainer, { backgroundColor: colors.border }]}>
                <Ionicons name="albums-outline" size={20} color={colors.text} />
              </View>
              <Text style={[styles.settingLabel, { color: colors.text }]}>{t('profile.myLists')}</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.subtext} />
          </TouchableOpacity>

          <View style={[styles.settingDivider, { backgroundColor: colors.border }]} />

          <TouchableOpacity
            style={styles.settingItem}
            onPress={() => router.push('/profile/reviews')}
          >
            <View style={styles.settingLeft}>
              <View style={[styles.settingIconContainer, { backgroundColor: colors.border }]}>
                <Ionicons name="chatbubble-ellipses-outline" size={20} color={colors.text} />
              </View>
              <Text style={[styles.settingLabel, { color: colors.text }]}>{t('profile.myReviews')}</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.subtext} />
          </TouchableOpacity>
        </View>

        {/* App Settings */}
        <Text style={[styles.sectionHeader, { color: colors.text }]}>{t('settings.title')}</Text>

        <View style={[styles.settingsContainer, { backgroundColor: colors.card }]}>
          <View style={styles.settingItem}>
            <View style={styles.settingLeft}>
              <View style={[styles.settingIconContainer, { backgroundColor: colors.border }]}>
                <Ionicons name={isDark ? "sunny" : "moon"} size={20} color={colors.text} />
              </View>
              <Text style={[styles.settingLabel, { color: colors.text }]}>{t('settings.theme')}</Text>
            </View>
            <ThemedSwitch
              value={isDark}
              onValueChange={toggleTheme}
            />
          </View>

          <View style={[styles.settingDivider, { backgroundColor: colors.border }]} />

          {(appConfig.import || appConfig.premium_backup) && (
            <>
              <TouchableOpacity
                style={styles.settingItem}
                onPress={() => router.push('/settings/data')}
              >
                <View style={styles.settingLeft}>
                  <View style={[styles.settingIconContainer, { backgroundColor: colors.border }]}>
                    <Ionicons name="swap-vertical" size={20} color={colors.text} />
                  </View>
                  <Text style={[styles.settingLabel, { color: colors.text }]}>{t('dataTools.title')}</Text>
                </View>
                <Ionicons name="chevron-forward" size={20} color={colors.subtext} />
              </TouchableOpacity>
              <View style={[styles.settingDivider, { backgroundColor: colors.border }]} />
            </>
          )}

          {cosmetics.enabled && (
            <>
              <TouchableOpacity
                style={styles.settingItem}
                onPress={() => router.push('/settings/appearance')}
              >
                <View style={styles.settingLeft}>
                  <View style={[styles.settingIconContainer, { backgroundColor: colors.border }]}>
                    <Ionicons name="color-palette" size={20} color={colors.text} />
                  </View>
                  <Text style={[styles.settingLabel, { color: colors.text }]}>{t('cosmetics.title')}</Text>
                </View>
                {!isPremium && <Ionicons name="lock-closed" size={16} color={colors.subtext} style={{ marginRight: 6 }} />}
                <Ionicons name="chevron-forward" size={20} color={colors.subtext} />
              </TouchableOpacity>
              <View style={[styles.settingDivider, { backgroundColor: colors.border }]} />
            </>
          )}

          <TouchableOpacity
            style={styles.settingItem}
            onPress={() => router.push('/settings/language')}
          >
            <View style={styles.settingLeft}>
              <View style={[styles.settingIconContainer, { backgroundColor: colors.border }]}>
                <MaterialIcons name="translate" size={20} color={colors.text} />
              </View>
              <View>
                <Text style={[styles.settingLabel, { color: colors.text }]}>{t('settings.language')}</Text>
                <Text style={styles.settingSubLabel}>
                  {
                    {
                      'en': 'English (US)',
                      'tr': 'Türkçe',
                      'ja': '日本語',
                      'ru': 'Русский',
                      'de': 'Deutsch',
                      'es': 'Español',
                      'pt': 'Português',
                      'id': 'Bahasa Indonesia',
                      'hi': 'हिन्दी',
                      'ar': 'العربية',
                      'fr': 'Français',
                      'it': 'Italiano',
                      'pl': 'Polski',
                      'vi': 'Tiếng Việt',
                      'th': 'ไทย'
                    }[language] || 'English (US)'
                  }
                </Text>
              </View>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.subtext} />
          </TouchableOpacity>
        </View>

        {/* Support & Legal */}
        <Text style={[styles.sectionHeader, { color: colors.text }]}>{t('profile.supportAndLegal')}</Text>

        <View style={[styles.settingsContainer, { backgroundColor: colors.card }]}>

          <TouchableOpacity
            style={styles.settingItem}
            onPress={() => router.push('/settings/help')}
          >
            <View style={styles.settingLeft}>
              <View style={[styles.settingIconContainer, { backgroundColor: colors.border }]}>
                <Ionicons name="help-buoy-outline" size={20} color={colors.text} />
              </View>
              <Text style={[styles.settingLabel, { color: colors.text }]}>{t('settings.support')}</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.subtext} />
          </TouchableOpacity>

          {Platform.OS !== 'web' && (
            <>
              <View style={[styles.settingDivider, { backgroundColor: colors.border }]} />

              <TouchableOpacity
                style={styles.settingItem}
                onPress={openStoreReviewPage}
              >
                <View style={styles.settingLeft}>
                  <View style={[styles.settingIconContainer, { backgroundColor: colors.border }]}>
                    <Ionicons name="star-outline" size={20} color={colors.text} />
                  </View>
                  <Text style={[styles.settingLabel, { color: colors.text }]}>{t('settings.rateApp')}</Text>
                </View>
                <Ionicons name="chevron-forward" size={20} color={colors.subtext} />
              </TouchableOpacity>
            </>
          )}

          <View style={[styles.settingDivider, { backgroundColor: colors.border }]} />

          <TouchableOpacity
            style={styles.settingItem}
            onPress={() => router.push('/settings/privacy')}
          >
            <View style={styles.settingLeft}>
              <View style={[styles.settingIconContainer, { backgroundColor: colors.border }]}>
                <Ionicons name="lock-closed-outline" size={20} color={colors.text} />
              </View>
              <Text style={[styles.settingLabel, { color: colors.text }]}>{t('settings.privacy')}</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.subtext} />
          </TouchableOpacity>

          {adsPrivacyRow && (
            <>
              <View style={[styles.settingDivider, { backgroundColor: colors.border }]} />
              <TouchableOpacity style={styles.settingItem} onPress={showAdsPrivacyOptions}>
                <View style={styles.settingLeft}>
                  <View style={[styles.settingIconContainer, { backgroundColor: colors.border }]}>
                    <Ionicons name="shield-checkmark-outline" size={20} color={colors.text} />
                  </View>
                  <Text style={[styles.settingLabel, { color: colors.text }]}>{t('ads.privacyOptions')}</Text>
                </View>
                <Ionicons name="chevron-forward" size={20} color={colors.subtext} />
              </TouchableOpacity>
            </>
          )}

          <View style={[styles.settingDivider, { backgroundColor: colors.border }]} />

          <TouchableOpacity
            style={styles.settingItem}
            onPress={() => router.push('/settings/terms')}
          >
            <View style={styles.settingLeft}>
              <View style={[styles.settingIconContainer, { backgroundColor: colors.border }]}>
                <Ionicons name="document-text-outline" size={20} color={colors.text} />
              </View>
              <Text style={[styles.settingLabel, { color: colors.text }]}>{t('settings.terms')}</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.subtext} />
          </TouchableOpacity>
        </View>

        <Text style={[styles.sectionHeader, { marginTop: 24, color: '#EF4444' }]}>{t('profile.dangerZone')}</Text>
        <View style={[styles.settingsContainer, { backgroundColor: colors.card, borderColor: '#EF4444', borderWidth: 1 }]}>
          <TouchableOpacity
            style={styles.settingItem}
            onPress={handleResetProgress}
          >
            <View style={styles.settingLeft}>
              <View style={[styles.settingIconContainer, { backgroundColor: '#FEE2E2' }]}>
                <Ionicons name="refresh-outline" size={20} color="#EF4444" />
              </View>
              <Text style={[styles.settingLabel, { color: '#EF4444' }]}>{t('profile.resetProgress')}</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.subtext} />
          </TouchableOpacity>

          <View style={[styles.settingDivider, { backgroundColor: '#FEE2E2' }]} />

          <TouchableOpacity
            style={styles.settingItem}
            onPress={handleDeleteAccount}
          >
            <View style={styles.settingLeft}>
              <View style={[styles.settingIconContainer, { backgroundColor: '#FEE2E2' }]}>
                <Ionicons name="trash-outline" size={20} color="#EF4444" />
              </View>
              <Text style={[styles.settingLabel, { color: '#EF4444' }]}>{t('profile.deleteAccount')}</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.subtext} />
          </TouchableOpacity>
        </View>

        {/* Log Out */}
        <TouchableOpacity style={styles.logoutButton} onPress={handleSignOut}>
          <Ionicons name="log-out-outline" size={20} color="#EF4444" style={{ marginRight: 8 }} />
          <Text style={styles.logoutText}>{t('settings.logout')}</Text>
        </TouchableOpacity>


        <View style={{ height: 40 }} />
      </ScrollView>

      {/* Edit Modal */}
      <Modal
        visible={isEditing}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setIsEditing(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={{ flex: 1 }}
        >
          <View style={styles.modalOverlay}>
            <View style={[styles.modalContent, { backgroundColor: colors.card }]}>
              <Text style={[styles.modalTitle, { color: colors.text }]}>Edit Profile</Text>

              <Text style={[styles.inputLabel, { color: colors.subtext }]}>Username</Text>
              <TextInput
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.inputBg,
                    color: colors.text,
                    borderColor: colors.border
                  }
                ]}
                value={newUsername}
                onChangeText={setNewUsername}
                placeholder="Enter username"
                placeholderTextColor={colors.subtext}
              />

              <View style={styles.modalButtons}>
                <TouchableOpacity
                  style={[styles.modalButton, { backgroundColor: colors.border }]}
                  onPress={() => setIsEditing(false)}
                >
                  <Text style={{ color: colors.text }}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.modalButton, { backgroundColor: '#FACC15' }]}
                  onPress={saveProfile}
                >
                  <Text style={{ color: '#000', fontWeight: 'bold' }}>Save</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Avatar Selection Modal */}
      <Modal
        visible={isAvatarModalVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setIsAvatarModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { backgroundColor: colors.card, maxHeight: '80%' }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <Text style={[styles.modalTitle, { color: colors.text, marginBottom: 0 }]}>Choose Avatar</Text>
              <TouchableOpacity onPress={() => setIsAvatarModalVisible(false)}>
                <Ionicons name="close" size={24} color={colors.text} />
              </TouchableOpacity>
            </View>

            <ScrollView contentContainerStyle={{ paddingBottom: 20 }}>
              <View style={{ flexDirection: 'row', gap: 10, marginBottom: 20 }}>
                <TouchableOpacity
                  style={[styles.webOptionButton, { borderColor: colors.border, flex: 1, marginBottom: 0 }]}
                  onPress={pickImage}
                >
                  <Ionicons name="images-outline" size={24} color={colors.text} style={{ marginRight: 10 }} />
                  <Text style={{ color: colors.text, fontFamily: 'Poppins_600SemiBold', fontSize: 12 }}>Gallery</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.webOptionButton, { borderColor: colors.border, flex: 1, marginBottom: 0 }]}
                  onPress={takePhoto}
                >
                  <Ionicons name="camera-outline" size={24} color={colors.text} style={{ marginRight: 10 }} />
                  <Text style={{ color: colors.text, fontFamily: 'Poppins_600SemiBold', fontSize: 12 }}>Camera</Text>
                </TouchableOpacity>
              </View>

              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <Text style={[styles.sectionHeader, { marginLeft: 0, fontSize: 16, marginBottom: 0, color: colors.text }]}>
                  Random Characters
                </Text>
                <TouchableOpacity onPress={fetchRandomCharacters} disabled={loadingAvatars}>
                  <Ionicons name="refresh" size={20} color={colors.text} />
                </TouchableOpacity>
              </View>

              {loadingAvatars ? (
                <View style={{ height: 200, justifyContent: 'center', alignItems: 'center' }}>
                  <ActivityIndicator size="large" color={colors.primary} />
                </View>
              ) : (
                <View style={styles.avatarGrid}>
                  {randomAvatars.map((url, index) => (
                    <TouchableOpacity
                      key={index}
                      onPress={() => selectPredefinedAvatar(url)}
                      style={styles.gridAvatarContainer}
                    >
                      <Image source={{ uri: url }} style={styles.gridAvatar} />
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <RankLadderSheet visible={rankLadderVisible} onClose={() => setRankLadderVisible(false)} xp={xp} level={level} />
      <LevelUpModal level={levelUp.celebration?.level ?? null} rankUp={!!levelUp.celebration?.rankUp} onClose={levelUp.dismiss} />
    </SafeAreaView>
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
  scrollContent: {
    paddingBottom: 120, // Increased to clear floating tab bar
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  headerTitle: {
    fontSize: 18,
    fontFamily: 'Poppins_700Bold',
  },
  iconButton: {
    padding: 8,
  },
  profileInfoContainer: {
    alignItems: 'center',
    marginTop: 10,
    marginBottom: 24,
  },
  avatarWrapper: {
    position: 'relative',
    marginBottom: 16,
  },
  avatarContainer: {
    width: 100,
    height: 100,
    borderRadius: 50,
    padding: 3,
    borderWidth: 2,
    borderColor: '#FACC15',
    shadowColor: '#FACC15',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.5,
    shadowRadius: 10,
    elevation: 5,
  },
  avatar: {
    width: '100%',
    height: '100%',
    borderRadius: 50,
  },
  avatarInFrame: {
    padding: 0,
    borderWidth: 0,
  },
  editBadge: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
  },
  username: {
    fontSize: 22,
    fontFamily: 'Poppins_700Bold',
    marginBottom: 4,
  },
  leaderboardButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statsContainer: {
    marginBottom: 24,
    paddingHorizontal: 40,
  },
  statsCard: {
    marginHorizontal: 20,
    paddingHorizontal: 12,
    paddingTop: 16,
    borderRadius: 20,
    borderWidth: 1,
  },
  statsRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  statsCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 14,
    paddingVertical: 12,
    paddingHorizontal: 4,
    borderTopWidth: 1,
  },
  statsCtaIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statsCtaText: {
    flex: 1,
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 14,
  },
  statItem: {
    alignItems: 'center',
    flex: 1,
  },
  statValue: {
    fontSize: 20,
    fontFamily: 'Poppins_700Bold',
  },
  statLabel: {
    fontSize: 12,
    fontFamily: 'Poppins_500Medium',
    marginTop: 2,
  },
  statDivider: {
    width: 1,
    height: 24,
  },
  seedButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: 20,
    marginBottom: 24,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  seedButtonText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 14,
  },
  subscriptionCard: {
    marginHorizontal: 20,
    borderRadius: 24,
    padding: 24,
    marginBottom: 32,
    position: 'relative',
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 12,
    elevation: 2,
    borderWidth: 1,
  },
  decorativeCircle: {
    position: 'absolute',
    top: -40,
    right: -40,
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: '#FACC15',
    opacity: 0.1,
  },
  subHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  subTitle: {
    fontSize: 16,
    fontFamily: 'Poppins_700Bold',
  },
  subDescription: {
    fontSize: 14,
    fontFamily: 'Poppins_500Medium',
    lineHeight: 20,
    marginBottom: 20,
    paddingRight: 20,
  },
  upgradeButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FACC15',
    paddingVertical: 14,
    borderRadius: 16,
  },
  upgradeButtonText: {
    fontSize: 14,
    fontFamily: 'Poppins_600SemiBold',
    color: '#111827',
  },
  sectionHeader: {
    fontSize: 18,
    fontFamily: 'Poppins_700Bold',
    marginHorizontal: 20,
    marginBottom: 16,
  },
  settingsContainer: {
    marginHorizontal: 20,
    borderRadius: 24,
    padding: 8,
    marginBottom: 32,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 1,
  },
  settingItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 12,
  },
  settingDivider: {
    height: 1,
    marginLeft: 56,
  },
  settingLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  settingIconContainer: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  settingLabel: {
    fontSize: 15,
    fontFamily: 'Poppins_600SemiBold',
  },
  settingSubLabel: {
    fontSize: 12,
    fontFamily: 'Poppins_500Medium',
    color: '#FACC15',
  },
  logoutButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  logoutText: {
    fontSize: 16,
    fontFamily: 'Poppins_600SemiBold',
    color: '#EF4444',
  },

  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    padding: 24,
  },
  modalContent: {
    borderRadius: 24,
    padding: 24,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 8,
  },
  modalTitle: {
    fontSize: 20,
    fontFamily: 'Poppins_700Bold',
    marginBottom: 20,
    textAlign: 'center',
  },
  inputLabel: {
    fontSize: 14,
    fontFamily: 'Poppins_500Medium',
    marginBottom: 8,
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    fontSize: 16,
    fontFamily: 'Poppins_500Medium',
    marginBottom: 24,
  },
  modalButtons: {
    flexDirection: 'row',
    gap: 12,
  },
  modalButton: {
    flex: 1,
    padding: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  webOptionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  avatarGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 12,
  },
  gridAvatarContainer: {
    width: '30%',
    aspectRatio: 0.7,
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  gridAvatar: {
    width: '100%',
    height: '100%',
  },
});
