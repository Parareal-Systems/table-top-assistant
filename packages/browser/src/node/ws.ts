// ws, in a page: a table tried out here is a pair of sockets that hand each other
// what they're sent, and a line to Parley is the browser's own socket.

type Listener = (...a: never[]) => void;

/** The server's end, the way ws has it. */
export class WebSocket {
  static readonly OPEN = 1;
  readyState = 0;
  /** Where what's sent goes, and whom to tell that it's over. */
  other: { take: (data: string) => void; end: (code: number, reason: string) => void } | null = null;
  private on_ = new Map<string, Listener[]>();

  /** With an address: a line to a server. A page can't send headers with it, so a token goes in the address. */
  constructor(url?: string, _o?: unknown) {
    if (!url) return;
    const real = new globalThis.WebSocket(url);
    real.onopen = () => { if (this.readyState === 0) { this.readyState = 1; this.emit("open"); } };
    real.onmessage = (e) => { if (this.readyState === 1) this.emit("message", e.data); };
    real.onerror = () => { if (this.readyState !== 3) this.emit("error", new Error("the browser got no line to it")); };
    real.onclose = (e) => { if (this.readyState !== 3) { this.readyState = 3; this.emit("close", e.code, e.reason); } };
    this.other = { take: (data) => real.send(data), end: () => real.close() };
  }
  on(what: string, f: Listener): this { this.on_.set(what, [...(this.on_.get(what) ?? []), f]); return this; }
  emit(what: string, ...a: unknown[]): void { for (const f of this.on_.get(what) ?? []) (f as (...a: unknown[]) => void)(...a); }
  send(data: string): void { if (this.readyState === 1) this.other?.take(data); }
  ping(): void { queueMicrotask(() => this.emit("pong")); }
  close(code = 1000, reason = ""): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.other?.end(code, reason);
    queueMicrotask(() => this.emit("close", code));
  }
  terminate(): void { this.close(1006); }
}
export default WebSocket;

export class WebSocketServer {
  private then: ((ws: WebSocket) => void)[] = [];
  constructor(_o?: unknown) {}
  on(_what: "connection", f: (ws: WebSocket) => void): this { this.then.push(f); return this; }
  emit(_what: "connection", ws: WebSocket): void { for (const f of this.then) f(ws); }
  handleUpgrade(_req: unknown, socket: unknown, _head: unknown, done: (ws: WebSocket) => void): void { done(socket as WebSocket); }
}

/** A line between the page and the app in it. Both ends hear things a moment
 *  later, as they would over a network, and in the order they were said. */
export function line(connect: (server: WebSocket) => void): globalThis.WebSocket {
  const server = new WebSocket(), soon = (f: () => void) => { setTimeout(f, 0); };
  const page = {
    readyState: 0, onopen: null as null | (() => void), onmessage: null as null | ((e: { data: string }) => void), onclose: null as null | ((e: { code: number; reason: string }) => void),
    send: (data: string) => soon(() => { if (server.readyState === 1) server.emit("message", data); }),
    close: () => { if (page.readyState !== 3) server.close(); },
  };
  server.other = {
    take: (data) => soon(() => { if (page.readyState === 1) page.onmessage?.({ data }); }),
    end: (code, reason) => soon(() => { if (page.readyState === 3) return; page.readyState = 3; page.onclose?.({ code, reason }); }),
  };
  soon(() => { server.readyState = page.readyState = 1; connect(server); page.onopen?.(); });
  return page as unknown as globalThis.WebSocket;
}
