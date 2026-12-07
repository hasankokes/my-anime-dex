import React, { useCallback, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';
import { useRequireAuth } from '../hooks/useRequireAuth';
import { dismissGuestBanner, shouldShowGuestBanner } from '../lib/guestList';

/**
 * Shown above a guest's list: it lives only on this device until they sign in (lib/guestList).
 * Appears once the guest has saved a few anime themselves, and stays away once dismissed.
 */
export function GuestListBanner() {
  const { colors } = useTheme();
  const { t } = useLanguage();
  const requireAuth = useRequireAuth();
  const [visible, setVisible] = useState(false);

  useFocusEffect(
    useCallback(() => {
      shouldShowGuestBanner().then(setVisible);
    }, [])
  );

  if (!visible) return null;

  return (
    <View style={[styles.banner, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <Ionicons name="cloud-upload-outline" size={20} color={colors.primary} />
      <Text style={[styles.text, { color: colors.subtext }]}>{t('guest.list_banner')}</Text>
      <TouchableOpacity
        style={[styles.button, { backgroundColor: colors.primary }]}
        onPress={() => requireAuth('guest_list')}
      >
        <Text style={styles.buttonText}>{t('guest.sign_in')}</Text>
      </TouchableOpacity>
      <TouchableOpacity
        onPress={() => {
          setVisible(false);
          dismissGuestBanner();
        }}
        hitSlop={10}
        accessibilityLabel={t('guest.list_prompt_later')}
      >
        <Ionicons name="close" size={18} color={colors.subtext} />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 12,
  },
  text: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    fontFamily: 'Poppins_500Medium',
  },
  button: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  buttonText: {
    color: '#000',
    fontSize: 13,
    fontFamily: 'Poppins_600SemiBold',
  },
});
