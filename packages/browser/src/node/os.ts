export const tmpdir = (): string => "/tmp";
/** A page knows no addresses of its own: only loopback names count as here. */
export const networkInterfaces = (): Record<string, { address: string; family: string; internal: boolean }[]> => ({});
