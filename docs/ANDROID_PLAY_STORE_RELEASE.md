# Zulora AI — Android (Capacitor) & Google Play Store Release Guide

This repository uses **Capacitor 8** (`@capacitor/core`, `@capacitor/cli`, `@capacitor/android`) configured in `capacitor.config.ts` (`appId: com.zulora.ai`, `appName: Zulora AI`, `webDir: dist`).

---

## 1. Prerequisites on Developer Machine
- **Node.js 20+** and `npm install`
- **Android Studio (Ladybug / Meerkat or newer)** with **Android SDK Platform 36** (`compileSdkVersion = 36`, `targetSdkVersion = 36`), **Build-Tools**, and **JDK 17 or JDK 21** (Capacitor 8's Gradle wrapper requires JDK 17/21; Java 25 / class file major version 69 will fail Gradle semantic analysis until Android Studio Gradle JDK or `JAVA_HOME` is pointed to JDK 17/21).
- **Environment check**: Ensure `JAVA_HOME` points to JDK 17/21 and `ANDROID_HOME` points to your Android SDK before running Gradle CLI commands.

---

## 2. Sync Web Bundle into Android Project
Run after any frontend update:
```bash
npm run cap:build
```
This runs `npm run build` (building `dist/`) followed by `npx cap sync android` (copying `dist/` and syncing Capacitor Android configs).

Open directly in Android Studio:
```bash
npm run cap:android
```

---

## 3. Build Testing `.apk` (Debug / Sideload Testing)
From the `android/` directory:
```bash
cd android
./gradlew assembleDebug
```
Output APK:
`android/app/build/outputs/apk/debug/app-debug.apk`

---

## 4. Create Release Upload Keystore (First Time Only)
**Never commit `.keystore` or `keystore.properties` files to Git.** Both are excluded in `.gitignore`.
```bash
keytool -genkey -v -keystore android/app/zulora-release.keystore -alias zulora -keyalg RSA -keysize 2048 -validity 10000
```

Create `android/keystore.properties` (local only, gitignored):
```properties
storeFile=zulora-release.keystore
storePassword=YOUR_STORE_PASSWORD
keyAlias=zulora
keyPassword=YOUR_KEY_PASSWORD
```

---

## 5. Build Signed Play Store `.aab`
```bash
npm run cap:build
cd android
./gradlew bundleRelease
```
Output AAB for Google Play Console:
`android/app/build/outputs/bundle/release/app-release.aab`

---

## 6. Google Play Console Checklist (`com.zulora.ai`)
1. **App Access & Identity**:
   - Provide demo test credentials if Play Console reviewers test signed-in flows, or note Google Sign-In + guest demo mode on `/dashboard`.
2. **Privacy Policy, Terms & About URLs**:
   - Privacy Policy: `https://zulora.in/privacy`
   - Terms & Conditions: `https://zulora.in/terms`
   - About & Publisher Details: `https://zulora.in/about`
   - Support / Account Deletion Contact: `zulora.help@gmail.com`
3. **Google Play Billing & Subscriptions**:
   - Digital subscriptions (`Pro`, `Ultra Pro Max`) automatically switch to the modular Google Play Billing flow (`src/lib/billing/playBilling.ts` + `/api/payments/play-verify`) inside Capacitor Android (`zulora_pro_monthly`, `zulora_ultra_monthly`).
   - Connect a native Google Play `BillingClient` plugin (`ZuloraBilling` Capacitor plugin or `window.ZuloraPlayBilling` bridge) and set up `zulora_pro_monthly` & `zulora_ultra_monthly` in Play Console Monetization before uploading the production `.aab`.
4. **Permissions Declared (`AndroidManifest.xml`)**:
   - `INTERNET` (AI chat, Swarm, cloud sync)
   - `RECORD_AUDIO` (optional Live Voice & speech input)
   - `CAMERA`, `READ_MEDIA_IMAGES`, `READ_MEDIA_VIDEO` (optional media attachments & studio uploads)
   - `POST_NOTIFICATIONS` (optional user-scheduled reminders & task alerts)
5. **Data Safety Form**:
   - Encrypted in transit (`HTTPS/TLS`)
   - Data deletion available via in-app Account Settings & email `zulora.help@gmail.com`
