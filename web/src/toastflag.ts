/** One-time toast handed from the Documents page (after Publish) to Operations. */
const KEY = 'mbc.publishedToast';
export function setPublishedToast(text: string) {
  try { sessionStorage.setItem(KEY, text); } catch { /* storage unavailable */ }
}
export function takePublishedToast(): string | null {
  try { const v = sessionStorage.getItem(KEY); if (v) sessionStorage.removeItem(KEY); return v; } catch { return null; }
}
