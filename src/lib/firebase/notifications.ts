/**
 * notifications.ts — Zulora AI Web Push & FCM Background Alerts
 * =============================================================
 * Handles background push notifications when a user navigates away from
 * the tab while a heavy model query or video task is generating.
 * Deep-links directly back to the active chat session upon click.
 * Includes 24-hour automated re-engagement reminders.
 */

import { getToken, onMessage, type Messaging } from 'firebase/messaging';
import { doc, setDoc, arrayUnion, serverTimestamp } from 'firebase/firestore';

let messagingInstance: Messaging | null = null;

async function getMessagingInstance(): Promise<Messaging | null> {
  if (messagingInstance) return messagingInstance;
  if (typeof window === 'undefined') return null;
  try {
    const firebaseModule = await import('./firebase');
    messagingInstance = await firebaseModule.getClientMessaging();
    return messagingInstance;
  } catch (err) {
    console.warn('[Notifications] Failed to load firebase messaging module:', err);
    return null;
  }
}

/**
 * Requests Notification permission and registers FCM service worker token
 */
export async function requestNotificationPermission(userId?: string, db?: any): Promise<string | null> {
  if (typeof window === 'undefined' || !('Notification' in window)) return null;
  try {
    const permission = Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();
    if (permission !== 'granted') return null;

    // Register service worker if supported and wait until ready
    let swReg: ServiceWorkerRegistration | undefined;
    if ('serviceWorker' in navigator) {
      try {
        swReg = await navigator.serviceWorker.register('/firebase-messaging-sw.js', { scope: '/' });
        swReg = await navigator.serviceWorker.ready.catch(() => swReg);
      } catch (swErr) {
        console.warn('[Notifications] Service worker registration error:', swErr);
      }
    }

    const messaging = await getMessagingInstance();
    if (!messaging) return 'granted';

    const vapidKey = String((import.meta as any).env?.VITE_FIREBASE_VAPID_KEY || '').trim();
    const token = await getToken(messaging, {
      ...(vapidKey ? { vapidKey } : {}),
      serviceWorkerRegistration: swReg
    });

    if (token && userId && db) {
      await Promise.allSettled([
        setDoc(
          doc(db, 'users', userId),
          { fcmToken: token, fcmTokens: arrayUnion(token), fcmUpdatedAt: serverTimestamp() },
          { merge: true }
        ),
        setDoc(
          doc(db, 'users', userId, 'settings', 'fcm_token'),
          { token, updatedAt: Date.now(), platform: 'web' },
          { merge: true }
        )
      ]);
      console.log('[Notifications] FCM token registered for user:', userId);
    }
    return token || 'granted';
  } catch (err) {
    console.warn('[Notifications] requestNotificationPermission encountered an error:', err);
    return null;
  }
}

export async function subscribeForegroundNotifications(
  onReceive: (payload: { title: string; body: string; data?: Record<string, any> }) => void
): Promise<() => void> {
  if (typeof window === 'undefined') return () => {};
  try {
    const messaging = await getMessagingInstance();
    if (!messaging) return () => {};
    return onMessage(messaging, payload => {
      const title = String(payload?.notification?.title || payload?.data?.title || 'Zulora AI');
      const body = String(payload?.notification?.body || payload?.data?.body || 'Notification received.');
      onReceive({ title, body, data: payload?.data || {} });
    });
  } catch {
    return () => {};
  }
}

export async function sendServerPushNotification(
  payload: { uid?: string; token?: string; title: string; body: string; url?: string; sessionId?: string },
  authToken?: string
) {
  const res = await fetch('/api/notifications/send', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
    },
    body: JSON.stringify(payload)
  });
  const rawText = await res.text().catch(() => '');
  let data: any = {};
  if (rawText) {
    try { data = JSON.parse(rawText); }
    catch { data = { error: rawText.trim().slice(0, 200) }; }
  }
  if (!res.ok) throw new Error(data.error || `Push delivery failed (HTTP ${res.status})`);
  return data;
}

export interface CompletionNotificationOptions {
  sessionId: string;
  sessionTitle?: string;
  promptSnippet?: string;
  url?: string;
  force?: boolean;
}

/**
 * Sends a background web push notification when response generation finishes
 * while the user has navigated away or minimized the window.
 */
export async function sendCompletionNotification(options: CompletionNotificationOptions): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  // Only trigger if tab is hidden (navigated away / in background) unless forced
  const isBackgrounded = typeof document !== 'undefined' && document.visibilityState === 'hidden';
  if (!isBackgrounded && !options.force) {
    return false;
  }

  const sessionId = options.sessionId || 'current';
  const targetUrl = options.url || `/dashboard?session=${sessionId}`;
  const title = 'Your response is ready';
  const bodyText = options.sessionTitle 
    ? `${options.sessionTitle.slice(0, 80)}`
    : (options.promptSnippet ? `"${options.promptSnippet.slice(0, 60)}..." is complete.` : 'Your Zulora AI response has finished generating.');

  const notificationData = {
    sessionId,
    url: targetUrl,
    timestamp: Date.now()
  };

  // 1. Try displaying via active Service Worker registration (native web push behavior)
  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration('/firebase-messaging-sw.js') || await navigator.serviceWorker.ready;
      if (reg && 'showNotification' in reg) {
        await (reg as any).showNotification(title, {
          body: bodyText,
          icon: '/favicon.ico',
          badge: '/favicon.ico',
          tag: `zulora-complete-${sessionId}`,
          data: notificationData,
          renotify: true
        });
        return true;
      }
    } catch (swErr) {
      console.warn('[Notifications] SW showNotification fallback to DOM Notification:', swErr);
    }
  }

  // 2. Direct DOM Notification Fallback
  try {
    const notif = new Notification(title, {
      body: bodyText,
      icon: '/favicon.ico',
      tag: `zulora-complete-${sessionId}`,
      data: notificationData
    });

    notif.onclick = () => {
      window.focus();
      notif.close();
      if (typeof window !== 'undefined') {
        window.location.href = targetUrl;
      }
    };
    return true;
  } catch (domErr) {
    console.warn('[Notifications] DOM Notification failed:', domErr);
    return false;
  }
}

/**
 * 24-Hour Automated Re-engagement Reminder Service
 * Triggers when users are inactive for 24 hours, combining their name and last project search
 * e.g., "Zulora is waiting for you, Shiven! Let's continue building your web app."
 */
export async function checkAndTrigger24HourReminder(
  userId: string,
  userName: string = 'Explorer',
  lastTopicOrProject: string = 'your AI project'
): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  const storageKey = `zulora_last_active_${userId}`;
  const now = Date.now();
  let lastActive = 0;
  try {
    lastActive = parseInt(localStorage.getItem(storageKey) || '0', 10);
  } catch {}

  // Update last active in localStorage
  try {
    localStorage.setItem(storageKey, now.toString());
  } catch {}

  // Check if user was away for > 24 hours (86,400,000 ms)
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;
  if (lastActive > 0 && now - lastActive >= ONE_DAY_MS) {
    const title = `Zulora is waiting for you, ${userName}!`;
    const body = `Let's continue building ${lastTopicOrProject}. Your models and token budget are ready.`;
    
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration('/firebase-messaging-sw.js') || await navigator.serviceWorker.ready;
        if (reg && 'showNotification' in reg) {
          await (reg as any).showNotification(title, {
            body,
            icon: '/favicon.ico',
            tag: `zulora-reminder-${userId}`,
            data: { url: '/dashboard', timestamp: now }
          });
          return true;
        }
      }
      new Notification(title, { body, icon: '/favicon.ico' });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export default {
  requestNotificationPermission,
  subscribeForegroundNotifications,
  sendServerPushNotification,
  sendCompletionNotification,
  checkAndTrigger24HourReminder
};
