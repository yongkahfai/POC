'use strict';

const { execFile } = require('node:child_process');
const IS_WIN = process.platform === 'win32';

/**
 * Run a command with execFile, returning a normalized result object.
 * @param {string} file - Executable path or name
 * @param {string[]} args - Command-line arguments
 * @param {number} [timeoutMs=20000] - Timeout in milliseconds
 * @param {Object} [extraEnv=null] - Extra environment variables
 * @returns {Promise<{ok: boolean, stdout: string, stderr: string, error: string|null}>}
 */
function runCommand(file, args, timeoutMs = 20000, extraEnv = null) {
  return new Promise((resolve) => {
    const env = extraEnv ? { ...process.env, ...extraEnv } : process.env;
    execFile(
      file,
      args,
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, env },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          stdout: (stdout || '').trim(),
          stderr: (stderr || '').trim(),
          error: error ? error.message : null,
        });
      }
    );
  });
}

/**
 * Run a PowerShell script.
 * @param {string} script - PowerShell command string
 * @param {number} [timeoutMs=25000] - Timeout in milliseconds
 * @param {Object} [extraEnv=null] - Extra environment variables
 * @returns {Promise<{ok: boolean, stdout: string, stderr: string, error: string|null}>}
 */
function runPowerShell(script, timeoutMs = 25000, extraEnv = null) {
  if (!IS_WIN) {
    return Promise.resolve({
      ok: false,
      stdout: '',
      stderr: 'Windows PowerShell is only available on Windows.',
      error: 'Unsupported OS',
    });
  }
  return runCommand(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    timeoutMs,
    extraEnv
  );
}

/**
 * Sleep for a given number of milliseconds.
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = {
  runCommand,
  runPowerShell,
  sleep,
  IS_WIN,
};
