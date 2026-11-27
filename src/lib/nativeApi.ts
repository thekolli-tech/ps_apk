import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { StatusBar, Style } from '@capacitor/status-bar';

const DEFAULT_API_BASE_URL = 'https://psbysrj01.vercel.app';

export function getApiBaseUrl(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
  if (configured) {
    return configured.replace(/\/+$/, '');
  }
  return DEFAULT_API_BASE_URL;
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  if (!Capacitor.isNativePlatform()) {
    return path;
  }
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${getApiBaseUrl()}${normalized}`;
}

export async function openExternalUrl(url: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await Browser.open({ url });
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

/**
 * In native Capacitor builds (Android / iOS), the app is served from
 * https://localhost or capacitor://localhost, so relative `/api/...` calls
 * must be routed to the deployed backend API origin.
 */
export function initNativeApiBridge(): void {
  if (typeof window === 'undefined' || !Capacitor.isNativePlatform()) {
    return;
  }

  const baseUrl = getApiBaseUrl();
  const originalFetch = window.fetch.bind(window);

  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (typeof input === 'string' && input.startsWith('/api/')) {
      return originalFetch(`${baseUrl}${input}`, {
        credentials: 'include',
        ...init,
      });
    }

    if (input instanceof URL && input.origin === window.location.origin && input.pathname.startsWith('/api/')) {
      return originalFetch(`${baseUrl}${input.pathname}${input.search}`, {
        credentials: 'include',
        ...init,
      });
    }

    if (input instanceof Request) {
      const reqUrl = new URL(input.url, window.location.origin);
      if (reqUrl.origin === window.location.origin && reqUrl.pathname.startsWith('/api/')) {
        const rewritten = new Request(`${baseUrl}${reqUrl.pathname}${reqUrl.search}`, input);
        return originalFetch(rewritten, init);
      }
    }

    return originalFetch(input, init);
  };

  if (typeof window.EventSource !== 'undefined') {
    const OriginalEventSource = window.EventSource;
    window.EventSource = class extends OriginalEventSource {
      constructor(url: string | URL, eventSourceInitDict?: EventSourceInit) {
        const raw = typeof url === 'string' ? url : url.toString();
        const resolved = raw.startsWith('/api/') ? `${baseUrl}${raw}` : url;
        super(resolved, { withCredentials: true, ...eventSourceInitDict });
      }
    };
  }
}

let shellInitialized = false;

export function initNativeShell(): void {
  if (shellInitialized || typeof window === 'undefined' || !Capacitor.isNativePlatform()) {
    return;
  }
  shellInitialized = true;

  StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
  if (Capacitor.getPlatform() === 'android') {
    StatusBar.setBackgroundColor({ color: '#001C38' }).catch(() => {});
  }

  CapApp.addListener('backButton', ({ canGoBack }) => {
    if (canGoBack && window.history.length > 1) {
      window.history.back();
    } else {
      CapApp.exitApp();
    }
  }).catch(() => {});

  CapApp.addListener('appStateChange', ({ isActive }) => {
    if (isActive) {
      window.dispatchEvent(new CustomEvent('ps:app-resumed'));
    }
  }).catch(() => {});
}

initNativeApiBridge();
initNativeShell();
