'use strict';

const { isValidProfileId } = require('../coreRules.cjs');

/**
 * Register legacy power-profile IPC handlers backed by profileService so
 * preload's getPowerProfile / applyPowerProfile remain functional.
 */
function registerPowerProfileIPC(ipcMain, profileService, profileDeps) {
  ipcMain.handle('corepulse:get-power-profile', async () => {
    const state = await profileService.inspectProfileSystemState();
    const persisted = profileDeps.loadProfileTrayState();
    return {
      ok: state.ok,
      activeProfileId: persisted.activeProfileId || null,
      powerSchemeGuid: state.powerSchemeGuid,
      powerSchemeName: state.powerSchemeName,
      powerTarget: state.powerTarget,
    };
  });

  ipcMain.handle('corepulse:apply-power-profile', async (_event, profileId) => {
    if (!isValidProfileId(profileId)) {
      return { ok: false, error: 'Unknown optimization profile ID.' };
    }
    return profileService.applyOptimizationProfile(profileId, null, 'ui', profileDeps);
  });
}

module.exports = {
  registerPowerProfileIPC,
};
