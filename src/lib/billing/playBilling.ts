/**
 * playBilling.ts — Modular Google Play Billing & Platform Payment Router
 * =====================================================================
 * Separates Web UPI/UTR checkout from Android Google Play Billing
 * subscriptions (`BillingClient`) so Play Store builds comply strictly
 * with Google Play Payments Policy for digital goods & AI tiers.
 */

import { Capacitor } from '@capacitor/core';

export const GOOGLE_PLAY_SUBSCRIPTION_SKUS = {
  pro: 'zulora_pro_monthly',
  ultra: 'zulora_ultra_monthly'
} as const;

export type PlaySubscriptionTier = keyof typeof GOOGLE_PLAY_SUBSCRIPTION_SKUS;

export interface PlayPurchaseResult {
  ok: boolean;
  status: 'activated' | 'pending_verification' | 'unavailable' | 'cancelled';
  productId: string;
  orderId?: string;
  message: string;
}

export function isAndroidNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

interface NativeBillingBridge {
  purchaseSubscription?: (opts: { productId: string; uid?: string }) => Promise<{
    purchaseToken?: string;
    orderId?: string;
    cancelled?: boolean;
  }>;
  restorePurchases?: () => Promise<Array<{ productId: string; purchaseToken: string; orderId?: string }>>;
}

function getNativeBillingBridge(): NativeBillingBridge | null {
  if (typeof window === 'undefined') return null;
  const w = window as any;
  return w.Capacitor?.Plugins?.ZuloraBilling || w.ZuloraPlayBilling || null;
}

export async function purchaseGooglePlaySubscription(
  tier: PlaySubscriptionTier,
  currentUser?: { uid?: string; email?: string; getIdToken?: () => Promise<string> } | null
): Promise<PlayPurchaseResult> {
  const productId = GOOGLE_PLAY_SUBSCRIPTION_SKUS[tier];
  if (!isAndroidNativeApp()) {
    return {
      ok: false,
      status: 'unavailable',
      productId,
      message: 'Google Play Billing is only active inside the Zulora AI Android Play Store app.'
    };
  }

  const bridge = getNativeBillingBridge();
  if (!bridge?.purchaseSubscription) {
    return {
      ok: false,
      status: 'unavailable',
      productId,
      message: 'Google Play Billing service is initializing. Please ensure the app is installed via Google Play Store with an active Google account, or try again shortly.'
    };
  }

  try {
    const purchase = await bridge.purchaseSubscription({ productId, uid: currentUser?.uid });
    if (purchase?.cancelled) {
      return { ok: false, status: 'cancelled', productId, message: 'Purchase cancelled.' };
    }
    if (!purchase?.purchaseToken) {
      return {
        ok: false,
        status: 'unavailable',
        productId,
        message: 'No purchase token returned by Google Play.'
      };
    }

    const token = currentUser?.getIdToken ? await currentUser.getIdToken().catch(() => '') : '';
    const verifyRes = await fetch('/api/payments/play-verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify({
        productId,
        purchaseToken: purchase.purchaseToken,
        orderId: purchase.orderId || '',
        email: currentUser?.email || ''
      })
    });
    const verifyData = await verifyRes.json().catch(() => ({}));
    if (!verifyRes.ok) {
      throw new Error(verifyData.error || 'Could not verify Google Play subscription receipt.');
    }

    return {
      ok: true,
      status: verifyData.status || 'pending_verification',
      productId,
      orderId: purchase.orderId,
      message: verifyData.message || 'Google Play subscription verified.'
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 'unavailable',
      productId,
      message: err?.message || 'Google Play Billing request failed.'
    };
  }
}

export async function restoreGooglePlayPurchases(
  currentUser?: { uid?: string; email?: string; getIdToken?: () => Promise<string> } | null
): Promise<PlayPurchaseResult> {
  const bridge = getNativeBillingBridge();
  if (!isAndroidNativeApp() || !bridge?.restorePurchases) {
    return {
      ok: false,
      status: 'unavailable',
      productId: GOOGLE_PLAY_SUBSCRIPTION_SKUS.pro,
      message: 'Play Store purchase restoration is available in the signed Google Play Android release.'
    };
  }
  const purchases = await bridge.restorePurchases().catch(() => []);
  if (!Array.isArray(purchases) || purchases.length === 0) {
    return {
      ok: false,
      status: 'cancelled',
      productId: GOOGLE_PLAY_SUBSCRIPTION_SKUS.pro,
      message: 'No active Google Play subscriptions found on this device.'
    };
  }
  const latest = purchases[0];
  const token = currentUser?.getIdToken ? await currentUser.getIdToken().catch(() => '') : '';
  const verifyRes = await fetch('/api/payments/play-verify', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: JSON.stringify({
      productId: latest.productId,
      purchaseToken: latest.purchaseToken,
      orderId: latest.orderId || '',
      email: currentUser?.email || ''
    })
  });
  const data = await verifyRes.json().catch(() => ({}));
  return {
    ok: verifyRes.ok,
    status: verifyRes.ok ? 'pending_verification' : 'unavailable',
    productId: latest.productId,
    orderId: latest.orderId,
    message: data.message || (verifyRes.ok ? 'Play purchase restored.' : 'Could not verify restored purchase.')
  };
}
