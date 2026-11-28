export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function compact(n, digits = 1) {
  if (n == null || !Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(digits) + 'B';
  if (a >= 1e6) return (n / 1e6).toFixed(digits) + 'M';
  if (a >= 1e4) return (n / 1e3).toFixed(digits === 1 ? 0 : digits) + 'k';
  return Math.round(n).toLocaleString('en-US');
}

export const km2 = (n) => (n == null ? '—' : n >= 1e6 ? (n / 1e6).toFixed(2) + 'M km²' : Math.round(n).toLocaleString('en-US') + ' km²');
export const km = (n) => Math.round(n).toLocaleString('en-US') + ' km';
export const money = (n) => (n == null ? '—' : '$' + Math.round(n).toLocaleString('en-US'));
export const deg = (t) => (t == null || !Number.isFinite(t) ? '—' : Math.round(t) + '°');

export const flagUrl = (cca2, w = 160) => (cca2 ? `https://flagcdn.com/w${w}/${cca2.toLowerCase()}.png` : '');

export function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export function timeAgo(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
