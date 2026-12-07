// Extends app.json. The native Google sign-in plugin needs the iOS client's URL scheme at prebuild,
// so it is only added once EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID is set (in .env); without it the app
// builds as before and Google sign-in uses the browser flow.
module.exports = ({ config }) => {
  const iosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
  if (!iosClientId) return config;

  const iosUrlScheme = `com.googleusercontent.apps.${iosClientId.replace('.apps.googleusercontent.com', '')}`;
  return {
    ...config,
    plugins: [...config.plugins, ['@react-native-google-signin/google-signin', { iosUrlScheme }]],
  };
};
