import type {
  BrowserWindow as ElectronBrowserWindow,
  session as electronSession,
} from 'electron';
import { extractFirstBroadcastIdFromText, isXLoginUrl } from './x-discovery';

export const X_SESSION_PARTITION = 'persist:x-session';

export type XSessionDiscoveryResult =
  | {
      status: 'found';
      broadcastId: string;
      chatToken?: string;
      accessToken?: string;
      endpoint?: string;
      roomId?: string;
    }
  | { status: 'offline' }
  | { status: 'auth_required'; detail?: string }
  | { status: 'error'; detail: string };

export interface XSessionBridge {
  discoverLiveBroadcast(handle: string): Promise<XSessionDiscoveryResult>;
  dispose?(): Promise<void>;
}

interface ElectronRuntime {
  BrowserWindow: typeof ElectronBrowserWindow;
  session: typeof electronSession;
}

interface DomInspectionResult {
  href: string;
  broadcastId: string | null;
  hasLoginWall: boolean;
}

export interface ElectronXSessionBridgeOptions {
  partition?: string;
  discoveryTimeoutMs?: number;
  hydrationDelayMs?: number;
  loadElectron?: () => Promise<ElectronRuntime>;
}

async function defaultLoadElectron(): Promise<ElectronRuntime> {
  const electron = await import('electron');
  return {
    BrowserWindow: electron.BrowserWindow,
    session: electron.session,
  };
}

const DOM_INSPECTION_SCRIPT = `(() => {
  const href = String(window.location.href || '');
  const anchors = Array.from(document.querySelectorAll('a[href*="/i/broadcasts/"]'));
  for (const anchor of anchors) {
    const attr = anchor.getAttribute('href') || '';
    const match = attr.match(/\\/i\\/broadcasts\\/([a-zA-Z0-9_-]{6,})/i);
    if (match) {
      return { href, broadcastId: match[1], hasLoginWall: false };
    }
  }
  const html = document.documentElement ? document.documentElement.innerHTML : '';
  const htmlMatch = html.match(/(?:\\\\\\/|\\/)i(?:\\\\\\/|\\/)broadcasts(?:\\\\\\/|\\/)([a-zA-Z0-9_-]{6,})/i);
  if (htmlMatch) {
    return { href, broadcastId: htmlMatch[1], hasLoginWall: false };
  }
  const hasLoginForm = Boolean(
    document.querySelector('input[autocomplete="username"], input[name="text"][autocomplete], [data-testid="LoginForm_Login_Button"]')
  );
  return { href, broadcastId: null, hasLoginWall: hasLoginForm };
})()`;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export class ElectronXSessionBridge implements XSessionBridge {
  private readonly partition: string;
  private readonly discoveryTimeoutMs: number;
  private readonly hydrationDelayMs: number;
  private readonly loadElectron: () => Promise<ElectronRuntime>;

  private readonly hiddenWindows = new Set<ElectronBrowserWindow>();

  constructor(options: ElectronXSessionBridgeOptions = {}) {
    this.partition = options.partition ?? X_SESSION_PARTITION;
    this.discoveryTimeoutMs = options.discoveryTimeoutMs ?? 15_000;
    this.hydrationDelayMs = options.hydrationDelayMs ?? 3500;
    this.loadElectron = options.loadElectron ?? defaultLoadElectron;
  }

  async discoverLiveBroadcast(handle: string): Promise<XSessionDiscoveryResult> {
    const cleanHandle = handle.trim().replace(/^@+/, '');
    if (!cleanHandle) {
      return { status: 'offline' };
    }

    let runtime: ElectronRuntime;
    try {
      runtime = await this.loadElectron();
    } catch (error) {
      return {
        status: 'error',
        detail: error instanceof Error ? error.message : 'Electron runtime unavailable',
      };
    }

    const ses = runtime.session.fromPartition(this.partition);
    const win = new runtime.BrowserWindow({
      show: false,
      backgroundColor: '#111114',
      paintWhenInitiallyHidden: false,
      width: 1280,
      height: 800,
      webPreferences: {
        partition: this.partition,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    this.hiddenWindows.add(win);

    let detectedBroadcastId: string | null = null;
    let redirectedToLogin = false;

    const inspectUrl = (url: string): void => {
      if (isXLoginUrl(url)) {
        redirectedToLogin = true;
      }
      if (!detectedBroadcastId) {
        const fromPath = extractFirstBroadcastIdFromText(url);
        if (fromPath) {
          detectedBroadcastId = fromPath;
        } else {
          const queryMatch = url.match(/[?&]broadcast_id=([a-zA-Z0-9_-]{6,})/i);
          if (queryMatch) {
            detectedBroadcastId = queryMatch[1];
          }
        }
      }
    };

    const onNavigate = (_event: unknown, url: string): void => {
      inspectUrl(url);
    };

    const isAllowedXUrl = (url: string): boolean =>
      /^https:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com)(?:\/|$)/i.test(url.trim());

    win.webContents.setWindowOpenHandler?.(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event, url) => {
      inspectUrl(url);
      if (!isAllowedXUrl(url)) {
        event.preventDefault();
      }
    });
    win.webContents.on('did-navigate', onNavigate);
    win.webContents.on('did-navigate-in-page', onNavigate);
    win.webContents.on('will-redirect', onNavigate);
    ses.setPermissionRequestHandler?.((_webContents, _permission, callback) => {
      callback(false);
    });

    ses.webRequest.onBeforeRequest(
      {
        urls: [
          'https://x.com/*',
          'https://*.x.com/*',
          'https://twitter.com/*',
          'https://*.twitter.com/*',
          'https://proxsee.pscp.tv/*',
        ],
      },
      (details, callback) => {
        inspectUrl(details.url);
        callback({});
      },
    );

    try {
      const targetUrl = `https://x.com/${encodeURIComponent(cleanHandle)}`;
      await Promise.race([
        win.loadURL(targetUrl),
        sleep(this.discoveryTimeoutMs).then(() => {
          throw new Error('Timed out loading X profile page');
        }),
      ]);

      if (!detectedBroadcastId && !redirectedToLogin && this.hydrationDelayMs > 0) {
        await sleep(this.hydrationDelayMs);
      }

      const currentUrl = win.webContents.getURL();
      inspectUrl(currentUrl);

      if (redirectedToLogin) {
        return {
          status: 'auth_required',
          detail: 'X redirected to the login wall',
        };
      }

      if (detectedBroadcastId) {
        return {
          status: 'found',
          broadcastId: detectedBroadcastId,
        };
      }

      const domResult = (await win.webContents.executeJavaScript(
        DOM_INSPECTION_SCRIPT,
        true,
      )) as DomInspectionResult | null;

      if (domResult) {
        inspectUrl(domResult.href);
        if (domResult.broadcastId) {
          return {
            status: 'found',
            broadcastId: domResult.broadcastId,
          };
        }
        if (redirectedToLogin || domResult.hasLoginWall) {
          return {
            status: 'auth_required',
            detail: 'X login wall detected',
          };
        }
      }

      return { status: 'offline' };
    } catch (error) {
      if (redirectedToLogin) {
        return {
          status: 'auth_required',
          detail: 'X redirected to the login wall',
        };
      }
      if (detectedBroadcastId) {
        return {
          status: 'found',
          broadcastId: detectedBroadcastId,
        };
      }
      return {
        status: 'error',
        detail: error instanceof Error ? error.message : String(error),
      };
    } finally {
      ses.webRequest.onBeforeRequest(null);
      this.hiddenWindows.delete(win);
      if (!win.isDestroyed()) {
        win.destroy();
      }
    }
  }

  async dispose(): Promise<void> {
    for (const win of this.hiddenWindows) {
      if (!win.isDestroyed()) {
        win.destroy();
      }
    }
    this.hiddenWindows.clear();
  }
}
