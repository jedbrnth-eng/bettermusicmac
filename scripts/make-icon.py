#!/usr/bin/env python3
# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"""Build the BetterMusicMac icon set (PNG, .icns, .ico, tray) from the artwork in docs/brand/.

Usage: python3 scripts/make-icon.py   (needs Pillow; .icns needs macOS iconutil)
Input:  docs/brand/icon-artwork.png (square artwork, full bleed, no corners)
Output: app/lib/assets/icon.png (1024), icon.icns, icon.ico, tray.png, trayTemplate.png (+@2x)

The artwork is placed on Apple's macOS icon grid: an 824 px rounded square centred in a 1024 px canvas, corner
radius 22.37 % of the side, with a soft drop shadow and a faint light rim, so it sits next to system icons in the Dock.
The menu-bar template is drawn in code (five rounded bars, the same shape as the artwork) because a template image
must be a flat black shape.
"""
import os
import shutil
import subprocess
from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = os.path.join(os.path.dirname(__file__), "..")
ART = os.path.join(ROOT, "docs", "brand", "icon-artwork.png")
OUT = os.path.join(ROOT, "app", "lib", "assets")
S = 1024
SS = 4  # supersample for smooth edges
SIDE = 824  # Apple macOS icon grid: body size inside the 1024 canvas
RADIUS = 0.2237  # corner radius as a share of the body side
ZOOM = float(os.environ.get("ICON_ZOOM", "1.18"))  # crop into the artwork so the subject fills the body


def rounded_mask(n, side, radius):
    m = Image.new("L", (n, n), 0)
    o = (n - side) / 2
    ImageDraw.Draw(m).rounded_rectangle([o, o, o + side, o + side], radius=side * radius, fill=255)
    return m


def build_icon():
    n = S * SS
    side = SIDE * SS
    art = Image.open(ART).convert("RGB")
    crop = int(min(art.size) / ZOOM)
    l, t = (art.width - crop) // 2, (art.height - crop) // 2
    art = art.crop((l, t, l + crop, t + crop)).resize((side, side), Image.Resampling.LANCZOS)
    body = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    o = (n - side) // 2
    body.paste(art, (o, o))
    mask = rounded_mask(n, side, RADIUS)
    body.putalpha(mask)
    # light rim: a thin inner stroke, brighter at the top
    rim = ImageChops.subtract(mask, mask.filter(ImageFilter.MinFilter(int(SS * 1.5) * 2 + 1)))
    fade = Image.linear_gradient("L").rotate(180).resize((n, n))
    rim = ImageChops.multiply(rim, fade.point(lambda v: int(40 + v * 0.35)))
    white = Image.new("RGBA", (n, n), (255, 255, 255, 0))
    white.putalpha(rim)
    body = Image.alpha_composite(body, white)
    # drop shadow under the body (macOS icons carry their own)
    sh = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    sm = Image.new("L", (n, n), 0)
    sm.paste(mask, (0, int(12 * SS)))
    sh.putalpha(sm.filter(ImageFilter.GaussianBlur(14 * SS)).point(lambda v: int(v * 0.32)))
    out = Image.alpha_composite(sh, body)
    return out.resize((S, S), Image.Resampling.LANCZOS)


def tray_template(px):
    n = px * 16
    m = Image.new("L", (n, n), 0)
    d = ImageDraw.Draw(m)
    heights = [0.42, 0.72, 1.0, 0.72, 0.42]  # the artwork's five bars
    w = n * 0.13
    gap = (n - 5 * w) / 4
    for i, h in enumerate(heights):
        x = i * (w + gap)
        hh = n * 0.92 * h
        y = (n - hh) / 2
        d.rounded_rectangle([x, y, x + w, y + hh], radius=w / 2, fill=255)
    img = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    img.putalpha(m)
    return img.resize((px, px), Image.Resampling.LANCZOS)


def main():
    os.makedirs(OUT, exist_ok=True)
    icon = build_icon()
    icon.save(os.path.join(OUT, "icon.png"), optimize=True)
    icon.resize((256, 256), Image.Resampling.LANCZOS).save(
        os.path.join(OUT, "icon.ico"), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    )
    iset = os.path.join(OUT, "_icon.iconset")
    os.makedirs(iset, exist_ok=True)
    for sz in (16, 32, 128, 256, 512):
        icon.resize((sz, sz), Image.Resampling.LANCZOS).save(os.path.join(iset, f"icon_{sz}x{sz}.png"))
        icon.resize((sz * 2, sz * 2), Image.Resampling.LANCZOS).save(os.path.join(iset, f"icon_{sz}x{sz}@2x.png"))
    subprocess.run(["iconutil", "-c", "icns", iset, "-o", os.path.join(OUT, "icon.icns")], check=True)
    shutil.rmtree(iset)
    tray_template(18).save(os.path.join(OUT, "trayTemplate.png"))
    tray_template(36).save(os.path.join(OUT, "trayTemplate@2x.png"))
    icon.resize((32, 32), Image.Resampling.LANCZOS).save(os.path.join(OUT, "tray.png"))
    print("icons written to", os.path.abspath(OUT))


if __name__ == "__main__":
    main()
