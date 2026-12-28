import { join } from 'node:path';
import { app, BrowserWindow, clipboard, ipcMain } from 'electron';
import { IPC_CHANNELS } from '../shared/types';
import {
  createIdleStatuses,
  DEFAULT_SETTINGS,
  normalizePlatforms,
  sanitizeSettings,
} from '../shared/validation';

let mainWindow: BrowserWindow | null = null;
let currentSettings = sanitizeSettings(DEFAULT_SETTINGS);

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 460,
    height: 760,
    minWidth: 320,
    minHeight: 420,
    backgroundColor: '#111114',
    title: 'multichat',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }

  return win;
}

function registerIpcHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.GET_INITIAL_STATE, () => ({
    settings: currentSettings,
    statuses: createIdleStatuses(currentSettings.platforms),
    messages: [],
    obsStatus: { running: false, url: null, port: null },
  }));

  ipcMain.handle(IPC_CHANNELS.UPDATE_SETTINGS, (_event, patch: Record<string, unknown>) => {
    currentSettings = sanitizeSettings({
      platforms: { ...currentSettings.platforms, ...(patch.platforms as object | undefined) },
      obsOverlay: { ...currentSettings.obsOverlay, ...(patch.obsOverlay as object | undefined) },
      appearance: { ...currentSettings.appearance, ...(patch.appearance as object | undefined) },
    });
    return {
      settings: currentSettings,
      obsStatus: { running: false, url: null, port: null },
    };
  });

  ipcMain.handle(IPC_CHANNELS.UPDATE_PLATFORMS, (_event, platforms) => {
    currentSettings = { ...currentSettings, platforms: normalizePlatforms(platforms) };
    return currentSettings;
  });

  ipcMain.handle(IPC_CHANNELS.OPEN_X_SIGN_IN, () => undefined);
  ipcMain.handle(IPC_CHANNELS.SIGN_OUT_X, () => undefined);
  ipcMain.handle(IPC_CHANNELS.COPY_TO_CLIPBOARD, (_event, text: string) => {
    clipboard.writeText(text);
  });
}

app.whenReady().then(() => {
  registerIpcHandlers();
  mainWindow = createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

export { mainWindow };
