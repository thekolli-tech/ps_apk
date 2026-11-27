# Property Studio — Native Mobile Compatibility, Security & Functionality Audit

- **Application ID**: `org.propertystudio.app`
- **Application Name**: `Property Studio`
- **Native Runtime**: Capacitor `8.6.3` (`@capacitor/core`, `@capacitor/android`, `@capacitor/ios`)
- **Production Backend Target**: `https://psbysrj01.vercel.app` (configurable via `VITE_API_BASE_URL`)

## 1. Feature Inventory & Compatibility Matrix

| Feature | Web | Android | iOS | Required correction |
|---|---|---|---|---|
| Registration & Login (Email/Password) | Working | Needs backend CORS deploy + device test | Needs backend CORS deploy + device test | Added `sameSite: 'none'` for Capacitor origins in `server.ts` |
| Google OAuth Sign-In | Working | Partial (system browser fallback) | Partial (system browser fallback) | Replaced relative `window.open('/api/...')` with `@capacitor/browser`; native deep-link callback still needed for seamless return |
| Email & Phone OTP Verification | Working | Needs device test | Needs device test | Routed via `nativeApi.ts` |
| Password Recovery | Working | Needs device test | Needs device test | Routed via `nativeApi.ts` |
| User Profiles & Account Settings | Working | Needs device test | Needs device test | Routed via `nativeApi.ts` |
| Property Listings, Search, Filters & Compare | Working | Needs device test | Needs device test | Routed via `nativeApi.ts` |
| Property Details & Corridor Map | Working | Needs device test | Needs device test | Responsive layout verified |
| Property Requirements & Leads Marketplace | Working | Needs device test | Needs device test | Routed via `nativeApi.ts` |
| Developer, Professional & Property Admin Dashboards | Working | Needs device test | Needs device test | Routed via `nativeApi.ts` |
| Super Admin Dashboard & Moderation | Working | Needs device test | Needs device test | Protected by `isTrustedOrigin` + CSRF; `capacitor://localhost` & `https://localhost` allowed |
| Agreements & Digital Signing | Informational / RERA Docs | Informational / RERA Docs | Informational / RERA Docs | No external e-sign gateway active; static/RERA PDF references |
| Payments & Subscriptions | Fail-closed (`NOT_CONFIGURED`) | Fail-closed (`NOT_CONFIGURED`) | Fail-closed (`NOT_CONFIGURED`) | Payment provider is intentionally unconfigured |
| Documents & Avatar/File Uploads | Working | Needs device test | Needs device test | Standard `<input type="file">` works in Android/iOS WebView |
| Phase 4C Large Media Uploads (Google Drive Resumable) | Working | Needs device test | Needs device test | Uses chunked `Blob.slice` + `XMLHttpRequest` directly to Google Drive URL |
| Media Engine, Programs & Testimonials | Working | Needs device test | Needs device test | Routed via `nativeApi.ts` |
| Notifications & Live Chat | Working | Needs device test | Needs device test | Routed via `nativeApi.ts` |
| Real-Time EventSource (SSE) | Working | Needs backend CORS deploy + device test | Needs backend CORS deploy + device test | Patched `window.EventSource` in `nativeApi.ts` with `withCredentials: true` |
| Contact, Support Desk & Reviews | Working | Needs device test | Needs device test | Routed via `nativeApi.ts` |

## 2. Native API, Auth & Security Architecture
- **API Bridge ([`src/lib/nativeApi.ts`](src/lib/nativeApi.ts))**: Only activates when `Capacitor.isNativePlatform()` is `true`. Rewrites relative `/api/...` `fetch()` and `EventSource` calls to `VITE_API_BASE_URL` (default `https://psbysrj01.vercel.app`) with `credentials: 'include'`. Third-party URLs (Google Drive upload URLs, YouTube, Google Fonts) are untouched.
- **CORS & Cookies ([`server.ts`](server.ts))**: Explicitly allows only `capacitor://localhost`, `https://localhost`, and `http://localhost` with `Access-Control-Allow-Credentials: true` and `OPTIONS` preflight handling. Sets `sameSite: 'none'; secure: true` only for those Capacitor origins while keeping `sameSite: 'lax'` for web browsers.
- **Live Backend Status**: Verified via `OPTIONS https://psbysrj01.vercel.app/api/health` with `Origin: https://localhost` — the currently deployed production backend does **not** yet include the local `server.ts` CORS headers. Deploy a Vercel Preview (or production update) before testing login/SSE on a physical device.

## 3. Native Plugins & Permissions
- **Installed Plugins**: `@capacitor/core`, `@capacitor/android`, `@capacitor/ios`, `@capacitor/app`, `@capacitor/browser`, `@capacitor/status-bar`.
- **Android (`android/app/src/main/AndroidManifest.xml`)**: `INTERNET` permission, `minSdkVersion = 24` (Android 7.0), `targetSdkVersion = 36`, `compileSdkVersion = 36`. Hardware back button and status bar (`#001C38`) are handled in `initNativeShell()`.
- **iOS**: `ios/App/App.xcodeproj` generated with `contentInset: 'automatic'` and `capacitor://localhost` scheme.

## 4. Build & Release Blockers
1. **Local Windows Environment**: Java JDK and Android SDK are not installed locally; Xcode is unavailable on Windows. Use `.github/workflows/build-android-debug.yml` for internal `app-debug.apk` builds and `.github/workflows/mobile-build.yml` for Play Store `.aab` and App Store `.ipa` builds.
2. **Backend Deployment**: The updated `server.ts` CORS/cookie logic must be deployed to a Vercel Preview or production before full end-to-end auth/SSE testing on a physical phone.
3. **Google OAuth Native Callback**: Completing Google OAuth in the system browser requires a custom URL scheme deep-link callback (`org.propertystudio.app://auth-callback`) for automatic return into the app.
