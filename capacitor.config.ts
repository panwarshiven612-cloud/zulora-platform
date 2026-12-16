import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.zulora.ai',
  appName: 'Zulora AI',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    cleartext: false,
    allowNavigation: [
      'zulora.in',
      '*.zulora.in',
      '*.googleapis.com',
      '*.firebaseapp.com',
      '*.firebaseio.com',
      '*.cloudfunctions.net',
      'accounts.google.com'
    ]
  },
  android: {
    buildOptions: {
      keystorePath: 'keystore/zulora-release.keystore',
      keystoreAlias: 'zulora',
      releaseType: 'AAB'
    },
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
    loggingBehavior: 'none',
    minWebViewVersion: 72
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1500,
      launchAutoHide: true,
      backgroundColor: '#070b14',
      androidSplashResourceName: 'splash',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
      splashFullScreen: true,
      splashImmersive: true
    },
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert']
    }
  }
};

export default config;
