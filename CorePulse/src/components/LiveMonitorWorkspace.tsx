import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownUp,
  Cpu,
  HardDrive,
  MemoryStick,
  Pause,
  Play,
  Wifi,
  XCircle,
} from 'lucide-react';
import { ActiveProcess, TelemetryPoint } from '../types/performance';

type ProcessSortKey = 'memory' | 'cpu' | 'name';

interface LiveMonitorWorkspaceProps {
  telemetry: TelemetryPoint[];
  hardwareSpec: {
    cpuSummary: string;
    totalMemGB: number;
    hostname: string;
  };
  processes: ActiveProcess[];
  monitorPaused: boolean;
  onToggleMonitorPaused: () => void;
  onEndProcess: (processId: string) => void;
}

function Sparkline({
  values,
  max,
  color,
}: {
  values: Array<number | null>;
  max: number;
  color: string;
}) {
  const numeric = values.filter((v): v is number => typeof v === 'number');
  if (numeric.length < 2) {
    return (
      <div className="mt-3 flex h-12 items-center text-[11px] text-[#64748B]">
        Collecting live samples...
      </div>
    );
  }

  const w = 220;
  const h = 48;
  const safeMax = Math.max(1, max);
  const points = numeric
    .map((v, i) => {
      const x = (i / Math.max(1, numeric.length - 1)) * w;
      const y = h - (Math.min(safeMax, Math.max(0, v)) / safeMax) * (h - 6) - 3;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="mt-3 h-12 w-full"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        points={points}
      />
    </svg>
  );
}

export function LiveMonitorWorkspace({
  telemetry,
  hardwareSpec,
  processes,
  monitorPaused,
  onToggleMonitorPaused,
  onEndProcess,
}: LiveMonitorWorkspaceProps) {
  const latest = telemetry[telemetry.length - 1] ?? null;
  const [sortBy, setSortBy] = useState<ProcessSortKey>('memory');

  const sortedProcesses = useMemo(() => {
    const list = [...processes];
    if (sortBy === 'cpu') {
      list.sort(
        (a, b) =>
          (b.cpuPercent ?? -1) - (a.cpuPercent ?? -1) ||
          b.memoryMB - a.memoryMB ||
          a.name.localeCompare(b.name)
      );
    } else if (sortBy === 'name') {
      list.sort((a, b) => a.name.localeCompare(b.name) || b.memoryMB - a.memoryMB);
    } else {
      list.sort(
        (a, b) =>
          b.memoryMB - a.memoryMB ||
          (b.cpuPercent ?? -1) - (a.cpuPercent ?? -1) ||
          a.name.localeCompare(b.name)
      );
    }
    return list;
  }, [processes, sortBy]);

  const usedMemGB =
    latest && hardwareSpec.totalMemGB > 0
      ? ((latest.memory / 100) * hardwareSpec.totalMemGB).toFixed(1)
      : '—';

  return (
    <div className="space-y-6">
      {/* Header Strip */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#161920] p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-medium text-[#7DD3FC]">
              <Activity className="h-4 w-4" aria-hidden="true" />
              <span>{hardwareSpec.hostname}</span>
            </div>
            <h2 className="mt-1 font-display text-xl font-semibold text-white">
              Live Resource Monitor
            </h2>
            <p className="mt-1 text-xs text-[#94A3B8]">
              {hardwareSpec.cpuSummary}
              {hardwareSpec.totalMemGB > 0
                ? ` · ${hardwareSpec.totalMemGB.toFixed(1)} GB RAM`
                : ''}
            </p>
          </div>

          <button
            type="button"
            onClick={onToggleMonitorPaused}
            className="cursor-pointer inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#1D212B] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#242936]"
          >
            {monitorPaused ? (
              <>
                <Play className="h-3.5 w-3.5" />
                Resume Sampling
              </>
            ) : (
              <>
                <Pause className="h-3.5 w-3.5" />
                Pause Sampling
              </>
            )}
          </button>
        </div>

        {/* 4 Sparkline Metric Cards — NO invented NVMe or Wi-Fi 6E captions (Fix 8) */}
        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-white/[0.08] bg-[#12151C] p-4">
            <div className="flex items-center justify-between text-xs text-[#8B95A5]">
              <span>CPU Utilization</span>
              <Cpu className="h-4 w-4 text-[#38BDF8]" />
            </div>
            <div className="mt-1.5 font-mono text-2xl font-semibold text-white tabular-nums">
              {latest && latest.cpu !== null ? `${latest.cpu}%` : '—'}
            </div>
            <Sparkline
              values={telemetry.map((p) => p.cpu)}
              max={100}
              color="#38BDF8"
            />
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#12151C] p-4">
            <div className="flex items-center justify-between text-xs text-[#8B95A5]">
              <span>Memory Used</span>
              <MemoryStick className="h-4 w-4 text-[#818CF8]" />
            </div>
            <div className="mt-1.5 font-mono text-2xl font-semibold text-white tabular-nums">
              {latest ? `${latest.memory}%` : '—'}
            </div>
            <div className="text-[11px] font-mono text-[#788395] tabular-nums">
              {hardwareSpec.totalMemGB > 0
                ? `${usedMemGB} / ${hardwareSpec.totalMemGB.toFixed(1)} GB`
                : 'Waiting for sample...'}
            </div>
            <Sparkline
              values={telemetry.map((p) => p.memory)}
              max={100}
              color="#818CF8"
            />
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#12151C] p-4">
            <div className="flex items-center justify-between text-xs text-[#8B95A5]">
              <span>Physical Disk I/O</span>
              <HardDrive className="h-4 w-4 text-[#FBBF24]" />
            </div>
            <div className="mt-1.5 font-mono text-2xl font-semibold text-white tabular-nums">
              {latest ? (
                <>
                  {latest.diskMBs.toFixed(1)}{' '}
                  <span className="text-xs font-normal text-[#8B95A5]">MB/s</span>
                </>
              ) : (
                '—'
              )}
            </div>
            <div className="text-[11px] text-[#788395]">
              System-wide · All physical drives
            </div>
            <Sparkline
              values={telemetry.map((p) => p.diskMBs)}
              max={Math.max(40, ...telemetry.map((p) => p.diskMBs))}
              color="#FBBF24"
            />
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#12151C] p-4">
            <div className="flex items-center justify-between text-xs text-[#8B95A5]">
              <span>Network Throughput</span>
              <Wifi className="h-4 w-4 text-[#34D399]" />
            </div>
            <div className="mt-1.5 font-mono text-2xl font-semibold text-white tabular-nums">
              {latest ? (
                <>
                  {latest.networkMbps.toFixed(1)}{' '}
                  <span className="text-xs font-normal text-[#8B95A5]">Mbps</span>
                </>
              ) : (
                '—'
              )}
            </div>
            <div className="text-[11px] text-[#788395]">
              System-wide · All network adapters
            </div>
            <Sparkline
              values={telemetry.map((p) => p.networkMbps)}
              max={Math.max(50, ...telemetry.map((p) => p.networkMbps))}
              color="#34D399"
            />
          </div>
        </div>
      </section>

      {/* Active Processes Table (Real per-PID CPU delta or '—', graceful-first confirmed single-PID kill) */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#161920] p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-display text-base font-semibold text-white">
                Active Processes
              </h3>
              {sortedProcesses.length > 0 && (
                <span className="rounded-md bg-white/[0.06] px-2 py-0.5 font-mono text-[11px] text-[#94A3B8] tabular-nums">
                  {sortedProcesses.length}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-[#8B95A5]">
              Top memory &amp; CPU processes. Protected Windows components cannot
              be ended; confirmed tasks try a graceful close first before
              force-closing only that single PID.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#12151C] p-1 text-[11px]"
              role="group"
              aria-label="Sort processes"
            >
              <ArrowDownUp className="ml-1.5 h-3 w-3 text-[#64748B]" aria-hidden="true" />
              {(
                [
                  { key: 'memory', label: 'Memory' },
                  { key: 'cpu', label: 'CPU' },
                  { key: 'name', label: 'Name' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setSortBy(opt.key)}
                  className={`cursor-pointer rounded-md px-2.5 py-1 font-medium transition-colors ${
                    sortBy === opt.key
                      ? 'bg-[#38BDF8]/15 text-[#7DD3FC]'
                      : 'text-[#8B95A5] hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <span className="font-mono text-xs text-[#788395] tabular-nums">
              {latest ? `Updated ${latest.time}` : 'Waiting for first sample...'}
            </span>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto rounded-xl border border-white/[0.08] bg-[#12151C]">
          {sortedProcesses.length === 0 ? (
            <div className="px-6 py-10 text-center text-xs text-[#8B95A5]">
              Waiting for live Windows process telemetry...
            </div>
          ) : (
            <table className="w-full min-w-[560px] text-left text-xs">
              <thead className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-[#788395]">
                <tr>
                  <th className="px-4 py-3 font-medium">Process</th>
                  <th className="px-4 py-3 font-medium">PID</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium text-right">CPU %</th>
                  <th className="px-4 py-3 font-medium text-right">Memory</th>
                  <th className="px-4 py-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {sortedProcesses.map((proc) => (
                  <tr
                    key={proc.id}
                    className="transition-colors hover:bg-white/[0.02]"
                  >
                    <td className="px-4 py-3 font-medium text-white">
                      {proc.name}
                    </td>
                    <td className="px-4 py-3 font-mono text-[#94A3B8] tabular-nums">
                      {proc.pid ?? '—'}
                    </td>
                    <td className="px-4 py-3 text-[#94A3B8]">{proc.category}</td>
                    <td className="px-4 py-3 text-right font-mono text-[#CBD5E1] tabular-nums">
                      {proc.cpuPercent !== null
                        ? `${proc.cpuPercent.toFixed(1)}%`
                        : '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-[#CBD5E1] tabular-nums">
                      {proc.memoryMB.toLocaleString()} MB
                    </td>
                    <td className="px-4 py-3 text-right">
                      {proc.canEndTask ? (
                        <button
                          type="button"
                          onClick={() => onEndProcess(proc.id)}
                          className="cursor-pointer inline-flex items-center gap-1 rounded-md border border-[#F87171]/35 bg-[#F87171]/10 px-2.5 py-1 text-[11px] font-semibold text-[#FCA5A5] whitespace-nowrap transition-colors hover:bg-[#F87171]/20"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          End Task
                        </button>
                      ) : (
                        <span className="text-[11px] text-[#64748B]">
                          Protected
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
