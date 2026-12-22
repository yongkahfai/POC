'use strict';

const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { isAllowedNavigationUrl } = require('./coreRules.cjs');

let mainWindow = null;

/**
 * Resolve the application icon path for the window and tray.
 */
function resolveAppIconPath() {
  const packagedIcoPath = process.resourcesPath
    ? path.join(process.resourcesPath, 'icon.ico')
    : '';
  const icoPath = path.join(__dirname, '..', 'build', 'icon.ico');
  const fallbackIcon = path.join(
    __dirname,
    '..',
    'src',
    'assets',
    'images',
    'corepulse_app_icon_1797490224351.jpg'
  );
  if (packagedIcoPath && fs.existsSync(packagedIcoPath)) return packagedIcoPath;
  if (fs.existsSync(icoPath)) return icoPath;
  if (fs.existsSync(fallbackIcon)) return fallbackIcon;
  return undefined;
}

/**
 * Create the main BrowserWindow.
 * @param {Object} handlers - Optional event handlers keyed by window event name.
 */
function createWindow(handlers = {}) {
  const windowIcon = resolveAppIconPath();
  const indexHtmlPath = path.join(__dirname, '..', 'dist', 'index.html');
  const devServerUrl = process.env.VITE_DEV_SERVER_URL || '';

  const win = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1080,
    minHeight: 700,
    backgroundColor: '#0E1014',
    title: 'CorePulse Smart Performance',
    icon: windowIcon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'electron', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow = win;

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  const navOptions = { indexHtmlPath, devServerUrl };
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isAllowedNavigationUrl(targetUrl, navOptions)) {
      event.preventDefault();
    }
  });

  win.webContents.on('will-redirect', (event, targetUrl) => {
    if (!isAllowedNavigationUrl(targetUrl, navOptions)) {
      event.preventDefault();
    }
  });

  if (handlers.onClose) win.on('close', handlers.onClose);
  if (handlers.onClosed) win.on('closed', handlers.onClosed);
  if (!handlers.onClosed) {
    win.on('closed', () => {
      if (mainWindow === win) {
        mainWindow = null;
      }
    });
  }

  if (devServerUrl) {
    win.loadURL(devServerUrl);
  } else {
    win.loadFile(indexHtmlPath);
  }

  return win;
}

/**
 * Show or restore the main window, optionally navigating to a section.
 */
function showMainWindow(options = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
  }
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();

  if (options.section || options.triggerScan) {
    const payload = {
      section: options.section || 'overview',
      triggerScan: Boolean(options.triggerScan),
    };
    if (mainWindow.webContents.isLoading()) {
      mainWindow.webContents.once('did-finish-load', () => {
        mainWindow.webContents.send('corepulse:tray-navigate', payload);
      });
    } else {
      mainWindow.webContents.send('corepulse:tray-navigate', payload);
    }
  }
}

/**
 * Get the main window instance.
 */
function getMainWindow() {
  return mainWindow;
}

module.exports = {
  createWindow,
  showMainWindow,
  getMainWindow,
  resolveAppIconPath,
};
