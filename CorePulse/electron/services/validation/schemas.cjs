'use strict';

const { z } = require('zod');

/**
 * IPC payload validation schemas for the CorePulse Electron boundary.
 *
 * Every ipcMain handler in electron/main.cjs validates its incoming
 * payload against these schemas before delegating to services that
 * touch PowerShell, fs, or registry. Invalid payloads are rejected
 * with { ok: false, error: 'invalid-payload', details: [...] }.
 */

// { findingIds: string[], scanId?: number | null }
const applyRepairSchema = z.object({
  findingIds: z.array(z.string()),
  scanId: z.number().nullable().optional(),
});

// { enabled: boolean, frequency: 'daily'|'weekly'|'monthly', dayOfWeek?: string, dayOfMonth?: number, time24?: string, pluggedInOnly?: boolean }
const setScheduleSchema = z.object({
  enabled: z.boolean(),
  frequency: z.enum(['daily', 'weekly', 'monthly']),
  dayOfWeek: z.string().optional(),
  dayOfMonth: z.number().int().min(1).max(31).optional(),
  time24: z.string().optional(),
  pluggedInOnly: z.boolean().optional(),
});

// { pid: number, name: string, force?: boolean }
const endProcessSchema = z.object({
  pid: z.number().int().positive(),
  name: z.string().min(1),
  force: z.boolean().optional(),
});

// { name: string, enable: boolean }
const toggleStartupAppSchema = z.object({
  name: z.string().min(1),
  enable: z.boolean(),
});

// { profileId: string, levers?: object }
const applyOptimizationProfileSchema = z.object({
  profileId: z.string().min(1),
  levers: z.record(z.string(), z.unknown()).optional(),
});

// { targetId: string }
const cleanDiskTargetSchema = z.object({
  targetId: z.string().min(1),
});

// { filePath: string }
const trashFileSchema = z.object({
  filePath: z.string().min(1),
});

module.exports = {
  applyRepairSchema,
  setScheduleSchema,
  endProcessSchema,
  toggleStartupAppSchema,
  applyOptimizationProfileSchema,
  cleanDiskTargetSchema,
  trashFileSchema,
};
