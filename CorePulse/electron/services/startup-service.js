'use strict';

const { runPowerShell } = require('./run-command.cjs');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  buildStartupApprovedBytes,
  isStartupApprovedEnabled,
} = require('../coreRules.cjs');

/**
 * Build the startup service. Returns an object with getStartupApps, toggleStartupApp,
 * and restoreRunKey methods.
 */
function createStartupService() {
  return {
    /**
     * Get all user-level startup entries from HKCU\Run with StartupApproved state.
     * @returns {Promise<Array<{id, name, command, publisher, category, approvedBytes, enabled}>>}
     */
    async getStartupApps() {
      const disabledHex = buildStartupApprovedBytes(false).toString('hex');

      const psScript = `
        $runPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
        $approvedPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'
        $legacyPath = 'HKCU:\\Software\\CorePulse\\DisabledRun'

        function HexToBytes([string]$hex) {
          $bytes = New-Object byte[] ($hex.Length / 2)
          for ($i = 0; $i -lt $bytes.Length; $i++) {
            $bytes[$i] = [Convert]::ToByte($hex.Substring($i * 2, 2), 16)
          }
          return $bytes
        }

        try {
          if (Test-Path $legacyPath) {
            New-Item -Path $runPath -Force | Out-Null
            New-Item -Path $approvedPath -Force | Out-Null
            $legacyProps = Get-ItemProperty -Path $legacyPath -ErrorAction Stop
            $disabledBytes = HexToBytes $env:CP_DISABLED_HEX
            foreach ($lp in ($legacyProps.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' })) {
              try {
                $existing = $null
                try { $existing = Get-ItemPropertyValue -Path $runPath -Name $lp.Name -ErrorAction Stop } catch {}
                if (-not $existing) {
                  Set-ItemProperty -Path $runPath -Name $lp.Name -Value ([string]$lp.Value) -ErrorAction Stop
                }
                $confirmed = Get-ItemPropertyValue -Path $runPath -Name $lp.Name -ErrorAction Stop
                if ($confirmed) {
                  New-ItemProperty -Path $approvedPath -Name $lp.Name -PropertyType Binary -Value $disabledBytes -Force -ErrorAction Stop | Out-Null
                  Remove-ItemProperty -Path $legacyPath -Name $lp.Name -ErrorAction SilentlyContinue
                }
              } catch {}
            }
          }
        } catch {}

        $approvedMap = @{}
        try {
          if (Test-Path $approvedPath) {
            $apProps = Get-ItemProperty -Path $approvedPath -ErrorAction Stop
            foreach ($ap in ($apProps.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' })) {
              if ($ap.Value -is [byte[]]) {
                $approvedMap[$ap.Name.ToLower()] = @($ap.Value | ForEach-Object { [int]$_ })
              }
            }
          }
        } catch {}

        $list = @()
        $seen = @{}
        try {
          if (Test-Path $runPath) {
            $props = Get-ItemProperty -Path $runPath -ErrorAction Stop
            foreach ($p in ($props.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' })) {
              $keyLower = $p.Name.ToLower()
              if ($seen.ContainsKey($keyLower)) { continue }
              $seen[$keyLower] = $true
              $bytes = $approvedMap[$keyLower]
              $list += @{
                id = "hkcu::$($p.Name)"
                name = [string]$p.Name
                command = [string]$p.Value
                publisher = 'Windows User Startup'
                category = 'Registry (HKCU\\Run)'
                approvedBytes = $bytes
              }
            }
          }
        } catch {}

        $list | ConvertTo-Json -Depth 4 -Compress
      `;

      const res = await runPowerShell(psScript, 15000, { CP_DISABLED_HEX: disabledHex });
      if (!res.ok || !res.stdout) return [];

      try {
        const parsed = JSON.parse(res.stdout);
        const items = Array.isArray(parsed) ? parsed : [parsed];
        const dedup = new Map();
        for (const item of items) {
          if (!item || typeof item.name !== 'string') continue;
          const key = item.name.toLowerCase();
          if (dedup.has(key)) continue;
          dedup.set(key, {
            id: item.id,
            name: item.name,
            command: item.command,
            publisher: item.publisher || 'Windows User Startup',
            category: item.category || 'Registry (HKCU\\Run)',
            impact: null,
            delaySeconds: null,
            enabled: isStartupApprovedEnabled(item.approvedBytes),
          });
        }
        return [...dedup.values()];
      } catch {
        return [];
      }
    },

    /**
     * Toggle a startup entry's enabled state via StartupApproved\Run.
     * @param {string} name - Registry value name
     * @param {boolean} enable - Whether to enable
     * @returns {Promise<{ok: boolean, enabled?: boolean, error?: string}>}
     */
    async toggleStartupApp(name, enable) {
      if (!name || typeof name !== 'string' || !name.trim()) {
        return { ok: false, error: 'Invalid startup entry name.' };
      }

      const bytesHex = buildStartupApprovedBytes(enable).toString('hex');

      const psScript = `
        $runPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
        $approvedPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'
        $name = $env:CP_KEY_NAME
        $hex = $env:CP_BYTES_HEX
        try {
          $null = Get-ItemPropertyValue -Path $runPath -Name $name -ErrorAction Stop
          New-Item -Path $approvedPath -Force | Out-Null
          $bytes = New-Object byte[] ($hex.Length / 2)
          for ($i = 0; $i -lt $bytes.Length; $i++) {
            $bytes[$i] = [Convert]::ToByte($hex.Substring($i * 2, 2), 16)
          }
          New-ItemProperty -Path $approvedPath -Name $name -PropertyType Binary -Value $bytes -Force -ErrorAction Stop | Out-Null
          'OK'
        } catch {
          "ERR:$($_.Exception.Message)"
        }
      `;

      const res = await runPowerShell(psScript, 12000, {
        CP_KEY_NAME: name,
        CP_BYTES_HEX: bytesHex,
      });

      if (res.ok && res.stdout.includes('OK')) {
        return { ok: true, enabled: enable };
      }
      return {
        ok: false,
        error: res.stdout?.startsWith('ERR:') ? res.stdout.slice(4) : res.error || 'Could not update StartupApproved registry key.',
      };
    },

    /**
     * Restore a previously removed orphaned Run key.
     * @param {string} name - Registry value name
     * @param {string} command - Command value
     * @returns {Promise<{ok: boolean}>}
     */
    async restoreRunKey(name, command) {
      if (!name || typeof name !== 'string' || !command || typeof command !== 'string') {
        return { ok: false };
      }

      const psScript = `
        $dst = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
        try {
          New-Item -Path $dst -Force | Out-Null
          Set-ItemProperty -Path $dst -Name $env:CP_KEY_NAME -Value $env:CP_KEY_VALUE -ErrorAction Stop
          $verified = Get-ItemPropertyValue -Path $dst -Name $env:CP_KEY_NAME -ErrorAction Stop
          if ($verified -eq $env:CP_KEY_VALUE) { 'OK' } else { 'MISMATCH' }
        } catch {
          "ERR:$($_.Exception.Message)"
        }
      `;

      const res = await runPowerShell(psScript, 12000, {
        CP_KEY_NAME: name,
        CP_KEY_VALUE: command,
      });
      return { ok: res.ok && res.stdout.includes('OK') };
    },
  };
}

module.exports = {
  createStartupService,
};
