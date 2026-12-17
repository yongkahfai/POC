# CorePulse final-fix list for commit de52091

Reviewed `origin/main` of `yongkahfai/POC` after `git fetch`. Previous review base was `49ced14` (findings doc only). One commit has landed since:

- `de520918b12cf75ec4216400d05a62e4b98bf4d8` — `feat(core): implement administrator privilege handling and elevated checks` (17 Dec 2026, 5:46 PM MYT, yongkahfai)

Compared with the five open items in `CorePulse/docs/corepulse-review-2026-12-17.md`.

`node --test tests/coreRules.test.mjs tests/coreRules.gaps.test.mjs` on that commit: **16 passed, 0 failed**. Those tests cover the pure helpers in `CorePulse/electron/coreRules.cjs` (path checks, repair and disk-clean outcomes, AC-power gate, task XML). They do not run the PowerShell repair paths in `CorePulse/electron/main.cjs`. This pass is a source review of that file plus the renderer, not a Windows run.

## Previous findings

### 1. Broken-shortcut repair on an offline target drive — fixed

`win-broken-shortcuts` in `corepulse:apply-repair` now re-checks the target with `DriveInfo.IsReady` and `DriveType.Fixed` before `shell.trashItem` / `unlink`. A drive that is offline, not fixed, or whose PowerShell check does not parse is counted in `failedDeletes` and the `.lnk` is left in place. `evaluateRepairOutcome('broken-shortcuts')` stays unfixed when `failedDeletes > 0`.

### 2. Junction after the scan, and a partial temp delete marked fully fixed — partly fixed

**Fixed:** `verifyRealPathInsideRoot` walks each path segment under the disclosed root and rejects a symlink or a junction on an intermediate directory. `deleteEnumeratedFiles` uses that check. `evaluateRepairOutcome('file-cleanup')` is fully fixed only when `removedFiles > 0` and `skippedFiles === 0`. A mixed result stays open and the UI shows `partialResults`.

**Still open:** the disclosed root itself. See remaining item 1.

### 3. Recycle Bin empties the live bin and could report success when the empty failed — fixed for the reported bugs

`emptyLiveRecycleBin` measures the live bin immediately before `Clear-RecycleBin` and adds those live bytes, not `snapshot.recycleBinBytes`. Confirm copy in `usePerformanceStore.ts` states that emptying clears the entire current bin, including items deleted after the scan. `evaluateDiskCleanOutcome('all')` returns `ok: false` when the bin empty fails, including when some temp files were removed. A new hole in the zero-count path is remaining item 3.

### 4. AC-only scan skipped only on the exact string `offline`, and a missing battery element defaulted to AC-only — fixed for those two bugs

`shouldRunOnCurrentPower` allows an AC-only run only when the power query succeeds and the trimmed status is `online`. `offline` is `skipped-on-battery`. `Unknown`, empty output, and a failed query are `skipped-power-unknown`. `parseTaskSchedulerXml` sets `pluggedInOnly` to `false` when `<DisallowStartIfOnBatteries>` is absent. The old gaps test that required `true` was updated.

If `schtasks /Query /XML` fails, `runScheduledScanHeadless` still treats the task as not AC-only and runs the scan on battery. That edge is remaining item 4.

### 5. A clean subset shown as no issues, and power-plan failures labeled as success — fixed

The six unimplemented modules are removed from `INITIAL_MODULES`, `MODULE_CATEGORY_MAP`, and the scan maps. The hero ring is green only when the phase is `healthy` and `unavailableCount === 0`. With unread checks, the heading is **Checks clear (some unavailable)** and the toast is a warning. `corepulse:get-power-profile` returns `ok: false` and `profileId: null` when `powercfg /getactivescheme` fails or is unreadable. The renderer leaves the active profile unset. `corepulse:apply-power-profile` no longer falls back to the Balanced GUID while returning `gaming-boost`. A failed apply toasts the error and does not change the active profile.

## New high and medium issues

### 1. High — a junction at the disclosed cleanup root is treated as in-bounds, and cleanup now runs elevated

**Files:** `CorePulse/electron/coreRules.cjs` (`verifyRealPathInsideRoot`); `CorePulse/electron/main.cjs` (`measureDirectoryWithFiles`, `deleteEnumeratedFiles`, `corepulse:trash-file`); `CorePulse/electron-builder.yml`

`verifyRealPathInsideRoot` sets the allow-boundary to `realpath(root)` and then walks only the segments below that root. It never `lstat`s the root. `measureDirectoryWithFiles` starts `readdir` at `dirPath`, which follows a junction. Children of that junction then pass the check, because their real path sits inside `realpath(root)`.

User temp, each browser cache directory, crash-dump directories, and the large-file / trash roots are all used as that root. A junction placed on one of those folders points the scan and the delete at the junction target, while the UI still names the temp or cache path. Intermediate junctions are rejected; this case is not. The new unit test covers an intermediate fake junction, not a junction used as the root.

`electron-builder.yml` now sets `requestedExecutionLevel: requireAdministrator`. On an asInvoker launch, `app.whenReady` calls `relaunchElevated` (`Start-Process -Verb RunAs`) before `createWindow`. Installer and portable builds therefore perform this delete as Administrator, so a junction from a user-writable cache or temp folder can remove files the standard user could not delete.

### 2. Medium — a snapshot path that is already gone blocks “fixed”, and a partial disk clean drops the file list

**Files:** `CorePulse/electron/main.cjs` (`deleteEnumeratedFiles`, `corepulse:clean-disk-target`); `CorePulse/electron/coreRules.cjs` (`evaluateRepairOutcome`)

`verifyRealPathInsideRoot` returns `missing-or-unreadable` for a snapshot path that is already gone, and `deleteEnumeratedFiles` counts that as `skippedFiles`. Full success requires `skippedFiles === 0`. One file removed by the user between scan and repair, or deleted on an earlier partial pass, keeps the finding open after every remaining file is removed. A later pass that finds nothing left returns `no-files-removed` and the row stays unresolved.

`corepulse:clean-disk-target` sets `snap.files = []` for `f-temp-win` and `f-temp-shader` immediately after the delete call, including when the outcome is partial or the Recycle Bin empty failed. Retry no longer has the skipped paths. A retry that only empties the bin can then return `ok: true` while those skipped temp files are still on disk.

### 3. Medium — a zero Recycle Bin pre-count skips `Clear-RecycleBin` and can be reported as emptied

**File:** `CorePulse/electron/main.cjs` (`emptyLiveRecycleBin`)

`Clear-RecycleBin` runs only when `beforeCount > 0`. Success is `afterCount === 0`. If `Shell.Application` namespace 10 returns an empty list without throwing while items are still in the bin, the repair never calls `Clear-RecycleBin`, `emptied` is true, and `win-recycle-bin` is added to `fixedIds`. The previous repair always called `Clear-RecycleBin` before the remaining-count check.

### 4. Medium — a scheduled scan whose task XML cannot be read runs on battery

**File:** `CorePulse/electron/main.cjs` (`runScheduledScanHeadless`)

When `queryTaskSchedulerState` returns no schedule, `pluggedInOnly` is forced to `false` and `shouldRunOnCurrentPower` is not called. An AC-only task that fails `schtasks /Query /XML` (timeout, non-zero exit, or XML the parser does not recognize) still scans on battery. The fail-closed power gate applies only after a successful parse.

### 5. Medium — asInvoker launches request UAC before any window

**Files:** `CorePulse/electron/main.cjs` (`relaunchElevated`, `app.whenReady`); `CorePulse/scripts/build-msstore-msix.ps1`; `CorePulse/electron-builder.yml`

The NSIS/portable manifest is `requireAdministrator`, so Windows elevates those builds before the process starts and the in-app standard-user banner never appears. The Store script overrides the same config to `asInvoker`. That build hits the `whenReady` path: every interactive launch calls `Start-Process -Verb RunAs` and waits on that PowerShell call (up to 15s) before `createWindow`. Success is `stdout.includes('OK')`, then the first process quits. A Store or dev launch that cannot complete `runas` shows no window until that call returns, then continues as a standard user.
