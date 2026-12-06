"""Генерирует три демонстрационных изображения в папке samples/.

Разные форматы и жанры, чтобы было видно: «Крой» работает с любыми картинками.
  sample-01.png  1240x1754  полоса с панелями (комикс)
  sample-02.png  1600x1200  афиша (альбомная)
  sample-03.png  1400x1400  лист наклеек (квадрат)

Запуск:  python tools/make-samples.py
"""
from __future__ import annotations

import math
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "samples"

PAPER = (246, 241, 231)
INK = (26, 26, 28)
SPOT = (198, 71, 58)
SPOT_2 = (58, 84, 120)
SPOT_3 = (74, 122, 96)

FONT_DIR = Path(r"C:\Windows\Fonts")


def font(name: str, size: int) -> ImageFont.FreeTypeFont:
    path = FONT_DIR / name
    if not path.exists():
        path = FONT_DIR / "arial.ttf"
    return ImageFont.truetype(str(path), size)


def paper(w: int, h: int, seed: int = 4) -> Image.Image:
    img = Image.new("RGB", (w, h), PAPER)
    d = ImageDraw.Draw(img)
    random.seed(seed)
    for _ in range(int(w * h / 150)):
        x, y = random.randrange(w), random.randrange(h)
        v = random.randint(-8, 8)
        d.point((x, y), fill=tuple(max(0, min(255, c + v)) for c in PAPER))
    return img


def halftone(img: Image.Image, box, colour=(0, 0, 0), step=13, r=3.1, fade="right", tone=200):
    layer = Image.new("L", img.size, 0)
    d = ImageDraw.Draw(layer)
    x0, y0, x1, y1 = box
    for y in range(int(y0), int(y1), step):
        for x in range(int(x0), int(x1), step):
            t = 0.0
            if fade == "right":
                t = (x - x0) / max(1, (x1 - x0))
            elif fade == "bottom":
                t = (y - y0) / max(1, (y1 - y0))
            elif fade == "radial":
                cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
                t = min(1.0, math.hypot(x - cx, y - cy) / max(1, (x1 - x0) / 2))
            rr = r * (1 - t)
            if rr > 0.4:
                d.ellipse((x - rr, y - rr, x + rr, y + rr), fill=tone)
    layer = layer.filter(ImageFilter.GaussianBlur(0.3))
    img.paste(Image.new("RGB", img.size, colour), (0, 0), layer)


def frame(img: Image.Image, box, width=5):
    ImageDraw.Draw(img).rectangle(box, outline=INK, width=width)


def bubble(img: Image.Image, box, text, tail="bl", size=44, radius=34):
    d = ImageDraw.Draw(img)
    x0, y0, x1, y1 = box
    d.rounded_rectangle(box, radius=radius, fill=(255, 253, 247), outline=INK, width=4)
    tipx, tipy = (x0 + 46, y1 + 54) if tail == "bl" else (x1 - 46, y1 + 54)
    bx0 = x0 + 30 if tail == "bl" else x1 - 78
    d.polygon([(bx0, y1 - 16), (bx0 + 52, y1 - 16), (tipx, tipy)], fill=(255, 253, 247))
    d.line([(bx0, y1 - 16), (tipx, tipy)], fill=INK, width=4)
    d.line([(bx0 + 52, y1 - 16), (tipx, tipy)], fill=INK, width=4)
    f = font("segoeuib.ttf", size)
    lines = text.split("\n")
    total = sum(f.getbbox(l)[3] - f.getbbox(l)[1] + 10 for l in lines)
    y = (y0 + y1) / 2 - total / 2
    for line in lines:
        b = f.getbbox(line)
        d.text(((x0 + x1 - (b[2] - b[0])) / 2, y), line, font=f, fill=INK)
        y += (b[3] - b[1]) + 10


def character(img: Image.Image, cx, cy, scale=1.0, cheeks=False, shirt=SPOT_2):
    d = ImageDraw.Draw(img)
    r = 150 * scale
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(251, 236, 210), outline=INK, width=5)
    d.chord((cx - r, cy - r - 6, cx + r, cy + r * 0.55), 180, 360, fill=INK)
    ey = cy + r * 0.06
    for sx in (-1, 1):
        ex = cx + sx * r * 0.36
        d.ellipse((ex - 15, ey - 17, ex + 15, ey + 17), fill=(255, 255, 255), outline=INK, width=4)
        d.ellipse((ex - 7, ey - 4, ex + 7, ey + 10), fill=INK)
        d.ellipse((ex - 12, ey - 12, ex - 4, ey - 4), fill=(255, 255, 255))
    d.arc((cx - r * 0.30, cy + r * 0.30, cx + r * 0.30, cy + r * 0.72), 15, 165, fill=INK, width=5)
    if cheeks:
        for sx in (-1, 1):
            d.ellipse((cx + sx * r * 0.55 - 22, cy + r * 0.30, cx + sx * r * 0.55 + 22, cy + r * 0.42), fill=(228, 140, 132))
    d.rounded_rectangle(
        (cx - r * 1.5, cy + r * 1.02, cx + r * 1.5, cy + r * 1.9),
        radius=int(46 * scale), fill=shirt, outline=INK, width=5,
    )


def speed_lines(img: Image.Image, box, count=26):
    d = ImageDraw.Draw(img)
    x0, y0, x1, y1 = box
    random.seed(11)
    for _ in range(count):
        y = random.randrange(int(y0) + 8, int(y1) - 8)
        x = random.randrange(int(x0), int(x0) + int((x1 - x0) * 0.45))
        ln = random.randint(60, 300)
        d.line((x, y, x + ln, y - random.randint(-6, 6)), fill=INK, width=random.choice([2, 3, 3, 4]))


# ---------------------------------------------------------------- sample-01

def sample_page() -> Image.Image:
    """Полоса с панелями — классический «комиксовый» случай."""
    W, H = 1240, 1754
    m = 88
    img = paper(W, H)
    d = ImageDraw.Draw(img)

    top = (m, m, W - m, m + 470)
    d.rectangle(top, fill=(232, 226, 213))
    random.seed(7)
    base = top[3] - 20
    for i in range(16):
        bw = random.randint(38, 86)
        bh = random.randint(90, 300)
        bx = m + 24 + i * ((W - 2 * m - 48) / 16)
        d.rectangle((bx, base - bh, bx + bw, base), fill=(196, 191, 181), outline=INK, width=3)
        for wy in range(int(base - bh) + 18, base - 20, 34):
            for wx in range(int(bx) + 10, int(bx + bw) - 14, 24):
                if random.random() < 0.45:
                    d.rectangle((wx, wy, wx + 10, wy + 14), fill=SPOT if random.random() < 0.3 else (90, 88, 84))
    d.ellipse((W - m - 210, m + 40, W - m - 90, m + 160), fill=SPOT)
    halftone(img, (m, top[3] - 120, W - m, top[3]), step=12, r=2.6, fade="bottom")
    frame(img, top)

    left = (m, m + 512, m + 500, m + 512 + 620)
    right = (m + 536, m + 512, W - m, m + 512 + 620)
    d.rectangle(left, fill=(241, 236, 226))
    character(img, (left[0] + left[2]) / 2, left[1] + 300, scale=0.92, cheeks=True)
    bubble(img, (left[0] + 54, left[1] + 40, left[2] - 40, left[1] + 168), "Привет!", size=46)
    frame(img, left)

    d.rectangle(right, fill=(46, 52, 62))
    speed_lines(img, right, count=22)
    character(img, (right[0] + right[2]) / 2 + 40, right[1] + 330, scale=0.78)
    frame(img, right)

    f = font("segoeui.ttf", 26)
    d.text((m, H - 58), "1 / 12", font=f, fill=(120, 116, 108))
    return img


# ---------------------------------------------------------------- sample-02

def sample_poster() -> Image.Image:
    """Афиша: крупные формы и текст — альбомный формат."""
    W, H = 1600, 1200
    img = Image.new("RGB", (W, H), (243, 232, 214))
    d = ImageDraw.Draw(img)

    # фоновая полоса
    d.rectangle((0, H - 210, W, H), fill=(36, 41, 48))

    cx, cy, r = 520, 520, 330
    # лучи
    for i in range(28):
        a = i * (math.tau / 28)
        r0 = r + 26
        r1 = r + (120 if i % 2 == 0 else 74)
        d.line(
            (cx + math.cos(a) * r0, cy + math.sin(a) * r0, cx + math.cos(a) * r1, cy + math.sin(a) * r1),
            fill=SPOT, width=6,
        )
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=SPOT, outline=INK, width=6)
    # лицо «солнца»
    for sx in (-1, 1):
        ex = cx + sx * 108
        d.ellipse((ex - 30, cy - 60, ex + 30, cy + 8), fill=(255, 253, 247))
        d.ellipse((ex - 13, cy - 38, ex + 13, cy - 8), fill=INK)
    d.arc((cx - 130, cy + 10, cx + 130, cy + 190), 15, 165, fill=INK, width=9)
    # щёки
    for sx in (-1, 1):
        d.ellipse((cx + sx * 190 - 34, cy + 40, cx + sx * 190 + 34, cy + 84), fill=(226, 122, 110))

    # заголовок
    f1 = font("segoeuib.ttf", 168)
    f2 = font("segoeuib.ttf", 64)
    f3 = font("segoeui.ttf", 34)
    d.text((980, 300), "ЛЕТО", font=f1, fill=INK)
    d.text((986, 480), "в городе", font=f2, fill=(96, 92, 84))
    d.line((986, 590, 1440, 590), fill=INK, width=5)
    d.text((986, 620), "музыка · еда · тень", font=f3, fill=(96, 92, 84))
    d.text((986, 670), "12 — 24 августа", font=f3, fill=(96, 92, 84))

    # нижняя плашка
    d.text((120, H - 150), "ВХОД СВОБОДНЫЙ", font=font("segoeuib.ttf", 54), fill=(243, 232, 214))
    d.text((1200, H - 138), "парк «Южный»", font=font("segoeui.ttf", 40), fill=(180, 190, 186))

    halftone(img, (860, 150, W - 90, 260), colour=(0, 0, 0), step=11, r=2.2, fade="radial", tone=120)
    return img


# ---------------------------------------------------------------- sample-03

def sticker_sheet() -> Image.Image:
    """Лист наклеек: шесть готовых значков — видно, что резать можно пачкой."""
    S = 1400
    img = Image.new("RGB", (S, S), (247, 243, 234))
    d = ImageDraw.Draw(img)

    # точечная подложка «силиконизированной бумаги»
    for y in range(0, S, 26):
        for x in range(0, S, 26):
            d.ellipse((x, y, x + 3, y + 3), fill=(236, 230, 218))

    tile = 340
    gap = 60
    mx = (S - (tile * 3 + gap * 2)) // 2
    my = (S - (tile * 2 + gap)) // 2

    icons = [icon_cat, icon_star, icon_cup, icon_planet, icon_heart, icon_leaf]
    for i, draw_icon in enumerate(icons):
        col, row = i % 3, i // 3
        x = mx + col * (tile + gap)
        y = my + row * (tile + gap)
        d.rounded_rectangle((x, y, x + tile, y + tile), radius=44, fill=(255, 253, 248), outline=(214, 205, 190), width=3)
        draw_icon(d, x + tile / 2, y + tile / 2, tile * 0.30)

    f = font("segoeui.ttf", 30)
    d.text((mx, S - my + 18), "лист наклеек · 6 значков", font=f, fill=(140, 134, 124))
    return img


def icon_cat(d, cx, cy, r):
    d.polygon([(cx - r, cy - r * 0.55), (cx - r * 0.55, cy - r * 0.92), (cx - r * 0.30, cy - r * 0.42)], fill=SPOT, outline=INK, width=4)
    d.polygon([(cx + r, cy - r * 0.55), (cx + r * 0.55, cy - r * 0.92), (cx + r * 0.30, cy - r * 0.42)], fill=SPOT, outline=INK, width=4)
    d.ellipse((cx - r, cy - r * 0.6, cx + r, cy + r * 0.85), fill=SPOT, outline=INK, width=5)
    for sx in (-1, 1):
        ex = cx + sx * r * 0.38
        d.ellipse((ex - 13, cy - r * 0.12, ex + 13, cy + r * 0.14), fill=INK)
        d.ellipse((ex - 6, cy - r * 0.05, ex + 2, cy + r * 0.03), fill=(255, 255, 255))
    d.polygon([(cx - 12, cy + r * 0.26), (cx + 12, cy + r * 0.26), (cx, cy + r * 0.42)], fill=INK)
    for sx in (-1, 1):
        for k in range(2):
            y = cy + r * (0.18 + k * 0.20)
            d.line((cx + sx * r * 0.42, y, cx + sx * (r * 0.95), y - 10), fill=INK, width=4)


def icon_star(d, cx, cy, r):
    pts = []
    for i in range(10):
        a = -math.pi / 2 + i * math.pi / 5
        rr = r if i % 2 == 0 else r * 0.44
        pts.append((cx + math.cos(a) * rr, cy + math.sin(a) * rr))
    d.polygon(pts, fill=(226, 178, 74), outline=INK, width=5)
    d.ellipse((cx - r * 0.30, cy - r * 0.22, cx - r * 0.02, cy + r * 0.06), fill=(255, 255, 255, 120))


def icon_cup(d, cx, cy, r):
    d.rounded_rectangle((cx - r * 0.72, cy - r * 0.45, cx + r * 0.42, cy + r * 0.72), radius=22, fill=(255, 253, 248), outline=INK, width=5)
    d.rounded_rectangle((cx - r * 0.72, cy - r * 0.45, cx + r * 0.42, cy - r * 0.10), radius=16, fill=SPOT, outline=INK, width=5)
    d.arc((cx + r * 0.34, cy - r * 0.28, cx + r * 0.86, cy + r * 0.28), 270, 90, fill=INK, width=8)
    for k in (-1, 0, 1):
        x = cx + k * r * 0.32
        d.line((x, cy - r * 0.78, x + 6, cy - r * 1.02), fill=(120, 116, 108), width=5)
    d.line((cx - r * 0.95, cy + r * 0.86, cx + r * 0.65, cy + r * 0.86), fill=INK, width=5)


def icon_planet(d, cx, cy, r):
    d.ellipse((cx - r * 0.78, cy - r * 0.78, cx + r * 0.78, cy + r * 0.78), fill=SPOT_2, outline=INK, width=5)
    d.arc((cx - r * 0.34, cy - r * 0.60, cx + r * 0.10, cy - r * 0.10), 200, 340, fill=(255, 255, 255), width=6)
    d.ellipse((cx - r * 1.18, cy - r * 0.26, cx + r * 1.18, cy + r * 0.30), outline=INK, width=6)
    d.arc((cx - r * 1.18, cy - r * 0.26, cx + r * 1.18, cy + r * 0.30), 0, 180, fill=(226, 178, 74), width=6)


def icon_heart(d, cx, cy, r):
    d.ellipse((cx - r * 0.62, cy - r * 0.62, cx + r * 0.02, cy + r * 0.06), fill=SPOT, outline=INK, width=5)
    d.ellipse((cx - r * 0.02, cy - r * 0.62, cx + r * 0.62, cy + r * 0.06), fill=SPOT, outline=INK, width=5)
    d.polygon([(cx - r * 0.60, cy - r * 0.16), (cx + r * 0.60, cy - r * 0.16), (cx, cy + r * 0.78)], fill=SPOT, outline=INK, width=5)
    d.polygon([(cx - r * 0.56, cy - r * 0.20), (cx + r * 0.56, cy - r * 0.20), (cx, cy + r * 0.72)], fill=SPOT)


def icon_leaf(d, cx, cy, r):
    d.ellipse((cx - r * 0.75, cy - r * 0.85, cx + r * 0.75, cy + r * 0.55), fill=SPOT_3, outline=INK, width=5)
    d.line((cx - r * 0.45, cy + r * 0.78, cx + r * 0.30, cy - r * 0.50), fill=INK, width=5)
    d.line((cx - r * 0.20, cy + r * 0.20, cx + r * 0.10, cy + r * 0.02), fill=INK, width=4)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for name in ("page-01.png", "page-02.png", "page-03.png"):
        stale = OUT / name
        if stale.exists():
            stale.unlink()

    jobs = [
        ("sample-01.png", sample_page),
        ("sample-02.png", sample_poster),
        ("sample-03.png", sticker_sheet),
    ]
    for name, fn in jobs:
        img = fn()
        path = OUT / name
        img.save(path, optimize=True)
        print(f"  {path.name}  {img.size[0]}x{img.size[1]}  {path.stat().st_size // 1024} КБ")


if __name__ == "__main__":
    main()
