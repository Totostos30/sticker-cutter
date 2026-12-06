"""Пакет знака «Крой» по варианту 27 (два тона со сдвигом) — по процессу svg-logo-designer.

Раскладки: icon, horizontal, vertical, square.
Цветовые версии: full, reversed, mono-dark, mono-light (у знака — inverted).

Запуск:  python tools/make_logo_27.py
Результат: logos/kroy-27/*.svg, GUIDE.md, variants.html (лист снимает Chrome).
"""
from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "logos" / "kroy-27"
FONT = "../../assets/fonts/golos-cyrillic.woff2"

INK = "#0E1112"
CEL = "#9AD2B8"
DEEP = "#4D685D"
PAPER = "#EFECE5"

# Знак в локальной сетке 240×240: карточка со срезанным углом, слой со сдвигом, «К» из трёх штрихов.
CARD = ("M 72 20 H 168 A 52 52 0 0 1 220 72 V 156 L 156 220 H 72 "
        "A 52 52 0 0 1 20 168 V 72 A 52 52 0 0 1 72 20 Z")
FOLD = "M 220 156 L 156 220 L 172 204 Z"
K_STROKES = ((78, 86, 78, 154), (78, 120, 160, 86), (78, 124, 160, 158))


def k_group(color: str, width: int = 22) -> str:
    lines = "".join(
        f'\n        <line x1="{a}" y1="{b}" x2="{c}" y2="{d}" stroke="{color}" '
        f'stroke-width="{width}" stroke-linecap="round"/>'
        for a, b, c, d in K_STROKES
    )
    return f'      <g>{lines}\n      </g>'


def k_mask(uid: str, width: int = 22) -> str:
    lines = "".join(
        f'\n          <line x1="{a}" y1="{b}" x2="{c}" y2="{d}" stroke="#000" '
        f'stroke-width="{width}" stroke-linecap="round"/>'
        for a, b, c, d in K_STROKES
    )
    return (f'      <mask id="k-{uid}" maskUnits="userSpaceOnUse" x="0" y="0" width="240" height="240">'
            f'\n        <rect x="0" y="0" width="240" height="240" fill="#fff"/>'
            f'\n        <g>{lines}\n        </g>\n      </mask>')


def mark(uid: str, size: float, x: float, y: float, *,
         card=CEL, back=DEEP, k=INK, fold=None, hole=False, simple=False, kw=22) -> str:
    """Знак: карточка, слой со сдвигом и «К» (штрихами или вырезанной маской)."""
    s = size / 240
    mask_attr = f' mask="url(#k-{uid})"' if hole else ""
    parts = [
        f'    <g transform="translate({x} {y}) scale({s})">',
    ]
    if not simple:
        parts.append(f'      <path d="{CARD}" fill="{back}" opacity="0.35" transform="translate(-18 -18)"/>')
    parts.append(f'      <path d="{CARD}" fill="{card}"{mask_attr}/>')
    if not hole and fold:
        parts.append(f'      <path d="{FOLD}" fill="{fold}"/>')
    if not hole:
        parts.append(k_group(k, kw))
    parts.append("    </g>")
    return "\n".join(parts) + "\n"


def wordmark(x, y, size, color, anchor="start") -> str:
    return (f'  <text x="{x}" y="{y}" font-size="{size}" fill="{color}" text-anchor="{anchor}" '
            f'font-family="GolosLogo, Segoe UI, Arial, sans-serif" font-weight="700" '
            f'letter-spacing="-0.02em">Крой</text>\n')


def doc(uid: str, title: str, desc: str, w: int, h: int, body: str, mask: str = "") -> str:
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" role="img"
     aria-labelledby="t-{uid} d-{uid}">
  <title id="t-{uid}">{title}</title>
  <desc id="d-{uid}">{desc}</desc>
  <defs>
    <style>
      @font-face {{
        font-family: "GolosLogo";
        src: url("{FONT}") format("woff2");
        font-weight: 400 900;
        font-style: normal;
      }}
    </style>{("\n" + mask) if mask else ""}
  </defs>
{body}</svg>
'''


# --------------------------------------------------------------- цветовые версии

MODES = {
    "full": dict(card=CEL, back=DEEP, k=INK, fold=DEEP, word=INK, hole=False),
    "reversed": dict(card=CEL, back=DEEP, k=INK, fold=PAPER, word=PAPER, hole=False),
    "mono-dark": dict(card=INK, back=INK, k=INK, fold=None, word=INK, hole=True),
    "mono-light": dict(card=PAPER, back=PAPER, k=PAPER, fold=None, word=PAPER, hole=True),
}

ICON_MODES = {
    "full": dict(card=CEL, back=DEEP, k=INK, fold=DEEP, tile=INK),
    "reversed": dict(card=CEL, back=DEEP, k=INK, fold=PAPER, tile=INK),
    "inverted": dict(card=INK, back=DEEP, k=CEL, fold=DEEP, tile=CEL),
    "mono-dark": dict(card=INK, back=INK, k=INK, fold=None, tile=None, hole=True),
    "mono-light": dict(card=PAPER, back=PAPER, k=PAPER, fold=None, tile=None, hole=True),
}


def build() -> list[tuple[str, str]]:
    OUT.mkdir(parents=True, exist_ok=True)
    made: list[tuple[str, str]] = []

    # --- значок 512×512
    for name, cfg in ICON_MODES.items():
        uid = f"icon-{name}"
        mask = k_mask(uid) if cfg.get("hole") else ""
        body = ""
        if cfg["tile"]:
            body += f'  <rect x="0" y="0" width="512" height="512" rx="116" fill="{cfg["tile"]}"/>\n'
        body += mark(uid, 424, 44, 44, card=cfg["card"], back=cfg["back"], k=cfg["k"],
                     fold=cfg.get("fold"), hole=cfg.get("hole", False))
        svg = doc(uid, f"Крой — знак ({name})",
                  "Карточка со срезанным углом, слой со сдвигом и буква «К» из трёх штрихов.", 512, 512, body, mask)
        path = OUT / f"icon-{name}.svg"
        path.write_text(svg, encoding="utf-8")
        made.append((f"icon-{name}.svg", f"Знак, {name}"))

    # --- оптический вариант для мелких размеров (фавикон)
    uid = "icon-small"
    body = f'  <rect x="0" y="0" width="512" height="512" rx="116" fill="{INK}"/>\n'
    body += mark(uid, 424, 44, 44, card=CEL, back=DEEP, k=INK, fold=PAPER, simple=True, kw=34)
    svg = doc(uid, "Крой — знак для малых размеров",
              "Упрощённый знак: без слоя со сдвигом, штрихи «К» толще — для 16–32 px.", 512, 512, body)
    (OUT / "icon-small.svg").write_text(svg, encoding="utf-8")
    made.append(("icon-small.svg", "Знак для мелких размеров"))

    # --- горизонтальный лок-ап 960×320
    for name, cfg in MODES.items():
        uid = f"h-{name}"
        mask = k_mask(uid) if cfg["hole"] else ""
        body = mark(uid, 260, 24, 30, card=cfg["card"], back=cfg["back"], k=cfg["k"],
                    fold=cfg["fold"], hole=cfg["hole"])
        body += wordmark(330, 218, 168, cfg["word"])
        svg = doc(uid, f"Крой — горизонтальный логотип ({name})",
                  "Знак слева, надпись «Крой» справа.", 960, 320, body, mask)
        (OUT / f"horizontal-{name}.svg").write_text(svg, encoding="utf-8")
        made.append((f"horizontal-{name}.svg", f"Горизонтальный, {name}"))

    # --- вертикальный лок-ап 512×720
    for name, cfg in MODES.items():
        uid = f"v-{name}"
        mask = k_mask(uid) if cfg["hole"] else ""
        body = mark(uid, 280, 116, 120, card=cfg["card"], back=cfg["back"], k=cfg["k"],
                    fold=cfg["fold"], hole=cfg["hole"])
        body += wordmark(256, 520, 120, cfg["word"], anchor="middle")
        svg = doc(uid, f"Крой — вертикальный логотип ({name})",
                  "Знак сверху, надпись «Крой» снизу.", 512, 660, body, mask)
        (OUT / f"vertical-{name}.svg").write_text(svg, encoding="utf-8")
        made.append((f"vertical-{name}.svg", f"Вертикальный, {name}"))

    # --- квадратный лок-ап 512×512
    for name, cfg in MODES.items():
        uid = f"s-{name}"
        mask = k_mask(uid) if cfg["hole"] else ""
        body = mark(uid, 240, 136, 80, card=cfg["card"], back=cfg["back"], k=cfg["k"],
                    fold=cfg["fold"], hole=cfg["hole"])
        body += wordmark(256, 410, 92, cfg["word"], anchor="middle")
        svg = doc(uid, f"Крой — квадратный логотип ({name})",
                  "Знак и надпись «Крой» по центру квадрата.", 512, 512, body, mask)
        (OUT / f"square-{name}.svg").write_text(svg, encoding="utf-8")
        made.append((f"square-{name}.svg", f"Квадратный, {name}"))

    return made


GUIDE = f"""# Крой — знак (вариант 27: два тона со сдвигом)

Карточка со срезанным углом, под ней слой со сдвигом, внутри — «К» из трёх штрихов.
Палитра: чернила `{INK}`, целладон `{CEL}`, глубина `{DEEP}`, бумага `{PAPER}`.

## Что в папке

| Файл | Для чего |
|---|---|
| `icon-full.svg` | значок приложения, фавикон, ярлык (тёмная плитка, целладон) |
| `icon-inverted.svg` | целладоновая плитка, тёмный знак — для светлых панелей |
| `icon-mono-dark.svg` | значок одной краской (чёрный) на прозрачном |
| `icon-mono-light.svg` | значок одной краской (белый) на прозрачном |
| `horizontal-*.svg` | шапка сайта, визитка, подпись письма |
| `vertical-*.svg` | аватар, обложка, титул |
| `square-*.svg` | соцсети, плитка, карточка товара |

`full` — на светлом фоне, `reversed` — на тёмном, `mono-*` — одна краска для печати и гравировки.

## Охранное поле

Свободное поле вокруг знака не меньше **половины высоты знака**. Внутри поля нет текста,
рамок и других элементов. Для горизонтального лок-апа поле считается от всей группы.

## Минимальные размеры

- Значок: **16 px** (в интерфейсе), 32 px — комфортно.
- Горизонтальный лок-ап: **120 px** по ширине в цифре, **30 мм** в печати.
- Вертикальный и квадратный: **96 px** по ширине.

## Цвет

- Светлый фон — `full`; тёмный — `reversed`; печать одной краской — `mono-dark` или `mono-light`.
- Не заменяйте целладон на другой цвет и не вводите второй акцент.
- На фотографии ставьте знак только на подложку с достаточным контрастом.

## Нельзя

- растягивать и сжимать знак непропорционально;
- поворачивать, наклонять, добавлять тени, свечения и градиенты;
- менять цвет обводок и заливок вне палитры;
- перерисовывать пропорции карточки, сдвиг слоя и углы среза;
- ставить знак на пёстрый фон без подложки.

## Технически

- Все файлы — SVG с `viewBox`, без пиксельных размеров внутри; масштабируются без потерь.
- Надпись набрана Golos Text (`../../assets/fonts/`). Для печати в типографию отдайте
  версию с переведённым в кривые текстом (в Illustrator/Inkscape: Text → Outlines).
- Растр: 1024×1024 PNG из `icon-*.svg`, ICO 16–256 собирается из него же.
"""


def variants_html(entries: list[tuple[str, str]]) -> str:
    """Лист: строки — раскладки, столбцы — цветовые версии. Фон подсказывает применение."""
    layouts = ["icon", "horizontal", "vertical", "square"]
    modes = ["full", "reversed", "mono-dark", "mono-light"]
    light_bg = {"full": PAPER, "inverted": PAPER, "reversed": INK, "mono-dark": PAPER, "mono-light": INK}
    inline_cells = []
    for lay in layouts:
        # у значка вместо reversed — инверсная плитка
        for mode in (["full", "reversed", "mono-dark", "mono-light"] if lay == "icon" else modes):
            name = f"{lay}-{mode}.svg"
            if not (OUT / name).exists():
                continue
            svg = (OUT / name).read_text(encoding="utf-8")
            inline_cells.append(f'''    <figure style="background:{light_bg[mode]}">
      <div class="art">{svg}</div>
      <figcaption>{lay} · {mode}</figcaption>
    </figure>''')

    return f'''<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<title>Крой — варианты знака (27)</title>
<style>
  @font-face {{
    font-family: "GolosLogo";
    src: url("{FONT}") format("woff2");
    font-weight: 400 900;
  }}
  body {{ margin: 0; background: #101314; font-family: "Segoe UI", Arial, sans-serif; }}
  .grid {{ display: grid; grid-template-columns: repeat(4, 300px); gap: 8px; padding: 10px; }}
  figure {{ margin: 0; height: 230px; border-radius: 12px; position: relative;
            display: flex; align-items: center; justify-content: center; overflow: hidden; }}
  .art {{ width: 240px; height: 190px; display: flex; align-items: center; justify-content: center; }}
  .art > svg {{ width: 100%; height: 100%; }}
  figcaption {{ position: absolute; bottom: 6px; left: 0; right: 0; text-align: center;
                font-size: 12px; color: #6F7A7F; }}
</style>
</head>
<body>
  <div class="grid">
{chr(10).join(inline_cells)}
  </div>
</body>
</html>
'''


def main() -> None:
    from xml.dom import minidom

    made = build()
    ok, bad = 0, []
    for name, _ in made:
        try:
            minidom.parseString((OUT / name).read_text(encoding="utf-8"))
            ok += 1
        except Exception as exc:  # noqa: BLE001
            bad.append((name, str(exc)[:70]))

    (OUT / "GUIDE.md").write_text(GUIDE, encoding="utf-8")
    (OUT / "variants.html").write_text(variants_html(made), encoding="utf-8")

    print(f"SVG: {ok}/{len(made)} валидны")
    for name, err in bad:
        print("битый:", name, err)


if __name__ == "__main__":
    main()
