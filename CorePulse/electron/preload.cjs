const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('corepulseDesktop', {
  isDesktop: true,
  platform: process.platform,
  scanSystem: () => ipcRenderer.invoke('corepulse:scan-system'),
  applyRepair: (findingIds) => ipcRenderer.invoke('corepulse:apply-repair', findingIds),
  getStartupApps: () => ipcRenderer.invoke('corepulse:get-startup-apps'),
  toggleStartupApp: (payload) => ipcRenderer.invoke('corepulse:toggle-startup-app', payload),
  getDiskInfo: () => ipcRenderer.invoke('corepulse:get-disk-info'),
  cleanDiskTarget: (targetId) => ipcRenderer.invoke('corepulse:clean-disk-target', targetId),
  getTelemetry: () => ipcRenderer.invoke('corepulse:get-telemetry'),
  endProcess: (payload) => ipcRenderer.invoke('corepulse:end-process', payload),
  setSchedule: (schedule) => ipcRenderer.invoke('corepulse:set-schedule', schedule),
});
