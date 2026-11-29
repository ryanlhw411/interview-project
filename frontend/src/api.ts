export interface Health {
  status: 'ok' | 'degraded';
  db: 'up' | 'down';
}

export async function getHealth(): Promise<Health> {
  const res = await fetch('/api/health');
  if (!res.ok && res.status !== 503) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
