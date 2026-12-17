# Implementation prompt: fix every CorePulse Smart Performance review finding

You are implementing fixes in the CorePulse Smart Performance app. Do the work. Do not stop at a plan.

Source review (behavior to correct; this prompt is the checklist): `docs/corepulse-code-review.md` in the Project store. It lists 14 findings. Complete all 14, including medium and low. Finding numbers below match that review.

## Goal

Make the Windows desktop app report only checks it actually ran, delete or kill only what it disclosed and the user confirmed, and report success only when that operation succeeded. A normal Program Files startup entry must survive repair. End Task must kill only the process the user confirmed. A saved scan schedule must be a real Task Scheduler job that scans, and only when the UI says it will. Security rows, the live monitor, and the disk map must not present guesses as measurements.

## Repository

- GitHub repo: `yongkahfai/POC`
- App root: `CorePulse/` on `main`. Pull request #1 (move the app under `CorePulse/`) is already merged. Branch from current `origin/main`. Do not reopen that pull request.
- Fetch `origin/main` before editing. A stale checkout still has the app at the repo root (`electron/`, `src/`). The files you edit are the `CorePulse/` copies.
- Keep the diff inside `CorePulse/` unless a test harness at the repo root is the only way to run a test you add.

## Constraints

- Do not change unrelated UI copy or product scope. Change a string only when it is currently false, or when a fix below adds a confirmation, a not-scanned state, or an unavailable measurement. Do not restyle the app. Do not add scan modules, cleanup categories, or new product features.
- Keep Windows desktop behavior real. Production paths must keep using real Windows APIs (temp trees, Recycle Bin, HKCU Run, Task Scheduler, `taskkill`, Defender, firewall). Do not replace those calls with mocks, canned success, or browser-only state and then present that state as a result from this PC.
- Do not claim a check passed if it was not run. That applies to the product and to your own report. An empty finding list is not a pass. A zero exit code is not success. A toast is not evidence.
- Destructive actions need an accurate disclosure and must not delete or kill more than that disclosure. The confirm text and the bytes or paths the user saw are the limit. Re-check the target immediately before the destructive call.
- Browser preview (no `window.corepulseDesktop`) is sample data. Label it as sample data. Do not let it read as a scan, repair, or measurement of this machine.
- Do not weaken a real failure into a pass. A Defender or firewall status that was actually read as off stays a finding. Only a failed or missing query becomes unknown.

## Fix 1. Repair deletes valid startup programs whose path contains a space

**Severity:** high

**Files:**

- `CorePulse/electron/main.cjs` (Run-key audit inside `corepulse:scan-system`, removal inside `corepulse:apply-repair`)

**What is wrong:** Unquoted `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` commands are split on the first space before `Test-Path`. `C:\Program Files\Vendor\app.exe` becomes `C:\Program`, the value is recorded as an orphaned startup entry, and that finding is selected by default. **Fix all issues** then runs `Remove-ItemProperty`. The script uses `-ErrorAction SilentlyContinue` and treats a zero exit code as success. It does not re-check that the target is still missing at delete time.

**Expected behavior:**

- Resolve the executable from the registry string without truncating a real path at the first space. Expand environment variables first. If the value is quoted, the executable is the quoted path. If it is unquoted, accept the string as a path when that path exists; otherwise try successive token prefixes until one prefix is an existing file and treat the remainder as arguments. Record the value as orphaned only when no prefix is an existing file.
- A Run value whose executable exists, including under `C:\Program Files`, is not a finding, is not selected, and is not removed.
- Immediately before `Remove-ItemProperty`, read the value again and resolve it again. Delete it only if it is still the scanned value and the executable is still missing. If the executable exists, or the value changed, skip it.
- Success is the property being absent after the delete. `-ErrorAction SilentlyContinue` plus exit code 0 is not success. If any selected name is not removed, do not add `win-invalid-run-keys` to `fixedIds`.
- After **Fix all issues**, a normal logon entry for an app under Program Files is still in the Run key, and the results screen does not mark it fixed.

## Fix 2. End Task can kill a different process, including its children

**Severity:** high

**Files:**

- `CorePulse/electron/main.cjs` (`corepulse:end-process`, `corepulse:get-telemetry`, `sampleCpuPercent`)
- `CorePulse/src/hooks/usePerformanceStore.ts` (telemetry poll and `endProcess`)

**What is wrong:** The handler runs `taskkill.exe /PID <id> /T /F`. The protected-process check uses the name the renderer sends, not the image name currently bound to that PID. The monitor starts a new sample every second while each sample may run for up to 8 seconds, samples overlap, and they share one `prevCpuSnapshot`. The on-screen row can still show the old name after that PID has been reused. Session processes that often sit in the top memory list still get an End Task button. There is no confirm step.

**Expected behavior:**

- End Task asks the user to confirm. The dialog names the image name and PID that will be killed and states that only that process is killed.
- On confirm, the main process resolves that PID to the image name Windows has now. If the PID is gone, or the live image name does not match the name in the dialog, do not kill anything.
- Run the protected-process check on that live image name. Keep the existing denylist. Add `sihost`, `ShellExperienceHost`, `StartMenuExperienceHost`, `ctfmon`, and `SearchHost` (case-insensitive) in both the main process and the renderer. Those rows have no End Task button.
- Kill only that PID. Do not pass `/T`. Do not kill child processes.
- Do not start a telemetry sample while one is still running. Compute the system-wide CPU delta from one pair of snapshots owned by that sample. A late response from an older sample must not overwrite a newer one, and must not be the name End Task confirms.
- `sampleCpuPercent` must not publish a stand-in percent (it currently returns 5 when the delta is empty). If the sample did not measure CPU, leave the previous real sample or show the value as unavailable.

## Fix 3. Scheduled scan does not scan, and the UI reports that it was saved

**Severity:** high

**Files:**

- `CorePulse/electron/main.cjs` (`corepulse:set-schedule`; startup path that today ignores `process.argv`)
- `CorePulse/src/hooks/usePerformanceStore.ts` (`updateSchedule`)
- `CorePulse/src/components/SidebarRail.tsx`
- `CorePulse/src/data/diagnosticsData.ts` (`INITIAL_SCHEDULE`)

**What is wrong:** `schtasks /Create` registers `"<exe>" --scheduled-scan`. Nothing in the main process reads `process.argv`, so the task opens a window and does not scan. `pluggedInOnly` is never sent to Task Scheduler. The schedule card and the help tip say scans run only on AC power. `setSchedule` resolves `{ ok: false }` on failure instead of the renderer noticing; `updateSchedule` always toasts “Scan schedule saved.” Turning the toggle off ignores a failed `schtasks /Delete` and still returns success. `INITIAL_SCHEDULE` is `enabled: true`, and the sidebar shows the next run from `localStorage` when no task exists.

**Expected behavior:**

- When the process is started with `--scheduled-scan`, the app runs the same real system scan it runs from the UI. Opening the window without scanning is not a completed scheduled scan. Persist the result where the existing scan history is stored so the user can see it.
- The card and help tip may keep the AC-power claim only if the registered task has a real “start only if on AC power” condition (`DisallowStartIfOnBatteries`) when `pluggedInOnly` is true, and that condition is off when `pluggedInOnly` is false. `schtasks /Create` arguments alone do not set that condition; write it in the task definition. If the launched app is on battery and this schedule is AC-only, do not scan.
- Toast “Scan schedule saved.” only after Task Scheduler accepted the create. On failure, toast the failure and leave the displayed schedule on the last state that matches a registered task.
- Turning the toggle off toasts success and shows scans paused only after `schtasks /Delete` succeeds. If delete fails, the toggle stays on and the user sees the failure.
- The sidebar next run comes from a task that `schtasks /Query` can see. `INITIAL_SCHEDULE.enabled: true` and a `localStorage` value do not show a next run when no task exists. Show that scans are not scheduled until registration succeeds.

## Fix 4. Unimplemented security checks are shown as healthy

**Severity:** high

**Files:**

- `CorePulse/electron/main.cjs` (`findingsByModule` is filled only for temp, shortcuts, Run keys, DNS, Defender, firewall, event log, pending reboot)
- `CorePulse/src/hooks/usePerformanceStore.ts` (desktop scan replaces every module with `nativeReport.findingsByModule[mod.id] ?? []`; the 240ms scan timer)
- `CorePulse/src/components/ResultsOverviewTab.tsx`
- `CorePulse/src/data/diagnosticsData.ts` (canned findings used when `corepulseDesktop` is absent)

**What is wrong:** These modules have no scanner and no repair: `network-adapter`, `background-bandwidth`, `startup-threats`, `browser-hijackers`, `security-policies`. After a desktop scan their finding list is empty, so the category tile says **All clear**, the row says **Healthy**, and the expanded row says **No issues detected in {title}. All system checks passed.** During the scan, a 240ms timer marks every module **Checked** and adds 180 to the on-screen file count while one PowerShell script is still running. `filesInspected` then adds `450` on top of the files that were actually counted. Without `corepulseDesktop`, the preview shows canned high-severity items (a fake updater task, a fake coupon extension) and “repairs” them only in React state.

**Expected behavior:**

- Do not add scanners for those five modules. They stay unscanned.
- An unscanned module never shows **All clear**, **Healthy**, **Checked**, or **No issues detected. All system checks passed.** The tile, the row, and the expanded text say it was not scanned. A module is **Checked** only after its own check has finished. A category is **All clear** only when every module in it was scanned and none returned a finding.
- The 240ms timer must not advance modules to **Checked** and must not add files to the displayed count. The file count is `filesInspected` from paths the scan actually enumerated. Remove the unconditional `filesInspected += 450`.
- In the browser preview, canned findings are labeled as sample data, not as issues detected on this PC. A preview repair must not toast or record a system fix. The desktop app does not show those canned rows after a real scan.

## Fix 5. Broken-shortcut repair can delete the wrong `.lnk`, then report success anyway

**Severity:** medium

**File:** `CorePulse/electron/main.cjs` (shortcut audit and `win-broken-shortcuts` repair)

**What is wrong:** `Get-ChildItem -Recurse` walks Desktop and Start Menu and follows directory junctions, so a junction can pull in `.lnk` files outside those folders. Any local target that fails `Test-Path` is queued, including a file on an unplugged drive or an offline network path. Repair later `unlink`s every remembered path that ends in `.lnk`, with no check that the path is still under Desktop or Start Menu and no second check that the target is still missing. The handler then clears `verifiedScanContext.brokenShortcuts` and treats an empty list as success, so `win-broken-shortcuts` is always added to `fixedIds`.

**Expected behavior:**

- Enumerate `.lnk` files without following directory junctions or symbolic links. Keep a shortcut only when its path is still under the user’s Desktop or Start Menu after that rule.
- Do not queue a shortcut whose target sits on a drive that is not ready or on a network path that is offline. Queue it only when the volume is available and the target file is absent.
- Immediately before `unlink`, require all of the following: the path is still under Desktop or Start Menu, it still ends in `.lnk`, and the target is still missing on an available volume. Otherwise skip it.
- Add `win-broken-shortcuts` to `fixedIds` only when every shortcut that was still eligible was deleted, or a re-check shows it is no longer broken. An empty list, or any failed delete, is not success. Do not clear the list and then treat emptiness as success.

## Fix 6. Cleanup deletes more than the scan disclosed, and there is no restore point

**Severity:** medium

**Files:**

- `CorePulse/electron/main.cjs` (`measureDirectorySafe`, `cleanDirectoryRecursive`, `corepulse:apply-repair`, `corepulse:clean-disk-target`)
- `CorePulse/src/components/HeroDiagnosticCard.tsx`
- `CorePulse/src/components/Overlays.tsx`

**What is wrong:** `measureDirectorySafe` stops at 8,000 files. Repair recursively deletes the whole `%TEMP%` tree and everything the user can delete under `%LOCALAPPDATA%\CrashDumps` and `C:\Windows\Temp`, with no cap. `win-user-temp` and `win-crash-dumps` are always pushed to `fixedIds`, including when every file was locked. Recycle Bin is selected by default. **Fix all issues** runs `Clear-RecycleBin -Force`. `corepulse:clean-disk-target` does the same for `f-temp-recycle` and `all`, always returns `ok: true`, and does not add the bin’s bytes to the freed total. The repair progress line says **Creating restore point & cleaning**. No restore point is created. The About dialog says these actions require explicit confirmation. There is no confirm dialog, and the destructive rows start checked.

**Expected behavior:**

- Before any of these deletes, show a confirm dialog that names each selected action. Permanently emptying the Recycle Bin is named as permanent. The user must accept that list. Cancel deletes nothing. The About sentence can stay, because it will be true.
- Remember the files the scan counted. Delete only those paths, and only after checking each one is still inside the root that was disclosed (`%TEMP%`, the crash-dump directory, or `C:\Windows\Temp`). If the 8,000-file cap was hit, say that the shown size is only the counted files and that cleanup removes only those files. Do not walk the rest of the tree. Do not add an age or retention policy.
- The same limit applies to `corepulse:clean-disk-target` for `f-temp-win`, `f-temp-shader`, `f-temp-recycle`, and `all`.
- Create a real System Restore point before the first delete when the progress line says a restore point is being created. If creation fails, delete nothing and say the cleanup did not run. If you remove the restore-point line instead, the progress text must describe only the action that runs, and no restore point is implied.
- Add `win-user-temp`, `win-crash-dumps`, and `win-browser-cache` to `fixedIds` only when at least one disclosed file was removed. If every file was locked or nothing was removed, report that outcome and do not mark the finding fixed.
- `Clear-RecycleBin` success is a successful empty, not a silent exit code. Include the bin’s measured bytes in the freed total only when the empty succeeded and the scan had measured them. `corepulse:clean-disk-target` returns `ok: false` when the requested delete did not succeed. The toast must not claim reclaimed space that was not freed.

## Fix 7. Defender “off” and Defender “on” are both guessed when the query fails

**Severity:** medium

**Files:**

- `CorePulse/electron/main.cjs` (Defender / firewall section of the audit script)
- `CorePulse/src/data/diagnosticsData.ts` (SmartScreen is described here and is not queried)
- `CorePulse/src/components/ResultsOverviewTab.tsx` (unknown must not render as healthy)

**What is wrong:** The audit runs under `$ErrorActionPreference = 'SilentlyContinue'`. When `Get-MpComputerStatus` returns null, `[bool]$null.RealTimeProtectionEnabled` is `$false`, and the scan adds a high-severity **Real-time protection disabled** finding. The `catch` path sets `defenderEnabled` to true and `signatureAgeDays` to 0. A failed `Get-NetFirewallProfile` leaves `fwDisabled` empty, so a firewall that was never read shows as fine. SmartScreen is described in the Defender module copy and is never queried.

**Expected behavior:**

- Emit **Windows Defender Real-Time Protection Disabled** only when a successful `Get-MpComputerStatus` reports real-time protection off. Emit the outdated-definitions finding only when signature age was actually read and is at least 3 days.
- If `Get-MpComputerStatus` throws, returns null, or otherwise does not yield those properties, record Defender as not read. Do not add the high-severity finding. Do not set `defenderEnabled` to true or `signatureAgeDays` to 0.
- If `Get-NetFirewallProfile` fails or returns no profiles because it failed, record firewall as not read. An empty disabled list is a pass only when the cmdlet returned the profiles and every profile was enabled.
- Do not describe SmartScreen as checked or healthy unless this scan queries the real SmartScreen setting and gets a status. A failed SmartScreen query is not read, not a pass, and not a fabricated “off” finding. Adjust the Defender module sentence that claims SmartScreen was confirmed if you do not query it. Leave the rest of that copy alone.
- A not-read security check uses the same not-scanned presentation as Fix 4. It is not **All clear**.

## Fix 8. Live monitor and disk map present synthetic numbers as measurements

**Severity:** medium

**Files:**

- `CorePulse/electron/main.cjs` (`Get-Process` CPU inside `corepulse:get-telemetry`)
- `CorePulse/src/hooks/usePerformanceStore.ts` (`buildInitialTelemetry`, process mapping, `mapNativeDiskToCategories`)
- `CorePulse/src/components/SmartUtilityTab.tsx`

**What is wrong:** `Get-Process` `CPU` is cumulative processor seconds. The UI stores `p.Cpu % 100` and labels the column **CPU** in percent, so 250 seconds displays as 50.0%. Every real process row sets disk throughput to `0.4` MB/s. The chart is seeded with 24 random points. Overlapping telemetry calls also corrupt the system-wide CPU delta (Fix 2). Drive C: free and used space come from `Get-PSDrive`. The split into “Installed Apps” versus “Windows OS & Reserved” is `max(35 GB, 28% of non-temp used)`, capped by used space. Sparkline captions always say **NVMe Drive C:** and **Wi-Fi 6E AX211 · 5 GHz link**. The disk header says **Local Disk (C:) · NVMe SSD**.

**Expected behavior:**

- The CPU column is a percentage over the sample interval, from a delta of processor time. Do not modulo cumulative seconds by 100.
- Per-process disk throughput is a measured value or it is omitted. Do not write `0.4`.
- On the desktop, the chart starts empty and appends only samples the machine returned. Delete the 24-point random seed for that mode. In the browser preview, either hide the chart or label every series as sample data. Do not animate random CPU, disk, or network as live measurements of this PC.
- Keep Drive C: used and free from `Get-PSDrive`. Keep the temp, crash-dump, Recycle Bin, and browser-cache sizes that were measured. Delete the `max(35 GB, 28% of non-temp used)` split. Do not label that remainder as **Installed Apps, Games & User Files** or **Windows OS & Reserved**. If you still show the remainder, label it as other used space that was not broken down.
- Captions name NVMe, Wi-Fi 6E, or AX211 only when the machine reported that media type or adapter. Otherwise name Drive C: and the network adapter without inventing the hardware. Change only those false captions.

## Fix 9. Disabling a startup app strands the command in a private registry key

**Severity:** medium

**File:** `CorePulse/electron/main.cjs` (`corepulse:get-startup-apps`, `corepulse:toggle-startup-app`)

**What is wrong:** The comment says StartupApproved. The code moves the value between `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` and `HKCU\Software\CorePulse\DisabledRun`. Windows will not start a value that lives only in that private key. A toggle that removes the Run value and fails before the copy is written leaves the command where no startup UI except this app looks. Uninstalling CorePulse does the same. Impact and delay are hardcoded to Medium and 1.8 seconds for every entry. Enabled and disabled copies of the same name share one id (`hkcu::<name>`).

**Expected behavior:**

- Disabling a startup app leaves the command in `HKCU\...\Run` and records the disabled state with Windows StartupApproved (`HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run`). Enabling clears that disabled state. Do not create, read, or write `HKCU\Software\CorePulse\DisabledRun`.
- The write is ordered so the Run value is never removed. If StartupApproved cannot be written, the Run value is unchanged and the toggle returns `{ ok: false }`.
- On read, if a value is still in `DisabledRun` from an older build, copy it back to Run, mark it disabled through StartupApproved, and delete the private value only after the Run value is present. One name produces one row and one id. The enabled flag is the StartupApproved state.
- Do not hardcode impact as Medium or delay as 1.8 seconds. Omit both, or show them as not measured. Do not invent a number.
- Confirm the StartupApproved bytes by reading a real enabled value and a real disabled value on Windows. If you cannot, stop and say so. Do not ship a guessed binary blob.

## Fix 10. Scan and repair share one in-memory allowlist, with no lock

**Severity:** medium

**Files:**

- `CorePulse/electron/main.cjs` (`verifiedScanContext`)
- `CorePulse/src/hooks/usePerformanceStore.ts` (`startScan`, `cancelScan`, `runRepair`)

**What is wrong:** Shortcut paths and Run-key names live in one global object. A new scan sets both arrays to `[]` as soon as the handler starts. Cancel only flips a renderer flag; the main-process scan keeps running and writes the context when it finishes. Repair is not rejected while a scan is in flight. `runRepair` closes over `modules` from the render that started it, then applies `fixedIds` with a functional update, so a scan that completes mid-repair can have its findings overwritten by the repair result, or the reverse.

**Expected behavior:**

- The renderer and the main process each refuse to start a repair while a scan is in flight, and refuse to start a scan while a repair is in flight.
- Cancel tells the main process. A cancelled or superseded scan must not write `verifiedScanContext` and must not replace the findings on screen.
- When the user confirms a repair, copy the shortcut paths and Run-key names that belong to that scan. The repair deletes from that copy only. A later scan must not change that copy.
- `fixedIds` mark findings from the scan the user repaired. They must not mark findings from a scan that started later, and the repair must not write the pre-repair module list back over a newer scan.
- Together with Fix 1 and Fix 5, the shortcuts and Run values removed are the ones the user confirmed, re-checked at delete time.

## Fix 11. The packaged window contacts Google on launch while the policy says it never transmits anything

**Severity:** medium

**Files:**

- `CorePulse/index.html`
- `CorePulse/docs/privacy-policy.html`
- `CorePulse/src/components/Overlays.tsx`

**What is wrong:** `index.html` loads stylesheets from `fonts.googleapis.com` and `fonts.gstatic.com`. Vite keeps those tags in the production HTML, and Electron loads that file. The privacy policy says the app does not collect, store, sell, or transmit any personal data. The About dialog says nothing is transmitted over the internet. Each launch reveals the machine’s IP address to Google.

**Expected behavior:**

- The packaged window makes no request to Google, or to any other host, for fonts. Remove the Google Fonts stylesheet and preconnect tags. Ship the font files with the app, or use a system font stack that does not fetch.
- `CorePulse/dist/index.html` after `npm run build` contains no `fonts.googleapis.com` and no `fonts.gstatic.com` URL.
- Leave the privacy policy and the About privacy paragraph as they are once that request is gone. Do not edit them to allow a font request. Change one of those sentences only if it would still be false after the font fix, and change only the false sentence.

## Fix 12. `npm run build` emits asset URLs Electron cannot load

**Severity:** low

**Files:**

- `CorePulse/vite.config.ts`
- `CorePulse/package.json`
- `CorePulse/electron/main.cjs` (`loadFile` of `dist/index.html`)
- `CorePulse/scripts/build-windows-exe.ps1` and `CorePulse/scripts/build-msstore-msix.ps1` already set `ELECTRON_BUILD` and must keep working

**What is wrong:** `base` is `./` only when `ELECTRON_BUILD=true`. `npm run build` does not set that variable, so the bundle references `/assets/...`. `loadFile` cannot resolve those from `dist`, and the window is blank. There is no `electron` dependency and no script that launches the shell. Only the PowerShell packagers install Electron.

**Expected behavior:**

- `npm run build` writes relative asset URLs (`./assets/...`) even when the parent shell did not export `ELECTRON_BUILD`. `loadFile` of `dist/index.html` can resolve the script and stylesheet.
- `build-windows-exe.ps1` and `build-msstore-msix.ps1` still produce a loadable bundle.
- `package.json` depends on `electron` and has a script that launches the Electron shell against this app. Document the script name in the script itself only; do not add a new guide.
- Do not report that the window opened unless you launched it and saw the UI.

## Fix 13. A normal DNS cache is always an issue, and it is selected

**Severity:** low

**File:** `CorePulse/electron/main.cjs` (DNS section of the audit script, and the `win-dns-cache` branch of `corepulse:apply-repair`)

**What is wrong:** More than 15 `Get-DnsClientCache` entries raises **Active Local DNS Resolver Cache**, selected by default, unless a flush happened in the last two minutes. A typical PC is over that count all day. **Fix all issues** runs `ipconfig /flushdns` on every repair.

**Expected behavior:**

- Cache entry count is not a finding. Do not add `win-dns-cache` because the count is over 15. Do not select a DNS-cache finding by default.
- **Fix all issues** does not run `ipconfig /flushdns` for a normal cache. Do not add a replacement DNS diagnostic. If a flush remains reachable some other way, it is an explicit action the user chose, and it is still disclosed before it runs.

## Fix 14. Privileged IPC stays attached if the window navigates

**Severity:** low

**Files:**

- `CorePulse/electron/main.cjs` (`createWindow`)
- `CorePulse/electron/preload.cjs`

**What is wrong:** `contextIsolation` is on, `nodeIntegration` is off, and `sandbox` is on. The preload still exposes scan, recursive delete, registry edits, `taskkill`, and `schtasks` to any document in that window. There is no `will-navigate` or `setWindowOpenHandler` restriction. The current UI only links to `#top`, so this is not reachable from the screens as written. Any later link, `window.location` change, or injected navigation would hand those handlers to the loaded page.

**Expected behavior:**

- Keep `contextIsolation` on, `nodeIntegration` off, and `sandbox` on.
- Cancel `will-navigate` (and in-page navigations that leave the app document) unless the target is the app’s own `dist/index.html` or an in-page hash such as `#top`.
- `setWindowOpenHandler` denies new windows.
- A document that is not the app page never receives the preload IPC for scan, delete, registry, `taskkill`, or `schtasks`.

## Verification

Work through the findings in order. For each one, state what you ran and what happened.

- Run `npm run lint` in `CorePulse/` (`tsc --noEmit`). Fix type errors you cause.
- Run `npm run build` and inspect `CorePulse/dist/index.html` for relative asset URLs and for the absence of Google Fonts hosts (Fixes 11 and 12).
- Add tests you can run on this machine for the pure rules: unquoted Run-path resolution (Fix 1), fixed-versus-skipped repair results (Fixes 1, 5, and 6), not-scanned versus healthy (Fixes 4 and 7), and schedule success versus a failed create or delete (Fix 3). Put them under `CorePulse/` and run them.
- Do not claim a Windows-only check passed unless you ran it on Windows. That includes Task Scheduler AC conditions, StartupApproved bytes, `taskkill` identity checks, Defender and firewall queries, Recycle Bin emptying, and System Restore. If this machine is not Windows, say those checks were not run.
- Do not claim End Task, a scheduled scan, or a cleanup was confirmed in the UI unless you exercised that dialog.

## Done when

All 14 findings above match the expected behavior, the constraints still hold, and your report lists every check you ran and every check you did not run.
