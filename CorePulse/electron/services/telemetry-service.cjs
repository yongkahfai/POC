'use strict';

const os = require('node:os');
const { runPowerShell, sleep } = require('./run-command.cjs');
const {
  computeSystemCpuPercent,
  computeProcessCpuPercent,
  isProtectedProcess,
} = require('../coreRules.cjs');

/**
 * Build the telemetry service. Returns an object with a getTelemetry method.
 */
function createTelemetryService() {
  let lastProcessCpuSample = {
    timestampMs: 0,
    byPid: new Map(),
  };
  let telemetrySampleSeq = 0;

  return {
    async getTelemetry() {
      const sampleSeq = ++telemetrySampleSeq;
      const cpuSnapA = os.cpus();
      const cpuModel = (cpuSnapA[0]?.model || 'Windows Processor').replace(/\s+/g, ' ').trim();
      const cpuCores = cpuSnapA.length || 4;
      const totalMem = os.totalmem();
      const freeMem = os.freemem();
      const memPercent = Math.round(((totalMem - freeMem) / totalMem) * 100);

      let diskMBs = 0;
      let networkMbps = 0;
      let topProcesses = [];
      const sampleNowMs = Date.now();

      if (process.platform === 'win32') {
        const perfScript = `
          $diskBytes = 0
          try {
            $d = Get-CimInstance Win32_PerfFormattedData_PerfDisk_PhysicalDisk -Filter "Name='_Total'" -ErrorAction Stop
            if ($d) { $diskBytes = [double]$d.DiskBytesPersec }
          } catch {}

          $netBytes = 0
          try {
            $nics = Get-CimInstance Win32_PerfFormattedData_Tcpip_NetworkInterface -ErrorAction Stop
            foreach ($n in $nics) { $netBytes += [double]$n.BytesTotalPersec }
          } catch {}

          $procs = @()
          try {
            $allProcs = @(Get-Process -ErrorAction SilentlyContinue)
            $byMem = @($allProcs | Sort-Object WorkingSet64 -Descending | Select-Object -First 15)
            $byCpu = @($allProcs | Where-Object { $null -ne $_.CPU } | Sort-Object CPU -Descending | Select-Object -First 15)
            $seen = @{}
            $merged = @()
            foreach ($p in ($byMem + $byCpu)) {
              if (-not $seen.ContainsKey($p.Id)) {
                $seen[$p.Id] = $true
                $merged += $p
              }
            }
            $procs = @($merged | Select-Object -First 24 Name,Id,@{Name="MemMB";Expression={[math]::Round($_.WorkingSet64/1MB)}},@{Name="CpuSec";Expression={if ($null -ne $_.CPU) { [math]::Round([double]$_.CPU, 3) } else { $null }}})
          } catch {}

          @{
            diskMBs = [math]::Round($diskBytes / 1MB, 1)
            networkMbps = [math]::Round(($netBytes * 8) / 1MB, 1)
            topProcesses = $procs
          } | ConvertTo-Json -Depth 3 -Compress
        `;

        const res = await runPowerShell(perfScript, 8000);
        if (res.ok && res.stdout) {
          try {
            const parsed = JSON.parse(res.stdout);
            diskMBs = Number(parsed.diskMBs) || 0;
            networkMbps = Number(parsed.networkMbps) || 0;
            const rawList = Array.isArray(parsed.topProcesses)
              ? parsed.topProcesses
              : parsed.topProcesses
                ? [parsed.topProcesses]
                : [];

            const elapsedSec =
              lastProcessCpuSample.timestampMs > 0
                ? (sampleNowMs - lastProcessCpuSample.timestampMs) / 1000
                : 0;

            const nextByPid = new Map();
            const mapped = rawList.map((p) => {
              const pid = Number(p.Id);
              const name = String(p.Name || 'Unknown');
              const cpuSec = typeof p.CpuSec === 'number' ? p.CpuSec : null;
              const prev = lastProcessCpuSample.byPid.get(pid);
              const cpuPercent =
                prev && prev.name === name && cpuSec !== null
                  ? computeProcessCpuPercent(prev.cpuSec, cpuSec, elapsedSec, cpuCores)
                  : null;

              if (cpuSec !== null) {
                nextByPid.set(pid, { cpuSec, name });
              }

              return {
                Id: pid,
                Name: name,
                MemMB: Number(p.MemMB) || 0,
                CpuPercent: cpuPercent,
                protected: isProtectedProcess(name, pid),
              };
            });

            mapped.sort((a, b) => b.MemMB - a.MemMB || (b.CpuPercent ?? -1) - (a.CpuPercent ?? -1));
            topProcesses = mapped.slice(0, 20);

            lastProcessCpuSample = {
              timestampMs: sampleNowMs,
              byPid: nextByPid,
            };
          } catch {
            topProcesses = [];
          }
        }
      } else {
        await sleep(120);
      }

      const cpuSnapB = os.cpus();
      const cpuPercent = computeSystemCpuPercent(cpuSnapA, cpuSnapB);

      return {
        sampleSeq,
        hostname: os.hostname(),
        cpuModel,
        cpuCores,
        cpu: cpuPercent,
        memory: memPercent,
        totalMemGB: Number((totalMem / 1024 ** 3).toFixed(1)),
        diskMBs,
        networkMbps,
        topProcesses,
      };
    },
  };
}

module.exports = {
  createTelemetryService,
};
