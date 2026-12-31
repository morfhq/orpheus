"""Turns a photo cut out on black into light dots. Shared by hero/ and statues/."""
from PIL import Image, ImageChops, ImageFilter

DOT = (0xed, 0xed, 0xed)
DARK = (0x0a, 0x0a, 0x0a)
B = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]


def tone(path, width, black, white, gamma, shade, fade=0):
    """The photo in grays, one pixel per dot.

    width: dots across. black, white: gray levels that become no dots and all dots.
    gamma: above 1 darkens the middle. shade: light left on the (left, right) sides.
    fade: rows at the bottom that fade out, for a photo that cuts the figure.
    """
    photo = Image.open(path).convert('L')
    small = photo.resize((width, round(photo.height * width / photo.width)), Image.LANCZOS)
    # Dots blur the folds and the curls: sharpen them first.
    small = small.filter(ImageFilter.UnsharpMask(radius=1.5, percent=90, threshold=0))
    small = small.point([round(255 * min(1, max(0, (v - black) / (white - black))) ** gamma) for v in range(256)])
    left, right = shade
    side = Image.new('L', (width, 1))
    side.putdata([round(127 * (left + (right - left) * x / width)) for x in range(width)])
    small = ImageChops.multiply(small, side.resize(small.size)).point(lambda v: min(255, v * 2))
    rows = Image.new('L', (1, small.height))
    rows.putdata([round(255 * min(1, (small.height - y) / (fade + 1))) for y in range(small.height)])
    return ImageChops.multiply(small, rows.resize(small.size))


def dots(gray):
    """1 where there is a dot, 0 elsewhere."""
    limits = Image.new('L', gray.size)
    limits.putdata([round((B[y % 4][x % 4] + .5) * 16) for y in range(gray.height) for x in range(gray.width)])
    return ImageChops.subtract(gray, limits).point(lambda v: 1 if v else 0)


def save(lit, path, solid=None):
    """A PNG with one color for the dots, on a transparent background.

    solid: where the image hides what is behind it.
    """
    image = Image.new('P', lit.size)
    image.putpalette((0, 0, 0) + DOT + DARK)
    if solid: image.paste(2, (0, 0), solid)
    image.paste(1, (0, 0), lit.point(lambda v: 255 if v else 0))
    image.save(path, bits=2 if solid else 1, transparency=0, optimize=True)
