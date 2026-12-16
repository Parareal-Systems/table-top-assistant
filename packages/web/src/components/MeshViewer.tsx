import { useEffect, useRef, useState } from "react";

export function MeshViewer({ url, height = 320 }: { url: string; height?: number }) {
  const el = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<string | null>("Loading viewer…");
  useEffect(() => {
    let viewer: { dispose(): void } | null = null;
    let gone = false;
    void import("./mesh3d.ts").then(({ mountViewer }) => {
      if (gone || !el.current) return;
      viewer = mountViewer(el.current, url, setStatus);
    }).catch((e) => setStatus(String(e)));
    return () => { gone = true; viewer?.dispose(); };
  }, [url]);
  return (
    <div style={{ position: "relative", height, borderRadius: 8, border: "1px solid var(--line)", background: "radial-gradient(circle at 50% 40%, #2b2219, #120e0b)", overflow: "hidden" }}>
      <div ref={el} style={{ position: "absolute", inset: 0 }} />
      {status && <div className="muted small" style={{ position: "absolute", left: 10, bottom: 8 }}>{status}</div>}
    </div>
  );
}
