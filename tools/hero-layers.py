# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Split the home hero picture into layers for the parallax hero:

  plate     the chart scene with the statue painted out (moves least)
  statue    the statue alone, with a soft alpha edge (moves most)

The statue outline is traced by hand in full-resolution pixel coordinates of the source
(2752x1536). Layers move as rigid pieces in the page; nothing is warped.

  python tools/hero-layers.py SOURCE.jpg OUT_DIR [--check CHECK.png]
"""
import json
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage

OUTLINE = [
    # hair, clockwise from the top
    (1250, 480), (1300, 480), (1340, 488), (1372, 499), (1400, 518), (1422, 540), (1437, 568),
    (1441, 610), (1446, 640), (1443, 668), (1432, 692), (1428, 708),
    # back of the neck down to the right shoulder and arm
    (1438, 728), (1456, 752), (1495, 785), (1530, 805), (1570, 825), (1620, 845),
    (1665, 865), (1690, 890), (1710, 920), (1720, 960), (1725, 1000), (1730, 1040), (1740, 1080),
    (1745, 1140), (1750, 1200), (1755, 1260), (1760, 1340), (1757, 1440), (1757, 1536),
    # bottom edge, then the left arm up
    (993, 1536), (983, 1400), (973, 1340), (973, 1260), (978, 1200), (983, 1140), (993, 1080),
    (1008, 1040), (1028, 980), (1033, 930), (1048, 895), (1073, 865), (1100, 850), (1140, 842),
    (1168, 834),
    # left shoulder up to the chin, then the face
    (1215, 791), (1209, 781), (1208, 762), (1199, 756), (1197, 737), (1186, 729), (1168, 716),
    (1176, 681), (1170, 627), (1163, 618), (1145, 612), (1133, 600), (1132, 582), (1137, 566), (1144, 540),
    (1180, 528), (1196, 500),
]

# Background showing between the arms and the body.
GAPS = [
    [(1598, 1108), (1612, 1160), (1625, 1230), (1632, 1300), (1626, 1370), (1630, 1440), (1638, 1536),
     (1600, 1536), (1588, 1490), (1570, 1450), (1552, 1415), (1550, 1340), (1550, 1270), (1560, 1200),
     (1580, 1150)],
    [(1150, 1100), (1195, 1140), (1180, 1220), (1172, 1300), (1170, 1340), (1140, 1370), (1115, 1420),
     (1105, 1480), (1102, 1536), (1080, 1536), (1078, 1450), (1088, 1340), (1086, 1250), (1095, 1170),
     (1120, 1120)],
]

SS = 4  # supersampling for a smooth polygon edge
PAD_BOTTOM = 80  # rows repeated under the statue so moving it up never shows a cut


def mask(w: int, h: int) -> np.ndarray:
    im = Image.new('L', (w * SS, h * SS), 0)
    d = ImageDraw.Draw(im)
    d.polygon([(x * SS, y * SS) for x, y in OUTLINE], fill=255)
    for g in GAPS:
        d.polygon([(x * SS, y * SS) for x, y in g], fill=0)
    im = im.resize((w, h), Image.LANCZOS).filter(ImageFilter.GaussianBlur(1.2))
    return np.asarray(im, dtype=np.float32) / 255.0


def inpaint(rgb: np.ndarray, hole: np.ndarray) -> np.ndarray:
    """Fill the hole from its surroundings, coarse to fine (normalised convolution)."""
    known = (~hole).astype(np.float32)
    out = rgb.copy()
    filled = ~hole
    for sigma in (3, 6, 12, 24, 48, 96, 192):
        wsum = ndimage.gaussian_filter(known, sigma)
        take = (~filled) & (wsum > 0.02)
        if not take.any():
            continue
        for c in range(3):
            v = ndimage.gaussian_filter(rgb[..., c] * known, sigma) / np.maximum(wsum, 1e-6)
            out[..., c][take] = v[take]
        filled |= take
    # The source has film grain; a smooth fill would read as a flat patch.
    rng = np.random.default_rng(7)
    grain = ndimage.gaussian_filter(rng.normal(0, 1, hole.shape), 0.6) * 3.2
    out[hole] += grain[hole][:, None]
    return np.clip(out, 0, 255)


def main() -> None:
    src, out_dir = sys.argv[1], sys.argv[2]
    check = sys.argv[sys.argv.index('--check') + 1] if '--check' in sys.argv else None
    img = Image.open(src).convert('RGB')
    w, h = img.size
    rgb = np.asarray(img, dtype=np.float32)
    a = mask(w, h)

    if check:
        tint = rgb.copy()
        tint[..., 0] = tint[..., 0] * (1 - a * 0.55) + 255 * a * 0.55
        edge = (a > 0.05) & (a < 0.95)
        tint[edge] = (255, 255, 0)
        Image.fromarray(tint.astype(np.uint8)).save(check)

    # Plate: everything the statue covers (plus a margin for its soft edge) is painted out.
    hole = ndimage.binary_dilation(a > 0.02, iterations=8)
    plate = Image.fromarray(inpaint(rgb, hole).astype(np.uint8))
    plate.save(f'{out_dir}/hero-plate.webp', quality=88, method=6)
    plate.resize((1600, round(1600 * h / w)), Image.LANCZOS).save(f'{out_dir}/hero-plate-1600.webp', quality=86, method=6)

    # Statue: cut to its box, padded below so a lift never shows its bottom edge.
    ys, xs = np.nonzero(a > 0.01)
    x0, x1, y0 = int(xs.min()) - 2, int(xs.max()) + 3, int(ys.min()) - 2
    rgba = np.dstack([rgb, a * 255]).astype(np.uint8)[y0:, x0:x1]
    rgba = np.concatenate([rgba, np.repeat(rgba[-1:], PAD_BOTTOM, axis=0)])
    statue = Image.fromarray(rgba, 'RGBA')
    statue.save(f'{out_dir}/hero-statue.webp', quality=90, method=6)
    small = round(statue.width * 1600 / w)
    statue.resize((small, round(statue.height * small / statue.width)), Image.LANCZOS).save(
        f'{out_dir}/hero-statue-1600.webp', quality=88, method=6)

    # Where the statue sits, in % of the picture, for the CSS.
    print(json.dumps({
        'left': round(x0 / w * 100, 4), 'top': round(y0 / h * 100, 4),
        'width': round((x1 - x0) / w * 100, 4), 'height': round(statue.height / h * 100, 4),
        'px': [x0, y0, x1 - x0, statue.height],
    }))


if __name__ == '__main__':
    main()
