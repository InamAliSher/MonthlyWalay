# Monthly Walay Android app (TWA)

The Android app is a Trusted Web Activity wrapping the live PWA at
https://monthly-walay.pages.dev/ . It is not a second copy of the app:
the same origin serves the submitted link, the installed PWA and this
Android shell, so hisaab data, offline service worker and updates are
shared. A web deploy updates the Android app with no store release.

- Package: `dev.pages.monthlywalay.twa`, version 1.0.0 (code 1)
- Min Android: API 24 (Android 7.0), target API 36
- Generated with Bubblewrap from the live web manifest
  (`twa-manifest.json` is the source of truth for regeneration)
- Domain verification: `public/.well-known/assetlinks.json` in the web
  repo carries this package name and the release signing fingerprint.
  Without that file live, Android shows a browser URL bar instead of
  the full-screen app.

## Building

CI: run the `android` GitHub Actions workflow manually
(`workflow_dispatch` only, so submission pushes never trigger it).
It builds a signed APK (sideload / direct install) and AAB (Play)
and uploads both as the `monthly-walay-android` artifact.

Signing material lives only in GitHub Actions secrets
(`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
`ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) and in the owner's
custody. The keystore is never committed; `.gitignore` blocks it.
Losing the keystore means no future update can replace an installed
copy, so custody matters more than the build.

Local build needs JDK 17 and the Android SDK
(`platforms;android-36`, `build-tools;36.1.0`), then:

```sh
cd android
ANDROID_KEYSTORE_PATH=/path/to/monthly-walay-release.keystore \
ANDROID_KEYSTORE_PASSWORD=... ANDROID_KEY_ALIAS=monthly-walay \
ANDROID_KEY_PASSWORD=... ./gradlew assembleRelease bundleRelease
```

## Honest limits

- Android only. iOS uses the installable PWA (Add to Home Screen);
  a native iOS build needs a Mac and an Apple developer account.
- Play Store listing is not done: it needs the one-time Play
  developer fee and review. The signed AAB is ready for that step.
- The shell needs a Custom Tabs provider (Chrome) on the phone;
  without one it falls back to a Custom Tab with browser chrome.
