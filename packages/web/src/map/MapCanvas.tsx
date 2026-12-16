// An interactive map: pan (drag empty space, or right/middle drag), zoom
// (wheel or pinch), drag tokens, paint terrain, brush fog, measure, place.

import { useEffect, useRef, useState } from "react";
import { cellAt as cellAtPoint, cellsApart, centre, extent, footprint, middle, type MapDoc, type MapObject, type Point, type Token, type World } from "@tta/engine";
import { assetUrl } from "../lib/api.ts";
import type { Fx } from "../lib/types.ts";
import { brushCells, buildBase, drawFrame, forgetWaiter, loadImage, type BaseLayer, type View } from "./render.ts";

export type Tool = "select" | "measure" | "paint" | "fog-reveal" | "fog-hide" | "place" | "area";

export interface MapCanvasProps {
  map: MapDoc;
  world?: World | null;
  dm: boolean;
  me?: string;
  tool?: Tool;
  brush?: { code: number; size: number };
  selected?: string | null;
  turnTokenId?: string | null;
  portraits?: Record<string, string>;
  measureUnit?: { per: number; unit: string };
  showGrid?: boolean;
  /** Whether this user may drag this token. */
  canMove?: (t: Token) => boolean;
  onSelect?: (sel: { kind: "token"; token: Token } | { kind: "object"; object: MapObject } | null, cell: { x: number; y: number }) => void;
  onActivate?: (o: MapObject) => void;
  onMoveToken?: (id: string, x: number, y: number) => void;
  onPaint?: (changes: [number, number][]) => void;
  onFog?: (cells: number[], reveal: boolean) => void;
  onPlace?: (x: number, y: number) => void;
  /** A rectangle was drawn with the location tool. */
  onArea?: (r: { x: number; y: number; w: number; h: number }) => void;
  /** Show the locations drawn on this map, with this one picked out. */
  areas?: { selected?: number | null } | null;
  /** Cells the acting character can walk to. */
  reach?: Set<number> | null;
  marks?: Record<string, "ok" | "no" | "picked"> | null;
  aim?: { from: { x: number; y: number; size: number }; range: number; radius: number; cone: boolean } | null;
  fx?: Fx[];
  /** Keep this token in view when its turn comes. */
  follow?: string | null;
}

const rect = (a: { from: { x: number; y: number }; to: { x: number; y: number } }) => ({ x: Math.min(a.from.x, a.to.x), y: Math.min(a.from.y, a.to.y), w: Math.abs(a.to.x - a.from.x) + 1, h: Math.abs(a.to.y - a.from.y) + 1 });

export function MapCanvas(p: MapCanvasProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const props = useRef(p);
  props.current = p;
  const view = useRef<View>({ x: 0, y: 0, scale: 20 });
  const base = useRef<BaseLayer | null>(null);
  const frame = useRef(0);
  const size = useRef({ w: 0, h: 0, dpr: 1 });
  const interaction = useRef<{
    hover: { x: number; y: number } | null;
    drag: { token: Token; x: number; y: number } | null;
    pan: { sx: number; sy: number; vx: number; vy: number; moved: boolean } | null;
    paint: Map<number, number>;
    fog: Set<number>;
    measure: { from: { x: number; y: number }; to: { x: number; y: number } } | null;
    pointers: Map<number, { x: number; y: number }>;
    pinch: { d: number; scale: number; cx: number; cy: number } | null;
    down: { x: number; y: number; cell: { x: number; y: number }; button: number } | null;
    area: { from: { x: number; y: number }; to: { x: number; y: number } } | null;
  }>({ hover: null, drag: null, pan: null, paint: new Map(), fog: new Set(), measure: null, pointers: new Map(), pinch: null, down: null, area: null });
  const [, force] = useState(0);
  const fitted = useRef(false);
  const [texVersion, setTexVersion] = useState(0);

  // tokens glide to where they went instead of jumping
  const walk = useRef(new Map<string, { x: number; y: number; fx: number; fy: number; tx: number; ty: number; t0: number; ms: number }>());
  const shown = useRef(new Map<string, Point>());
  const mapId = useRef("");

  const invalidate = () => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => { frame.current = 0; draw(); });
  };

  // world textures, by terrain key
  const textures = useRef<Record<string, HTMLImageElement | null>>({});
  useEffect(() => {
    const out: Record<string, HTMLImageElement | null> = {};
    const onLoad = () => setTexVersion((v) => v + 1);
    for (const [key, id] of Object.entries(p.world?.textures ?? {})) out[key] = loadImage(assetUrl(id), onLoad);
    textures.current = out;
    return () => forgetWaiter(onLoad);
  }, [JSON.stringify(p.world?.textures ?? {}), texVersion]);

  // rebuild the terrain picture when cells or textures change
  useEffect(() => {
    const key = `${p.map.id}/${p.map.grid}/${texVersion}/${Object.keys(textures.current).filter((k) => textures.current[k]).join(",")}`;
    base.current = buildBase(p.map, textures.current, key);
    interaction.current.paint.clear();
    invalidate();
  }, [p.map.cells, p.map.id, p.map.grid, texVersion]);

  useEffect(() => {
    const now = performance.now();
    const id = `${p.map.id}/${p.map.grid}`;
    if (mapId.current !== id) { mapId.current = id; shown.current.clear(); walk.current.clear(); }
    for (const t of p.map.tokens) {
      const at = shown.current.get(t.id), w = walk.current.get(t.id), to = middle(p.map.grid, t);
      if (!at) { shown.current.set(t.id, to); continue; }
      if (w ? w.tx === to.x && w.ty === to.y : at.x === to.x && at.y === to.y) continue;
      const far = Math.hypot(to.x - at.x, to.y - at.y);
      walk.current.set(t.id, { x: at.x, y: at.y, fx: at.x, fy: at.y, tx: to.x, ty: to.y, t0: now, ms: Math.min(900, 120 + far * 70) });
    }
    invalidate();
  }, [p.map]);

  // fit to the screen when a different map is shown
  useEffect(() => { fitted.current = false; fit(); }, [p.map.id, p.map.grid]);

  // bring whoever is acting into view
  const followed = p.follow ? p.map.tokens.find((x) => x.id === p.follow) : undefined;
  useEffect(() => {
    const t = followed;
    const { w, h } = size.current, v = view.current;
    if (!t || !w) return;
    const mid = middle(p.map.grid, t), px = (mid.x - v.x) * v.scale, py = (mid.y - v.y) * v.scale;
    // unexplored maps open on the party, not on the dark around it
    const s = Math.max(v.scale, p.map.fog.enabled ? 42 : 30);
    if (px > w * 0.15 && px < w * 0.85 && py > h * 0.12 && py < h * 0.6 && s === v.scale) return;
    view.current = { scale: s, x: mid.x - w / s / 2, y: mid.y - (h * 0.42) / s };
    invalidate();
  }, [p.follow, p.map.id, followed?.x, followed?.y]);

  useEffect(() => { invalidate(); });

  // a handle for browser tests: which cell is where on the screen
  useEffect(() => { (canvas.current as unknown as Record<string, unknown>).tta = () => ({ view: view.current, map: props.current.map, reach: [...(props.current.reach ?? [])], turn: props.current.turnTokenId,
    at: (x: number, y: number) => { const c = centre(props.current.map.grid, { x, y }), v = view.current, r = canvas.current!.getBoundingClientRect(); return { x: r.left + (c.x - v.x) * v.scale, y: r.top + (c.y - v.y) * v.scale }; } }); }, []);

  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      size.current = { w: r.width, h: r.height, dpr };
      const c = canvas.current!;
      c.width = Math.round(r.width * dpr);
      c.height = Math.round(r.height * dpr);
      if (!fitted.current) fit();
      invalidate();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  function fit(): void {
    const { w, h } = size.current;
    if (!w || !h) return;
    const first = !fitted.current;
    fitted.current = true;
    const m = props.current.map;
    const t = first && m.fog.enabled && !props.current.dm ? m.tokens.find((x) => x.id === props.current.follow) : undefined;
    if (t) { const mid = middle(m.grid, t); view.current = { scale: 42, x: mid.x - w / 84, y: mid.y - (h * 0.42) / 42 }; invalidate(); return; }
    const all = extent(m), scale = Math.max(2, Math.min(64, Math.min(w / all.w, h / all.h) * 0.96));
    view.current = { scale, x: all.w / 2 - w / scale / 2, y: all.h / 2 - h / scale / 2 };
    invalidate();
  }

  function draw(): void {
    const c = canvas.current;
    if (!c || !base.current) return;
    const ctx = c.getContext("2d")!;
    const { w, h, dpr } = size.current;
    const P = props.current;
    const I = interaction.current;
    const unit = P.measureUnit;
    let measure = null;
    if (I.measure) {
      const { from, to } = I.measure;
      const cells = P.map.grid === "none" ? Math.hypot(to.x - from.x, to.y - from.y) : cellsApart(P.map.grid, from, to);
      const d = cells * (unit?.per ?? 1);
      measure = { ...I.measure, label: `${Math.round(d * 10) / 10} ${unit?.unit ?? "cells"}` };
    }
    const tool = P.tool ?? "select";
    const brushColor = tool === "paint" ? P.map.terrain.find((t) => t.code === P.brush?.code)?.color ?? "#fff" : tool === "fog-reveal" ? "#f3cf8a" : tool === "fog-hide" ? "#000" : null;
    const now = performance.now(), wall = Date.now();
    let moving = false;
    for (const [id, k] of walk.current) {
      const f = Math.min(1, (now - k.t0) / k.ms), e = f * f * (3 - 2 * f);
      shown.current.set(id, { x: k.fx + (k.tx - k.fx) * e, y: k.fy + (k.ty - k.fy) * e });
      if (f >= 1) walk.current.delete(id); else moving = true;
    }
    const fx = (P.fx ?? []).map((f) => ({ ...f, age: wall - f.at })).filter((f) => f.age < 1500);
    if (moving || fx.length) invalidate();
    ctx.save();
    ctx.scale(dpr, dpr);
    drawFrame(ctx, w, h, P.map, base.current, { ...view.current }, {
      dm: P.dm, me: P.me, selected: P.selected, turnTokenId: P.turnTokenId, hover: I.hover,
      paint: I.paint, fogPaint: I.fog.size ? { cells: I.fog, reveal: tool === "fog-reveal" } : null,
      measure, drag: I.drag, portraits: P.portraits ?? {}, invalidate, showGrid: P.showGrid !== false,
      areas: P.areas ? { selected: P.areas.selected, draft: I.area ? rect(I.area) : null } : null,
      reach: P.reach, marks: P.marks, aim: P.aim, at: shown.current, fx,
      brush: brushColor ? { size: tool === "paint" || tool.startsWith("fog") ? P.brush?.size ?? 1 : 1, color: brushColor } : null,
    });
    ctx.restore();
    // transform for the next draw
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  // ---------------------------------------------------------------- input

  const cellAt = (ev: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    const v = view.current;
    return cellAtPoint(props.current.map.grid, (ev.clientX - r.left) / v.scale + v.x, (ev.clientY - r.top) / v.scale + v.y);
  };
  const clampCell = (c: { x: number; y: number }) => ({ x: Math.max(0, Math.min(props.current.map.width - 1, c.x)), y: Math.max(0, Math.min(props.current.map.height - 1, c.y)) });
  const inMap = (c: { x: number; y: number }) => c.x >= 0 && c.y >= 0 && c.x < props.current.map.width && c.y < props.current.map.height;
  const tokenAt = (c: { x: number; y: number }) => {
    const { tokens, grid } = props.current.map, under = tokens.filter((t) => footprint(grid, t).some((k) => k.x === c.x && k.y === c.y));
    return under.findLast((t) => props.current.canMove?.(t)) ?? under.at(-1);
  };
  const objectAt = (c: { x: number; y: number }) => {
    const os = props.current.map.objects;
    for (let i = os.length - 1; i >= 0; i--) if (os[i].x === c.x && os[i].y === c.y) return os[i];
    // objectives and area features are bigger than a cell
    return os.find((o) => o.type === "objective" && cellsApart(props.current.map.grid, o, c) <= 1);
  };
  const brushed = (c: Point) => { const m = props.current.map; return brushCells(m, c, props.current.brush?.size ?? 1).map((k) => k.y * m.width + k.x); };
  const applyBrush = (c: { x: number; y: number }) => {
    const P = props.current;
    const I = interaction.current;
    if (P.tool === "paint" && P.brush) for (const i of brushed(c)) { if (P.map.cells[i] !== P.brush.code) I.paint.set(i, P.brush.code); }
    if (P.tool === "fog-reveal" || P.tool === "fog-hide") for (const i of brushed(c)) I.fog.add(i);
  };

  const onPointerDown = (ev: React.PointerEvent) => {
    const I = interaction.current;
    const P = props.current;
    canvas.current!.setPointerCapture(ev.pointerId);
    I.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (I.pointers.size === 2) {
      const [a, b] = [...I.pointers.values()];
      const r = canvas.current!.getBoundingClientRect();
      I.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), scale: view.current.scale, cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top };
      I.drag = null; I.pan = null; I.measure = null; I.area = null; I.paint.clear(); I.fog.clear();
      return;
    }
    const cell = cellAt(ev);
    I.down = { x: ev.clientX, y: ev.clientY, cell, button: ev.button };
    const panNow = () => { I.pan = { sx: ev.clientX, sy: ev.clientY, vx: view.current.x, vy: view.current.y, moved: false }; };
    if (ev.button === 1 || ev.button === 2) { panNow(); return; }
    const tool = P.tool ?? "select";
    if (tool === "select") {
      const t = tokenAt(cell);
      if (t && P.canMove?.(t)) { I.drag = { token: t, x: t.x, y: t.y }; return; }
      panNow();
      return;
    }
    if (tool === "measure") { I.measure = { from: cell, to: cell }; invalidate(); return; }
    if (tool === "area") { const c = clampCell(cell); I.area = { from: c, to: c }; invalidate(); return; }
    if (tool === "paint" || tool === "fog-reveal" || tool === "fog-hide") { applyBrush(cell); invalidate(); return; }
    if (tool === "place") { if (inMap(cell)) P.onPlace?.(cell.x, cell.y); return; }
  };

  const onPointerMove = (ev: React.PointerEvent) => {
    const I = interaction.current;
    const P = props.current;
    if (I.pointers.has(ev.pointerId)) I.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (I.pinch && I.pointers.size === 2) {
      const [a, b] = [...I.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      zoomAt(I.pinch.cx, I.pinch.cy, (I.pinch.scale * d) / I.pinch.d);
      return;
    }
    const cell = cellAt(ev);
    const prevHover = I.hover;
    I.hover = inMap(cell) ? cell : null;
    if (I.pan) {
      const dx = ev.clientX - I.pan.sx, dy = ev.clientY - I.pan.sy;
      if (Math.abs(dx) + Math.abs(dy) > 4) I.pan.moved = true;
      view.current = { ...view.current, x: I.pan.vx - dx / view.current.scale, y: I.pan.vy - dy / view.current.scale };
      invalidate();
      return;
    }
    if (I.drag) {
      if (inMap(cell)) I.drag = { ...I.drag, x: cell.x, y: cell.y };
      invalidate();
      return;
    }
    if (I.measure) { I.measure = { ...I.measure, to: cell }; invalidate(); return; }
    if (I.area) { I.area = { ...I.area, to: clampCell(cell) }; invalidate(); return; }
    if (I.down && ev.buttons & 1 && (P.tool === "paint" || P.tool?.startsWith("fog"))) applyBrush(cell);
    if (!prevHover || !I.hover || prevHover.x !== I.hover.x || prevHover.y !== I.hover.y || I.down) invalidate();
  };

  const onPointerUp = (ev: React.PointerEvent) => {
    const I = interaction.current;
    const P = props.current;
    I.pointers.delete(ev.pointerId);
    if (I.pinch) { if (I.pointers.size < 2) I.pinch = null; return; }
    const down = I.down;
    I.down = null;
    const cell = cellAt(ev);
    if (I.drag) {
      const d = I.drag;
      I.drag = null;
      if (d.x !== d.token.x || d.y !== d.token.y) P.onMoveToken?.(d.token.id, d.x, d.y);
      else P.onSelect?.({ kind: "token", token: d.token }, cell);
      invalidate();
      return;
    }
    if (I.pan) {
      const moved = I.pan.moved;
      I.pan = null;
      if (!moved && down && down.button === 0) click(cell);
      return;
    }
    if (I.measure) { I.measure = null; invalidate(); return; }
    if (I.area) { const r = rect(I.area); I.area = null; P.onArea?.(r); invalidate(); return; }
    if (I.paint.size) { P.onPaint?.([...I.paint.entries()]); force((x) => x + 1); }
    if (I.fog.size) { P.onFog?.([...I.fog], P.tool === "fog-reveal"); I.fog = new Set(); }
    invalidate();
  };

  function click(cell: { x: number; y: number }): void {
    const P = props.current;
    if (!inMap(cell)) { P.onSelect?.(null, cell); return; }
    const t = tokenAt(cell);
    if (t) { P.onSelect?.({ kind: "token", token: t }, cell); return; }
    const o = objectAt(cell);
    if (o) { P.onSelect?.({ kind: "object", object: o }, cell); return; }
    P.onSelect?.(null, cell);
  }

  const onDoubleClick = (ev: React.MouseEvent) => {
    const o = objectAt(cellAt(ev));
    if (o) props.current.onActivate?.(o);
  };

  function zoomAt(px: number, py: number, scale: number): void {
    const v = view.current;
    const s = Math.max(2, Math.min(96, scale));
    const wx = px / v.scale + v.x, wy = py / v.scale + v.y;
    view.current = { scale: s, x: wx - px / s, y: wy - py / s };
    invalidate();
  }

  useEffect(() => {
    const c = canvas.current!;
    const wheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const r = c.getBoundingClientRect();
      zoomAt(ev.clientX - r.left, ev.clientY - r.top, view.current.scale * Math.exp(-ev.deltaY * 0.0015));
    };
    c.addEventListener("wheel", wheel, { passive: false });
    return () => c.removeEventListener("wheel", wheel);
  }, []);

  const tool = p.tool ?? "select";
  const cursor = p.marks || p.aim ? "crosshair" : tool === "select" ? (interaction.current.pan ? "grabbing" : "default") : tool === "place" ? "copy" : "crosshair";
  return (
    <div ref={wrap} style={{ position: "absolute", inset: 0 }}>
      <canvas
        ref={canvas}
        style={{ cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => { interaction.current.hover = null; invalidate(); }}
        onDoubleClick={onDoubleClick}
        onContextMenu={(e) => e.preventDefault()}
      />
      <div className="board-hud" style={{ top: "auto", bottom: 12 }}>
        <button className="small" onClick={() => zoomAt(size.current.w / 2, size.current.h / 2, view.current.scale * 1.25)} title="Zoom in">＋</button>
        <button className="small" onClick={() => zoomAt(size.current.w / 2, size.current.h / 2, view.current.scale / 1.25)} title="Zoom out">－</button>
        <button className="small" onClick={fit} title="Fit the whole map">Fit</button>
      </div>
    </div>
  );
}
