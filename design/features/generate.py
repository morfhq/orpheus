"""Draws the small pictures of the features list into site/src/assets/features/.

Each one is modelled in gray, lit from the upper left like the lyre, and
dithered. One image pixel is one dot. Needs Pillow.
Run from anywhere: python3 design/features/generate.py
"""
import math, sys
from pathlib import Path
from PIL import Image

HERE = Path(__file__).resolve().parent
OUT = HERE.parent.parent / 'site' / 'src' / 'assets' / 'features'
sys.path.append(str(HERE.parent))
from dither import dots, save

SIZE = 40
FINE = 4  # Samples per dot, each way.


def light(nx, ny):
    nz = math.sqrt(max(0, 1 - nx * nx - ny * ny))
    return .1 + .95 * max(0, -.55 * nx - .5 * ny + .67 * nz) ** 1.3


def ball(x, y, cx, cy, rx, ry=None):
    """The light on a ball, or None outside of it."""
    nx, ny = (x - cx) / rx, (y - cy) / (ry or rx)
    return light(nx, ny) if nx * nx + ny * ny <= 1 else None


def ring(x, y, cx, cy, r, w, squash=1):
    """The light on a ring whose bar is 2 * w thick."""
    dx, dy = x - cx, (y - cy) / squash
    d = math.hypot(dx, dy)
    n = (d - r) / w
    return light(n * dx / d, n * dy / d) if abs(n) <= 1 else None


def bar(x, y, ax, ay, bx, by, w):
    """The light on a round bar from a to b."""
    dx, dy = bx - ax, by - ay
    t = max(0, min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)))
    return ball(x, y, ax + t * dx, ay + t * dy, w)


def pot(x, y, half):
    """The light on something turned on a wheel: half(y) is its width there."""
    h = half(y)
    if not h: return None
    slope = (half(y + .5) or h) - (half(y - .5) or h)
    return light(.96 * (x - 20) / h, -.45 * slope) if abs(x - 20) <= h else None


def profile(*points):
    """A half width that goes smoothly through (y, width)."""
    def half(y):
        for (y0, w0), (y1, w1) in zip(points, points[1:]):
            if y0 <= y <= y1:
                t = (y - y0) / (y1 - y0)
                return w0 + (w1 - w0) * t * t * (3 - 2 * t)
    return half


# Each picture takes a place and gives its light, None where there is nothing.

def moon(x, y):
    for sx, sy in ((31, 9), (35, 19), (27, 27)):
        if abs(x - sx) + abs(y - sy) < 1.6: return 1
    if math.hypot(x - 25, y - 15) < 12.5: return None
    v = ball(x, y, 18, 21, 16)
    return v and min(1, v * 1.25)


GLASS = profile((7, 13), (11, 12.5), (18.6, 2), (21.4, 2), (29, 12.5), (33, 13))


def hourglass(x, y):
    for cy in (4.5, 35.5):
        if abs(y - cy) <= 2.5 and abs(x - 20) <= 16: return light((x - 20) / 22, (y - cy) / 3.4) * 1.3
    h, dx = GLASS(y), abs(x - 20)
    if h and dx <= h:
        if h - dx < 1.3: return 1
        if h - dx < 2.6: return 0
        if 13 < y < 20 or y > 25 + dx * .7: return .7
        return 1 if dx < .8 and y > 19 else 0


def shield(x, y):
    # A tick, cut into the bronze.
    for a in ((12, 21, 18, 27), (18, 27, 29, 14)):
        if bar(x, y, *a, 2): return 1
        if bar(x, y, *a, 3.4): return 0
    return ring(x, y, 20, 20, 16, 2.6) or (ball(x, y, 20, 20, 16) or 0) * .55 or None


def hammer(x, y):
    # Turned by 40 degrees, with the head up.
    a = math.radians(40)
    u = (x - 21) * math.cos(a) + (y - 18) * math.sin(a)
    v = -(x - 21) * math.sin(a) + (y - 18) * math.cos(a)
    if abs(u) <= 12 and -13 <= v <= -2:
        return .5 if abs(abs(u) - 8.5) < .7 else light(u / 40, (v + 7.5) / 6)
    if abs(u) <= 2.6 and -2 < v <= 24: return light(u / 2.8, 0) * .8


def mask(x, y):
    # The one that laughs, from the theatre.
    dx = abs(x - 20)
    if (dx / 15.5) ** 2 + ((y - 17) / (14.5 if y < 17 else 21)) ** 2 > 1: return None
    # Eyes that arch and an open mouth.
    if 3 < dx < 11 and 11.5 + ((dx - 7) / 2.6) ** 2 < y < 16.5 + ((dx - 7) / 4) ** 2: return 0
    if dx < 10 and 23.5 - dx * dx * .035 < y < 33 - dx * dx * .115: return 0
    if dx < 1.6 and 14 < y < 21: return 1
    return light((x - 20) / 19, (y - 18) / 26) * 1.25


def eye(x, y):
    # The eye painted on the bow of the ships.
    lid = 11.5 * (1 - ((x - 20) / 18.5) ** 2) if abs(x - 20) < 18.5 else 0
    d = math.hypot(x - 20, y - 20)
    if 0 < lid and abs(y - 20) < lid:
        if math.hypot(x - 17.5, y - 17.5) < 1.7: return 1
        if d < 4: return 0
        if d < 8.6: return .3 + .25 * light((x - 20) / 9, (y - 20) / 9)
        if d < 9.8: return 0
        return .9 if lid - abs(y - 20) > 1.6 else 1
    brow = 20 - 17 * (1 - ((x - 20) / 23) ** 2)
    if abs(x - 20) < 17 and abs(y - brow) < 1.5: return .75


def coins(x, y):
    # A pile, and one that stands in front of it.
    d = math.hypot(x - 28, y - 25)
    if d < 11:
        if d > 8.6: return light((x - 28) / 16, (y - 25) / 16) * 1.4
        # An owl, like on the coins of Athens.
        if min(math.hypot(x - 25.5, y - 23), math.hypot(x - 30.5, y - 23)) < 1.2: return 0
        if math.hypot(abs(x - 28) - 2.5, y - 23) < 2.6 or abs(x - 28) < 3.6 and 23 < y < 31: return 1
        return 0
    if d < 12.6: return 0
    row = (y - 7) % 5
    if 7 <= y < 37 and abs(x - 14 - (1.5 if (y - 7) // 5 % 2 else 0)) <= 11 and row < 3.7: return light((x - 14) / 13, (row - 1.8) / 4) * 1.2


VASE = profile((2, 7), (4.5, 7), (5.5, 4), (10, 4), (18, 12.5), (33, 4), (34, 7), (38, 7.5))


def amphora(x, y):
    v = pot(x, y, VASE)
    if v is not None:
        if 17 < y < 18 or 24 < y < 25: return 1
        # A painted band, with a zigzag.
        if 16 < y < 26: return 1 if 18 < y < 24 and abs(y - 21 - (abs((x - 20) % 6 - 3) - 1.5) * 1.3) < 1 else 0
        return v * 1.2
    for m in (-1, 1):
        if bar(x, y, 20 + m * 6, 5, 20 + m * 12, 6.5, 1.2) or bar(x, y, 20 + m * 12, 6.5, 20 + m * 11, 13.5, 1.2): return .95 if m < 0 else .6


def column(x, y):
    dx = abs(x - 20)
    if 2 <= y < 5 and dx <= 17 or 34 <= y < 38 and dx <= (12 if y < 36 else 14): return light((x - 20) / 26, 0) * 1.3
    # The two scrolls.
    d = math.hypot(dx - 11, y - 10.5)
    if d < 5.2: return 0 if 1.4 < d < 2.8 else light((x - 20) / 26, 0) * 1.3
    if 6 <= y < 10 and dx < 11: return light((x - 20) / 26, 0) * 1.1
    if 12 <= y < 33 and dx <= 9: return 0 if int(x - 11) % 4 == 3 else light((x - 20) / 11, 0) * 1.25


PICTURES = [moon, hourglass, shield, hammer, mask, eye, coins, amphora, column]

OUT.mkdir(parents=True, exist_ok=True)
for picture in PICTURES:
    gray = Image.new('L', (SIZE, SIZE))
    for y in range(SIZE):
        for x in range(SIZE):
            samples = [picture(x + (i + .5) / FINE, y + (j + .5) / FINE) or 0 for j in range(FINE) for i in range(FINE)]
            gray.putpixel((x, y), round(255 * min(1, sum(samples) / len(samples))))
    save(dots(gray), OUT / f'{picture.__name__}.png')

names = [picture.__name__ for picture in PICTURES]
(OUT / 'index.ts').write_text(
    '// Written by design/features/generate.py, in the order of the list.\n'
    + ''.join(f'import {name} from "./{name}.png";\n' for name in names)
    + f'\nexport const pictures = [{", ".join(names)}];\n'
)
