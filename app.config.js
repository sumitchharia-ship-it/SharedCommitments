// TeamHome's app settings live in app.json. This file changes them for one case only:
//
//   TEAMHOME_SIMULATOR=1 npx expo run:ios
//
// builds for the iPhone simulator without a paid Apple Developer account. While the app asks
// for the Sign in with Apple permission (entitlement), Expo needs a code signing certificate
// even for the simulator, and Sign in with Apple needs the paid account anyway. So this build
// leaves Sign in with Apple out; Continue with Google and email codes still work. Every other
// build (EAS, App Store) is unchanged.
const fs = require('fs');
const { IOSConfig, withFinalizedMod } = require('expo/config-plugins');

// Runs after every other plugin has written the entitlements file (expo-apple-authentication
// is added automatically because it's installed, so it can't simply be left out of the list).
const withoutAppleSignIn = (config) =>
  withFinalizedMod(config, [
    'ios',
    async (cfg) => {
      const file = IOSConfig.Entitlements.getEntitlementsPath(cfg.modRequest.projectRoot);
      if (file && fs.existsSync(file)) {
        const xml = fs.readFileSync(file, 'utf8').replace(
          /\s*<key>com\.apple\.developer\.applesignin<\/key>\s*<array>[\s\S]*?<\/array>/,
          '',
        );
        fs.writeFileSync(file, xml);
      }
      return cfg;
    },
  ]);

module.exports = ({ config }) => {
  if (process.env.TEAMHOME_SIMULATOR !== '1') return config;
  return {
    ...config,
    ios: { ...config.ios, usesAppleSignIn: false },
    // Tells the sign-in screen to hide the Apple button (src/screens/Onboarding.tsx).
    extra: { ...config.extra, appleSignIn: false },
    plugins: [...(config.plugins ?? []), withoutAppleSignIn],
  };
};
