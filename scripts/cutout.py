#!/usr/bin/env python3
"""Cut a generated figure out of its plain backdrop.

    scripts/cutout.py --engine ../game-asset-engine in.png --sprite out.webp --token out-token.webp

Writes a transparent sprite (trimmed, for dialogue and character cards) and a
square head-and-shoulders crop (for map tokens and avatars).

The mask comes from rembg inside the asset engine's running ComfyUI container,
which already carries it. When no container is running, or rembg fails, it falls
back to the asset engine's own corner flood fill (scripts/cut_icon.py), which
works because the prompts ask for a plain flat background.
"""
import argparse
import json
import pathlib
import shutil
import sys
import uuid

import numpy as np
from PIL import Image, ImageFilter

REMBG = r"""
import json, sys
from PIL import Image
from rembg import new_session, remove
a = json.loads(sys.argv[1])
s = new_session(a["model"], providers=["CPUExecutionProvider"])
im = Image.open(a["src"]).convert("RGB")
out = remove(im, session=s, post_process_mask=False)
out.getchannel("A").save(a["dst"])
print("ok")
"""


def rembg_mask(engine: pathlib.Path, src: pathlib.Path, model: str) -> Image.Image:
    sys.path.insert(0, str(engine / "scripts"))
    from _engine import exec_python  # resolves whichever container is up
    work = engine / "output" / "tta" / "cut"
    work.mkdir(parents=True, exist_ok=True)
    stem = uuid.uuid4().hex
    inside, mask = work / f"{stem}.png", work / f"{stem}-mask.png"
    try:
        shutil.copyfile(src, inside)
        r = exec_python(REMBG, json.dumps({
            "src": f"/app/output/tta/cut/{inside.name}", "dst": f"/app/output/tta/cut/{mask.name}", "model": model,
        }), timeout=600)
        if r.returncode != 0 or not mask.exists():
            raise RuntimeError((r.stderr or r.stdout).strip().splitlines()[-1] if (r.stderr or r.stdout).strip() else "rembg failed")
        return Image.open(mask).convert("L").copy()
    finally:
        for p in (inside, mask):
            p.unlink(missing_ok=True)


def flood_mask(engine: pathlib.Path, im: Image.Image) -> Image.Image:
    sys.path.insert(0, str(engine / "scripts"))
    from cut_icon import cut
    small = im.copy()
    small.thumbnail((768, 1024))
    return cut(small, 48).getchannel("A").resize(im.size, Image.LANCZOS)


def decontaminate(rgb: np.ndarray, a: np.ndarray) -> np.ndarray:
    """Takes the backdrop's colour out of half-transparent edge pixels, which
    would otherwise show as a pale halo on a dark table."""
    edge = np.concatenate([rgb[:8].reshape(-1, 3), rgb[:, :8].reshape(-1, 3), rgb[:, -8:].reshape(-1, 3)])
    bg = np.median(edge, axis=0)
    t = np.clip(a, 0.15, 1)[..., None]
    fixed = np.clip((rgb - bg * (1 - t)) / t, 0, 255)
    soft = ((a > 0.02) & (a < 0.98))[..., None]
    return np.where(soft, fixed, rgb)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("src", type=pathlib.Path)
    ap.add_argument("--engine", type=pathlib.Path, required=True)
    ap.add_argument("--sprite", type=pathlib.Path, required=True)
    ap.add_argument("--token", type=pathlib.Path)
    ap.add_argument("--model", default="isnet-general-use")
    ap.add_argument("--height", type=int, default=1100)
    ap.add_argument("--creature", action="store_true", help="token shows the whole body, not just the head")
    args = ap.parse_args()

    im = Image.open(args.src).convert("RGB")
    how = f"rembg {args.model}"
    try:
        mask = rembg_mask(args.engine, args.src, args.model)
    except Exception as e:  # noqa: BLE001 - any failure means the simple cutter
        print(f"rembg unavailable ({e}); using the flood fill", file=sys.stderr)
        mask = flood_mask(args.engine, im)
        how = "flood fill"
    a = np.asarray(mask, dtype=np.float32) / 255
    # steepen a little: rembg leaves a faint veil over plain backgrounds
    a = np.clip((a - 0.06) / 0.88, 0, 1)
    coverage = float((a > 0.5).mean())
    if not 0.04 < coverage < 0.96:
        sys.exit(f"the cut-out looks wrong: {coverage:.0%} of the picture was kept")
    rgb = decontaminate(np.asarray(im, dtype=np.float32), a)
    out = Image.merge("RGBA", [*Image.fromarray(rgb.astype(np.uint8)).split(), Image.fromarray((a * 255).astype(np.uint8))])

    solid = out.getchannel("A").point(lambda v: 255 if v > 24 else 0).filter(ImageFilter.MedianFilter(5))
    box = solid.getbbox() or (0, 0, *out.size)
    cut = out.crop(box)
    # a waist-up figure stands on the bottom edge of the frame: keep that flush
    k = args.height / cut.height if cut.height > args.height else 1
    sprite = cut.resize((max(1, round(cut.width * k)), max(1, round(cut.height * k))), Image.LANCZOS)
    args.sprite.parent.mkdir(parents=True, exist_ok=True)
    sprite.save(args.sprite, quality=88, method=6)

    if args.token:
        if args.creature:
            side = max(cut.size)
            sq = Image.new("RGBA", (side, side), (0, 0, 0, 0))
            sq.paste(cut, ((side - cut.width) // 2, (side - cut.height) // 2))
        else:
            # the head: centred on the ink in the top slice of the figure
            ca = np.asarray(cut.getchannel("A"), dtype=np.float32)
            top = ca[: max(1, int(cut.height * 0.34))]
            cols = top.sum(axis=0)
            cx = float((cols * np.arange(cols.size)).sum() / max(1.0, cols.sum()))
            side = int(min(cut.width, cut.height) * 0.62)
            x = int(np.clip(cx - side / 2, 0, max(0, cut.width - side)))
            sq = cut.crop((x, 0, x + side, side))
        sq.resize((320, 320), Image.LANCZOS).save(args.token, quality=88, method=6)
    print(f"{args.sprite} {sprite.width}x{sprite.height} {coverage:.0%} kept, {how}")


if __name__ == "__main__":
    main()
