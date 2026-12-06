/** 950 -> "950", 12345 -> "12.3k", 1638400 -> "1.64M". */
export function formatMass(mass: number): string {
  const m = Math.floor(mass);
  if (m < 10_000) return m.toLocaleString('en-US');
  if (m < 1_000_000) return `${(m / 1000).toFixed(m < 100_000 ? 1 : 0)}k`;
  return `${(m / 1_000_000).toFixed(2)}M`;
}

export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
