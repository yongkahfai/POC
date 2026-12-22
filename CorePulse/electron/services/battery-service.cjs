'use strict';

const { runPowerShell } = require('./run-command.cjs');

/**
 * Build the battery health service using live Windows WMI/CIM queries.
 */
function createBatteryService() {
  return {
    async getBatteryHealth() {
      if (process.platform !== 'win32') return null;

      const psScript = `
        try {
          $bats = @(Get-CimInstance -ClassName Win32_Battery -ErrorAction SilentlyContinue)
          if ($bats.Count -eq 0) {
            @{ hasBattery = $false } | ConvertTo-Json -Compress
            exit 0
          }
          $b = $bats[0]
          $design = $null
          $full = $null
          $cycles = $null
          $charging = $false
          $powerOnline = $false
          $dischargeRate = $null

          try {
            $static = Get-CimInstance -Namespace root\\wmi -ClassName BatteryStaticData -ErrorAction Stop | Select-Object -First 1
            if ($static -and $static.DesignedCapacity) { $design = [int]$static.DesignedCapacity }
          } catch {}

          try {
            $fullCap = Get-CimInstance -Namespace root\\wmi -ClassName BatteryFullChargedCapacity -ErrorAction Stop | Select-Object -First 1
            if ($fullCap -and $fullCap.FullChargedCapacity) { $full = [int]$fullCap.FullChargedCapacity }
          } catch {}

          try {
            $cyc = Get-CimInstance -Namespace root\\wmi -ClassName BatteryCycleCount -ErrorAction Stop | Select-Object -First 1
            if ($cyc -and $null -ne $cyc.CycleCount) { $cycles = [int]$cyc.CycleCount }
          } catch {}

          try {
            $stat = Get-CimInstance -Namespace root\\wmi -ClassName BatteryStatus -ErrorAction Stop | Select-Object -First 1
            if ($stat) {
              $charging = [bool]$stat.Charging
              $powerOnline = [bool]$stat.PowerOnline
              if ($stat.DischargeRate -and [int]$stat.DischargeRate -gt 0) {
                $dischargeRate = [int]$stat.DischargeRate
              }
            }
          } catch {}

          if (-not $design -and $b.DesignCapacity) { $design = [int]$b.DesignCapacity }
          if (-not $powerOnline -and ($b.BatteryStatus -eq 2 -or $b.BatteryStatus -eq 6 -or $b.BatteryStatus -eq 7 -or $b.BatteryStatus -eq 8)) {
            $powerOnline = $true
          }
          if (-not $charging -and ($b.BatteryStatus -eq 6 -or $b.BatteryStatus -eq 7 -or $b.BatteryStatus -eq 8)) {
            $charging = $true
          }

          @{
            hasBattery = $true
            name = [string]($b.Name)
            chargePercent = if ($null -ne $b.EstimatedChargeRemaining) { [int]$b.EstimatedChargeRemaining } else { $null }
            estimatedRunTimeMin = if ($null -ne $b.EstimatedRunTime) { [int]$b.EstimatedRunTime } else { $null }
            designCapacityMWh = $design
            fullChargeCapacityMWh = $full
            cycleCount = $cycles
            charging = $charging
            powerOnline = $powerOnline
            dischargeRateMW = $dischargeRate
          } | ConvertTo-Json -Compress
        } catch {
          ''
        }
      `;

      const res = await runPowerShell(psScript, 12000);
      if (!res.ok || !res.stdout) return null;

      try {
        return JSON.parse(res.stdout);
      } catch {
        return null;
      }
    },
  };
}

module.exports = {
  createBatteryService,
};
