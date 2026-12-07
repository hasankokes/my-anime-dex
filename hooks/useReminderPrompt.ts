import { useCallback } from 'react';
import { Alert, Linking } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth } from '../context/AuthProvider';
import { useLanguage } from '../context/LanguageContext';
import { analytics } from '../lib/analytics';
import { enableEpisodeReminders, getRemindersEnabled, remindersSupported } from '../lib/episodeReminders';
import { useFeature } from './usePremium';

const ASKED_KEY = 'episode-reminder-prompt-asked';

/**
 * Returns askForReminders(anime): after the user's first list add, asks once whether to turn on
 * new-episode reminders (our own question first, then the OS permission dialog on "yes").
 * Returns true when the question was shown, so the caller skips other prompts for that action.
 */
export function useReminderPrompt() {
    const { user } = useAuth();
    const { t } = useLanguage();
    const notifications = useFeature('premium_notifications');

    return useCallback(async (anime: { title?: string; title_english?: string | null; airing?: boolean }) => {
        if (!remindersSupported) return false;
        try {
            if (await AsyncStorage.getItem(ASKED_KEY)) return false;
            if (await getRemindersEnabled()) return false;
            await AsyncStorage.setItem(ASKED_KEY, '1');
        } catch {
            return false;
        }

        const airing = !!anime.airing;
        analytics.track('reminder_prompt_shown', { airing });
        const message = airing
            ? t('calendar.reminderPromptBodyAiring', { title: anime.title_english || anime.title })
            : t('calendar.reminderPromptBody');

        Alert.alert(t('calendar.reminderPromptTitle'), message, [
            {
                text: t('calendar.reminderPromptNo'),
                style: 'cancel',
                onPress: () => analytics.track('reminder_prompt_answered', { answer: 'no', airing }),
            },
            {
                text: t('calendar.reminderPromptYes'),
                onPress: async () => {
                    const result = await enableEpisodeReminders(user?.id ?? null, notifications.enabled && !notifications.locked);
                    analytics.track('reminder_prompt_answered', { answer: 'yes', result, airing });
                    if (result === 'enabled') {
                        Alert.alert(t('calendar.remindersOnTitle'), t('calendar.remindersOnBody'));
                    } else {
                        Alert.alert(t('calendar.remindersDeniedTitle'), t('calendar.remindersDeniedBody'), [
                            { text: t('common.cancel'), style: 'cancel' },
                            { text: t('calendar.openSettings'), onPress: () => Linking.openSettings() },
                        ]);
                    }
                },
            },
        ]);
        return true;
    }, [user?.id, t, notifications.enabled, notifications.locked]);
}
