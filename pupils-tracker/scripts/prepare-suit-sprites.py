# Turn a super-suit picture (white background, from the ElevenLabs image edit)
# into the pet sprite the app draws: public/pets/suits/<species>-<tier>.png.
#
# Same treatment the plain sprites get: transparent background, trimmed to the
# artwork, centred on a square canvas the size of the stage sprites (320 px).
# The transparency is a flood fill inward from the border, NOT a colour key, so
# white highlights inside the pet (eyes, shine on the armour) stay solid.
#
# Usage:
#   python scripts/prepare-suit-sprites.py <source.png> <species> <tier>
#
# Requires Pillow + numpy. Bump PET_SUIT_VERSION in lib/pet-suits.ts after
# replacing a picture.

import os
import sys
from collections import deque

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "public", "pets", "suits")
SIZE = 320       # matches public/pets/<species>/<stage>.png
PAD = 6          # breathing room inside the square
WHITE_TOL = 32   # how far from pure white still counts as background


def flood_background(rgb: np.ndarray) -> np.ndarray:
    """Mask of near-white pixels reachable from the image border."""
    h, w, _ = rgb.shape
    near_white = (255 - rgb.astype(np.int16)).max(axis=2) <= WHITE_TOL
    bg = np.zeros((h, w), dtype=bool)
    q = deque()
    for x in range(w):
        for y in (0, h - 1):
            if near_white[y, x] and not bg[y, x]:
                bg[y, x] = True
                q.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if near_white[y, x] and not bg[y, x]:
                bg[y, x] = True
                q.append((y, x))
    while q:
        y, x = q.popleft()
        for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
            if 0 <= ny < h and 0 <= nx < w and near_white[ny, nx] and not bg[ny, nx]:
                bg[ny, nx] = True
                q.append((ny, nx))
    return bg


def main() -> None:
    if len(sys.argv) != 4:
        sys.exit(__doc__ or "usage: prepare-suit-sprites.py <source.png> <species> <tier>")
    src, species, tier = sys.argv[1], sys.argv[2], sys.argv[3]
    img = Image.open(src).convert("RGB")
    rgb = np.array(img)
    bg = flood_background(rgb)

    # Soften the cut edge: background pixels touching the artwork fade by how
    # white they are, so the outline doesn't get a white halo or a jagged rim.
    alpha = np.where(bg, 0, 255).astype(np.float32)
    fg = ~bg
    rim = np.zeros_like(bg)
    rim[1:, :] |= fg[:-1, :]
    rim[:-1, :] |= fg[1:, :]
    rim[:, 1:] |= fg[:, :-1]
    rim[:, :-1] |= fg[:, 1:]
    rim &= bg
    darkness = (255 - rgb.astype(np.float32).mean(axis=2)) / WHITE_TOL
    alpha[rim] = np.clip(darkness[rim], 0, 1) * 255
    alpha = alpha.astype(np.uint8)
    rgba = np.dstack([rgb, alpha])
    out = Image.fromarray(rgba, "RGBA")

    box = out.getbbox()
    if not box:
        sys.exit("nothing left after removing the background")
    out = out.crop(box)
    w, h = out.size
    scale = (SIZE - 2 * PAD) / max(w, h)
    out = out.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.LANCZOS)

    canvas = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    # Stand on the floor like the stage sprites do: centred across, bottom-aligned.
    x = (SIZE - out.width) // 2
    y = SIZE - PAD - out.height
    canvas.paste(out, (x, y), out)

    os.makedirs(OUT_DIR, exist_ok=True)
    dest = os.path.join(OUT_DIR, f"{species}-{tier}.png")
    canvas.save(dest, optimize=True)
    print(f"{dest}  ({out.width}x{out.height} art on {SIZE}px)")


if __name__ == "__main__":
    main()
