import { useState } from 'react';
import { getDesktopBridge, SAMPLE_PROCESSES, SAMPLE_TELEMETRY } from './storeUtils';
import { ActiveProcess, TelemetryPoint } from '../types/performance';

type HardwareSnapshot = {
  cpuSummary: string;
  totalMemGB: number;
  hostname: string;
};

export function useTelemetryStore() {
  const isDesktop = Boolean(getDesktopBridge()?.isDesktop);

  const [telemetry, setTelemetry] = useState<TelemetryPoint[]>(() =>
    isDesktop ? [] : SAMPLE_TELEMETRY
  );
  const [processes, setProcesses] = useState<ActiveProcess[]>(() =>
    isDesktop ? [] : SAMPLE_PROCESSES
  );
  const [hardwareSpec, setHardwareSpec] = useState<HardwareSnapshot>(() =>
    isDesktop
      ? {
          cpuSummary: 'Reading Windows processor...',
          totalMemGB: 0,
          hostname: 'Windows PC',
        }
      : {
          cpuSummary: 'Sample Preview · Intel Core i7 / Ryzen 7 (16 Logical Cores)',
          totalMemGB: 32,
          hostname: 'SAMPLE-PREVIEW-PC',
        }
  );
  const [monitorPaused, setMonitorPaused] = useState(false);

  return {
    telemetry,
    setTelemetry,
    processes,
    setProcesses,
    hardwareSpec,
    setHardwareSpec,
    monitorPaused,
    setMonitorPaused,
  };
}
