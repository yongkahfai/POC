import {
  AlertCircle,
  BatteryCharging,
  Briefcase,
  Check,
  CheckCircle2,
  Gamepad2,
  Loader2,
  Sliders,
} from 'lucide-react';
import { PERFORMANCE_PROFILES } from '../data/diagnosticsData';
import { PerformanceProfileId } from '../types/performance';

interface ProfilesWorkspaceProps {
  activeProfile: PerformanceProfileId | null;
  activeProfileLabel: string | null;
  profileApplying: PerformanceProfileId | null;
  onApplyProfile: (id: PerformanceProfileId) => void;
}

function renderProfileIcon(id: PerformanceProfileId, active: boolean) {
  const cls = `h-6 w-6 ${active ? 'text-[#7DD3FC]' : 'text-[#94A3B8]'}`;
  switch (id) {
    case 'gaming':
      return <Gamepad2 className={cls} aria-hidden="true" />;
    case 'work':
      return <Briefcase className={cls} aria-hidden="true" />;
    case 'battery':
      return <BatteryCharging className={cls} aria-hidden="true" />;
  }
}

export function ProfilesWorkspace({
  activeProfile,
  activeProfileLabel,
  profileApplying,
  onApplyProfile,
}: ProfilesWorkspaceProps) {
  const activeMeta = activeProfile
    ? PERFORMANCE_PROFILES.find((p) => p.id === activeProfile) ?? null
    : null;

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-white/[0.08] bg-[#161920] p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-medium text-[#7DD3FC]">
              <Sliders className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Windows Power Plan Controller</span>
            </div>
            <h2 className="mt-1.5 font-display text-xl font-semibold text-white">
              One-Click Performance Profiles
            </h2>
            <p className="mt-1 text-sm text-[#94A3B8]">
              Switch Windows power schemes via{' '}
              <span className="font-mono text-xs text-[#CBD5E1]">
                powercfg.exe
              </span>
              . Every profile switch is logged in Startup &amp; Undo for instant
              reversal.
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#11141B] px-4 py-3 shrink-0">
            <div className="text-[11px] text-[#788395]">Currently Active</div>
            <div className="mt-0.5 flex items-center gap-2 font-display text-sm font-semibold text-white">
              {activeMeta ? (
                <>
                  <CheckCircle2 className="h-4 w-4 text-[#34D399]" />
                  {activeMeta.title}
                </>
              ) : activeProfileLabel ? (
                <>
                  <CheckCircle2 className="h-4 w-4 text-[#7DD3FC]" />
                  {activeProfileLabel}
                </>
              ) : (
                <>
                  <AlertCircle className="h-4 w-4 text-[#F59E0B]" />
                  Unavailable (could not read)
                </>
              )}
            </div>
          </div>
        </div>
      </section>

      <section
        aria-label="Selectable performance profiles"
        className="grid grid-cols-1 gap-4 lg:grid-cols-3"
      >
        {PERFORMANCE_PROFILES.map((profile) => {
          const isActive = activeProfile === profile.id;
          const isApplying = profileApplying === profile.id;

          return (
            <div
              key={profile.id}
              className={`flex flex-col justify-between rounded-2xl border p-6 transition-colors duration-150 ${
                isActive
                  ? 'border-[#38BDF8]/50 bg-[#172030]'
                  : 'border-white/[0.08] bg-[#161920] hover:border-white/20'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-[#11141B]">
                    {renderProfileIcon(profile.id, isActive)}
                  </div>
                  <span
                    className={`font-mono text-xs font-medium ${
                      isActive ? 'text-[#34D399]' : 'text-[#788395]'
                    }`}
                  >
                    {isActive ? 'Active' : 'Available'}
                  </span>
                </div>

                <h3 className="mt-4 font-display text-lg font-semibold text-white">
                  {profile.title}
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[#94A3B8]">
                  {profile.tagline}
                </p>

                <div className="mt-4 rounded-lg border border-white/[0.07] bg-[#11141B] px-3 py-2 font-mono text-xs text-[#CBD5E1]">
                  {profile.windowsPlan}
                </div>

                <ul className="mt-4 space-y-2.5 text-xs text-[#B4C0D0]">
                  {profile.actions.map((step) => (
                    <li key={step} className="flex items-start gap-2">
                      <Check
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#7DD3FC]"
                        aria-hidden="true"
                      />
                      <span className="leading-relaxed">{step}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-6 pt-4 border-t border-white/[0.07]">
                <button
                  type="button"
                  disabled={isActive || profileApplying !== null}
                  onClick={() => onApplyProfile(profile.id)}
                  className={`w-full cursor-pointer inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold whitespace-nowrap transition-colors ${
                    isActive
                      ? 'bg-[#1F2A3E] text-[#7DD3FC] cursor-default'
                      : 'bg-[#2563EB] text-white hover:bg-[#3B82F6] disabled:opacity-50'
                  }`}
                >
                  {isApplying ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Applying...
                    </>
                  ) : isActive ? (
                    <>
                      <CheckCircle2 className="h-4 w-4" />
                      Active Profile
                    </>
                  ) : (
                    `Activate ${profile.title}`
                  )}
                </button>
              </div>
            </div>
          );
        })}
      </section>
    </div>
  );
}
