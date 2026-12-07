import { Platform } from 'react-native';

// AdMob ad unit ids (AdMob > Apps > ad units). Dev builds use Google's test ids instead.
export const NATIVE_AD_UNIT_ID = Platform.select({
    ios: 'ca-app-pub-5358007170177982/7518998873',
    android: 'ca-app-pub-5358007170177982/5624618223',
    default: 'ca-app-pub-5358007170177982/5624618223',
})!;
