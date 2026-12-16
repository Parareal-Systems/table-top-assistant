// Talks to one NPC through Parley and checks that voiced chunks reach the room.
// It deletes the NPC afterwards, which removes its Parley character too.
// usage: node scripts/smoke-npc.ts http://127.0.0.1:8811
import WebSocket from "ws";
const base = process.argv[2] ?? "http://127.0.0.1:8800";
const j = async (path: string, body?: unknown, method?: string) => {
  const r = await fetch(base + path, { method: method ?? (body ? "POST" : "GET"), headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return r.status === 204 ? null : r.json() as Promise<any>;
};
const world = (await j("/api/worlds"))[0];
const draft = await j(`/api/worlds/${world.id}/npcs/draft`, { hints: "a gruff old harbourmaster", useLlm: false });
const npc = await j(`/api/worlds/${world.id}/npcs`, { ...draft.npc, name: "Test Harbourmaster", greeting: "Mind the ropes. What do you want?" });
const room = await j("/api/rooms", { worldId: world.id, name: "NPC smoke" });
const ws = new WebSocket(base.replace(/^http/, "ws") + "/ws");
const t0 = Date.now();
let chunks = 0, audio = 0, ended = 0;
const done = new Promise<void>((ok, fail) => {
  const timer = setTimeout(() => fail(new Error("no reply within 120 s")), 120_000);
  ws.on("message", async (raw) => {
    const m = JSON.parse(String(raw));
    if (m.t === "error") console.log("error:", m.text);
    if (m.t === "npc" && m.phase === "chunk") {
      chunks++;
      if (m.audio) {
        audio++;
        const r = await fetch(base + m.audio);
        console.log(`  chunk ${m.index} "${m.text}" audio ${m.audio} ${r.status} ${r.headers.get("content-length")} bytes, ${m.duration}s (+${((Date.now() - t0) / 1000).toFixed(1)}s)`);
      } else console.log(`  chunk ${m.index} "${m.text}" (no audio)`);
    }
    if (m.t === "npc" && m.phase === "end") {
      ended++;
      if (ended === 1) ws.send(JSON.stringify({ t: "npc.say", npcId: npc.id, text: "We heard a bell ringing under the water last night. Know anything about it?" }));
      if (ended === 2) { clearTimeout(timer); ok(); }
    }
  });
});
ws.on("open", () => {
  ws.send(JSON.stringify({ t: "hello", room: room.id, name: "Pat", dmKey: room.dmKey }));
  ws.send(JSON.stringify({ t: "npc.open", npcId: npc.id }));
});
try {
  await done;
  console.log(`chunks ${chunks}, voiced ${audio}`);
} finally {
  ws.close();
  await j(`/api/rooms/${room.id}`, undefined, "DELETE");
  await j(`/api/npcs/${npc.id}`, undefined, "DELETE");
  console.log("cleaned up (NPC and its Parley character deleted)");
}
process.exit(0);
