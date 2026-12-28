// Types for checks.mjs.
import type { OwnerKey, Reliability } from './assess.mjs';

export interface CheckDef { label: string; points: number; owner: OwnerKey; reliability: Reliability; why: string; notBuilt?: boolean; shownOnly?: boolean; basic?: boolean; deducts?: number }
export const BASIC_CREDIT: number;
/** How many of a check's points count toward the grade: by half for a basic that passed. */
export function countsFor(check: { max: number; earned: number | null; basic?: boolean }): number;
export const OWNERS: Record<OwnerKey, string>;
export const CHECKS: Record<string, CheckDef>;
export const FIXES: Record<string, { check: string; owner: OwnerKey; size: 'S' | 'M' | 'L' }>;
export function checkInfo(fn: string, id: string): CheckDef | null;
export function checksIn(fn: string): (CheckDef & { id: string })[];
