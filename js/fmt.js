// Number formatting: Indian grouping, a real minus sign, a sign on every change.
const MINUS = '−';
const ok = x => x != null && Number.isFinite(x);

export const num = (x, d = 2) => ok(x)
  ? (x < 0 ? MINUS : '') + Math.abs(x).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—';
export const px = x => num(x, 2);
export const inr = (x, d = 0) => ok(x) ? (x < 0 ? MINUS : '') + '₹' + num(Math.abs(x), d) : '—';
export const lakh = x => ok(x) ? (x < 0 ? MINUS : '') + '₹' + (Math.abs(x) / 1e5).toFixed(2) + 'L' : '—';
export const signed = (x, d = 2) => ok(x) ? (x > 0 ? '+' : '') + num(x, d) : '—';
export const pct = (x, d = 2) => ok(x) ? signed(x, d) + '%' : '—';
export const cls = x => !ok(x) || x === 0 ? '' : x > 0 ? 'up' : 'down';

export function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
