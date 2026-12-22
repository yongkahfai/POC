import { useCallback, useState } from 'react';
import {
  getDesktopBridge,
  DEFAULT_CUSTOM_LEVERS_MAP,
  mergeCustomLevers,
  loadJson,
  PERFORMANCE_PROFILES,
  SAMPLE_PROFILE_SYSTEM_STATE,
  STORAGE_KEYS,
} from './storeUtils';
import {
  OptimizationLevers,
  PerformanceProfileId,
  ProfileExecutionReport,
  ProfileSystemState,
  TrayPreferences,
} from '../types/performance';

export function useProfileStore() {
  const isDesktop = Boolean(getDesktopBridge()?.isDesktop);

  const [activeProfile, setActiveProfile] = useState<PerformanceProfileId | null>(() =>
    isDesktop ? null : 'work'
  );
  const [activeProfileLabel, setActiveProfileLabel] = useState<string | null>(() =>
    isDesktop ? null : 'Balanced (Sample Preview)'
  );
  const [profileApplying, setProfileApplying] = useState<PerformanceProfileId | null>(null);
  const [profileBaselineRestoring, setProfileBaselineRestoring] = useState(false);
  const [profileStateRefreshing, setProfileStateRefreshing] = useState(false);
  const [profileSystemState, setProfileSystemState] = useState<ProfileSystemState | null>(() =>
    isDesktop ? null : SAMPLE_PROFILE_SYSTEM_STATE
  );
  const [profileBaseline, setProfileBaseline] = useState<ProfileSystemState | null>(() =>
    isDesktop ? null : loadJson<ProfileSystemState | null>(STORAGE_KEYS.sampleBaseline, null)
  );
  const [customProfileLevers, setCustomProfileLevers] = useState<
    Record<PerformanceProfileId, OptimizationLevers>
  >(() =>
    mergeCustomLevers(
      loadJson<Partial<Record<PerformanceProfileId, OptimizationLevers>>>(
        STORAGE_KEYS.customLevers,
        DEFAULT_CUSTOM_LEVERS_MAP
      )
    )
  );
  const [lastProfileReport, setLastProfileReport] = useState<ProfileExecutionReport | null>(null);
  const [trayPrefs, setTrayPrefs] = useState<TrayPreferences>(() =>
    loadJson<TrayPreferences>(STORAGE_KEYS.trayPrefs, { minimizeToTrayOnClose: true })
  );

  const dismissLastProfileReport = useCallback(() => setLastProfileReport(null), []);

  return {
    isDesktop,
    activeProfile,
    setActiveProfile,
    activeProfileLabel,
    setActiveProfileLabel,
    profileApplying,
    setProfileApplying,
    profileBaselineRestoring,
    setProfileBaselineRestoring,
    profileStateRefreshing,
    setProfileStateRefreshing,
    profileSystemState,
    setProfileSystemState,
    profileBaseline,
    setProfileBaseline,
    customProfileLevers,
    setCustomProfileLevers,
    lastProfileReport,
    setLastProfileReport,
    trayPrefs,
    setTrayPrefs,
    dismissLastProfileReport,
  };
}
