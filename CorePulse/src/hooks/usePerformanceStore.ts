/**
 * Backwards-compatibility wrapper.
 *
 * Phase 2 split the monolithic `usePerformanceStore` hook into domain stores
 * (useBatteryStore, useDiskStore, useRepairStore, useScheduleStore, useScanStore,
 * useTelemetryStore, useToastStore, useUndoStore, useProfileStore) composed by
 * `useAppStore`. This file re-exports the composed store as `usePerformanceStore`
 * so any existing import keeps working, and re-exports the standalone helpers
 * (`formatStorageMB`, `formatTime12`, `CategorySummary`) that components still
 * import from this module. Components must NOT be modified (Phase 6 scope).
 */

export { useAppStore } from './useAppStore';
export { useAppStore as usePerformanceStore } from './useAppStore';

export { useBatteryStore } from './useBatteryStore';
export { useDiskStore } from './useDiskStore';
export { useRepairStore } from './useRepairStore';
export { useScheduleStore } from './useScheduleStore';
export { useScanStore } from './useScanStore';
export { useTelemetryStore } from './useTelemetryStore';
export { useToastStore } from './useToastStore';
export { useUndoStore } from './useUndoStore';
export { useProfileStore } from './useProfileStore';

export {
  STORAGE_KEYS,
  mergeCustomLevers,
  loadJson,
  formatTime12,
  formatStorageMB,
  nowStamp,
  getDesktopBridge,
} from './storeUtils';

export type { CategorySummary } from './storeUtils';
