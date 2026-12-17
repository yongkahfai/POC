# CorePulse review — 17 Dec 2026

Reviewed the desktop app on `main` after `786b435` (`feat(electron): enhance system optimization and diagnostics capabilities`) and after PR [#2](https://github.com/yongkahfai/POC/pull/2) merged as `e290681` (`test(corepulse): cover path, schedule, and repair rules`).

`npm test` (`node --test tests/*.test.mjs`) passed 13 tests (7 in `CorePulse/tests/coreRules.test.mjs`, 6 in `CorePulse/tests/coreRules.gaps.test.mjs`). The new file covers Run-command parsing, path containment, schedule XML flags, and the remaining repair, CPU, and startup branches in `CorePulse/electron/coreRules.cjs`. Those tests do not execute the PowerShell paths in `CorePulse/electron/main.cjs` or the hero ring in `CorePulse/src/components/OverviewWorkspace.tsx`. The open items below are in that untested layer. One schedule default that is still wrong is asserted as expected behavior in `coreRules.gaps.test.mjs`.

## Already fixed on main

These earlier findings no longer reproduce on `e290681`.

- **Run-key paths with spaces.** `resolveRunCommandExecutable` in `CorePulse/electron/coreRules.cjs` keeps an unquoted `C:\Program Files\...` path intact and only flags a local drive path as orphaned when no candidate prefix exists. Repair re-reads the HKCU Run value immediately before `Remove-ItemProperty` and verifies the name is gone.
- **`taskkill /T` and stale PID names.** `corepulse:end-process` resolves the live image name for the PID, refuses a protected name or a name that no longer matches the row, and runs `taskkill.exe /PID <id> /F` with no `/T`.
- **Schedule toast on failure.** `updateSchedule` in `CorePulse/src/hooks/usePerformanceStore.ts` toasts success only when Task Scheduler returns `ok`. A failed create or delete keeps the previous schedule and toasts the error.
- **Unimplemented modules shown as All clear.** `network-adapter`, `background-bandwidth`, `startup-threats`, `browser-hijackers`, and `security-policies` stay `not-scanned`. `evaluateCategorySummary` is `all-clear` only when every module in the category was scanned and has no unresolved findings. Category tiles no longer say All clear for an empty unimplemented list. The hero ring is a separate remaining problem (open item 5).
- **Repair success when nothing was removed.** `evaluateRepairOutcome('file-cleanup')` is not fixed when `removedFiles` is 0. Shortcut, Run-key, and Recycle Bin outcomes likewise stay unfixed when the operation did not succeed. Marking a temp finding fixed after a single deletion is still open (item 2).

## Still open

### 1. Broken-shortcut repair can delete a `.lnk` when the target drive is offline

**File:** `CorePulse/electron/main.cjs` (`win-broken-shortcuts` inside `corepulse:apply-repair`)

The scan records a shortcut only when the target is on a fixed drive, `DriveInfo.IsReady` is true, and `Test-Path` fails. Repair does not repeat that drive check. It calls `fs.existsSync(targetPath)` and, when that returns false, moves the `.lnk` to the recycle bin (or `unlink`s it). `existsSync` is false for a path on a volume that is no longer ready.

If the drive goes offline between the scan and the repair, a shortcut whose target still exists on that volume is deleted. The results list can then mark `win-broken-shortcuts` resolved.

### 2. A junction planted after the scan can make temp delete leave the disclosed folder

**Files:** `CorePulse/electron/main.cjs` (`deleteEnumeratedFiles`); `CorePulse/electron/coreRules.cjs` (`isPathInsideRoot`, `evaluateRepairOutcome('file-cleanup')`)

Temp, crash-dump, and browser-cache repair deletes only the paths stored in the scan snapshot, after `isPathInsideRoot` and an `lstat` that skips a symlink at the final path. `isPathInsideRoot` is a string prefix check via `path.resolve`. It does not resolve reparse points. Windows follows a junction in a parent directory when `lstat` and `unlink` open the stored path.

A junction planted on an intermediate directory after the scan, pointing outside the disclosed temp (or crash-dump, or cache) root, makes `unlink` delete the file at the junction target. The path string still looks inside the folder the scan showed the user.

The same cleanup is marked fully resolved if any one file was removed. `evaluateRepairOutcome('file-cleanup')` returns `fixed: true` when `removedFiles > 0`. `win-user-temp`, `win-crash-dumps`, and `win-browser-cache` are added to `fixedIds` on that result, including when every other listed file was locked or skipped.

### 3. Recycle Bin empty clears the live bin, not the measured snapshot

**File:** `CorePulse/electron/main.cjs` (`win-recycle-bin` in `corepulse:apply-repair`; `corepulse:clean-disk-target`)

Repair runs `Clear-RecycleBin -Force` and treats success as “the live bin now has zero items.” It then adds `snapshot.recycleBinBytes` and `snapshot.recycleBinCount` to the reclaimed totals. Items placed in the bin after the scan are removed, and items the user restored after the scan do not change the byte count the UI reports. The operation is not limited to the items measured at scan time.

Disk cleanup has a second success bug. For `f-temp-recycle` alone, `ok` follows whether the bin emptied. For `all`, `ok` is true when `removedFiles > 0` or the bin emptied. A clean-all that deletes any temp file returns `ok: true` and a null error even when the Recycle Bin empty failed.

### 4. AC-only scheduled scan skips only on an exact power string

**Files:** `CorePulse/electron/main.cjs` (`runScheduledScanHeadless`); `CorePulse/electron/coreRules.cjs` (`parseTaskSchedulerXml`)

When the saved task has `pluggedInOnly`, the headless scan runs:

`[System.Windows.Forms.SystemInformation]::PowerStatus.PowerLineStatus`

It skips only when that command succeeds and trimmed stdout lowercased is exactly `offline`. `Unknown`, any other text, or a failed PowerShell invocation does not skip. A failed power query still runs the scan on battery.

Reading the task back has the opposite default. If `<DisallowStartIfOnBatteries>` is missing, `parseTaskSchedulerXml` sets `pluggedInOnly` to `true`. A task that never declared an AC-only condition is treated as AC-only. `CorePulse/tests/coreRules.gaps.test.mjs` currently expects that default (`pluggedInOnly === true` on a `<Task>` with no battery element).

### 5. A clean subset of modules is shown as no issues, and power-plan failures are mislabeled

**Files:** `CorePulse/src/hooks/usePerformanceStore.ts` (`startScan`); `CorePulse/src/components/OverviewWorkspace.tsx` (hero ring); `CorePulse/electron/main.cjs` (`corepulse:get-power-profile`, `corepulse:apply-power-profile`); `CorePulse/src/hooks/usePerformanceStore.ts` (`applyPerformanceProfile`)

`startScan` sets the phase to `healthy` when the finding count is 0. The hero ring stroke is green (`#34D399`) when the phase is `healthy` and `unavailableCount` is 0. `notScannedCount` does not affect the color. The heading is **No issues detected in scanned modules**, and the success toast uses the same sentence. The supporting line does mention placeholder modules, but the ring and the heading read as a clean result.

These modules were not scanned:

- DNS (`dns-routing`)
- network adapter
- background bandwidth
- startup threats
- browser hijackers
- security policies

A failed `powercfg /getactivescheme` (`!res.ok` or empty stdout) is returned as `profileId: 'balanced'` and label **Balanced**. The active scheme was not read.

Applying Gaming Boost falls back to the Balanced GUID when `powercfg /setactive` fails and `duplicatescheme` does not return a new GUID. The handler sets `fallbackUsed: true` but still returns `profileId: 'gaming-boost'`. The renderer ignores `fallbackUsed`, sets the active profile to Gaming Boost, and toasts **Gaming Boost active**. The undo entry says the High Performance plan was activated.
