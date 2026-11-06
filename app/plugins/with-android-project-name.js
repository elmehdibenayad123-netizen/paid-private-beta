const { withSettingsGradle } = require('expo/config-plugins');

// Gradle rejects a trailing dot in its internal project name. Keep the public
// app name ("Paid.") unchanged and replace only the generated settings.gradle
// assignment. Adapted from the read-only reference mobile/plugins/with-android-project-name.js.
module.exports = function withAndroidProjectName(config) {
  return withSettingsGradle(config, mod => {
    const assignment = /^[ \t]*rootProject\.name[ \t]*=[ \t]*(['"])[^'"\r\n]*\1[ \t]*;?[ \t]*$/m;
    if (mod.modResults.language !== 'groovy' || !assignment.test(mod.modResults.contents)) {
      throw new Error('Paid rebuild project-name plugin expects the Groovy rootProject.name assignment.');
    }
    mod.modResults.contents = mod.modResults.contents.replace(assignment, "rootProject.name = 'PaidRebuild'");
    return mod;
  });
};
