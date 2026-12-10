#!/usr/bin/env python3
# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"""Generate the BetterMusicMac icon set (PNG, .icns, .ico) with Pillow only.

Usage: python3 scripts/make-icon.py
Outputs into app/lib/assets/: icon.png (1024), icon.icns, icon.ico, tray.png, trayTemplate.png(+@2x)
"""
import os
import subprocess
import shutil
from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.join(os.path.dirname(__file__), "..", "app", "lib", "assets")
S = 1024
SS = 2  # supersample


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def gradient(size, c1, c2):
    g = Image.new("RGB", (size, size))
    px = g.load()
    for y in range(size):
        for x in range(size):
            t = (x * 0.35 + y * 0.65) / size
            px[x, y] = lerp(c1, c2, min(1, t))
    return g


def cloud_mask(size):
    m = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(m)
    u = size / 1024
    # cloud = 3 circles + base pill
    d.ellipse([200 * u, 430 * u, 500 * u, 730 * u], fill=255)
    d.ellipse([340 * u, 300 * u, 700 * u, 660 * u], fill=255)
    d.ellipse([560 * u, 400 * u, 830 * u, 670 * u], fill=255)
    d.rounded_rectangle([200 * u, 520 * u, 830 * u, 730 * u], radius=105 * u, fill=255)
    return m


def bars(size):
    m = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(m)
    u = size / 1024
    heights = [90, 170, 250, 170, 110, 200, 120]
    w, gap = 34, 30
    total = len(heights) * w + (len(heights) - 1) * gap
    x0 = (1024 - total) / 2 + 4
    cy = 590
    for i, h in enumerate(heights):
        x = x0 + i * (w + gap)
        d.rounded_rectangle([x * u, (cy - h / 2) * u, (x + w) * u, (cy + h / 2) * u], radius=w / 2 * u, fill=255)
    return m


def build_icon(size=S):
    n = size * SS
    bg = gradient(n, (24, 20, 58), (92, 46, 190)).convert("RGBA")
    # soft cyan glow top-left
    glow = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    ImageDraw.Draw(glow).ellipse([-n * 0.2, -n * 0.25, n * 0.7, n * 0.55], fill=(60, 220, 255, 90))
    bg = Image.alpha_composite(bg, glow.filter(ImageFilter.GaussianBlur(n * 0.12)))
    # cloud (white->lavender)
    cm = cloud_mask(n)
    cloud = gradient(n, (255, 255, 255), (206, 196, 255)).convert("RGBA")
    cloud.putalpha(cm)
    shadow = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    sh = Image.new("L", (n, n), 0)
    sh.paste(cm, (0, int(n * 0.015)))
    shadow.putalpha(sh.filter(ImageFilter.GaussianBlur(n * 0.02)).point(lambda v: int(v * 0.45)))
    bg = Image.alpha_composite(bg, shadow)
    bg = Image.alpha_composite(bg, cloud)
    # waveform cut into cloud
    wf = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    wcol = gradient(n, (42, 28, 108), (120, 60, 220)).convert("RGBA")
    wcol.putalpha(bars(n))
    bg = Image.alpha_composite(bg, wcol)
    # rounded-square mask (macOS-ish squircle approx)
    mask = Image.new("L", (n, n), 0)
    pad = int(n * 0.04)
    ImageDraw.Draw(mask).rounded_rectangle([pad, pad, n - pad, n - pad], radius=int(n * 0.225), fill=255)
    out = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    out.paste(bg, (0, 0), mask)
    return out.resize((size, size), Image.LANCZOS)


def tray_template(px):
    n = px * 8
    m = Image.new("L", (n, n), 0)
    cm = cloud_mask(n)
    b = bars(n)
    # black cloud with transparent waveform
    alpha = Image.eval(cm, lambda v: v)
    alpha = Image.composite(Image.new("L", (n, n), 0), alpha, b)
    img = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    img.putalpha(alpha)
    # crop to content box with margin
    bbox = img.getbbox()
    img = img.crop(bbox)
    side = max(img.size)
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    canvas.paste(img, ((side - img.width) // 2, (side - img.height) // 2))
    return canvas.resize((px, px), Image.LANCZOS)


def main():
    os.makedirs(OUT, exist_ok=True)
    icon = build_icon(S)
    icon.save(os.path.join(OUT, "icon.png"))
    icon.resize((256, 256), Image.LANCZOS).save(
        os.path.join(OUT, "icon.ico"), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    )
    # icns via iconutil
    iset = os.path.join(OUT, "_icon.iconset")
    os.makedirs(iset, exist_ok=True)
    for sz in (16, 32, 128, 256, 512):
        icon.resize((sz, sz), Image.LANCZOS).save(os.path.join(iset, f"icon_{sz}x{sz}.png"))
        icon.resize((sz * 2, sz * 2), Image.LANCZOS).save(os.path.join(iset, f"icon_{sz}x{sz}@2x.png"))
    subprocess.run(["iconutil", "-c", "icns", iset, "-o", os.path.join(OUT, "icon.icns")], check=True)
    shutil.rmtree(iset)
    tray_template(18).save(os.path.join(OUT, "trayTemplate.png"))
    tray_template(36).save(os.path.join(OUT, "trayTemplate@2x.png"))
    icon.resize((32, 32), Image.LANCZOS).save(os.path.join(OUT, "tray.png"))
    print("icons written to", os.path.abspath(OUT))


if __name__ == "__main__":
    main()
