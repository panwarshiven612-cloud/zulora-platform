/**
 * nativeBridge.ts — Capacitor Android & Cross-Platform Native Bridge
 * =====================================================================
 * - Routes relative `/api/*` requests to production `https://zulora.in` when
 *   running inside Capacitor Android (`https://localhost` / `capacitor://localhost`).
 * - Provides safe capability checks and permission helpers for notifications,
 *   camera/media capture, microphone/voice, external URL launching, and screen share.
 */

import { Capacitor } from '@capacitor/core';

const REMOTE_API_ORIGIN = (
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_ORIGIN) ||
  'https://zulora.in'
).replace(/\/+$/, '');

let bridgeInitialized = false;

export function isNativeMobilePlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function getRuntimePlatform(): 'android' | 'ios' | 'web' {
  try {
    const p = Capacitor.getPlatform();
    if (p === 'android' || p === 'ios') return p;
    return 'web';
  } catch {
    return 'web';
  }
}

export function resolveApiUrl(url: string): string {
  if (!isNativeMobilePlatform()) return url;
  if (typeof url === 'string' && url.startsWith('/api/')) {
    return `${REMOTE_API_ORIGIN}${url}`;
  }
  return url;
}

export function initCapacitorBridge(): void {
  if (bridgeInitialized || typeof window === 'undefined') return;
  bridgeInitialized = true;

  if (!isNativeMobilePlatform() || typeof window.fetch !== 'function') return;

  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof input === 'string' && input.startsWith('/api/')) {
      return originalFetch(`${REMOTE_API_ORIGIN}${input}`, {
        ...init,
        credentials: init?.credentials || 'include'
      });
    }
    if (typeof Request !== 'undefined' && input instanceof Request) {
      const parsed = new URL(input.url, window.location.origin);
      if (parsed.origin === window.location.origin && parsed.pathname.startsWith('/api/')) {
        const redirected = new Request(`${REMOTE_API_ORIGIN}${parsed.pathname}${parsed.search}`, input);
        return originalFetch(redirected, init);
      }
    }
    return originalFetch(input, init);
  };
}

export async function requestAppNotifications(): Promise<'granted' | 'denied' | 'unsupported'> {
  if (typeof window === 'undefined') return 'unsupported';
  const capPlugins = (window as any).Capacitor?.Plugins;
  if (isNativeMobilePlatform() && capPlugins?.PushNotifications?.requestPermissions) {
    try {
      const res = await capPlugins.PushNotifications.requestPermissions();
      if (res?.receive === 'granted') {
        await capPlugins.PushNotifications.register?.().catch(() => {});
        return 'granted';
      }
      return 'denied';
    } catch {
      return 'denied';
    }
  }
  if ('Notification' in window && typeof Notification.requestPermission === 'function') {
    const perm = await Notification.requestPermission().catch(() => 'denied');
    return perm === 'granted' ? 'granted' : 'denied';
  }
  return 'unsupported';
}

export async function ensureAudioOrCameraAccess(options: { audio?: boolean; video?: boolean } = { audio: true }): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return false;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: Boolean(options.audio),
      video: Boolean(options.video)
    });
    stream.getTracks().forEach(t => t.stop());
    return true;
  } catch {
    return false;
  }
}

export function isScreenShareSupported(): boolean {
  if (typeof navigator === 'undefined') return false;
  // Android WebView does not allow web getDisplayMedia directly; requires desktop/Chromium WebRTC
  if (getRuntimePlatform() === 'android') return false;
  return Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');
}

export async function openExternalAppUrl(url: string): Promise<void> {
  if (typeof window === 'undefined' || !url) return;
  const capPlugins = (window as any).Capacitor?.Plugins;
  if (isNativeMobilePlatform() && capPlugins?.Browser?.open) {
    try {
      await capPlugins.Browser.open({ url });
      return;
    } catch { /* fallback below */ }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}
