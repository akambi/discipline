const { withAndroidManifest } = require('expo/config-plugins');

// "orientation": "portrait" pose android:screenOrientation="portrait" sur
// l'activité, ce qui fait déduire à Google Play la fonctionnalité requise
// android.hardware.screen.portrait. On la déclare explicitement comme
// facultative pour ne pas exclure d'appareils (tablettes, Chromebooks…).
const FEATURE = 'android.hardware.screen.portrait';

module.exports = function withOptionalPortrait(config) {
  return withAndroidManifest(config, cfg => {
    const manifest = cfg.modResults.manifest;
    manifest.$['xmlns:tools'] ??= 'http://schemas.android.com/tools';
    manifest['uses-feature'] = (manifest['uses-feature'] ?? [])
      .filter(f => f.$['android:name'] !== FEATURE);
    manifest['uses-feature'].push({
      $: {
        'android:name': FEATURE,
        'android:required': 'false',
        // L'emporte si une bibliothèque déclare la même fonctionnalité en requise.
        'tools:replace': 'android:required',
      },
    });
    return cfg;
  });
};
