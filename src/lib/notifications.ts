import { getMessaging, getToken, isSupported, MessagePayload, onMessage } from 'firebase/messaging';
import { app, firebaseConfig } from './firebase';
import { NotificationCategory, NotificationPreferences } from './types';

export const DEFAULT_NOTIF_PREFS: NotificationPreferences = {
  inAppToasts: true,
  browserAlerts: true,
  tasks: true,
  tests: true,
  notices: true,
  attendance: true,
  doubts: true,
  system: true,
};

export type FcmSetupStatus =
  | 'idle'
  | 'registered'
  | 'vapid_missing'
  | 'unsupported'
  | 'iframe_blocked'
  | 'permission_required'
  | 'permission_denied'
  | 'error';

export type SwStatus = 'checking' | 'ready' | 'unsupported' | 'error';

export interface NotificationEnvironment {
  inIframe: boolean;
  isSecureContext: boolean;
  notificationApiSupported: boolean;
  serviceWorkerSupported: boolean;
  pushManagerSupported: boolean;
  permission: NotificationPermission | 'unsupported';
  vapidConfigured: boolean;
  firebaseMessagingConfigured: boolean;
}

export function getVapidKey(): string {
  const key = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_FIREBASE_VAPID_KEY;
  return typeof key === 'string' ? key.trim() : '';
}

export function isEmbeddedFrame(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function detectNotificationEnvironment(): NotificationEnvironment {
  if (typeof window === 'undefined') {
    return {
      inIframe: false,
      isSecureContext: false,
      notificationApiSupported: false,
      serviceWorkerSupported: false,
      pushManagerSupported: false,
      permission: 'unsupported',
      vapidConfigured: false,
      firebaseMessagingConfigured: false,
    };
  }

  const notificationApiSupported = typeof Notification !== 'undefined';
  const serviceWorkerSupported = 'serviceWorker' in navigator;
  const pushManagerSupported = 'PushManager' in window;
  const vapidConfigured = getVapidKey().length > 10;
  const firebaseMessagingConfigured = Boolean(
    firebaseConfig.projectId && firebaseConfig.messagingSenderId && firebaseConfig.appId
  );

  return {
    inIframe: isEmbeddedFrame(),
    isSecureContext: window.isSecureContext,
    notificationApiSupported,
    serviceWorkerSupported,
    pushManagerSupported,
    permission: notificationApiSupported ? Notification.permission : 'unsupported',
    vapidConfigured,
    firebaseMessagingConfigured,
  };
}

export function normalizeNotifPrefs(raw?: Partial<NotificationPreferences> | null): NotificationPreferences {
  return {
    inAppToasts: raw?.inAppToasts !== false,
    browserAlerts: raw?.browserAlerts !== false,
    tasks: raw?.tasks !== false,
    tests: raw?.tests !== false,
    notices: raw?.notices !== false,
    attendance: raw?.attendance !== false,
    doubts: raw?.doubts !== false,
    system: raw?.system !== false,
  };
}

export function isCategoryEnabled(prefs: NotificationPreferences, category: string): boolean {
  const normalized = category.toLowerCase() as NotificationCategory;
  if (normalized in prefs) {
    return Boolean(prefs[normalized]);
  }
  return prefs.system;
}

export async function registerMessagingServiceWorker(): Promise<{
  registration: ServiceWorkerRegistration | null;
  status: SwStatus;
  message: string;
}> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return {
      registration: null,
      status: 'unsupported',
      message: 'Service workers are not supported in this browser.',
    };
  }

  if (!window.isSecureContext) {
    return {
      registration: null,
      status: 'error',
      message: 'Service workers require HTTPS (or localhost).',
    };
  }

  try {
    const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
      scope: '/',
    });
    return {
      registration,
      status: 'ready',
      message: 'Service worker registered with root scope (/).',
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Registration failed.';
    return {
      registration: null,
      status: 'error',
      message: detail,
    };
  }
}

export async function showLocalBrowserNotification(
  title: string,
  body: string,
  options?: { tag?: string; category?: string; url?: string; requireInteraction?: boolean }
): Promise<{
  delivered: boolean;
  channel?: 'service_worker' | 'window';
  reason?: 'embedded_preview' | 'unsupported' | 'permission_required' | 'permission_denied' | 'blocked';
  message: string;
}> {
  const env = detectNotificationEnvironment();

  if (!env.notificationApiSupported) {
    return {
      delivered: false,
      reason: 'unsupported',
      message: 'This browser does not support native notifications. In-app alerts remain active.',
    };
  }

  if (env.inIframe) {
    return {
      delivered: false,
      reason: 'embedded_preview',
      message:
        'Browser pop-ups are restricted inside the embedded preview frame. In-app alerts still work here—open the app in a new tab to test native browser notifications.',
    };
  }

  if (env.permission === 'denied') {
    return {
      delivered: false,
      reason: 'permission_denied',
      message:
        'Notifications are blocked in your browser site settings. Click the lock/tune icon in your address bar to allow notifications for this site.',
    };
  }

  if (env.permission !== 'granted') {
    return {
      delivered: false,
      reason: 'permission_required',
      message: 'Click Enable Notifications first to grant browser permission.',
    };
  }

  const notifTitle = title.startsWith('PROJECT AIR 1:2') ? title : `PROJECT AIR 1:2 — ${title}`;
  const notifData = {
    url: options?.url || '/',
    category: options?.category || 'system',
    notifId: options?.tag || '',
  };

  // Prefer ServiceWorkerRegistration.showNotification (works reliably on HTTPS desktop & mobile notification tray)
  if (env.serviceWorkerSupported && env.isSecureContext) {
    try {
      const reg = await navigator.serviceWorker.getRegistration('/');
      if (reg && 'showNotification' in reg) {
        const swOptions: NotificationOptions & { vibrate?: number[]; renotify?: boolean } = {
          body,
          icon: '/favicon.ico',
          badge: '/favicon.ico',
          tag: options?.tag || `kon-air-${Date.now()}`,
          renotify: true,
          vibrate: [150, 80, 150],
          requireInteraction: Boolean(options?.requireInteraction),
          data: notifData,
        };
        await reg.showNotification(notifTitle, swOptions);
        return {
          delivered: true,
          channel: 'service_worker',
          message: 'Notification pushed to your browser/device notification tray via service worker.',
        };
      }
    } catch {
      // fall through to Window Notification fallback outside iframes
    }
  }

  // Direct Window Notification fallback (standalone tab only)
  try {
    const n = new Notification(notifTitle, {
      body,
      icon: '/favicon.ico',
      tag: options?.tag || `kon-air-${Date.now()}`,
    });
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore
      }
      n.close();
    };
    return {
      delivered: true,
      channel: 'window',
      message: 'Browser notification displayed.',
    };
  } catch {
    return {
      delivered: false,
      reason: 'blocked',
      message:
        'Your browser blocked the native notification pop-up. In-app notifications remain active—try opening in a new HTTPS tab or checking OS notification settings.',
    };
  }
}

export async function initializeFcmMessaging(
  onForegroundMessage: (payload: MessagePayload) => void
): Promise<{
  token: string | null;
  status: FcmSetupStatus;
  swStatus: SwStatus;
  message: string;
  unsubscribe?: () => void;
}> {
  const env = detectNotificationEnvironment();

  if (!env.firebaseMessagingConfigured) {
    return {
      token: null,
      status: 'error',
      swStatus: env.serviceWorkerSupported ? 'checking' : 'unsupported',
      message: 'Firebase messaging configuration is missing from firebase-applet-config.json.',
    };
  }

  if (env.inIframe) {
    return {
      token: null,
      status: 'iframe_blocked',
      swStatus: env.serviceWorkerSupported ? 'checking' : 'unsupported',
      message:
        'Embedded preview frame detected. In-app notifications are active; open in a new tab to enable browser push notifications.',
    };
  }

  if (!env.isSecureContext || !env.notificationApiSupported || !env.serviceWorkerSupported || !env.pushManagerSupported) {
    return {
      token: null,
      status: 'unsupported',
      swStatus: env.serviceWorkerSupported ? 'checking' : 'unsupported',
      message: 'This browser or connection does not support Firebase Cloud Messaging push (requires HTTPS).',
    };
  }

  const swResult = await registerMessagingServiceWorker();

  if (env.permission === 'denied') {
    return {
      token: null,
      status: 'permission_denied',
      swStatus: swResult.status,
      message: 'Notification permission is denied in browser settings.',
    };
  }

  if (env.permission !== 'granted') {
    return {
      token: null,
      status: 'permission_required',
      swStatus: swResult.status,
      message: 'Click Enable Notifications to activate browser push alerts.',
    };
  }

  const vapidKey = getVapidKey();
  if (!vapidKey) {
    return {
      token: null,
      status: 'vapid_missing',
      swStatus: swResult.status,
      message:
        'Browser alerts are active while this tab is open. Add VITE_FIREBASE_VAPID_KEY (Firebase Web Push certificate) to register FCM background tokens.',
    };
  }

  try {
    const supported = await isSupported();
    if (!supported) {
      return {
        token: null,
        status: 'unsupported',
        swStatus: swResult.status,
        message: 'Firebase Cloud Messaging is not supported in this browser.',
      };
    }

    const messaging = getMessaging(app);
    const unsubscribe = onMessage(messaging, onForegroundMessage);

    if (!swResult.registration) {
      return {
        token: null,
        status: 'error',
        swStatus: swResult.status,
        message: `Service worker unavailable: ${swResult.message}`,
        unsubscribe,
      };
    }

    const token = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: swResult.registration,
    });

    if (!token) {
      return {
        token: null,
        status: 'error',
        swStatus: swResult.status,
        message: 'Could not retrieve an FCM registration token. Verify your VAPID key and browser settings.',
        unsubscribe,
      };
    }

    return {
      token,
      status: 'registered',
      swStatus: swResult.status,
      message: 'Firebase Cloud Messaging token registered for this device.',
      unsubscribe,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Unable to initialize Firebase Cloud Messaging.';
    return {
      token: null,
      status: 'error',
      swStatus: swResult.status,
      message: detail,
    };
  }
}
