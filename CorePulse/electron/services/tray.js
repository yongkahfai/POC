'use strict';

const { app, Menu, nativeImage, Notification, shell, Tray } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  PROFILE_IDS,
  PROFILE_META,
  isValidProfileId,
  buildTrayTooltip,
  shouldHideWindowOnClose,
} = require('./coreRules.cjs');

let appTray = null;
let isQuitting = false;

/**
 * Initialize the tray module with dependencies from the main process.
 * @param {Object} deps
 * @param {Object} deps.mainWindow - Electron BrowserWindow reference (getter)
 * @param {Function} deps.showMainWindow - Show/restore main window
 * @param {Object} deps.state - Mutable state object: { appTray, isQuitting, profileOpBusy, busyProfileId, restoringBaseline, lastKnownPowerName, isRunningAsAdmin }
 * @param {Object} deps.actions - Action callbacks: { executeOptimizationProfile, executeRestoreProfileBaseline, executeQuickFlushDns, loadProfileTrayState, saveProfileTrayState, notifyRenderer, rebuildTrayMenuRef }
 */
function initTray(deps) {
  const {
    mainWindow,
    showMainWindow,
    state,
    actions,
  } = deps;

  const {
    executeOptimizationProfile,
    executeRestoreProfileBaseline,
    executeQuickFlushDns,
    loadProfileTrayState,
    saveProfileTrayState,
    notifyRenderer,
    rebuildTrayMenuRef, // callback that main.cjs calls to rebuild after state changes
  } = actions;

  /**
   * Resolve the tray icon path.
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
   * Get the profile tray state file path.
   */
  function getProfileTrayStatePath() {
    try {
      return path.join(app.getPath('userData'), 'profile-tray-state.json');
    } catch {
      return path.join(os.tmpdir(), 'corepulse-profile-tray-state.json');
    }
  }

  /**
   * Show a tray notification.
   */
  function showTrayNotification(title, body) {
    try {
      const tray = state.appTray;
      if (tray && !tray.isDestroyed()) {
        tray.displayBalloon({ title, content: body, noSound: true });
        return;
      }
      if (Notification.isSupported()) {
        const note = new Notification({ title, body, silent: true });
        note.show();
      }
    } catch {
      // Notifications are best-effort
    }
  }

  /**
   * Hide window to tray.
   */
  function hideWindowToTray() {
    const win = mainWindow ? mainWindow() : null;
    if (!win || win.isDestroyed()) return;
    win.hide();
    const stateObj = loadProfileTrayState();
    if (!stateObj.hasShownTrayHint) {
      saveProfileTrayState({ ...stateObj, hasShownTrayHint: true });
      showTrayNotification(
        'CorePulse is running in the system tray',
        'Right-click the CorePulse tray icon to switch profiles, restore baseline, or quit.'
      );
    }
  }

  /**
   * Destroy the tray icon.
   */
  function destroyTray() {
    if (state.appTray && !state.appTray.isDestroyed()) {
      try {
        state.appTray.destroy();
      } catch {
        // Ignore tray teardown errors
      }
    }
    state.appTray = null;
  }

  /**
   * Rebuild the tray menu with current state.
   */
  function rebuildTrayMenu() {
    const tray = state.appTray;
    if (!tray || tray.isDestroyed()) return;

    const persisted = loadProfileTrayState();
    const activeLabel = persisted.activeProfileId
      ? `Active: ${PROFILE_META[persisted.activeProfileId].title}`
      : state.lastKnownPowerName
        ? `Windows Plan: ${state.lastKnownPowerName}`
        : 'Active: Original Baseline';

    const statusHeader = state.restoringBaseline
      ? 'Restoring Original Baseline...'
      : state.profileOpBusy && isValidProfileId(state.busyProfileId)
        ? `Applying ${PROFILE_META[state.busyProfileId].title}...`
        : activeLabel;

    const profileMenuItems = PROFILE_IDS.map((id) => ({
      label: PROFILE_META[id].title,
      type: 'radio',
      checked: persisted.activeProfileId === id,
      enabled: !state.profileOpBusy,
      click: () => {
        executeOptimizationProfile(id, null, 'tray').catch(() => null);
      },
    }));

    const template = [
      { label: `CorePulse · ${statusHeader}`, enabled: false },
      {
        label: 'Open CorePulse',
        click: () => showMainWindow(),
      },
      { type: 'separator' },
      { label: 'Optimization Profiles', enabled: false },
      ...profileMenuItems,
      {
        label: 'Restore Original Baseline',
        enabled: Boolean(persisted.baseline) && !state.profileOpBusy,
        click: () => {
          executeRestoreProfileBaseline('tray').catch(() => null);
        },
      },
      { type: 'separator' },
      {
        label: 'Run Quick Scan',
        click: () => showMainWindow({ section: 'overview', triggerScan: true }),
      },
      {
        label: 'Open Live Monitor',
        click: () => showMainWindow({ section: 'monitor' }),
      },
      {
        label: 'Flush DNS Cache',
        enabled: !state.profileOpBusy,
        click: () => {
          executeQuickFlushDns('tray').catch(() => null);
        },
      },
      { type: 'separator' },
      {
        label: 'Keep in Tray on Close',
        type: 'checkbox',
        checked: persisted.minimizeToTrayOnClose,
        click: (menuItem) => {
          const next = {
            ...loadProfileTrayState(),
            minimizeToTrayOnClose: Boolean(menuItem.checked),
          };
          saveProfileTrayState(next);
          rebuildTrayMenu();
          notifyRenderer('corepulse:profile-state-changed', {
            source: 'tray',
            kind: 'tray-prefs',
            trayPrefs: { minimizeToTrayOnClose: next.minimizeToTrayOnClose },
          });
        },
      },
      {
        label: 'Quit CorePulse',
        click: () => {
          state.isQuitting = true;
          destroyTray();
          app.quit();
        },
      },
    ];

    tray.setToolTip(
      buildTrayTooltip({
        busyProfileId: state.busyProfileId,
        restoringBaseline: state.restoringBaseline,
        activeProfileId: persisted.activeProfileId,
        activePowerName: state.lastKnownPowerName,
      })
    );
    tray.setContextMenu(Menu.buildFromTemplate(template));
  }

  /**
   * Ensure the system tray exists (create if needed, rebuild if so).
   */
  function ensureSystemTray() {
    if (state.appTray && !state.appTray.isDestroyed()) {
      rebuildTrayMenu();
      return;
    }
    try {
      const iconPath = resolveAppIconPath();
      let trayImage = iconPath ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
      if (process.platform !== 'win32' && !trayImage.isEmpty()) {
        trayImage = trayImage.resize({ width: 18, height: 18 });
      }
      state.appTray = new Tray(trayImage);
      state.appTray.on('click', () => showMainWindow());
      state.appTray.on('double-click', () => showMainWindow());
      rebuildTrayMenu();
    } catch {
      state.appTray = null;
    }
  }

  return {
    ensureSystemTray,
    rebuildTrayMenu,
    hideWindowToTray,
    destroyTray,
    showTrayNotification,
    notifyRenderer,
    getProfileTrayStatePath,
  };
}

module.exports = {
  initTray,
};
