'use strict';

const { app, Menu, nativeImage, Notification, Tray } = require('electron');
const { resolveAppIconPath } = require('./window.cjs');
const {
  PROFILE_IDS,
  PROFILE_META,
  isValidProfileId,
  buildTrayTooltip,
} = require('../coreRules.cjs');

/**
 * Initialize the tray module with dependencies from the main process.
 * @param {Object} deps
 * @param {Function} deps.mainWindow - Getter returning Electron BrowserWindow
 * @param {Function} deps.showMainWindow - Show/restore main window
 * @param {Object} deps.state - Read-only state getters: { isQuitting, profileOpBusy, busyProfileId, restoringBaseline, lastKnownPowerName }
 * @param {Object} deps.actions - Action callbacks: { executeOptimizationProfile, executeRestoreProfileBaseline, executeQuickFlushDns, loadProfileTrayState, saveProfileTrayState, notifyRenderer, requestQuit }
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
    requestQuit,
  } = actions;

  let appTray = null;

  function readStateSafe() {
    const raw = typeof loadProfileTrayState === 'function' ? loadProfileTrayState() : null;
    return raw && typeof raw === 'object' ? raw : { minimizeToTrayOnClose: true };
  }

  function showTrayNotification(title, body) {
    try {
      if (appTray && !appTray.isDestroyed() && process.platform === 'win32') {
        appTray.displayBalloon({ title, content: body, noSound: true });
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

  function hideWindowToTray() {
    const win = typeof mainWindow === 'function' ? mainWindow() : null;
    if (!win || win.isDestroyed()) return;
    win.hide();
    const stateObj = readStateSafe();
    if (!stateObj.hasShownTrayHint) {
      saveProfileTrayState({ ...stateObj, hasShownTrayHint: true });
      showTrayNotification(
        'CorePulse is running in the system tray',
        'Right-click the CorePulse tray icon to switch profiles, restore baseline, or quit.'
      );
    }
  }

  function destroyTray() {
    if (appTray && !appTray.isDestroyed()) {
      try {
        appTray.destroy();
      } catch {
        // Ignore tray teardown errors
      }
    }
    appTray = null;
  }

  function rebuildTrayMenu() {
    if (!appTray || appTray.isDestroyed()) return;

    const persisted = readStateSafe();
    const validActiveId = isValidProfileId(persisted.activeProfileId)
      ? persisted.activeProfileId
      : null;

    const activeLabel = validActiveId
      ? `Active: ${PROFILE_META[validActiveId].title}`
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
      checked: validActiveId === id,
      enabled: !state.profileOpBusy,
      click: () => {
        executeOptimizationProfile(id, null, 'tray').catch(() => null);
      },
    }));

    const minimizeChecked =
      typeof persisted.minimizeToTrayOnClose === 'boolean'
        ? persisted.minimizeToTrayOnClose
        : true;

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
          executeQuickFlushDns('tray')
            .then((res) => {
              if (typeof notifyRenderer === 'function') {
                notifyRenderer('corepulse:profile-state-changed', {
                  source: 'tray',
                  kind: 'dns-flushed',
                  result: res,
                });
              }
              showTrayNotification(
                res?.ok ? 'DNS Cache Flushed' : 'DNS Flush Failed',
                res?.ok
                  ? 'Windows DNS resolver cache cleared.'
                  : res?.error || 'Could not flush Windows DNS resolver cache.'
              );
            })
            .catch(() => null);
        },
      },
      { type: 'separator' },
      {
        label: 'Keep in Tray on Close',
        type: 'checkbox',
        checked: minimizeChecked,
        click: (menuItem) => {
          const next = {
            ...readStateSafe(),
            minimizeToTrayOnClose: Boolean(menuItem.checked),
          };
          saveProfileTrayState(next);
          rebuildTrayMenu();
          if (typeof notifyRenderer === 'function') {
            notifyRenderer('corepulse:profile-state-changed', {
              source: 'tray',
              kind: 'tray-prefs',
              trayPrefs: { minimizeToTrayOnClose: next.minimizeToTrayOnClose },
            });
          }
        },
      },
      {
        label: 'Quit CorePulse',
        click: () => {
          destroyTray();
          if (typeof requestQuit === 'function') {
            requestQuit();
          } else {
            app.quit();
          }
        },
      },
    ];

    appTray.setToolTip(
      buildTrayTooltip({
        busyProfileId: state.busyProfileId,
        restoringBaseline: state.restoringBaseline,
        activeProfileId: validActiveId,
        activePowerName: state.lastKnownPowerName,
      })
    );
    appTray.setContextMenu(Menu.buildFromTemplate(template));
  }

  function ensureSystemTray() {
    if (appTray && !appTray.isDestroyed()) {
      rebuildTrayMenu();
      return;
    }
    try {
      const iconPath = resolveAppIconPath();
      let trayImage = iconPath ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
      if (process.platform !== 'win32' && !trayImage.isEmpty()) {
        trayImage = trayImage.resize({ width: 18, height: 18 });
      }
      appTray = new Tray(trayImage);
      appTray.on('click', () => showMainWindow());
      appTray.on('double-click', () => showMainWindow());
      rebuildTrayMenu();
    } catch {
      appTray = null;
    }
  }

  function hasActiveTray() {
    return Boolean(appTray && !appTray.isDestroyed());
  }

  return {
    ensureSystemTray,
    rebuildTrayMenu,
    hideWindowToTray,
    destroyTray,
    showTrayNotification,
    hasActiveTray,
  };
}

module.exports = {
  initTray,
};
