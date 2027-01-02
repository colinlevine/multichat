import { join } from 'node:path';
import { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, shell } from 'electron';
import { IPC_CHANNELS, type PlatformConfig } from '../shared/types';
import { ChatHub } from './chat';
import { readSettingsSync, type SettingsPatch } from './config';
import { configureGraphics } from './graphics';
import { isAllowedReleaseUrl, UpdateChecker } from './updates';

let mainWindow: BrowserWindow | null = null;
let chatHub: ChatHub | null = null;
let updateChecker: UpdateChecker | null = null;
let isQuitting = false;
let hasCreatedMainWindow = false;

const processStartMs = Date.now();
const settingsFilePath = join(app.getPath('userData'), 'settings.json');
const startupSettings = readSettingsSync(settingsFilePath);
configureGraphics(app, {
  hardwareAcceleration: startupSettings.appearance.hardwareAcceleration,
});
if (process.platform === 'linux') {
  app.setDesktopName('multichat.desktop');
}

function sendToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function configureApplicationMenu(): void {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: app.name,
        submenu: [{ role: 'hide' }, { role: 'close' }, { type: 'separator' }, { role: 'quit' }],
      },
      {
        label: 'Edit',
        submenu: [
          { role: 'undo' },
          { role: 'redo' },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' },
        ],
      },
    ]),
  );
}

function loadAppIcon() {
  const icon = nativeImage.createFromPath(join(__dirname, '../../build/icon.png'));
  return icon.isEmpty() ? undefined : icon;
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 600,
    height: 840,
    minWidth: 420,
    minHeight: 480,
    show: false,
    backgroundColor: '#111114',
    title: 'multichat',
    icon: loadAppIcon(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => {
    if (process.env.MULTICHAT_BENCHMARK_STARTUP === '1') {
      console.log(`startup_show_ms=${Date.now() - processStartMs}`);
      app.exit(0);
      return;
    }
    if (!win.isDestroyed()) {
      win.show();
    }
  });

  if (process.platform !== 'darwin') {
    win.removeMenu();
  }

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, targetUrl) => {
    const devUrl = process.env.ELECTRON_RENDERER_URL;
    if (devUrl) {
      try {
        if (new URL(targetUrl).origin === new URL(devUrl).origin) {
          return;
        }
      } catch {
        // Invalid URL; fall through and block.
      }
    }
    event.preventDefault();
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }

  return win;
}

function registerIpcHandlers(hub: ChatHub, checker: UpdateChecker): void {
  ipcMain.handle(IPC_CHANNELS.GET_INITIAL_STATE, () => hub.getInitialState());
  ipcMain.handle(IPC_CHANNELS.UPDATE_SETTINGS, (_event, patch: SettingsPatch) =>
    hub.updateSettings(patch),
  );
  ipcMain.handle(IPC_CHANNELS.UPDATE_PLATFORMS, (_event, platforms: PlatformConfig) =>
    hub.updatePlatforms(platforms),
  );
  ipcMain.handle(IPC_CHANNELS.COPY_TO_CLIPBOARD, (_event, text: unknown) => {
    if (typeof text === 'string') {
      clipboard.writeText(text);
    }
  });
  ipcMain.handle(IPC_CHANNELS.GET_UPDATE_INFO, () => checker.getLatestUpdate());
  ipcMain.handle(IPC_CHANNELS.OPEN_RELEASE_PAGE, async () => {
    const url = checker.getReleaseUrl();
    if (isAllowedReleaseUrl(url)) {
      await shell.openExternal(url);
    }
  });

  hub.onChatMessage((msg) => sendToRenderer(IPC_CHANNELS.CHAT_MESSAGE, msg));
  hub.onChatDelete((ev) => sendToRenderer(IPC_CHANNELS.CHAT_DELETE, ev));
  hub.onPlatformStatus((status) => sendToRenderer(IPC_CHANNELS.PLATFORM_STATUS, status));
  hub.onObsStatus((status) => sendToRenderer(IPC_CHANNELS.OBS_STATUS, status));
  hub.onSettingsChanged((settings) => sendToRenderer(IPC_CHANNELS.SETTINGS_CHANGED, settings));
  checker.onUpdateAvailable((info) => sendToRenderer(IPC_CHANNELS.UPDATE_AVAILABLE, info));
}

app.whenReady().then(() => {
  if (process.env.MULTICHAT_BENCHMARK_STARTUP === '1') {
    console.log(`startup_ready_ms=${Date.now() - processStartMs}`);
  }
  configureApplicationMenu();
  chatHub = new ChatHub({
    settingsFilePath,
    initialSettings: startupSettings,
  });
  updateChecker = new UpdateChecker({
    currentVersion: app.getVersion(),
  });
  registerIpcHandlers(chatHub, updateChecker);
  hasCreatedMainWindow = true;
  mainWindow = createMainWindow();
  void chatHub.start({ background: true });
  updateChecker.start();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      hasCreatedMainWindow = true;
      mainWindow = createMainWindow();
    }
  });
});

app.on('before-quit', (event) => {
  updateChecker?.stop();
  if (!chatHub || isQuitting) return;
  event.preventDefault();
  isQuitting = true;
  void chatHub.stop().finally(() => {
    app.quit();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && hasCreatedMainWindow) {
    app.quit();
  }
});

export { mainWindow };
