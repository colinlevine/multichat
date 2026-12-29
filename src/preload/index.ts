import { contextBridge, ipcRenderer } from 'electron';
import {
  IPC_CHANNELS,
  type ChatDeleteEvent,
  type ChatMessage,
  type ObsServerStatus,
  type PlatformStatus,
  type PreloadApi,
  type AppSettings,
  type UpdateInfo,
} from '../shared/types';

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const api: PreloadApi = {
  getInitialState: () => ipcRenderer.invoke(IPC_CHANNELS.GET_INITIAL_STATE),
  updateSettings: (patch) => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_SETTINGS, patch),
  updatePlatforms: (platforms) => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_PLATFORMS, platforms),
  copyToClipboard: (text) => ipcRenderer.invoke(IPC_CHANNELS.COPY_TO_CLIPBOARD, text),
  onChatMessage: (cb) => subscribe<ChatMessage>(IPC_CHANNELS.CHAT_MESSAGE, cb),
  onChatDelete: (cb) => subscribe<ChatDeleteEvent>(IPC_CHANNELS.CHAT_DELETE, cb),
  onPlatformStatus: (cb) => subscribe<PlatformStatus>(IPC_CHANNELS.PLATFORM_STATUS, cb),
  onObsStatus: (cb) => subscribe<ObsServerStatus>(IPC_CHANNELS.OBS_STATUS, cb),
  onSettingsChanged: (cb) => subscribe<AppSettings>(IPC_CHANNELS.SETTINGS_CHANGED, cb),
  getUpdateInfo: () => ipcRenderer.invoke(IPC_CHANNELS.GET_UPDATE_INFO),
  onUpdateAvailable: (cb) => subscribe<UpdateInfo>(IPC_CHANNELS.UPDATE_AVAILABLE, cb),
  openReleasePage: () => ipcRenderer.invoke(IPC_CHANNELS.OPEN_RELEASE_PAGE),
};

contextBridge.exposeInMainWorld('multichat', api);
