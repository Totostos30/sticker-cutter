"""Сборка иконки приложения из SVG-пакета (вариант 27, версия reversed).

Мелкие размеры (16–32 px) берутся из упрощённого знака, крупные — из полного.
Запуск:  python tools/make_app_icon.py <полный.png> <упрощённый.png>
"""
from __future__ import annotations

import re
import struct
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
LOGO = ROOT / "logos" / "kroy-27"
ASSETS = ROOT / "assets"


def write_ico(path: Path, images: dict[int, Image.Image]) -> None:
    """ICO с PNG-содержимым: каждый размер из своего источника."""
    entries = []
    offset = 6 + 16 * len(images)
    for size in sorted(images):
        img = images[size]
        tmp = path.with_suffix(f".{size}.png")
        img.save(tmp, format="PNG", optimize=True)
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


def main() -> None:
    full_path = Path(sys.argv[1] if len(sys.argv) > 1 else "")
    small_path = Path(sys.argv[2] if len(sys.argv) > 2 else "")
    if not full_path.exists() or not small_path.exists():
        raise SystemExit("нужны два PNG: полный и упрощённый рендер")

    full = Image.open(full_path).convert("RGBA")
    small = Image.open(small_path).convert("RGBA")

    ASSETS.mkdir(exist_ok=True)
    (ASSETS / "logo").mkdir(exist_ok=True)

    sizes = {16: small, 24: small, 32: small, 48: full, 64: full, 128: full, 256: full}
    images = {s: src.resize((s, s), Image.LANCZOS) for s, src in sizes.items()}
    write_ico(ASSETS / "icon.ico", images)

    full.resize((256, 256), Image.LANCZOS).save(ASSETS / "icon-256.png")
    full.resize((512, 512), Image.LANCZOS).save(ASSETS / "icon-512.png")

    (ASSETS / "logo" / "kroy-icon.svg").write_text(
        strip_defs((LOGO / "icon-reversed.svg").read_text(encoding="utf-8")), encoding="utf-8")
    (ASSETS / "favicon.svg").write_text(
        strip_defs((LOGO / "icon-small.svg").read_text(encoding="utf-8")), encoding="utf-8")

    ico = Image.open(ASSETS / "icon.ico")
    print("assets/icon.ico:", sorted(ico.info["sizes"]))
    print("assets/icon-256.png:", Image.open(ASSETS / "icon-256.png").size)
    print("assets/favicon.svg, assets/logo/kroy-icon.svg: записаны")


if __name__ == "__main__":
    main()
