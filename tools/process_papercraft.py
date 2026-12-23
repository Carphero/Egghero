"""Batch process all 13 papercraft art assets into transparent WebP cutouts and named sprites.

Uses border-seeded flood-fill ONLY on each standee/sprite tile (never global chroma key)
so warm cream paper interiors and white die-cut outlines remain completely intact.
"""

from __future__ import annotations

from collections import deque
import json
from pathlib import Path
import numpy as np
from PIL import Image

SRC_DIR = Path(__file__).resolve().parent.parent / "frontend" / "public" / "art" / "papercraft"
OUT_DIR = SRC_DIR / "cutouts"

BACKGROUNDS = [
    "ground-plaza.jpg",
    "tea-counter-bg.jpg",
    "counter-bg.jpg",
]

STANDEES = [
    "egghero-standee.jpg",
    "tea-kiosk.jpg",
    "library-cottage.jpg",
    "clerk-smile.jpg",
    "clerk-serve.jpg",
    "counter-staff.jpg",
]

# Verified non-overlapping tile bounds (x0, y0, x1, y1) -> semantic WebP filename
EXPLICIT_SLICES: dict[str, list[tuple[str, tuple[int, int, int, int]]]] = {
    "props-sheet.jpg": [
        ("prop-arch.webp", (120, 0, 550, 362)),
        ("prop-tree.webp", (555, 0, 880, 362)),
        ("prop-bush.webp", (85, 362, 390, 682)),
        ("prop-sunflower.webp", (425, 362, 650, 682)),
        ("prop-mailbox.webp", (700, 362, 915, 682)),
    ],
    "tea-props-sheet.jpg": [
        ("tea-pearl.webp", (8, 0, 250, 341)),
        ("tea-jasmine.webp", (250, 0, 494, 341)),
        ("tea-lemon.webp", (494, 0, 732, 341)),
        ("tea-ticket.webp", (732, 0, 1024, 341)),
    ],
    "mood-stickers-sheet.jpg": [
        ("mood-01.webp", (8, 40, 210, 300)),
        ("mood-02.webp", (212, 40, 412, 300)),
        ("mood-03.webp", (414, 40, 618, 300)),
        ("mood-04.webp", (620, 40, 822, 300)),
        ("mood-05.webp", (824, 40, 1020, 300)),
    ],
    "book-extras-sheet.jpg": [
        ("book-extra-01.webp", (24, 0, 440, 682)),
        ("book-extra-02.webp", (450, 8, 996, 355)),
        ("book-extra-03.webp", (440, 445, 985, 595)),
    ],
}


def border_flood_alpha(img: Image.Image, white_thresh: int = 232, soft_band: int = 18) -> Image.Image:
    """Remove only outer pure-white background via 4-edge BFS flood-fill with soft AA fringe."""
    rgba = img.convert("RGBA")
    arr = np.array(rgba, dtype=np.uint8)
    h, w, _ = arr.shape
    rgb = arr[:, :, :3].astype(np.int16)
    min_c = rgb.min(axis=2)
    max_c = rgb.max(axis=2)
    is_white = (min_c >= white_thresh) & ((max_c - min_c) <= 24)

    visited = np.zeros((h, w), dtype=bool)
    q: deque[tuple[int, int]] = deque()
    for x in range(w):
        if is_white[0, x]:
            visited[0, x] = True
            q.append((0, x))
        if is_white[h - 1, x]:
            visited[h - 1, x] = True
            q.append((h - 1, x))
    for y in range(h):
        if is_white[y, 0] and not visited[y, 0]:
            visited[y, 0] = True
            q.append((y, 0))
        if is_white[y, w - 1] and not visited[y, w - 1]:
            visited[y, w - 1] = True
            q.append((y, w - 1))

    while q:
        y, x = q.popleft()
        if y > 0 and not visited[y - 1, x] and is_white[y - 1, x]:
            visited[y - 1, x] = True
            q.append((y - 1, x))
        if y + 1 < h and not visited[y + 1, x] and is_white[y + 1, x]:
            visited[y + 1, x] = True
            q.append((y + 1, x))
        if x > 0 and not visited[y, x - 1] and is_white[y, x - 1]:
            visited[y, x - 1] = True
            q.append((y, x - 1))
        if x + 1 < w and not visited[y, x + 1] and is_white[y, x + 1]:
            visited[y, x + 1] = True
            q.append((y, x + 1))

    alpha = np.full((h, w), 255, dtype=np.uint8)
    alpha[visited] = 0

    fg = ~visited
    adj = np.zeros((h, w), dtype=bool)
    adj[1:, :] |= visited[:-1, :]
    adj[:-1, :] |= visited[1:, :]
    adj[:, 1:] |= visited[:, :-1]
    adj[:, :-1] |= visited[:, 1:]
    fringe = fg & adj & (min_c >= white_thresh - soft_band) & ((max_c - min_c) <= 30)
    alpha[fringe] = np.clip((255 - min_c[fringe]) * (255 // max(1, soft_band)), 0, 255).astype(np.uint8)

    arr[:, :, 3] = alpha
    return Image.fromarray(arr, mode="RGBA")


def trim_transparent(img: Image.Image, pad: int = 4) -> Image.Image:
    bbox = img.getbbox()
    if not bbox:
        return img
    x0, y0, x1, y1 = bbox
    return img.crop((max(0, x0 - pad), max(0, y0 - pad), min(img.width, x1 + pad), min(img.height, y1 + pad)))


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    # Clean old generic slice names if present
    for old in OUT_DIR.glob("prop-0*.webp"):
        old.unlink()
    for old in OUT_DIR.glob("tea-prop-0*.webp"):
        old.unlink()

    manifest: dict[str, object] = {"backgrounds": {}, "standees": {}, "sprites": {}}

    for name in BACKGROUNDS:
        src = SRC_DIR / name
        if not src.exists():
            continue
        im = Image.open(src).convert("RGB")
        dst = OUT_DIR / (src.stem + ".webp")
        im.save(dst, "WEBP", quality=88, method=6)
        manifest["backgrounds"][src.stem] = {"file": dst.name, "size": list(im.size)}

    for name in STANDEES:
        src = SRC_DIR / name
        if not src.exists():
            continue
        im = Image.open(src)
        cut = trim_transparent(border_flood_alpha(im), pad=6)
        dst = OUT_DIR / (src.stem + ".webp")
        cut.save(dst, "WEBP", quality=90, method=6)
        manifest["standees"][src.stem] = {"file": dst.name, "size": list(cut.size)}

    for sheet_name, tiles in EXPLICIT_SLICES.items():
        src = SRC_DIR / sheet_name
        if not src.exists():
            continue
        im = Image.open(src)
        for out_name, box in tiles:
            tile = im.crop(box)
            cut = trim_transparent(border_flood_alpha(tile), pad=4)
            cut.save(OUT_DIR / out_name, "WEBP", quality=90, method=6)
            manifest["sprites"][out_name] = {"source": sheet_name, "size": list(cut.size)}

    (OUT_DIR / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Processed {len(manifest['backgrounds'])} backgrounds, {len(manifest['standees'])} standees, {len(manifest['sprites'])} sprites.")


if __name__ == "__main__":
    main()
