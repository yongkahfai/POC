import { useCallback, useState } from 'react';
import { getDesktopBridge, SAMPLE_BATTERY_REPORT } from './storeUtils';
import { BatteryHealthReport } from '../types/performance';

export function useBatteryStore() {
  const isDesktop = Boolean(getDesktopBridge()?.isDesktop);

  const [batteryReport, setBatteryReport] = useState<BatteryHealthReport>(() =>
    isDesktop
      ? {
          present: false,
          healthPercent: null,
          wearPercent: null,
          designCapacityMWh: null,
          fullChargeCapacityMWh: null,
          cycleCount: null,
          chargePercent: null,
        }
      : SAMPLE_BATTERY_REPORT
  );
  const [batteryLoading, setBatteryLoading] = useState(false);

  return {
    isDesktop,
    batteryReport,
    setBatteryReport,
    batteryLoading,
    setBatteryLoading,
  };
}
