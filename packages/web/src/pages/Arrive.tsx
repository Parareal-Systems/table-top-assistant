// Where a world arrives that a workshop elsewhere sent here (lib/handover.ts).
// Any page could open this one, so nothing is added before somebody says so.

import { useEffect, useState } from "react";
import { HostKeyPrompt, TopBar, WorkshopMode } from "../components/Chrome.tsx";
import { Busy } from "../components/ui.tsx";
import { receive, thank, type Parcel } from "../lib/handover.ts";
import { session } from "../lib/session.ts";
import { go, toast, useSignal } from "../lib/store.ts";
import { addCampaign, playCampaign, type Campaign } from "./Home.tsx";

export function Arrive() {
  const s = useSignal(session), [got, setGot] = useState<(Parcel & { from: string }) | null>(null), [late, setLate] = useState(false);
  const [added, setAdded] = useState<Campaign | null>(null);
  useEffect(() => receive(setGot), []);
  useEffect(() => { const t = setTimeout(() => setLate(true), 4000); return () => clearTimeout(t); }, []);
  const add = async (): Promise<Campaign | null> => {
    if (added) return added;
    const c = await addCampaign(new Blob([got!.bytes]));
    if (c) { setAdded(c); thank(got!.from); }
    return c;
  };
  const start = (how: "alone" | "friends" | "dm") => async () => { const c = await add(); if (c) await playCampaign(c.key, how); };
  return (
    <div className="app">
      <TopBar right={<WorkshopMode />} />
      <main className="page">
        <div className="container" style={{ maxWidth: 640 }}>
          {!got ? (
            <div className="card col">
              <h2 style={{ margin: 0 }}>{late ? "Nothing arrived" : "Waiting for the world…"}</h2>
              {late && <p className="muted" style={{ margin: 0 }}>This page takes in a world sent from a workshop. Go back to the workshop and press Play there again.</p>}
              {late && <div><button onClick={() => go("/")}>Go to the start page</button></div>}
            </div>
          ) : (
            <div className="col">
              <HostKeyPrompt />
              <div className="card col">
                <h2 style={{ margin: 0 }}>{added?.title ?? (got.title || "A campaign")}</h2>
                <p className="muted" style={{ margin: 0 }}>Sent here from the workshop at <b>{new URL(got.from).host}</b> ({(got.bytes.byteLength / 2 ** 20).toFixed(1)} MB). If that wasn't you, close this tab.</p>
                {s.host && <>
                  <p style={{ margin: 0 }}>{added ? "It's here now. How do you want to play?" : "It's added to the campaigns here. How do you want to play?"}</p>
                  <div className="row">
                    <Busy className="primary" onClick={start("friends")} title="Opens a table with a code your friends can join">With friends</Busy>
                    <Busy onClick={start("dm")} title="You see everything and run the story; friends join as players">Be the DM</Busy>
                    <Busy onClick={start("alone")}>Play alone</Busy>
                    <span className="grow" />
                    <Busy className="ghost" onClick={async () => { const c = await add(); if (c) { toast(`Added ${c.title}`, "good"); go("/"); } }}>Only add it</Busy>
                  </div>
                </>}
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
