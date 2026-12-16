// node:path for the paths of a machine that isn't there. "/" is the root, and
// where everything starts.

export const sep = "/";
export function normalize(p: string): string {
  const out: string[] = [], whole = p.startsWith("/");
  for (const s of p.split("/")) {
    if (!s || s === ".") continue;
    if (s === ".." && out.length && out.at(-1) !== "..") out.pop(); else if (s !== ".." || !whole) out.push(s);
  }
  return (whole ? "/" : "") + out.join("/") || ".";
}
export const join = (...parts: string[]): string => normalize(parts.filter(Boolean).join("/"));
export const resolve = (...parts: string[]): string => parts.reduce((a, p) => (p.startsWith("/") ? normalize(p) : normalize(`${a}/${p}`)), "/");
const bare = (p: string): string => p.replace(/(?<=.)\/+$/, ""); // "/a/b/" is called b too
export const dirname = (path: string): string => { const p = bare(path), i = p.lastIndexOf("/"); return i < 0 ? "." : bare(p.slice(0, i)) || "/"; };
export const basename = (path: string, end = ""): string => { const p = bare(path), b = p.slice(p.lastIndexOf("/") + 1); return end && b !== end && b.endsWith(end) ? b.slice(0, -end.length) : b; };
export const extname = (p: string): string => { const b = basename(p), i = b.lastIndexOf("."); return i > 0 && b !== ".." ? b.slice(i) : ""; };
export const relative = (from: string, to: string): string => {
  const a = resolve(from).split("/").filter(Boolean), b = resolve(to).split("/").filter(Boolean);
  let n = 0;
  while (n < a.length && a[n] === b[n]) n++;
  return [...a.slice(n).map(() => ".."), ...b.slice(n)].join("/");
};
