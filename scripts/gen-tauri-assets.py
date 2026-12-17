"""Tauri ikon kaynağı ve NSIS yükleyici görsellerini uygulamanın logo glifinden üretir.

Kullanım (proje kökünde):
    python scripts/gen-tauri-assets.py
    npx tauri icon src-tauri/icons/source.png   # ikon setini (ico/png/icns) yeniden üretir

Logo: src/renderer/app/core.js -> P.logo  ("M2.5 6.5 7 18l5-9.5L17 18l4.5-11.5", 24 birimlik kutu)
Renkler: src/renderer/css/tokens.css (Gece Seansı) — zemin neutral-1/2, aksan tungsten accent-9.
"""
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
ICONS = os.path.join(ROOT, 'src-tauri', 'icons')
INSTALLER = os.path.join(ROOT, 'src-tauri', 'installer')

BG = (14, 17, 23)            # --raw-neutral-2
BG_DEEP = (8, 10, 15)        # --raw-neutral-1
ACCENT = (220, 148, 21)      # --raw-accent-9 (koyu tema)
ACCENT_LIGHT = (180, 120, 13)  # --raw-accent-9 (açık tema; beyaz zeminde)
FG = (235, 237, 240)         # --raw-neutral-12
FG_MUTED = (171, 172, 175)   # --raw-neutral-11
INK = (20, 22, 25)           # açık tema --raw-neutral-12

LOGO = [(2.5, 6.5), (7, 18), (12, 8.5), (17, 18), (21.5, 6.5)]
SS = 4  # süper örnekleme


def font(size, bold=True):
    name = 'seguisb.ttf' if bold else 'segoeui.ttf'
    return ImageFont.truetype(os.path.join(os.environ.get('WINDIR', 'C:/Windows'), 'Fonts', name), size)


def draw_logo(draw, cx, cy, box, width, color):
    """24 birimlik logo yolunu (cx, cy) merkezli `box` piksellik kareye çizer."""
    s = box / 24.0
    # Glifin görsel sınırları x 2.5–21.5, y 6.5–18 → dikeyde ortala
    pts = [(cx + (x - 12) * s, cy + (y - 12.25) * s) for x, y in LOGO]
    draw.line(pts, fill=color, width=int(width), joint='curve')
    r = width / 2.0
    for x, y in (pts[0], pts[-1]):
        draw.ellipse((x - r, y - r, x + r, y + r), fill=color)


def rounded_gradient(size, radius, top, bottom):
    w, h = size
    grad = Image.new('RGB', (1, h))
    for y in range(h):
        t = y / max(1, h - 1)
        grad.putpixel((0, y), tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3)))
    grad = grad.resize((w, h))
    mask = Image.new('L', (w, h), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, w - 1, h - 1), radius=radius, fill=255)
    out = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    out.paste(grad, (0, 0), mask)
    return out


def app_icon():
    n = 1024 * SS
    im = rounded_gradient((n, n), int(n * 0.22), (22, 26, 34), BG_DEEP)
    d = ImageDraw.Draw(im)
    draw_logo(d, n / 2, n / 2, n * 0.80, n * 0.085, ACCENT + (255,))
    im = im.resize((1024, 1024), Image.LANCZOS)
    im.save(os.path.join(ICONS, 'source.png'))


def sidebar():
    """Hoş geldin / bitiş sayfası: 164x314, koyu zemin, logo + ad."""
    w, h = 164 * SS, 314 * SS
    im = Image.new('RGB', (w, h), BG)
    d = ImageDraw.Draw(im)
    # üstten aşağı hafif koyulaşan zemin
    for y in range(h):
        t = y / (h - 1)
        c = tuple(int(BG[i] + (BG_DEEP[i] - BG[i]) * t) for i in range(3))
        d.line([(0, y), (w, y)], fill=c)
    # sağ kenarda ince ayraç (beyaz içerik alanından ayrılsın)
    d.rectangle((w - SS, 0, w, h), fill=(30, 34, 42))
    pad = 22 * SS
    draw_logo(d, pad + 20 * SS, 62 * SS, 44 * SS, 4.2 * SS, ACCENT)
    d.text((pad, 102 * SS), 'Watchflow', font=font(23 * SS), fill=FG)
    d.text((pad, 134 * SS), 'Film · Dizi · Anime', font=font(11 * SS, bold=False), fill=FG_MUTED)
    # alt: tungsten çizgi vurgusu
    d.rectangle((pad, h - 34 * SS, pad + 28 * SS, h - 34 * SS + 3 * SS), fill=ACCENT)
    im = im.resize((164, 314), Image.LANCZOS)
    im.save(os.path.join(INSTALLER, 'sidebar.bmp'))


def header():
    """Sayfa başlığı: 150x57, NSIS başlık alanı beyaz olduğu için açık zemin."""
    w, h = 150 * SS, 57 * SS
    im = Image.new('RGB', (w, h), (255, 255, 255))
    d = ImageDraw.Draw(im)
    draw_logo(d, 32 * SS, h / 2, 30 * SS, 3.2 * SS, ACCENT_LIGHT)
    f = font(17 * SS)
    tb = d.textbbox((0, 0), 'Watchflow', font=f)
    d.text((54 * SS, (h - (tb[3] - tb[1])) / 2 - tb[1]), 'Watchflow', font=f, fill=INK)
    im = im.resize((150, 57), Image.LANCZOS)
    im.save(os.path.join(INSTALLER, 'header.bmp'))


if __name__ == '__main__':
    os.makedirs(ICONS, exist_ok=True)
    os.makedirs(INSTALLER, exist_ok=True)
    app_icon()
    sidebar()
    header()
    print('source.png, sidebar.bmp, header.bmp üretildi')
