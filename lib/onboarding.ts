import AsyncStorage from '@react-native-async-storage/async-storage';

// First-run "pick anime you've watched" screen (app/onboarding.tsx): shown once to a new guest,
// before the home tour. Anyone who already finished the home tour is not a new user.

const DONE_KEY = 'onboarding_pick_anime_done';
const HOME_TOUR_KEY = 'walkthrough_home_completed';

export const needsOnboarding = async (signedIn: boolean): Promise<boolean> => {
    if (signedIn) return false;
    try {
        const [done, tourDone] = await Promise.all([AsyncStorage.getItem(DONE_KEY), AsyncStorage.getItem(HOME_TOUR_KEY)]);
        return !done && !tourDone;
    } catch {
        return false;
    }
};

export const markOnboardingDone = async () => {
    try {
        await AsyncStorage.setItem(DONE_KEY, '1');
    } catch { }
};
