'use strict';

import { z } from 'zod';

/**
 * IPC payload validation schemas for the CorePulse Electron boundary.
 *
 * Every ipcMain handler in electron/main.cjs validates its incoming
 * payload against these schemas *before* delegating to services that
 * touch PowerShell, fs, or registry. Invalid payloads are rejected
 * with { ok: false, error: 'invalid-payload', details: [...] } and the
 * service is never called.
 */

// { findingIds: string[], scanId?: number }
export const applyRepairSchema = z.object({
  findingIds: z.array(z.string()),
  scanId: z.number().optional(),
});

// { enabled: boolean, frequency: 'daily'|'weekly'|'monthly', dayOfWeek?: string, dayOfMonth?: number, time24?: string, pluggedInOnly?: boolean }
export const setScheduleSchema = z.object({
  enabled: z.boolean(),
  frequency: z.enum(['daily', 'weekly', 'monthly']),
  dayOfWeek: z.string().optional(),
  dayOfMonth: z.number().int().min(1).max(31).optional(),
  time24: z.string().optional(),
  pluggedInOnly: z.boolean().optional(),
});

// { pid: number, name: string }
export const endProcessSchema = z.object({
  pid: z.number().int().positive(),
  name: z.string().min(1),
});

// { name: string, enable: boolean }
export const toggleStartupAppSchema = z.object({
  name: z.string().min(1),
  enable: z.boolean(),
});

// { profileId: string, levers?: object }
export const applyOptimizationProfileSchema = z.object({
  profileId: z.string().min(1),
  levers: z.record(z.string(), z.unknown()).optional(),
});

// { targetId: string }
export const cleanDiskTargetSchema = z.object({
  targetId: z.string().min(1),
});

// { filePath: string }
export const trashFileSchema = z.object({
  filePath: z.string().min(1),
});
