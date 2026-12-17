import {
  BatteryCharging,
  CheckCircle2,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { BatteryHealthReport } from '../types/performance';

interface BatteryWorkspaceProps {
  report: BatteryHealthReport;
  loading: boolean;
  onRefresh: () => void;
}

function formatRuntime(minutes?: number | null): string {
  if (!minutes || minutes <= 0) return 'AC / N/A';
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
}

export function BatteryWorkspace({
  report,
  loading,
  onRefresh,
}: BatteryWorkspaceProps) {
  if (!report.present) {
    return (
      <section className="rounded-2xl border border-white/[0.08] bg-[#161920] p-8">
        <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#11141B]">
              <Monitor className="h-6 w-6 text-[#7DD3FC]" />
            </div>
            <div>
              <h2 className="font-display text-lg font-semibold text-white">
                No Internal Battery Reported
              </h2>
              <p className="mt-1 max-w-xl text-sm leading-relaxed text-[#94A3B8]">
                Windows did not report an internal laptop battery via WMI on
                this PC. Battery wear diagnostics and charge cycle tracking
                activate automatically on Windows laptops and 2-in-1 tablets.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={onRefresh}
            className="cursor-pointer inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#1D212B] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#242936] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Re-check Hardware
          </button>
        </div>
      </section>
    );
  }

  const health = report.healthPercent !== null ? Math.round(report.healthPercent) : null;
  const wear = report.wearPercent !== null ? Number(report.wearPercent.toFixed(1)) : null;
  const designMWh = report.designCapacityMWh ?? 0;
  const fullMWh = report.fullChargeCapacityMWh ?? 0;

  const healthVerdict =
    health === null
      ? { label: 'Capacity Not Reported by Firmware', stroke: '#38BDF8' }
      : health >= 85
        ? { label: 'Excellent Condition', stroke: '#34D399' }
        : health >= 70
          ? { label: 'Normal Wear', stroke: '#38BDF8' }
          : { label: 'Service Recommended', stroke: '#FBBF24' };

  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const dashOffset =
    circumference - (Math.max(0, Math.min(100, health ?? 0)) / 100) * circumference;

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-white/[0.08] bg-[#161920] p-6 sm:p-7">
        <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
            <div className="relative flex h-[128px] w-[128px] shrink-0 items-center justify-center">
              <svg
                className="h-full w-full -rotate-90"
                viewBox="0 0 124 124"
                aria-hidden="true"
              >
                <circle
                  cx="62"
                  cy="62"
                  r={radius}
                  fill="none"
                  stroke="rgba(255,255,255,0.08)"
                  strokeWidth="9"
                />
                <circle
                  cx="62"
                  cy="62"
                  r={radius}
                  fill="none"
                  stroke={healthVerdict.stroke}
                  strokeWidth="9"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={dashOffset}
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="font-mono text-2xl font-semibold text-white tabular-nums">
                  {health !== null ? `${health}%` : '—'}
                </span>
                <span className="text-[11px] text-[#8B95A5]">Health</span>
              </div>
            </div>

            <div>
              <div className="inline-flex items-center gap-2 text-xs font-medium text-[#7DD3FC]">
                <BatteryCharging className="h-4 w-4" aria-hidden="true" />
                <span>{report.deviceName || 'Internal Battery'}</span>
              </div>
              <h2 className="mt-1 font-display text-2xl font-semibold text-white">
                {healthVerdict.label}
              </h2>
              <p className="mt-1.5 max-w-lg text-sm leading-relaxed text-[#94A3B8]">
                {health !== null && wear !== null
                  ? `Battery holds ${health}% of its factory design capacity (${wear}% cumulative wear) via Windows ACPI & WMI telemetry.`
                  : 'Windows reported a battery, but ACPI firmware did not expose full vs. design mWh values.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={onRefresh}
            className="cursor-pointer self-start md:self-center inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#1D212B] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#242936] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh Reading
          </button>
        </div>
      </section>

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-white/[0.08] bg-[#161920] p-4">
          <div className="text-xs text-[#8B95A5]">Current Charge</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-white tabular-nums">
            {report.chargePercent !== null ? `${report.chargePercent}%` : '—'}
          </div>
          <div className="mt-1 text-xs text-[#7DD3FC]">
            {report.status || 'Active'}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#161920] p-4">
          <div className="text-xs text-[#8B95A5]">Full Charge vs. Design</div>
          <div className="mt-2 font-mono text-lg font-semibold text-white tabular-nums">
            {fullMWh > 0 ? `${fullMWh.toLocaleString()} mWh` : 'Not reported'}
          </div>
          <div className="mt-1 font-mono text-xs text-[#8B95A5] tabular-nums">
            Design: {designMWh > 0 ? `${designMWh.toLocaleString()} mWh` : 'Not reported'}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#161920] p-4">
          <div className="text-xs text-[#8B95A5]">Charge Cycles</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-white tabular-nums">
            {report.cycleCount !== null ? report.cycleCount : '—'}
          </div>
          <div className="mt-1 text-xs text-[#8B95A5]">
            {report.cycleCount !== null
              ? 'Reported by WMI BatteryCycleCount'
              : 'Not exposed by laptop firmware'}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#161920] p-4">
          <div className="text-xs text-[#8B95A5]">Estimated Runtime</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-white tabular-nums">
            {formatRuntime(report.estimatedRuntimeMin)}
          </div>
          <div className="mt-1 text-xs text-[#8B95A5]">
            Reported by Win32_Battery
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-white/[0.08] bg-[#161920] p-6">
        <h3 className="font-display text-base font-semibold text-white">
          Battery Longevity Recommendations
        </h3>
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-lg border border-white/[0.07] bg-[#12151C] p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Zap className="h-4 w-4 text-[#7DD3FC]" />
              Avoid 0% Deep Discharges
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#94A3B8]">
              Keeping daily charge between 20% and 85% reduces lithium-ion cell
              stress and slows chemical capacity fade.
            </p>
          </div>

          <div className="rounded-lg border border-white/[0.07] bg-[#12151C] p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <ShieldCheck className="h-4 w-4 text-[#34D399]" />
              Use Battery Saver on Travel
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#94A3B8]">
              Switch to the Battery Saver profile when unplugged to reduce
              sustained heat while on battery power.
            </p>
          </div>

          <div className="rounded-lg border border-white/[0.07] bg-[#12151C] p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <CheckCircle2 className="h-4 w-4 text-[#818CF8]" />
              Keep Vents Unobstructed
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#94A3B8]">
              Sustained chassis temperatures above 40°C while charging accelerate
              lithium-ion battery wear.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
