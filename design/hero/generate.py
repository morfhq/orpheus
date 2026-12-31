"""Draws the landing page hero into site/src/assets/hero/: gods around a lyre.

One image pixel is one dot. The page stacks the layers around the middle of the
scene and scales them by whole numbers. The photos and the masks of the agents'
logos are in sources/. Needs Pillow.
Run from anywhere: python3 design/hero/generate.py
"""
import math, random, sys
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFilter

HERE = Path(__file__).resolve().parent
OUT = HERE.parent.parent / 'site' / 'src' / 'assets' / 'hero'
sys.path.append(str(HERE.parent))
from dither import dots, save, tone

W, H = 1440, 300
MID = W // 2
random.seed(7)


def noise(x, y, s):
    def h(i, j): return random.Random(i * 7919 + j * 104729).random()
    i, j = int(x // s), int(y // s)
    fx, fy = x / s - i, y / s - j
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy)
    return (h(i, j) * (1 - fx) + h(i + 1, j) * fx) * (1 - fy) + (h(i, j + 1) * (1 - fx) + h(i + 1, j + 1) * fx) * fy


def clouds(level):
    """Soft noise, drawn at a quarter of the size. level(x, y): how much of it shows."""
    small = Image.new('L', (W // 4, H // 4))
    small.putdata([
        round(255 * max(0, min(1, (noise(x, y * 2.2, 17) * .6 + noise(x, y * 2.2, 7) * .4 - .42) * 2.4)) * max(0, level(x * 4, y * 4)))
        for y in range(H // 4) for x in range(W // 4)
    ])
    return small.resize((W, H), Image.BICUBIC)


def edges(x):
    return min(1, x / 200, (W - x) / 200)


def sink(gray, top):
    """Fades a layer that starts at row `top` into the clouds below."""
    fade = Image.new('L', (1, gray.height))
    fade.putdata([round(255 * max(0, min(1, (H - 14 - top - y) / 60))) for y in range(gray.height)])
    return ImageChops.multiply(gray, fade.resize(gray.size))


OUT.mkdir(parents=True, exist_ok=True)
layers = {}


def layer(name, x, y, gray, solid=None):
    """Saves a layer whose corner is at (x, y), in dots from the middle and the top of the scene."""
    save(dots(gray), OUT / f'{name}.png', solid)
    layers[name] = x, y, *gray.size


sky = clouds(lambda x, y: .2 * edges(x) * min(1, y / 50) * max(0, 1 - y / 200))
layer('sky', -MID, 0, sky)

# Back to front: corner of each figure, in fours so that all the dots share a grid.
GODS = [
    ('athena', -388, 68, dict(width=172, black=45, white=225, gamma=1.6, shade=(.35, 1.1))),
    ('goddess', 212, 92, dict(width=190, black=45, white=235, gamma=1.6, shade=(1.15, .55))),
    ('zeus', -260, 64, dict(width=184, black=45, white=225, gamma=1.6, shade=(.4, 1.15))),
    ('hermes', 80, 72, dict(width=186, black=40, white=205, gamma=1.6, shade=(1.15, .4))),
]
for name, x, y, options in GODS:
    path = HERE / 'sources' / f'{name}.jpg'
    gray = tone(path, **options)
    # What the black around the figure doesn't reach is the figure, with its shadows.
    around = Image.open(path).convert('L').resize(gray.size, Image.LANCZOS).point(lambda v: 255 if v > 14 else 0)
    framed = Image.new('L', (gray.width + 2, gray.height + 2))
    framed.paste(around, (1, 1))
    ImageDraw.floodfill(framed, (0, 0), 128)
    mask = framed.point(lambda v: 0 if v == 128 else 255).crop((1, 1, gray.width + 1, gray.height + 1))
    size = (gray.width, min(gray.height, H - y))
    layer(name, x, y, sink(ImageChops.multiply(gray, mask), y).crop((0, 0, *size)), mask.crop((0, 0, *size)))

scene = Image.new('L', (W, H))
solid = Image.new('L', (W, H))
# The lyre, lit from the upper left.
S = 1.95
TOP = 62


def at(x, y):
    return MID + x * S, TOP + (y - 14) * S


def bezier(p0, p1, p2, p3, n=50):
    return [tuple((1 - t) ** 3 * p0[i] + 3 * (1 - t) ** 2 * t * p1[i] + 3 * (1 - t) * t * t * p2[i] + t ** 3 * p3[i] for i in (0, 1)) for t in (s / n for s in range(n + 1))]


def light(nx, ny):
    nz = math.sqrt(max(0, 1 - nx * nx - ny * ny))
    return max(0, -.55 * nx - .5 * ny + .67 * nz) ** 1.5


def put(x, y, v):
    # Veins, so that it looks like the marble of the others.
    vein = 1 - .3 * noise(x * 1.3, y * .8, 5)
    scene.putpixel((x, y), round(255 * min(1, (.05 + v * 1.1) * vein)))
    solid.putpixel((x, y), 255)


def tube(points, widths):
    """A round bar along the points."""
    nearest = {}
    for (px, py), r in zip(points, widths):
        for y in range(int(py - r), int(py + r) + 2):
            for x in range(int(px - r), int(px + r) + 2):
                nx, ny = (x - px) / r, (y - py) / r
                d = nx * nx + ny * ny
                if d <= 1 and (d < nearest.get((x, y), (2,))[0]): nearest[x, y] = d, nx, ny
    for (x, y), (_, nx, ny) in nearest.items(): put(x, y, light(nx, ny))


for m in (-1, 1):
    arm = bezier((17, 98), (48, 86), (40, 54), (26, 40)) + bezier((26, 40), (16, 30), (22, 16), (36, 14))[1:]
    tube([at(m * x, y) for x, y in arm], [13.5 - 6 * i / len(arm) for i in range(len(arm))])
YOKE = round(at(0, 38)[1])
tube([(MID + x, YOKE) for x in range(-64, 65)], [6.5] * 129)
for m in (-1, 1): tube([(MID + m * 66, YOKE)], [9])
# The sound box: half of a bowl.
BOX = round(at(0, 92)[1])
for y in range(BOX, BOX + 46):
    t = (y - BOX) / 46
    half = round(58 * math.sqrt(1 - (t * .9) ** 2))
    for x in range(MID - half, MID + half + 1):
        nx = (x - MID) / (half + 1)
        put(x, y, light(nx * .95, t * .75 - .2) if t > .09 else .95)
STRINGS = range(YOKE + 6, BOX + 12)
ImageDraw.Draw(scene).rectangle((MID - 32, BOX + 11, MID + 32, BOX + 14), fill=20)

frame = (MID - 100, 0, MID + 100, H)
layer('lyre', -100, 0, sink(scene, 0).crop(frame), solid.crop(frame))
layer('mist', -MID, 0, clouds(lambda x, y: .5 * edges(x) * max(0, min(1, (y - 225) / 40)) * max(0, min(1, (H - y) / 30))))

# Stars, away from the clouds. Two layers, so that they twinkle in turns.
busy = sky.filter(ImageFilter.MaxFilter(5))
for name in ('stars1', 'stars2'):
    stars = Image.new('L', (W, H))
    for _ in range(170):
        x, y = random.randrange(W), random.randrange(200)
        if busy.getpixel((x, y)) < 8:
            stars.putpixel((x, y), 1)
            if random.random() < .12:
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    if 0 <= x + dx < W and 0 <= y + dy < H: stars.putpixel((x + dx, y + dy), 1)
    save(stars, OUT / f'{name}.png')

# The string that lights up when it's your turn, straight and plucked: the only color here.
for name, bend in (('stringA', 0), ('stringB', 3)):
    string = Image.new('RGBA', (24, len(STRINGS)))
    glow = Image.new('L', string.size)
    for y in range(string.height):
        x = 11 + round(bend * math.sin(math.pi * y / string.height))
        for dx in range(-9, 11): glow.putpixel((max(0, min(23, x + dx)), y), round(130 * max(0, 1 - abs(dx - .5) / 9)))
        string.putpixel((x, y), (0xff, 0x8a, 0x3d, 255)); string.putpixel((x + 1, y), (0xff, 0xb3, 0x7a, 255))
    around = dots(glow)
    for y in range(string.height):
        for x in range(24):
            if around.getpixel((x, y)) and not string.getpixel((x, y))[3]: string.putpixel((x, y), (0x7a, 0x42, 0x20, 255))
    string.quantize(4).save(OUT / f'{name}.png', optimize=True)

# The other strings, straight and plucked: the page plays them.
for name, bend in (('cord', 0), ('cordBent', 3)):
    cord = Image.new('L', (12, BOX - YOKE - 6))
    for y in range(cord.height): cord.putpixel((5 + round(bend * math.sin(math.pi * y / cord.height)), y), 1)
    save(cord, OUT / f'{name}.png')

# The agents, as coins.
R = 24
for name in ('claude', 'codex', 'antigravity', 'opencode'):
    coin = Image.new('L', (R * 2, R * 2))
    for y in range(R * 2):
        for x in range(R * 2):
            nx, ny = (x + .5 - R) / R, (y + .5 - R) / R
            d = math.hypot(nx, ny)
            if d < 1: coin.putpixel((x, y), round(255 * (.9 * light(nx * .8, ny * .8) + .25 if d > .88 else .3 * light(nx, ny))))
    logo = Image.open(HERE / 'sources' / f'logo-{name}.png').resize((27, 27), Image.LANCZOS).point(lambda v: 255 if v > 127 else 0)
    # A dark edge keeps the logo apart from the coin.
    coin.paste(0, (R - 15, R - 15), ImageChops.lighter(Image.new('L', (31, 31)), logo.resize((27, 27)).crop((-2, -2, 29, 29)).filter(ImageFilter.MaxFilter(3))))
    coin.paste(255, (R - 13, R - 13), logo)
    save(dots(coin), OUT / f'{name}.png')

note = Image.new('L', (5, 6))
note.putdata([int(c == '#') for row in ('..##.', '..#.#', '..#..', '..#..', '###..', '###..') for c in row])
save(note, OUT / 'note.png')

(OUT / 'layers.ts').write_text(
    '// Written by design/hero/generate.py. x and y are in dots, from the middle and the top of the scene.\n'
    + ''.join(f'import {name} from "./{name}.png";\n' for name in layers)
    + '\nexport const layers = {\n'
    + ''.join(f'  {name}: {{ src: {name}, x: {x}, y: {y}, w: {w}, h: {h} }},\n' for name, (x, y, w, h) in layers.items())
    + '};\n'
)
