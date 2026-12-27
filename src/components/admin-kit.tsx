import type { ReactNode } from 'react';

// What the sections of /admin share: the signed-in call, and how they show money, times and rows.

export const KEY = 'hg-admin-session';

export async function call(action: string, body: Record<string, unknown> = {}) {
  let session = '';
  try { session = sessionStorage.getItem(KEY) || ''; } catch { /* private mode */ }
  const res = await fetch('/api/admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-session': session },
    body: JSON.stringify({ action, ...body }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

export const usd = (n: number | null | undefined) => (n == null ? '–' : `$${Number(n).toFixed(2)}`);
export const day = (s?: string | null) => (s ? new Date(s).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '–');

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex justify-between gap-4 py-1.5 border-b border-edge text-[14px]"><span className="text-ink-60">{label}</span><span className="text-right">{children}</span></div>;
}
