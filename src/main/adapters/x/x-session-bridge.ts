import type {
  BrowserWindow as ElectronBrowserWindow,
  session as electronSession,
} from 'electron';
import { extractFirstBroadcastIdFromText, isXLoginUrl } from './x-discovery';

export const X_SESSION_PARTITION = 'persist:x-session';
export const X_LOGIN_URL = 'https://x.com/i/flow/login';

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
  openAuthWindow(): Promise<void>;
  clearAuthSession(): Promise<void>;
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

function isAuthFlowUrl(url: string): boolean {
  if (isXLoginUrl(url)) {
    return true;
  }
  return /(?:^|https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com))\/(?:i\/flow\/signup|account\/access|logout)(?:[/?#]|$)/i.test(
    url.trim(),
  );
}

function isXDomainUrl(url: string): boolean {
  return /^https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com)(?:\/|$)/i.test(url.trim());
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

  private activeAuthPromise: Promise<void> | null = null;
  private activeAuthWindow: ElectronBrowserWindow | null = null;
  private readonly hiddenWindows = new Set<ElectronBrowserWindow>();

  constructor(options: ElectronXSessionBridgeOptions = {}) {
    this.partition = options.partition ?? X_SESSION_PARTITION;
    this.discoveryTimeoutMs = options.discoveryTimeoutMs ?? 15_000;
    this.hydrationDelayMs = options.hydrationDelayMs ?? 1500;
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

    win.webContents.on('did-navigate', onNavigate);
    win.webContents.on('did-navigate-in-page', onNavigate);
    win.webContents.on('will-redirect', onNavigate);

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

  async openAuthWindow(): Promise<void> {
    if (this.activeAuthPromise) {
      if (this.activeAuthWindow && !this.activeAuthWindow.isDestroyed()) {
        this.activeAuthWindow.focus();
      }
      return this.activeAuthPromise;
    }

    const runtime = await this.loadElectron();
    const ses = runtime.session.fromPartition(this.partition);

    this.activeAuthPromise = new Promise<void>((resolve) => {
      const authWin = new runtime.BrowserWindow({
        show: true,
        width: 520,
        height: 740,
        title: 'Sign in to X',
        autoHideMenuBar: true,
        webPreferences: {
          partition: this.partition,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      this.activeAuthWindow = authWin;

      let settled = false;
      const finish = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        this.activeAuthWindow = null;
        this.activeAuthPromise = null;
        resolve();
      };

      const checkAuthenticated = async (url: string): Promise<void> => {
        if (settled || !isXDomainUrl(url) || isAuthFlowUrl(url)) {
          return;
        }
        try {
          const cookies = await ses.cookies.get({ name: 'auth_token' });
          if (cookies.length > 0 && !authWin.isDestroyed()) {
            authWin.close();
          }
        } catch {
          // Ignore cookie read errors; user can still close window manually.
        }
      };

      authWin.webContents.on('did-navigate', (_event, url) => {
        void checkAuthenticated(url);
      });
      authWin.webContents.on('did-navigate-in-page', (_event, url) => {
        void checkAuthenticated(url);
      });
      authWin.on('closed', finish);

      void authWin.loadURL(X_LOGIN_URL).catch(() => {
        // If navigation fails or is aborted by close, allow closed handler to resolve.
      });
    });

    return this.activeAuthPromise;
  }

  async clearAuthSession(): Promise<void> {
    const runtime = await this.loadElectron();
    const ses = runtime.session.fromPartition(this.partition);
    await ses.clearStorageData();
    await ses.clearCache();
  }

  async dispose(): Promise<void> {
    if (this.activeAuthWindow && !this.activeAuthWindow.isDestroyed()) {
      this.activeAuthWindow.destroy();
    }
    this.activeAuthWindow = null;
    this.activeAuthPromise = null;

    for (const win of this.hiddenWindows) {
      if (!win.isDestroyed()) {
        win.destroy();
      }
    }
    this.hiddenWindows.clear();
  }
}
