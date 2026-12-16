#!/usr/bin/env python3
"""EnvForge icon by A.R.J. Clean flat 2D, transparent outside the frame,
glossy black only inside, gold braces around a vivid red dollar sign
(the ${VAR} environment reference), gold underscore bar.
No white or off-white anywhere. The frame occupies about 75% of the canvas
so circle, squircle, and rounded launcher masks never crop it."""
from PIL import Image, ImageDraw, ImageFont, ImageChops
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
S = 4096  # supersample canvas, downscaled for clean edges
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
u = S / 512.0

def rr(box, r, **kw): d.rounded_rectangle([v * u for v in box], radius=r * u, **kw)

# Frame: glossy black rounded square with a gold rim, inset to ~75% (64..448).
rr([64, 64, 448, 448], 88, fill=(10, 10, 12, 255))
rr([64, 64, 448, 448], 88, outline=(212, 160, 32, 255), width=int(9 * u))
# Gloss: soft diagonal sheen, clipped strictly inside the frame.
# Alpha-composite the clipped sheen; pasting with a mask would replace the
# frame's alpha with the sheen's near-zero alpha and erase the frame fill.
sheen = Image.new("RGBA", (S, S), (0, 0, 0, 0))
ImageDraw.Draw(sheen).polygon(
    [(96 * u, 448 * u), (300 * u, 64 * u), (410 * u, 64 * u), (210 * u, 448 * u)],
    fill=(255, 205, 80, 14))
mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle([72 * u, 72 * u, 440 * u, 440 * u], radius=82 * u, fill=255)
sheen.putalpha(ImageChops.multiply(sheen.getchannel("A"), mask))
img.alpha_composite(sheen)
d = ImageDraw.Draw(img)

FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
GOLD = (230, 178, 45, 255)
RED = (216, 28, 40, 255)

def glyph(ch, cx, cy, size, color):
    font = ImageFont.truetype(FONT, int(size * u))
    bbox = d.textbbox((0, 0), ch, font=font)
    w, h = bbox[2] - bbox[0], bbox[3] - bbox[1]
    d.text((cx * u - w / 2 - bbox[0], cy * u - h / 2 - bbox[1]), ch, font=font, fill=color)

# ${ } — the environment-variable reference, bold and readable at 32 px.
glyph("{", 150, 238, 250, GOLD)
glyph("$", 256, 238, 235, RED)
glyph("}", 362, 238, 250, GOLD)
# Gold underscore bar, like a terminal prompt cursor.
rr([186, 372, 326, 394], 11, fill=GOLD)

master = img.resize((1024, 1024), Image.LANCZOS)
master.save(os.path.join(ROOT, "icon-1024.png"))
for size, name in [(512, "icon-512.png"), (192, "icon-192.png"),
                   (180, "apple-touch-icon.png"), (512, "icon-maskable-512.png")]:
    master.resize((size, size), Image.LANCZOS).save(os.path.join(ROOT, name))
master.resize((64, 64), Image.LANCZOS).save(
    os.path.join(ROOT, "favicon.ico"), sizes=[(16, 16), (32, 32), (48, 48), (64, 64)])

# Framing contact sheet: circle / squircle / rounded masks plus small sizes,
# on a mid-gray backdrop so transparency and cropping are visible.
sheet = Image.new("RGB", (1400, 900), (70, 70, 78))
sd = ImageDraw.Draw(sheet)
def masked(size, shape):
    im = master.resize((size, size), Image.LANCZOS)
    m = Image.new("L", (size, size), 0)
    md = ImageDraw.Draw(m)
    if shape == "circle": md.ellipse([0, 0, size, size], fill=255)
    elif shape == "squircle": md.rounded_rectangle([0, 0, size, size], radius=int(size * 0.36), fill=255)
    else: md.rounded_rectangle([0, 0, size, size], radius=int(size * 0.22), fill=255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(im, (0, 0), m)
    return out
x = 40
for shape in ["circle", "squircle", "rounded"]:
    sheet.paste(masked(300, shape), (x, 40), masked(300, shape))
    sd.text((x + 90, 355), shape, fill=(240, 220, 160))
    x += 340
x = 40
for size in [192, 128, 96, 64, 48, 32]:
    im = master.resize((size, size), Image.LANCZOS)
    sheet.paste(im, (x, 460), im)
    sd.text((x, 470 + size), f"{size}px", fill=(240, 220, 160))
    x += size + 60
sheet.save(os.path.join(ROOT, "icon-contact-sheet.png"))
print("icons written")
