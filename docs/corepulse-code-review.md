# CorePulse Smart Performance — code review

Reviewed the application on `cursor/move-app-to-corepulse-a4c5` (PR [#1](https://github.com/yongkahfai/POC/pull/1), head `fc038cf`). That PR is still open. It only relocates the app from the repo root into `CorePulse/`; the behavior below is the app from `8d8b33f` on `main`. Paths match the PR branch.

The desktop build does talk to real Windows APIs (temp trees, Recycle Bin, HKCU Run, Task Scheduler, `taskkill`). Several of those paths delete or kill the wrong thing, report success when the operation failed, or tell the user a check passed when that check does not exist.

## High

### 1. Repair deletes valid startup programs whose path contains a space

**File:** `CorePulse/electron/main.cjs` (Run-key audit inside `corepulse:scan-system`, removal inside `corepulse:apply-repair`)

Unquoted `HKCU\...\Run` commands are split on the first space before `Test-Path`. `C:\Program Files\Vendor\app.exe` becomes `C:\Program`, which is missing, so the value is recorded as an orphaned startup entry. That finding is selected by default. **Fix all issues** then runs `Remove-ItemProperty` on the name. The script uses `-ErrorAction SilentlyContinue` and treats a zero exit code as success, and it does not re-check that the target is still missing at delete time.

A normal logon entry for an app under `Program Files` is removed, and the results screen marks it fixed. Windows will not start that program again.

### 2. End Task can kill a different process, including its children

**Files:** `CorePulse/electron/main.cjs` (`corepulse:end-process`); `CorePulse/src/hooks/usePerformanceStore.ts` (telemetry poll and `endProcess`)

The handler runs `taskkill.exe /PID <id> /T /F`. The protected-process check uses the name the renderer sends, not the image name currently bound to that PID. The monitor starts a new sample every second while each sample is allowed to run for up to 8 seconds, and samples overlap. They also share one `prevCpuSnapshot`, so the CPU figure itself races. The on-screen row can still show the old name after that PID has been reused.

End Task then force-kills whatever owns the PID, plus every child (`/T`). The denylist is also short: session processes that often sit in the top memory list (`sihost`, `ShellExperienceHost`, `StartMenuExperienceHost`, `ctfmon`, `SearchHost`) get an End Task button. There is no confirm step.

### 3. Scheduled scan does not scan, and the UI reports that it was saved

**Files:** `CorePulse/electron/main.cjs` (`corepulse:set-schedule`); `CorePulse/src/hooks/usePerformanceStore.ts` (`updateSchedule`); `CorePulse/src/components/SidebarRail.tsx`; `CorePulse/src/data/diagnosticsData.ts` (`INITIAL_SCHEDULE`)

`schtasks /Create` registers `"<exe>" --scheduled-scan`. Nothing in the main process reads `process.argv`, so when the task fires the app opens a window and does not scan. `pluggedInOnly` is never sent to Task Scheduler. The card and the help tip say scans run only on AC power. There is no `/SC` condition and no task XML for “start only if on AC power.”

`setSchedule` resolves `{ ok: false }` on failure instead of rejecting. The renderer ignores that result and always toasts “Scan schedule saved.” The default schedule is `enabled: true`, and the sidebar shows the next run from `localStorage` even when no task exists. Turning the toggle off also ignores a failed `schtasks /Delete`.

The control reads as a weekly, battery-safe scan. It is a Task Scheduler entry that launches the GUI, and a failed registration looks identical to a successful one.

### 4. Unimplemented security checks are shown as healthy

**Files:** `CorePulse/electron/main.cjs` (`findingsByModule` is filled only for temp, shortcuts, Run keys, DNS, Defender, firewall, event log, pending reboot); `CorePulse/src/hooks/usePerformanceStore.ts` (desktop scan replaces every module with `nativeReport.findingsByModule[mod.id] ?? []`); `CorePulse/src/components/ResultsOverviewTab.tsx`

These modules have no scanner and no repair:

- `network-adapter`
- `background-bandwidth`
- `startup-threats` (unsigned autoruns / scheduled tasks)
- `browser-hijackers`
- `security-policies`

After a desktop scan their finding list is empty. The category tile says **All clear**, and the expanded row says **No issues detected. All system checks passed.** During the scan, a 240ms timer also labels every module **Checked** while one PowerShell script is still running. `filesInspected` then adds `450` on top of the files that were actually counted.

A clean Malware & Security result does not mean autoruns, scheduled tasks, or browser extensions were inspected. The browser preview is a separate problem: without `corepulseDesktop` it shows canned high-severity items (a fake updater task, a fake coupon extension) and “repairs” them only in React state.

## Medium

### 5. Broken-shortcut repair can delete the wrong `.lnk`, then report success anyway

**File:** `CorePulse/electron/main.cjs` (shortcut audit and `win-broken-shortcuts` repair)

`Get-ChildItem -Recurse` walks Desktop and Start Menu and follows directory junctions, so a junction on the desktop pulls in `.lnk` files outside those folders. Any target that fails `Test-Path` is queued, including files on an unplugged drive or an offline network path. Repair later `unlink`s every remembered path that ends in `.lnk`, with no check that the path is still under Desktop or Start Menu and no second check that the target is still missing.

Success handling is also wrong. The code clears `verifiedScanContext.brokenShortcuts` and then treats “list is empty” as success, so the id is always added to `fixedIds`. A repair where every delete failed, or where the list was already empty, still shows the shortcuts as resolved.

### 6. Cleanup deletes more than the scan disclosed, and there is no restore point

**Files:** `CorePulse/electron/main.cjs` (`measureDirectorySafe`, `cleanDirectoryRecursive`, `corepulse:apply-repair`, `corepulse:clean-disk-target`); `CorePulse/src/components/HeroDiagnosticCard.tsx`; `CorePulse/src/components/Overlays.tsx`

The scan stops counting after 8,000 files. Repair recursively deletes the whole `%TEMP%` tree and everything the user can delete under `%LOCALAPPDATA%\CrashDumps` and `C:\Windows\Temp`, with no age filter and no cap. `win-user-temp` and `win-crash-dumps` are always added to `fixedIds`, including when every file was locked and nothing was removed.

Recycle Bin is selected by default. **Fix all issues** runs `Clear-RecycleBin -Force`. Disk cleanup does the same for `f-temp-recycle` and `all`, always returns `ok: true`, and does not add the bin’s bytes to `freedMB`, so the toast can claim a clean that freed nothing. The repair progress line says **Creating restore point & cleaning**. No restore point is created. The About dialog says these actions require explicit confirmation. There is no confirm dialog, and the destructive rows start checked.

**Fix all issues** permanently empties the Recycle Bin and can delete in-progress installer and temp files that were not included in the size the user saw, with no restore point to undo it.

### 7. Defender “off” and Defender “on” are both guessed when the query fails

**File:** `CorePulse/electron/main.cjs` (Defender / firewall section of the audit script)

The audit runs under `$ErrorActionPreference = 'SilentlyContinue'`. When `Get-MpComputerStatus` fails without throwing, `$mp` is null, `[bool]$null.RealTimeProtectionEnabled` is `$false`, and the scan adds a high-severity **Real-time protection disabled** finding. The `catch` path does the opposite: it sets `defenderEnabled` to true and `signatureAgeDays` to 0. A failed `Get-NetFirewallProfile` leaves `fwDisabled` empty, so a firewall that was never read shows as fine. SmartScreen is described in `CorePulse/src/data/diagnosticsData.ts` and is not queried.

The highest-severity security row is wrong in both directions depending on how the cmdlet fails. Users either chase a Defender problem they do not have, or see a pass for a status the app never read.

### 8. Live monitor and disk map present synthetic numbers as measurements

**Files:** `CorePulse/electron/main.cjs` (`Get-Process` CPU); `CorePulse/src/hooks/usePerformanceStore.ts` (`buildInitialTelemetry`, process mapping, `mapNativeDiskToCategories`); `CorePulse/src/components/SmartUtilityTab.tsx`

`Get-Process` `CPU` is cumulative processor seconds. The UI stores `p.Cpu % 100` and labels the column **CPU** in percent, so a process with 250 seconds of CPU time displays as 50.0%. Every real process row sets disk throughput to `0.4` MB/s. The chart is seeded with 24 random points, which stay on screen until each slot is replaced. Overlapping telemetry calls (see finding 2) also corrupt the system-wide CPU delta.

Drive C: free and used space come from `Get-PSDrive`. The split into “Installed Apps” versus “Windows OS & Reserved” does not. OS size is `max(35 GB, 28% of non-temp used)`, capped by used space. The sparkline captions always say **NVMe Drive C:** and **Wi-Fi 6E AX211 · 5 GHz link**.

End Task and the disk view are aimed using figures the machine did not report. A busy process can look idle, and a large user-data volume can be labeled as Windows.

### 9. Disabling a startup app strands the command in a private registry key

**File:** `CorePulse/electron/main.cjs` (`corepulse:get-startup-apps`, `corepulse:toggle-startup-app`)

The comment says StartupApproved. The code moves the value between `HKCU\...\Run` and `HKCU\Software\CorePulse\DisabledRun`. Windows will not start a value that lives only in that private key. Uninstalling CorePulse, or a toggle that removes the Run value and fails before the copy is written, leaves the command where no startup UI except this app looks. Impact and delay are hardcoded to Medium and 1.8 seconds for every entry, and enabled and disabled copies of the same name share one id (`hkcu::<name>`).

Turning an app off is not the Windows “disabled startup” state. If this app is removed, those programs stay out of the Run key.

### 10. Scan and repair share one in-memory allowlist, with no lock

**Files:** `CorePulse/electron/main.cjs` (`verifiedScanContext`); `CorePulse/src/hooks/usePerformanceStore.ts` (`startScan`, `cancelScan`, `runRepair`)

Shortcut paths and Run-key names live in one global object. A new scan sets both arrays to `[]` as soon as the IPC handler starts. Cancel only flips a renderer flag; the main-process scan keeps running and writes the context when it finishes. Repair is not rejected while a scan is in flight. `runRepair` also closes over `modules` from the render that started it, then applies `fixedIds` with a functional update, so a scan that completes mid-repair can have its findings overwritten by the repair result, or the reverse.

The delete list the user confirmed and the delete list the process uses can diverge. Combined with findings 1 and 5, a second scan can change which shortcuts and Run values get removed.

### 11. The packaged window contacts Google on launch while the policy says it never transmits anything

**Files:** `CorePulse/index.html`; `CorePulse/docs/privacy-policy.html`; `CorePulse/src/components/Overlays.tsx`

`index.html` loads stylesheets from `fonts.googleapis.com` and `fonts.gstatic.com`. Vite keeps those tags in the production HTML, and Electron loads that file. The privacy policy and the About dialog say the app collects and transmits nothing and needs no network.

Each launch reveals the machine’s IP address to Google. The Microsoft Store privacy-policy URL would not match the binary.

## Low

### 12. `npm run build` emits asset URLs Electron cannot load

**Files:** `CorePulse/vite.config.ts`; `CorePulse/package.json`; `CorePulse/electron/main.cjs` (`loadFile` of `dist/index.html`)

`base` is `./` only when `ELECTRON_BUILD=true`. `npm run build` does not set that variable, so the bundle references `/assets/...`. `loadFile` cannot resolve those from `dist`. `CorePulse/scripts/build-windows-exe.ps1` and `build-msstore-msix.ps1` do set the variable before `vite build`, so the documented packagers are fine. A bundle produced from the npm script opens a blank window. There is also no `electron` dependency and no script that launches the shell; only the PowerShell packagers install Electron.

### 13. A normal DNS cache is always an issue, and it is selected

**File:** `CorePulse/electron/main.cjs` (DNS section)

More than 15 `Get-DnsClientCache` entries raises **Active Local DNS Resolver Cache**, selected by default, unless a flush happened in the last two minutes. A typical PC is over that count all day. **Fix all issues** runs `ipconfig /flushdns` on every repair. That is a real network blip in exchange for a finding that does not indicate a fault.

### 14. Privileged IPC stays attached if the window navigates

**Files:** `CorePulse/electron/main.cjs` (`createWindow`); `CorePulse/electron/preload.cjs`

`contextIsolation` is on, `nodeIntegration` is off, and `sandbox` is on. The preload still exposes scan, recursive delete, registry edits, `taskkill`, and `schtasks` to any document in that window. There is no `will-navigate` or `setWindowOpenHandler` restriction. The current UI only links to `#top`, so this is not reachable from the screens as written. Any later link, `window.location` change, or injected navigation would hand those handlers to the loaded page.
