import { contextBridge, ipcRenderer } from 'electron';
import { createPagodeApi } from './api';

contextBridge.exposeInMainWorld(
  'pagode',
  createPagodeApi({
    invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
    on: (channel, listener) => {
      ipcRenderer.on(channel, listener);
    },
    removeListener: (channel, listener) => {
      ipcRenderer.removeListener(channel, listener);
    },
  }),
);
