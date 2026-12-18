// Takes a world from the workshop to a Table Top Assistant running elsewhere.
//
// That server refuses requests from other websites, and it should. So nothing is
// sent to it from here: its own page is opened in a new tab, says it's there, and
// gets the bundle from this one, tab to tab. Whoever sits there decides, and then
// that page adds it to its own server. It also works from https to a plain
// address at home, which a request from this page wouldn't.

const HELLO = "tta:hello", BUNDLE = "tta:bundle", THANKS = "tta:thanks", MAX = 300 << 20;
/** Where this browser keeps the address of somebody's own Table Top Assistant, as it was last time. */
export const PLAY_AT = "tta.playAt";
export interface Parcel { title: string; bytes: ArrayBuffer }

/** An address as people type it. */
export function addressOf(typed: string): URL | null {
  const t = typed.trim();
  if (!t) return null;
  try {
    const u = new URL(/^[a-z]+:\/\//i.test(t) ? t : `http://${t}`);
    if (!/^https?:$/.test(u.protocol)) return null;
    u.hash = u.search = "";
    u.pathname = u.pathname.replace(/\/*$/, "/");
    return u;
  } catch { return null; }
}

/** Opens the other one and gives it the parcel once it asks. It has to be called
 *  right from a click, or the browser blocks the tab. Returns how to stop. */
export function handOver(to: URL, parcel: Parcel, on: { asked: () => void; taken: () => void }): () => void {
  const tab = { w: null as Window | null };
  const hear = (e: MessageEvent) => {
    if (!tab.w || e.source !== tab.w || e.origin !== to.origin) return;
    const t = (e.data as { t?: unknown } | null)?.t;
    if (t === HELLO) { tab.w.postMessage({ t: BUNDLE, ...parcel }, to.origin); on.asked(); }
    if (t === THANKS) on.taken();
  };
  window.addEventListener("message", hear);
  tab.w = window.open(`${to.href}#/arrive`, "_blank");
  const stop = () => window.removeEventListener("message", hear);
  if (!tab.w) { stop(); throw new Error("Your browser blocked the new tab. Allow pop-ups for this page, then try again"); }
  return stop;
}

/** The other end: asks whoever opened this tab what it brought. The first parcel counts. */
export function receive(on: (p: Parcel & { from: string }) => void): () => void {
  const opener = window.opener as Window | null;
  if (!opener) return () => {};
  const hear = (e: MessageEvent) => {
    const d = e.data as { t?: unknown; title?: unknown; bytes?: unknown } | null;
    if (e.source !== opener || d?.t !== BUNDLE || !(d.bytes instanceof ArrayBuffer) || d.bytes.byteLength > MAX) return;
    window.removeEventListener("message", hear);
    on({ title: String(d.title ?? "").slice(0, 120), bytes: d.bytes, from: e.origin });
  };
  window.addEventListener("message", hear);
  opener.postMessage({ t: HELLO }, "*"); // it only says that somebody's here
  return () => window.removeEventListener("message", hear);
}
export const thank = (from: string) => (window.opener as Window | null)?.postMessage({ t: THANKS }, from);
