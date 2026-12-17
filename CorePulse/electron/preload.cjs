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
  getProfileWorkspaceState: () => ipcRenderer.invoke('corepulse:get-profile-workspace-state'),
  applyOptimizationProfile: (payload) =>
    ipcRenderer.invoke('corepulse:apply-optimization-profile', payload),
  restoreProfileBaseline: () => ipcRenderer.invoke('corepulse:restore-profile-baseline'),
  saveProfileLevers: (payload) => ipcRenderer.invoke('corepulse:save-profile-levers', payload),
  resetProfileLevers: (payload) => ipcRenderer.invoke('corepulse:reset-profile-levers', payload),
  setTrayPrefs: (payload) => ipcRenderer.invoke('corepulse:set-tray-prefs', payload),
  minimizeToTray: () => ipcRenderer.invoke('corepulse:minimize-to-tray'),
  flushDns: () => ipcRenderer.invoke('corepulse:flush-dns'),
  onProfileStateChanged: (listener) => {
    if (typeof listener !== 'function') return () => {};
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on('corepulse:profile-state-changed', wrapped);
    return () => ipcRenderer.removeListener('corepulse:profile-state-changed', wrapped);
  },
  onTrayNavigate: (listener) => {
    if (typeof listener !== 'function') return () => {};
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on('corepulse:tray-navigate', wrapped);
    return () => ipcRenderer.removeListener('corepulse:tray-navigate', wrapped);
  },
  scanLargeFiles: (minSizeMB) => ipcRenderer.invoke('corepulse:scan-large-files', minSizeMB),
  trashFile: (filePath) => ipcRenderer.invoke('corepulse:trash-file', filePath),
  showInFolder: (filePath) => ipcRenderer.invoke('corepulse:show-in-folder', filePath),
});
