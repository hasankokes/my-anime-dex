import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Image, Dimensions, Alert, Platform, ActivityIndicator, AppState, TouchableOpacity, TextInput, KeyboardAvoidingView, ScrollView, Linking } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { supabase } from '../lib/supabase';
import { SocialButton } from '../components/SocialButton';
import * as WebBrowser from 'expo-web-browser';
import { makeRedirectUri } from 'expo-auth-session';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PREDEFINED_AVATARS } from '../lib/constants';
import { signInWithAppleNative } from '../lib/appleAuth';
import { isNativeGoogleAvailable, signInWithGoogleNative } from '../lib/googleAuth';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthProvider';
import { authIntent } from '../lib/authIntent';
import { analytics } from '../lib/analytics';

WebBrowser.maybeCompleteAuthSession();

const { width, height } = Dimensions.get('window');

// Standard base dimensions (iPhone X/11/12/13/Pro)
const BASE_WIDTH = 375;
const BASE_HEIGHT = 812;

// Calculate scale factor - use the smaller of width/height ratios to ensure fit
// We limit the max scale to 1.1 to prevent it getting too huge on tablets,
// and let it shrink as much as needed for smaller devices.
const scale = Math.min(width / BASE_WIDTH, height / BASE_HEIGHT);
const normalize = (size: number) => Math.round(size * scale);

// Safety after a social sign-in: make sure the profile row exists (in case the trigger failed)
const ensureProfile = async () => {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { data: profile } = await supabase.from('profiles').select('id').eq('id', user.id).single();
    if (!profile) {
      await supabase.from('profiles').insert({
        id: user.id,
        username: user.user_metadata.full_name || user.email?.split('@')[0] || 'User',
        avatar_url: user.user_metadata.avatar_url
      });
    }
  } catch (e) {

  }
};

import { useTheme } from '../context/ThemeContext';

export default function LoginScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { isDark, colors } = useTheme();
  const { t } = useLanguage();
  const { session } = useAuth();
  const { reason } = useLocalSearchParams<{ reason?: string }>();
  const completedRef = useRef(false);

  const [loading, setLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSignUp, setIsSignUp] = useState(false);
  const [authMessage, setAuthMessage] = useState<{ type: 'success' | 'error', text: string } | null>(null);

  // Login is a modal: track that it is open, and drop the pending action if it closes without a sign-in
  useEffect(() => {
    authIntent.setLoginOpen(true);
    analytics.track('login_viewed', { reason: reason || 'default' });
    if (reason) analytics.setPendingAuthReason(reason);
    return () => {
      authIntent.setLoginOpen(false);
      if (!completedRef.current) {
        authIntent.clear();
        analytics.track('login_dismissed', { reason: reason || 'default' });
      }
    };
  }, []);

  const closeLogin = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)');
  };

  // Signed in (email, Apple, Google, deep link): close the modal and run the pending action once
  useEffect(() => {
    if (!session || completedRef.current) return;
    completedRef.current = true;
    const action = authIntent.take();
    closeLogin();
    if (action) {
      setTimeout(() => {
        Promise.resolve(action({ resumed: true })).catch((e) => console.error('Pending action failed:', e));
      }, 0);
    }
  }, [session]);

  useEffect(() => {
    checkSession();

    // 1. Listen for auth state changes - Removed redundant listener/redirect that conflicts with AuthGuard

    // 2. Listen for AppState changes
    const appStateSubscription = AppState.addEventListener('change', (nextAppState) => {
      if (nextAppState === 'active') {
        checkSession();
      }
    });

    return () => {
      // subscription.unsubscribe(); // Removed above
      appStateSubscription.remove();
    };
  }, []);

  const checkSession = async () => {
    try {
      // Create a promise that rejects after 2 seconds to prevent hanging
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Session check timeout')), 2000)
      );

      // Race against the timeout
      const response = await Promise.race([
        supabase.auth.getSession(),
        timeoutPromise
      ]) as any;

      const { data: { session } } = response;

      if (session) {

      } else {
        setCheckingSession(false);
      }
    } catch (error) {

      setCheckingSession(false);
    }
  };

  const performEmailAuth = async () => {
    if (!email || !password) {
      Alert.alert(t('common.error'), t('login.emailPasswordRequired'));
      return;
    }

    analytics.track('login_method_selected', { method: 'email', mode: isSignUp ? 'signup' : 'login' });
    try {
      setLoading(true);
      if (isSignUp) {
        const randomAvatar = PREDEFINED_AVATARS[Math.floor(Math.random() * PREDEFINED_AVATARS.length)];

        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: {
              avatar_url: randomAvatar
            }
          }
        });

        if (error) throw error;

        // Optional: If you want to ensure the profile is updated immediately even if the trigger is slow or missing
        if (data.user) {
          // We attempt to update, but ignore error if profile doesn't exist yet (trigger might be racing)
          await supabase.from('profiles').update({ avatar_url: randomAvatar }).eq('id', data.user.id);
        }

        analytics.track('signup_submitted', { method: 'email' });
        Alert.alert(t('common.success'), t('login.accountCreated'));
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (error) throw error;
      }
    } catch (error) {
      analytics.track('login_failed', { method: 'email', mode: isSignUp ? 'signup' : 'login', error: (error as any)?.code ?? (error as any)?.name });
      if (error instanceof Error) {
        Alert.alert(t('login.authError'), error.message);
      }
    } finally {
      setLoading(false);
    }
  };
  const handleForgotPassword = async () => {
    setAuthMessage(null);
    if (!email) {
      setAuthMessage({ type: 'error', text: t('login.forgotPasswordPrompt') });
      return;
    }

    try {
      setLoading(true);
      const redirectUrl = makeRedirectUri({
        scheme: 'myanimedex',
        path: 'reset-password',
      });

      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: redirectUrl,
      });

      if (error) throw error;

      analytics.track('password_reset_requested');
      setAuthMessage({
        type: 'success',
        text: t('login.resetEmailSent')
      });
    } catch (error) {
      if (error instanceof Error) {
        setAuthMessage({ type: 'error', text: error.message });
      }
    } finally {
      setLoading(false);
    }
  };

  // Google: native account picker when its client IDs are configured, otherwise the browser flow
  const performGoogleAuth = async () => {
    if (!isNativeGoogleAvailable()) {
      await performOAuth('google');
      return;
    }

    analytics.track('login_method_selected', { method: 'google' });
    try {
      setLoading(true);
      const idToken = await signInWithGoogleNative();
      if (!idToken) {
        analytics.track('login_failed', { method: 'google', error: 'cancel' });
        return;
      }

      const { error } = await supabase.auth.signInWithIdToken({ provider: 'google', token: idToken });
      if (error) throw error;

      await ensureProfile();
      checkSession();
    } catch (e: any) {
      // e.g. DEVELOPER_ERROR (signing key not registered) or a rejected token: the browser flow still works
      analytics.track('login_failed', { method: 'google', error: e?.code ?? e?.name, native: true });
      setLoading(false);
      await performOAuth('google');
    } finally {
      setLoading(false);
    }
  };

  const performOAuth = async (provider: 'google' | 'apple') => {
    analytics.track('login_method_selected', { method: provider });
    try {
      setLoading(true);

      if (Platform.OS === 'web') {
        const { error } = await supabase.auth.signInWithOAuth({
          provider,
          options: {
            redirectTo: window.location.origin,
            skipBrowserRedirect: false,
          },
        });
        if (error) throw error;
      } else {
        const redirectTo = makeRedirectUri({
          scheme: 'myanimedex',
        });

        const { data, error } = await supabase.auth.signInWithOAuth({
          provider,
          options: {
            redirectTo,
            skipBrowserRedirect: true,
          },
        });

        if (error) throw error;

        if (data?.url) {
          // Android reports "dismiss" when the app returns to the foreground a moment before the
          // redirect link arrives, which dropped the sign-in. Catch that link ourselves.
          let redirectedUrl: string | null = null;
          const linkSubscription = Linking.addEventListener('url', ({ url }) => {
            if (url.startsWith(redirectTo)) redirectedUrl = url;
          });
          let result: WebBrowser.WebBrowserAuthSessionResult;
          try {
            result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
            if (result.type === 'dismiss' && Platform.OS === 'android' && !redirectedUrl) {
              await new Promise((resolve) => setTimeout(resolve, 1500));
            }
          } finally {
            linkSubscription.remove();
          }
          const returnUrl = result.type === 'success' ? result.url : redirectedUrl;

          if (!returnUrl) {
            analytics.track('login_failed', { method: provider, error: result.type });
          }

          if (returnUrl) {

            const url = new URL(returnUrl);
            const code = url.searchParams.get('code');
            const access_token = new URLSearchParams(url.hash.substring(1)).get('access_token');
            const refresh_token = new URLSearchParams(url.hash.substring(1)).get('refresh_token');

            if (code) {
              const { error: sessionError } = await supabase.auth.exchangeCodeForSession(code);
              if (sessionError) throw sessionError;
            } else if (access_token && refresh_token) {
              const { error: sessionError } = await supabase.auth.setSession({
                access_token,
                refresh_token,
              });
              if (sessionError) throw sessionError;
            }

            await ensureProfile();
            checkSession();
          }
        }
      }
    } catch (error) {
      analytics.track('login_failed', { method: provider, error: (error as any)?.code ?? (error as any)?.name });
      if (error instanceof Error) {
        Alert.alert(t('login.loginError'), `${error.message}\nType: ${error.name}`);
      }
    } finally {
      if (Platform.OS !== 'web') {
        setLoading(false);
      }
    }
  };

  const performAppleAuth = async () => {
    try {
      // Use Native Sign-In ONLY for iOS
      if (Platform.OS !== 'ios') {
        await performOAuth('apple');
        return;
      }

      analytics.track('login_method_selected', { method: 'apple' });
      const credential = await signInWithAppleNative();

      if (credential.identityToken) {
        const { error, data } = await supabase.auth.signInWithIdToken({
          provider: 'apple',
          token: credential.identityToken,
        });

        if (error) {
          throw error;
        }

        // If this is the first time, Apple returns the name. We should capture it.
        // Supabase might capture email automatically from the token.
        if (data.user && credential.fullName) {
          const name = credential.fullName.givenName
            ? `${credential.fullName.givenName} ${credential.fullName.familyName || ''}`.trim()
            : null;

          if (name) {
            await supabase.auth.updateUser({
              data: { full_name: name }
            });

            // Also try to update profile if it exists or insert if it doesn't (handled downstream usually but good to be safe)
            try {
              const { error: updateError } = await supabase.from('profiles').update({
                username: name
              }).eq('id', data.user.id);
            } catch (e) {
              // Ignore profile update errors here, basic auth is done
            }
          }
        }

        checkSession();
      } else {
        throw new Error('No identity token received from Apple');
      }
    } catch (e: any) {
      analytics.track('login_failed', { method: 'apple', error: e.code === 'ERR_REQUEST_CANCELED' ? 'cancel' : (e.code ?? e.name) });
      if (e.code === 'ERR_REQUEST_CANCELED') {
        // User canceled, do nothing
      } else {
        Alert.alert(t('login.appleSignInError'), e.message);
      }
    } finally {
      setLoading(false);
    }
  };

  if (checkingSession) {
    return (
      <View style={[styles.container, styles.center, isDark && styles.containerDark]}>
        <ActivityIndicator size="large" color="#FACC15" />
      </View>
    );
  }

  return (
    <View style={[styles.container, isDark && styles.containerDark]}>
      <LinearGradient
        colors={isDark ? ['#111827', '#1F2937'] : ['#FFFFFF', '#F3F4F6']}
        style={styles.background}
      />

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
        <ScrollView contentContainerStyle={[styles.contentContainer, { paddingTop: height * 0.05 }]}>
          {/* Logo Section */}
          <View style={styles.logoContainer}>
            <Image
              source={require('../assets/images/header-logo.png')}
              style={styles.logo}
            />

            <Text style={styles.tagline}>{t('login.tagline')}</Text>
            <Text style={[styles.reasonText, { color: colors.text }]}>
              {t(`guest.reason_${reason || 'default'}`, { defaultValue: t('guest.reason_default') })}
            </Text>
          </View>

          {/* Social Section (Moved to Top) */}
          <View style={styles.buttonContainer}>
            {Platform.OS === 'ios' && (
              <>
                <SocialButton
                  provider="apple"
                  onPress={performAppleAuth}
                  isLoading={loading}
                  style={{ flex: 1 }}
                  iconOnly
                />
                <View style={{ width: 24 }} />
              </>
            )}
            <SocialButton
              provider="google"
              onPress={performGoogleAuth}
              isLoading={loading}
              style={Platform.OS === 'ios' ? { flex: 1 } : undefined}
              iconOnly={Platform.OS === 'ios'}
            />
          </View>

          <View style={styles.dividerContainer}>
            <View style={styles.divider} />
            <Text style={styles.dividerText}>{t('login.or')}</Text>
            <View style={styles.divider} />
          </View>

          {/* Email/Password Section */}
          <View style={styles.formContainer}>
            {authMessage && (
              <View style={[
                styles.messageContainer,
                authMessage.type === 'error' ? (isDark ? styles.errorContainerDark : styles.errorContainer) : (isDark ? styles.successContainerDark : styles.successContainer)
              ]}>
                <Text style={[styles.messageText, isDark && styles.messageTextDark]}>{authMessage.text}</Text>
              </View>
            )}

            <View style={[styles.inputContainer, isDark && styles.inputContainerDark]}>
              <Ionicons name="mail-outline" size={normalize(20)} color={isDark ? '#9CA3AF' : '#9CA3AF'} style={styles.inputIcon} />
              <TextInput
                style={[styles.input, isDark && styles.inputDark]}
                placeholder={t('login.emailPlaceholder')}
                placeholderTextColor={isDark ? '#6B7280' : '#9CA3AF'}
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                keyboardType="email-address"
              />
            </View>
            <View style={[styles.inputContainer, isDark && styles.inputContainerDark]}>
              <Ionicons name="lock-closed-outline" size={normalize(20)} color={isDark ? '#9CA3AF' : '#9CA3AF'} style={styles.inputIcon} />
              <TextInput
                style={[styles.input, isDark && styles.inputDark]}
                placeholder={t('login.passwordPlaceholder')}
                placeholderTextColor={isDark ? '#6B7280' : '#9CA3AF'}
                value={password}
                onChangeText={setPassword}
                secureTextEntry
              />
            </View>

            {!isSignUp && (
              <TouchableOpacity
                onPress={handleForgotPassword}
                style={styles.forgotPasswordContainer}
                disabled={loading}
              >
                <Text style={styles.forgotPasswordText}>{t('login.forgotPassword')}</Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={styles.primaryButton}
              onPress={performEmailAuth}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <Text style={styles.primaryButtonText}>
                  {isSignUp ? t('login.createAccount') : t('login.signIn')}
                </Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity onPress={() => setIsSignUp(!isSignUp)} style={styles.toggleLink}>
              <Text style={[styles.toggleText, isDark && styles.textLight]}>
                {isSignUp ? t('login.alreadyHaveAccount') : t('login.dontHaveAccount')}
              </Text>
            </TouchableOpacity>
          </View>

          <View style={styles.bottomSection}>
            <Text style={styles.footerText}>
              {t('login.footer')}
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <TouchableOpacity
        style={[styles.closeButton, { top: insets.top + 12 }]}
        onPress={closeLogin}
        accessibilityRole="button"
        accessibilityLabel={t('common.cancel')}
        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
      >
        <Ionicons name="close" size={normalize(26)} color={colors.text} />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  containerDark: {
    backgroundColor: '#111827',
  },
  center: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  background: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
  },
  contentContainer: {
    flexGrow: 1,
    paddingHorizontal: normalize(24),
    justifyContent: 'center',
    paddingBottom: normalize(40),
  },
  closeButton: {
    position: 'absolute',
    right: 20,
    padding: 4,
    zIndex: 10,
  },
  reasonText: {
    marginTop: normalize(12),
    fontFamily: 'Poppins_600SemiBold',
    fontSize: normalize(15),
    textAlign: 'center',
  },
  logoContainer: {
    alignItems: 'center',
    marginBottom: normalize(80), // Increased from 30 to separate from buttons
  },
  logo: {
    width: normalize(200),
    height: normalize(200),
    resizeMode: 'contain',
    marginBottom: 0,
  },
  tagline: {
    fontSize: normalize(16),
    fontFamily: 'Poppins_500Medium',
    color: '#6B7280',
    marginTop: normalize(-30),
  },
  bottomSection: {
    width: '100%',
  },
  buttonContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginBottom: normalize(24),
  },
  refreshLink: {
    alignItems: 'center',
    marginBottom: normalize(24),
    padding: normalize(8),
  },
  refreshText: {
    fontSize: normalize(13),
    fontFamily: 'Poppins_500Medium',
    color: '#FACC15',
    textDecorationLine: 'underline',
  },
  formContainer: {
    width: '100%',
    marginBottom: normalize(24),
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: normalize(16),
    height: normalize(50), // Reduced from 56
    marginBottom: normalize(12), // Reduced from 16
    paddingHorizontal: normalize(16),
  },
  inputContainerDark: {
    backgroundColor: '#374151',
    borderColor: '#4B5563',
  },
  inputIcon: {
    marginRight: normalize(12),
  },
  input: {
    flex: 1,
    height: '100%',
    fontFamily: 'Poppins_500Medium',
    fontSize: normalize(14),
    color: '#111827',
  },
  inputDark: {
    color: '#F9FAFB',
  },
  primaryButton: {
    backgroundColor: '#FACC15',
    height: normalize(50), // Reduced from 56
    borderRadius: normalize(28),
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: normalize(8),
    marginBottom: normalize(16),
    shadowColor: "#FACC15",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  primaryButtonText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: normalize(16),
    color: '#000000',
  },
  toggleLink: {
    alignItems: 'center',
    padding: normalize(8),
  },
  toggleText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: normalize(13),
    color: '#4B5563',
  },
  textLight: {
    color: '#D1D5DB',
  },
  dividerContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: normalize(24),
  },
  divider: {
    flex: 1,
    height: 1,
    backgroundColor: '#E5E7EB',
  },
  dividerText: {
    marginHorizontal: normalize(16),
    fontFamily: 'Poppins_500Medium',
    fontSize: normalize(14),
    color: '#9CA3AF',
  },
  footerText: {
    fontSize: normalize(10),
    fontFamily: 'Poppins_500Medium',
    color: '#9CA3AF',
    textAlign: 'center',
    lineHeight: normalize(14),
  },
  forgotPasswordContainer: {
    alignSelf: 'flex-end',
    marginBottom: normalize(24),
    marginTop: normalize(-4),
  },
  forgotPasswordText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: normalize(13),
    color: '#FACC15',
  },
  messageContainer: {
    padding: normalize(12),
    borderRadius: 8,
    marginBottom: normalize(16),
    width: '100%',
  },
  errorContainer: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#EF4444',
  },
  errorContainerDark: {
    backgroundColor: '#7F1D1D',
    borderWidth: 1,
    borderColor: '#991B1B',
  },
  successContainer: {
    backgroundColor: '#D1FAE5',
    borderWidth: 1,
    borderColor: '#10B981',
  },
  successContainerDark: {
    backgroundColor: '#064E3B',
    borderWidth: 1,
    borderColor: '#065F46',
  },
  messageText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: normalize(13),
    color: '#1F2937',
    textAlign: 'center',
  },
  messageTextDark: {
    color: '#F9FAFB',
  },
});
