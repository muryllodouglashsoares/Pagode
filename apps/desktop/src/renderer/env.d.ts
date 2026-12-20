/// <reference types="vite/client" />
import type { PagodeApi } from '@pagode/contracts';

declare global {
  interface Window {
    /** Única ponte com o processo principal (contextBridge). */
    pagode: PagodeApi;
  }
}
