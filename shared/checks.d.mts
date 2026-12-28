// Types for checks.mjs.
import type { OwnerKey, Reliability } from './assess.mjs';

export interface CheckDef { label: string; points: number; owner: OwnerKey; reliability: Reliability; why: string; notBuilt?: boolean; shownOnly?: boolean }
export const OWNERS: Record<OwnerKey, string>;
export const CHECKS: Record<string, CheckDef>;
export const FIXES: Record<string, { check: string; owner: OwnerKey; size: 'S' | 'M' | 'L' }>;
export function checkInfo(fn: string, id: string): CheckDef | null;
export function checksIn(fn: string): (CheckDef & { id: string })[];
