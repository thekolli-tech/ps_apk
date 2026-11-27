# Property Studio — Unified Website + Android/iOS OTA Update Architecture

- **Application ID**: `org.propertystudio.app`
- **Web & API Origin**: `https://psbysrj01.vercel.app` (Vercel)
- **Native Runtime**: Capacitor `8.6.3` (`@capacitor/core`, `@capacitor/android`, `@capacitor/ios`)
- **Status**: Architecture & Implementation Specification (no code or production configuration mutated)

---

## 1. Audit of Current Architecture

Based on inspection of `capacitor.config.ts`, `vite.config.ts`, `package.json`, `vercel.json`, `src/main.tsx`, `src/lib/nativeApi.ts`, `android/app/build.gradle`, `.github/workflows/mobile-build.yml`, and `.github/workflows/build-android-debug.yml`:

- **How the APK currently loads frontend assets**:
  - `capacitor.config.ts` sets `webDir: 'dist'` with `server.androidScheme: 'https'` and `server.iosScheme: 'capacitor'`. There is **no** `server.url` pointing to a remote website.
  - `npx cap sync` copies the compiled Vite output (`dist/`) into `android/app/src/main/assets/public` and `ios/App/App/public`.
  - Therefore, the APK/IPA currently runs **100% locally bundled web assets** (`dist/`), while `src/lib/nativeApi.ts` routes relative `/api/...` `fetch()` and `EventSource` calls to `VITE_API_BASE_URL` (default `https://psbysrj01.vercel.app`).
- **Implication**:
  - Updating the website on Vercel does **not** update installed Android/iOS apps today; users would need a new APK/AAB/IPA for every frontend change until an OTA live-update layer is added.

---

## 2. OTA Provider & Mechanism Comparison

| Criterion | Capgo Cloud (`@capgo/capacitor-updater`) | Ionic Appflow Live Updates | Self-Hosted `@capgo/capacitor-updater` (Vercel / S3 + GitHub Actions) |
|---|---|---|---|
| **Android & iOS Support** | Capacitor 8 supported (open-source plugin) | Capacitor supported | Capacitor 8 supported (same open-source `@capgo/capacitor-updater` plugin in self-hosted mode) |
| **Google Play Policy** | Compliant for HTML/CSS/JS web-bundle updates | Compliant for HTML/CSS/JS web-bundle updates | Compliant for HTML/CSS/JS web-bundle updates |
| **Apple App Store Policy (2.5.2)** | Compliant if updates only modify HTML/CSS/JS within the app's existing purpose and do not bypass IAP | Compliant under same 2.5.2 rules | Compliant under same 2.5.2 rules |
| **Cryptographic Signing** | Built-in end-to-end encryption & RSA/Ed25519 signature verification | Built-in signing in paid tiers | **Full control**: GitHub Actions signs bundle ZIP with private key; app verifies with embedded public key (`publicKey` in `capacitor.config.ts`) |
| **Automatic Rollback** | Built-in (`notifyAppReady()` watchdog) | Built-in | Built-in (`CapacitorUpdater.notifyAppReady()` rolls back to built-in or previous bundle if boot fails) |
| **Channels & Version Gating** | Built-in (`min_update_version`, channels) | Built-in | Built-in via self-hosted JSON manifest (`version`, `url`, `checksum`, `signature`, `minNativeVersion`, `channel`) |
| **Pricing & Vendor Lock-in** | Free tier has low MAU limits; production requires paid subscription | Paid subscription required for production Live Updates | **$0 extra SaaS fee** — runs on existing GitHub Actions + Vercel/S3 static hosting; zero vendor lock-in |
| **Account Status** | Not activated on this account | Not activated on this account | Ready to implement using existing GitHub & Vercel infrastructure |

### Recommended Architecture
Use **Self-Hosted `@capgo/capacitor-updater`** (open-source MIT/MPL-licensed Capacitor plugin) with **signed static update manifests** served per channel (`development`, `preview`, `production`) over HTTPS, built and signed inside GitHub Actions from the exact same commit deployed to Vercel.

> [!NOTE]
> Self-hosting `@capgo/capacitor-updater` avoids activating any paid third-party OTA SaaS while retaining cryptographic signature verification, channel isolation, `minNativeVersion` gating, and automatic boot-failure rollback.

---

## 3. Unified Release Pipeline (Website + Mobile OTA)

```
Git Push / Release Tag (commit SHA + version)
   │
   ├─► 1. CI Checks: npm run lint && npm test
   │
   ├─► 2. Build Web Bundle: vite build (with VITE_RELEASE_SHA & VITE_APP_VERSION)
   │
   ├─► 3. Deploy Website & API to Vercel (must succeed BEFORE OTA publish)
   │
   ├─► 4. Package & Sign Mobile Bundle (dist/ -> bundle.zip, signed with OTA_SIGNING_PRIVATE_KEY)
   │
   └─► 5. Publish to OTA Channel (preview or production)
            └─► Installed App checks channel manifest on launch/resume
                  ├─► Verifies signature + minNativeVersion
                  ├─► Downloads bundle.zip in background
                  └─► Applies on next app restart -> calls notifyAppReady()
                        └─► If startup fails -> automatic rollback to previous working bundle
```

### Ordering & Compatibility Guarantee
- **Website/Backend First**: Vercel deployment **must** complete and pass `/api/health` before the OTA manifest is updated, preventing mobile clients from downloading a frontend bundle that calls an un-deployed API endpoint.
- **Shared Release Identity**: Both Vercel and the OTA bundle embed `VITE_RELEASE_SHA` and `VITE_APP_VERSION` at build time so support/telemetry can confirm exact commit parity.

---

## 4. Update Security Model

1. **Asymmetric Cryptographic Signing**:
   - Private signing key (`OTA_SIGNING_PRIVATE_KEY`) is stored **only** in GitHub Actions Secrets. It is **never** included in `dist/`, `capacitor.config.ts`, or the APK/IPA.
   - Public verification key (`OTA_SIGNING_PUBLIC_KEY`) is embedded in `capacitor.config.ts` (`plugins.CapacitorUpdater.publicKey`).
   - Any bundle with a missing, tampered, or invalid signature is rejected before extraction.
2. **Trusted Update Source**:
   - Update manifest URLs are pinned to HTTPS on the trusted `propertystudio.org` / `psbysrj01.vercel.app` origin. No arbitrary third-party URLs or dynamic code injection (`eval`) are permitted.
3. **Anti-Downgrade & Compatibility Gating**:
   - Manifest includes `version` (monotonic semver + build number), `minNativeVersion` (matching Android `versionCode` / iOS `CFBundleVersion`), and `channel`.
   - The app rejects bundles targeting a different channel, older version, or newer native runtime than installed.
4. **Atomic Swap & Automatic Rollback**:
   - Downloads occur into a staging directory; interrupted downloads are discarded without affecting the active bundle.
   - On launch, the app must call `CapacitorUpdater.notifyAppReady()` within the boot window after React mounts; otherwise, the plugin automatically reverts to the previous working bundle.

---

## 5. Native Release Boundary

| Change Type | Delivery Mechanism |
|---|---|
| React UI, Tailwind CSS, routes, copy, client validation, API client logic, static web assets | **OTA Web Bundle** (via `@capgo/capacitor-updater`) |
| New Capacitor plugins, `AndroidManifest.xml` permissions, `Info.plist`, Gradle/SDK bumps, app icons/splash, signing keys, `minNativeVersion` bump | **Native Store Release** (Play Store `.aab` / App Store `.ipa`) |

Native binaries (`classes.dex`, `.so`, Swift/Obj-C code) are **never** modified via OTA.

---

## 6. Environments & Release Channels

| Channel | Who Receives It | Backend Target | OTA Manifest Endpoint |
|---|---|---|---|
| `development` | Local dev builds only | Local / dev server | Disabled or local manifest |
| `preview` | Internal testing APKs (`build-android-debug.yml`) | Vercel Preview URL | `/ota/preview/manifest.json` |
| `production` | Play Store & App Store releases (`mobile-build.yml`) | `https://psbysrj01.vercel.app` | `/ota/production/manifest.json` |

The channel name is baked into the native build at compile time (`VITE_OTA_CHANNEL`), ensuring a `preview` APK cannot subscribe to `production` updates and vice versa.

---

## 7. Testing & Verification Plan

### Simulated / CI Tests (Before Device Testing)
- Verify `vite build` embeds `VITE_RELEASE_SHA` and `VITE_OTA_CHANNEL`.
- Verify bundle signing & verification script rejects tampered `.zip` files and mismatched signatures.
- Verify manifest schema validation (`minNativeVersion`, `channel`, monotonic `version`).
- Verify `tsc --noEmit`, `npm run build`, and `npx cap sync` succeed.

### Real-Device Tests (Required on Physical Android & iOS Devices)
1. **Fresh installation**: App boots from built-in `dist/` assets and calls `notifyAppReady()`.
2. **First OTA update**: Publish `1.0.1` to `preview` channel -> app downloads in background -> applies on restart.
3. **Multi-release update**: Update `1.0.1` -> `1.0.2` -> `1.0.3` cleanly.
4. **Interrupted download**: Toggle airplane mode mid-download -> app remains on current working bundle.
5. **Invalid bundle signature**: Serve a tampered zip -> plugin rejects update and logs verification failure.
6. **Incompatible native runtime**: Set `minNativeVersion` higher than installed `versionCode` -> app skips OTA and prompts/waits for store update.
7. **Failed update rollback**: Deploy a bundle that throws before `notifyAppReady()` -> plugin automatically rolls back to previous bundle on next launch.
8. **Offline startup**: Launch app in airplane mode -> cached/active bundle loads shell cleanly.
9. **API connectivity after update**: Login, OTP, SSE, and uploads continue targeting `VITE_API_BASE_URL` after OTA swap.
10. **Channel isolation**: Confirm `preview` APK ignores `production` manifest updates.

---

## 8. Implementation Plan & Exact Files to Modify (When Approved)

1. **Install plugin**: `npm install @capgo/capacitor-updater` and run `npx cap sync`.
2. **Update [capacitor.config.ts](file:///c:/Users/ADMIN/Downloads/ps%20apk/psbysrj01/capacitor.config.ts)**: Configure `plugins.CapacitorUpdater` (`autoUpdate: false` for controlled manual/background check, `publicKey`, `defaultChannel`).
3. **Add `src/lib/otaUpdater.ts`** and import in **[src/main.tsx](file:///c:/Users/ADMIN/Downloads/ps%20apk/psbysrj01/src/main.tsx)**:
   - Call `CapacitorUpdater.notifyAppReady()` on mount.
   - Check channel manifest on startup and `ps:app-resumed`, download verified bundle, and apply on next restart (or prompt user with a non-intrusive toast/banner).
4. **Add `scripts/ota-package.mjs`**: Zips `dist/`, computes SHA-256 + Ed25519/RSA signature using `OTA_SIGNING_PRIVATE_KEY`, and outputs `manifest.json`.
5. **Update [vercel.json](file:///c:/Users/ADMIN/Downloads/ps%20apk/psbysrj01/vercel.json)** (if hosting OTA manifests on Vercel): Serve `/ota/:channel/manifest.json` with `Cache-Control: no-store`.
6. **Add `.github/workflows/unified-release.yml`**: Runs `lint` + `test` -> deploys Vercel -> builds & signs OTA bundle -> publishes to `preview` or `production` channel.

---

## Known Limitations
- **Native changes still require store review**: Any new Capacitor plugin, permission, or SDK target bump requires a new `.aab` (Play Store) and `.ipa` (App Store).
- **Apple App Store Review**: OTA updates must strictly remain within Property Studio's existing real-estate platform functionality and must not introduce new unreviewed native capabilities or bypass App Store payment rules.

---

## Final Verdict

**`UNIFIED UPDATE ARCHITECTURE READY FOR IMPLEMENTATION`**
