// How these pages reach the app behind them. Normally that's the server they
// came from. On GitHub Pages there is none: packages/browser runs the same app
// inside the page, and puts itself here before anything is drawn.

export interface Backend {
  /** The app runs in this page: nobody else can join, and the worlds are kept by the browser. */
  here: boolean;
  fetch(path: string, init?: RequestInit): Promise<Response>;
  /** A picture or a mesh the app has, as an address that an <img> takes. */
  file(path: string): string;
  /** The line to the table. */
  socket(): WebSocket;
}

let current: Backend = {
  here: false,
  fetch: (path, init) => fetch(path, init),
  file: (path) => path,
  socket: () => new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`),
};
export const backend = (): Backend => current;
export function setBackend(b: Backend): void { current = b; }
