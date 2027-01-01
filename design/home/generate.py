"""Draws the Orpheus behind the home screen of the app into app/src/assets/.

The photo of ../statues, drawn as the strings of a lyre: upright lines that
get thicker where the marble catches the light. Needs Pillow.
Run from anywhere: python3 design/home/generate.py
"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
OUT = HERE.parent.parent / 'app' / 'src' / 'assets' / 'orpheus.png'
sys.path.append(str(HERE.parent))
from dither import DOT, tone

WIDTH = 1440  # Shown at half of this, so a line stays sharp on any screen.
STEP = 10  # From one string to the next.
FINE = 4  # Samples across a pixel.

light = tone(HERE.parent / 'statues' / 'sources' / 'orpheus.jpg', WIDTH,
             black=34, white=232, gamma=1.45, shade=(1.05, .7), fade=300)
wide = Image.new('L', (light.width * FINE, light.height))
draw = ImageDraw.Draw(wide)
for x in range(STEP // 2, light.width, STEP):
    for y in range(light.height):
        half = STEP * .4 * light.getpixel((x, y)) / 255
        if half > .4: draw.line([((x - half) * FINE, y), ((x + half) * FINE, y)], fill=255)
alpha = wide.resize(light.size, Image.BOX)
# 16 levels are enough for the edges and make the file a third of the size.
alpha = alpha.point(lambda v: round(v / 17) * 17)
alpha = alpha.crop(alpha.getbbox())
image = Image.new('P', alpha.size)
image.putpalette(DOT * 16)
image.putdata([v // 17 for v in alpha.getdata()])
image.save(OUT, bits=4, transparency=bytes(level * 17 for level in range(16)), optimize=True)
print(OUT, image.size, OUT.stat().st_size)
