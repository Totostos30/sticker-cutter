"""Сборка иконки приложения и знака для интерфейса из SVG-пакета (вариант 27).

Запуск:
  python tools/make_app_icon.py <полный.png> <упрощённый.png>   # полностью
  python tools/make_app_icon.py                                  # только знак и фавикон

Мелкие размеры ICO (16–32 px) берутся из упрощённого знака, крупные — из полного.
"""
from __future__ import annotations

import re
import struct
import sys
from pathlib import Path

from PIL import Image

from make_logo_27 import CARD, FOLD, INK, K_STROKES, PAPER, CEL

ROOT = Path(__file__).resolve().parent.parent
LOGO = ROOT / "logos" / "kroy-27"
ASSETS = ROOT / "assets"
LOGOS = ASSETS / "logo"


def write_ico(path: Path, images: dict[int, Image.Image]) -> None:
    """ICO с PNG-содержимым: каждый размер из своего источника."""
    entries = []
    offset = 6 + 16 * len(images)
    for size in sorted(images):
        tmp = path.with_suffix(f".{size}.png")
        images[size].resize((size, size), Image.LANCZOS).save(tmp, format="PNG", optimize=True)
        data = tmp.read_bytes()
        tmp.unlink()
        side = 0 if size >= 256 else size
        entries.append((side, side, len(data), offset, data))
        offset += len(data)

    out = bytearray(struct.pack("<HHH", 0, 1, len(entries)))
    for side, _, length, off, _ in entries:
        out += struct.pack("<BBBBHHII", side, side, 0, 0, 1, 32, length, off)
    for *_, data in entries:
        out += data
    path.write_bytes(out)


def strip_defs(svg: str) -> str:
    """Убрать <defs> с @font-face — в значке нет текста."""
    return re.sub(r"\n\s*<defs>.*?</defs>", "", svg, flags=re.S)


def header_mark(stroke: int = 36) -> str:
    """Знак без плитки — для шапки и пустого состояния интерфейса."""
    scale = 424 / 240
    lines = "".join(
        f'\n      <line x1="{a}" y1="{b}" x2="{c}" y2="{d}" stroke="{INK}" '
        f'stroke-width="{stroke}" stroke-linecap="round"/>'
        for a, b, c, d in K_STROKES
    )
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img"
     aria-labelledby="t-mark d-mark">
  <title id="t-mark">Крой</title>
  <desc id="d-mark">Целладоновая карточка со срезанным углом и буква «К» из трёх штрихов.</desc>
  <g transform="translate(44 44) scale({scale:.4f})">
    <path d="{CARD}" fill="{CEL}"/>
    <path d="{FOLD}" fill="{PAPER}"/>
    <g>{lines}
    </g>
  </g>
</svg>
'''


def main() -> None:
    full_path = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    small_path = Path(sys.argv[2]) if len(sys.argv) > 2 else None

    LOGOS.mkdir(parents=True, exist_ok=True)

    # знак для интерфейса и вектор-исходники — без рендеров
    (LOGOS / "kroy-mark.svg").write_text(header_mark(), encoding="utf-8")
    (LOGOS / "kroy-icon.svg").write_text(
        strip_defs((LOGO / "icon-reversed.svg").read_text(encoding="utf-8")), encoding="utf-8")
    (ASSETS / "favicon.svg").write_text(
        strip_defs((LOGO / "icon-small.svg").read_text(encoding="utf-8")), encoding="utf-8")
    print("assets/logo/kroy-mark.svg, assets/logo/kroy-icon.svg, assets/favicon.svg: записаны")

    if not (full_path and small_path and full_path.exists() and small_path.exists()):
        print("растр не пересобирался: не переданы оба PNG")
        return

    full = Image.open(full_path).convert("RGBA")
    small = Image.open(small_path).convert("RGBA")
    sources = {16: small, 24: small, 32: small, 48: full, 64: full, 128: full, 256: full}
    write_ico(ASSETS / "icon.ico", sources)

    full.resize((256, 256), Image.LANCZOS).save(ASSETS / "icon-256.png")
    full.resize((512, 512), Image.LANCZOS).save(ASSETS / "icon-512.png")

    ico = Image.open(ASSETS / "icon.ico")
    print("assets/icon.ico:", sorted(ico.info["sizes"]))


if __name__ == "__main__":
    main()
