// The page: waits its turn, opens what this browser keeps, and starts the app.

import "./globals.ts";

const say = (text: string) => { const p = document.getElementById("boot"); if (p) p.textContent = text; };

/** Two pages would overwrite each other's worlds, so one at a time. */
async function alone(): Promise<void> {
  if (!navigator.locks) return;
  await new Promise<void>((go) => {
    const hold = () => { go(); return new Promise<never>(() => undefined); };
    void navigator.locks.request("table-top-assistant", { ifAvailable: true }, (lock) => {
      if (lock) return hold();
      say("The workshop is open in another tab. It goes on here as soon as you close that one.");
      void navigator.locks.request("table-top-assistant", hold);
    });
  });
}

try {
  await alone();
  await (await import("./start.tsx")).start();
} catch (e) {
  console.error(e);
  say(`The workshop can't start in this browser: ${(e as Error).message}. It needs a recent browser, and doesn't work in some private windows.`);
}
