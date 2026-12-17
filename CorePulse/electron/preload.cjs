'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('corepulseDesktop', {
  isDesktop: true,
  platform: process.platform,
  getPrivilegeStatus: () => ipcRenderer.invoke('corepulse:get-privilege-status'),
  relaunchAsAdmin: () => ipcRenderer.invoke('corepulse:relaunch-as-admin'),
  scanSystem: () => ipcRenderer.invoke('corepulse:scan-system'),
  cancelScan: (scanId) => ipcRenderer.invoke('corepulse:cancel-scan', scanId),
  applyRepair: (payload) => ipcRenderer.invoke('corepulse:apply-repair', payload),
  getStartupApps: () => ipcRenderer.invoke('corepulse:get-startup-apps'),
  toggleStartupApp: (payload) => ipcRenderer.invoke('corepulse:toggle-startup-app', payload),
  restoreRunKey: (payload) => ipcRenderer.invoke('corepulse:restore-run-key', payload),
  getDiskInfo: () => ipcRenderer.invoke('corepulse:get-disk-info'),
  cleanDiskTarget: (targetId) => ipcRenderer.invoke('corepulse:clean-disk-target', targetId),
  getTelemetry: () => ipcRenderer.invoke('corepulse:get-telemetry'),
  endProcess: (payload) => ipcRenderer.invoke('corepulse:end-process', payload),
  getSchedule: () => ipcRenderer.invoke('corepulse:get-schedule'),
  getScheduledHistory: () => ipcRenderer.invoke('corepulse:get-scheduled-history'),
  setSchedule: (schedule) => ipcRenderer.invoke('corepulse:set-schedule', schedule),
  getBatteryHealth: () => ipcRenderer.invoke('corepulse:get-battery-health'),
  getPowerProfile: () => ipcRenderer.invoke('corepulse:get-power-profile'),
  applyPowerProfile: (profileId) => ipcRenderer.invoke('corepulse:apply-power-profile', profileId),
  scanLargeFiles: (minSizeMB) => ipcRenderer.invoke('corepulse:scan-large-files', minSizeMB),
  trashFile: (filePath) => ipcRenderer.invoke('corepulse:trash-file', filePath),
  showInFolder: (filePath) => ipcRenderer.invoke('corepulse:show-in-folder', filePath),
});
