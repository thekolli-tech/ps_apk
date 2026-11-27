# Property Studio — Android & iOS Store Release Guide

This project is configured with **Capacitor** (`org.propertystudio.app` / `Property Studio`) so the React + Vite web app builds into native Android (`.aab` / `.apk`) and iOS (`.ipa`) store packages.

## 1. How Backend API Calls Work
- In web browsers, `/api/...` calls go to the same origin.
- In native Android/iOS builds, [`src/lib/nativeApi.ts`](src/lib/nativeApi.ts) automatically routes `/api/...` (`fetch` and `EventSource`) to `VITE_API_BASE_URL` (default: `https://psbysrj01.vercel.app`).
- [`server.ts`](server.ts) allows Capacitor origins (`capacitor://localhost`, `https://localhost`, `http://localhost`) for CORS and trusted-origin checks.

## 2. Building via GitHub Actions (Recommended on Windows)
- **Internal Testing APK (no keystore needed)**: Run **Actions → Build Android Debug APK → Run workflow** (`.github/workflows/build-android-debug.yml`) to download `app-debug.apk` (retained for 14 days). You can pass a Vercel Preview URL in `api_base_url`.
- **Store Releases (`.aab` & `.ipa`)**: Push this repo to GitHub, then open **Actions → Build Android (Play Store) & iOS (App Store) → Run workflow** (`.github/workflows/mobile-build.yml`).

### Google Play Store Signing Secrets (Optional for Debug APK, Required for Play Store `.aab`)
1. Generate a release keystore (once, keep it safe!):
   ```bash
   keytool -genkey -v -keystore property-studio-release.jks -keyalg RSA -keysize 2048 -validity 10000 -alias property-studio
   ```
2. Base64-encode it and add these GitHub repository secrets:
   - `ANDROID_KEYSTORE_BASE64`
   - `ANDROID_KEYSTORE_PASSWORD`
   - `ANDROID_KEY_ALIAS` (`property-studio`)
   - `ANDROID_KEY_PASSWORD`
3. Download `android-builds` from the workflow run and upload the `.aab` to **Google Play Console**.

### Apple App Store Signing Secrets (Required for `.ipa`)
1. Enroll in the **Apple Developer Program** and create an App ID for `org.propertystudio.app`.
2. Export your Apple Distribution certificate as `.p12` and create an App Store Connect provisioning profile (`.mobileprovision`).
3. Add these GitHub repository secrets:
   - `IOS_CERTIFICATE_BASE64`
   - `IOS_CERTIFICATE_PASSWORD`
   - `IOS_PROVISION_PROFILE_BASE64`
   - `IOS_TEAM_ID`
4. Download `ios-builds` and upload the `.ipa` using **Transporter** or **Xcode** to **App Store Connect**.

## 3. Building Locally (If Using Android Studio / Mac Xcode)
```bash
npm run cap:sync
npx cap open android   # Opens Android Studio -> Build -> Generate Signed Bundle / APK
npx cap open ios       # On macOS: Opens Xcode -> Product -> Archive -> Distribute App
```
