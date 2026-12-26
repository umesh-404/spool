import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { SpoolApi } from '../shared/types';

const call = (channel: string) => (...args: unknown[]) => ipcRenderer.invoke(channel, ...args);
const listen = (channel: string) => (cb: (value: any) => void) => {
  const handler = (_: IpcRendererEvent, value: unknown) => cb(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

const api = {
  analyze: call('analyze'),
  cancelAnalyze: call('cancelAnalyze'),
  preview: call('preview'),
  addJobs: call('addJobs'),
  pause: call('pause'),
  resume: call('resume'),
  remove: call('remove'),
  clearFinished: call('clearFinished'),
  open: call('open'),
  reveal: call('reveal'),
  getJobs: call('getJobs'),
  getSettings: call('getSettings'),
  setSettings: call('setSettings'),
  pickFolder: call('pickFolder'),
  pickCookieFile: call('pickCookieFile'),
  copyText: call('copyText'),
  engineStatus: call('engineStatus'),
  updateEngine: call('updateEngine'),
  onJobs: listen('jobs'),
  onJobPatches: listen('jobPatches'),
  onEngine: listen('engine'),
} as SpoolApi;

contextBridge.exposeInMainWorld('spool', api);
