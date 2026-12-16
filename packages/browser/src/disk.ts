// Where everything is kept: the browser's IndexedDB. The server's code reads and
// writes files on the spot, and a browser can't, so all of it is in memory while
// the page is open, and every change is written behind it, in the order it came.

type Key = string | [string, string];
interface Op { store: "files" | "docs"; key: Key; value?: unknown }

const NAME = "table-top-assistant";
let db: IDBDatabase | null = null, waiting = new Map<string, Op>(), timer: ReturnType<typeof setTimeout> | null = null, writing: Promise<void> | null = null;

/** Told when something couldn't be kept. */
export const trouble: { tell: (why: string) => void } = { tell: (why) => console.error(why) };

const done = <T>(r: IDBRequest<T>): Promise<T> => new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });

export async function openDisk(): Promise<void> {
  const r = indexedDB.open(NAME, 1);
  r.onupgradeneeded = () => { r.result.createObjectStore("files"); r.result.createObjectStore("docs"); };
  db = await done(r);
  db.onversionchange = () => { db?.close(); db = null; };
}

export async function readAll<T>(store: "files" | "docs"): Promise<[Key, T][]> {
  if (!db) return [];
  const s = db.transaction(store).objectStore(store), [keys, values] = await Promise.all([done(s.getAllKeys()), done(s.getAll())]);
  return keys.map((k, i) => [k as Key, values[i] as T]);
}

/** Keeps a value, or forgets it when there is none. Only the latest counts. */
export function keep(store: Op["store"], key: Key, value?: unknown): void {
  if (!db) return;
  const id = `${store}\n${String(key)}`;
  waiting.delete(id);
  waiting.set(id, { store, key, value });
  timer ??= setTimeout(() => void flush(), 60);
}

/** Writes what's waiting. Called by itself soon after a change, and when the page goes away. */
export function flush(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  const ops = [...waiting.values()], d = db;
  if (!ops.length || !d) return writing ?? Promise.resolve();
  waiting = new Map();
  const mine = new Promise<void>((ok) => {
    const t = d.transaction(["files", "docs"], "readwrite");
    for (const o of ops) { const s = t.objectStore(o.store); if (o.value === undefined) s.delete(o.key); else s.put(o.value, o.key); }
    t.oncomplete = () => ok();
    t.onabort = () => {
      const full = t.error?.name === "QuotaExceededError";
      trouble.tell(full ? "This browser has no room left for the last change. Download your bundles, then remove some worlds" : `The last change couldn't be kept (${t.error?.message ?? "the browser refused"}). Download your bundles before you close this page`);
      // it's still in memory: try again with the next change
      for (const o of ops) { const id = `${o.store}\n${String(o.key)}`; if (!waiting.has(id)) waiting.set(id, o); }
      ok();
    };
  });
  writing = mine;
  void mine.then(() => { if (writing === mine) writing = null; });
  return mine;
}
