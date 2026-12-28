import { join } from 'node:path';
import { app, BrowserWindow, clipboard, ipcMain } from 'electron';
import { IPC_CHANNELS, type PlatformConfig } from '../shared/types';
import { ChatHub } from './chat';
import type { SettingsPatch } from './config';

let mainWindow: BrowserWindow | null = null;
let chatHub: ChatHub | null = null;
let isQuitting = false;
let hasCreatedMainWindow = false;

function sendToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 600,
    height: 840,
    minWidth: 420,
    minHeight: 480,
    backgroundColor: '#111114',
    title: 'multichat',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (process.platform !== 'darwin') {
    win.removeMenu();
  }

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

function registerIpcHandlers(hub: ChatHub): void {
  ipcMain.handle(IPC_CHANNELS.GET_INITIAL_STATE, () => hub.getInitialState());
  ipcMain.handle(IPC_CHANNELS.UPDATE_SETTINGS, (_event, patch: SettingsPatch) =>
    hub.updateSettings(patch),
  );
  ipcMain.handle(IPC_CHANNELS.UPDATE_PLATFORMS, (_event, platforms: PlatformConfig) =>
    hub.updatePlatforms(platforms),
  );
  ipcMain.handle(IPC_CHANNELS.OPEN_X_SIGN_IN, () => hub.openXSignIn());
  ipcMain.handle(IPC_CHANNELS.SIGN_OUT_X, () => hub.signOutX());
  ipcMain.handle(IPC_CHANNELS.COPY_TO_CLIPBOARD, (_event, text: string) => {
    clipboard.writeText(text);
  });

  hub.onChatMessage((msg) => sendToRenderer(IPC_CHANNELS.CHAT_MESSAGE, msg));
  hub.onChatDelete((ev) => sendToRenderer(IPC_CHANNELS.CHAT_DELETE, ev));
  hub.onPlatformStatus((status) => sendToRenderer(IPC_CHANNELS.PLATFORM_STATUS, status));
  hub.onObsStatus((status) => sendToRenderer(IPC_CHANNELS.OBS_STATUS, status));
  hub.onSettingsChanged((settings) => sendToRenderer(IPC_CHANNELS.SETTINGS_CHANGED, settings));
}

app.whenReady().then(async () => {
  chatHub = new ChatHub({
    settingsFilePath: join(app.getPath('userData'), 'settings.json'),
  });
  registerIpcHandlers(chatHub);
  await chatHub.start();
  hasCreatedMainWindow = true;
  mainWindow = createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      hasCreatedMainWindow = true;
      mainWindow = createMainWindow();
    }
  });
});

app.on('before-quit', (event) => {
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
