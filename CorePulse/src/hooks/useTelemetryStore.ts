import { useCallback, useState } from 'react';
import { ActiveProcess, TelemetryPoint } from '../types/performance';

type HardwareSnapshot = {
  cpuSummary: string;
  totalMemGB: number;
  hostname: string;
};

export function useTelemetryStore() {
  const [telemetry, setTelemetry] = useState<TelemetryPoint[]>([]);
  const [processes, setProcesses] = useState<ActiveProcess[]>([]);
  const [hardwareSpec, setHardwareSpec] = useState<HardwareSnapshot>({
    cpuSummary: 'Reading Windows processor...',
    totalMemGB: 0,
    hostname: 'Windows PC',
  });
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
