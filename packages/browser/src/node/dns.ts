/** A page can't look names up. An address that is already one is itself; any
 *  other name fails, which counts as "the same machine", so nothing is shared by mistake. */
export async function lookup(host: string, _o?: { all: true }): Promise<{ address: string; family: number }[]> {
  if (/^[\d.]+$/.test(host)) return [{ address: host, family: 4 }];
  if (host.includes(":")) return [{ address: host, family: 6 }];
  throw new Error(`can't look up ${host} in a page`);
}
