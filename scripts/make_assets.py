#!/usr/bin/env python3
"""Üretilen dosyaları yeniden oluşturur.

  app/assets/missions.js  <- data/missions.json
  app/res/mipmap-*/       <- özgün uygulama simgesi (yalnızca --icons ile; Pillow gerekir)
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def missions_js() -> str:
    data = json.loads((ROOT / "data" / "missions.json").read_text(encoding="utf-8"))
    body = json.dumps(data, ensure_ascii=False, indent="\t")
    return (
        "// data/missions.json dosyasından üretilir: python3 scripts/make_assets.py\n"
        "(function (root) {\n"
        f"const data = {body};\n"
        "if (typeof module !== 'undefined' && module.exports) module.exports = data;\n"
        "else root.ViceMissions = data;\n"
        "})(typeof self !== 'undefined' ? self : this);\n"
    )


def icons() -> None:
    from PIL import Image, ImageDraw

    def art(size: int, transparent_background: bool) -> "Image.Image":
        scale = 4
        s = size * scale
        image = Image.new("RGBA", (s, s), (0, 0, 0, 0))
        draw = ImageDraw.Draw(image)
        if not transparent_background:
            for y in range(s):
                t = y / s
                top, bottom = (36, 14, 74), (240, 70, 130)
                color = tuple(int(a + (b - a) * t) for a, b in zip(top, bottom))
                draw.line([(0, y), (s, y)], fill=color + (255,))
        # Güneş
        cx, cy, r = s * 0.5, s * 0.56, s * 0.22
        sun = Image.new("RGBA", (s, s), (0, 0, 0, 0))
        sun_draw = ImageDraw.Draw(sun)
        sun_draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(255, 196, 70, 255))
        for index in range(4):
            top = cy + r * (0.12 + index * 0.24)
            sun_draw.rectangle([0, top, s, top + r * (0.05 + index * 0.025)], fill=(0, 0, 0, 0))
        sun_draw.rectangle([0, s * 0.76, s, s], fill=(0, 0, 0, 0))
        image.alpha_composite(sun)
        draw = ImageDraw.Draw(image)
        # Palmiye silueti
        ink = (14, 8, 28, 255)
        base_x, base_y = s * 0.36, s * 0.76
        crown_x, crown_y = s * 0.44, s * 0.34
        trunk = []
        for step in range(0, 21):
            t = step / 20
            x = base_x + (crown_x - base_x) * t - s * 0.045 * (4 * t * (1 - t))
            y = base_y + (crown_y - base_y) * t
            trunk.append((x, y, s * (0.026 - 0.012 * t)))
        for x, y, width in trunk:
            draw.ellipse([x - width, y - width, x + width, y + width], fill=ink)
        leaves = [(-0.2, 0.02), (-0.15, -0.1), (0.0, -0.14), (0.15, -0.09), (0.2, 0.05)]
        for dx, dy in leaves:
            end = (crown_x + s * dx, crown_y + s * dy)
            mid = (crown_x + s * dx * 0.5, crown_y + s * (dy * 0.5 - 0.07))
            curve = []
            for step in range(0, 25):
                t = step / 24
                x = (1 - t) ** 2 * crown_x + 2 * (1 - t) * t * mid[0] + t ** 2 * end[0]
                y = (1 - t) ** 2 * crown_y + 2 * (1 - t) * t * mid[1] + t ** 2 * end[1]
                curve.append((x, y, s * 0.032 * (1 - t) + s * 0.003))
            for x, y, width in curve:
                draw.ellipse([x - width, y - width, x + width, y + width], fill=ink)
        # Kıyı çizgisi
        draw.rectangle([s * 0.24, s * 0.755, s * 0.76, s * 0.775], fill=ink)
        return image.resize((size, size), Image.LANCZOS)

    densities = {"mdpi": 1.0, "hdpi": 1.5, "xhdpi": 2.0, "xxhdpi": 3.0, "xxxhdpi": 4.0}
    for name, factor in densities.items():
        folder = ROOT / "app" / "res" / f"mipmap-{name}"
        folder.mkdir(parents=True, exist_ok=True)
        legacy = art(int(48 * factor), False)
        mask = Image.new("L", legacy.size, 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, legacy.width - 1, legacy.height - 1], radius=legacy.width // 5, fill=255)
        legacy.putalpha(mask)
        legacy.save(folder / "ic_launcher.png", optimize=True)
        # Uyarlanabilir simge ön planı (108dp; güvenli alan ortadaki 66dp).
        full = int(108 * factor)
        foreground = Image.new("RGBA", (full, full), (0, 0, 0, 0))
        inner = art(int(full * 0.84), True)
        offset = (full - inner.width) // 2
        foreground.alpha_composite(inner, (offset, offset))
        foreground.save(folder / "ic_launcher_foreground.png", optimize=True)


def main() -> int:
    target = ROOT / "app" / "assets" / "missions.js"
    content = missions_js()
    if "--check" in sys.argv:
        if not target.exists() or target.read_text(encoding="utf-8") != content:
            print("HATA: app/assets/missions.js güncel değil. python3 scripts/make_assets.py çalıştırın.")
            return 1
        print("missions.js güncel")
        return 0
    target.write_text(content, encoding="utf-8")
    print("yazıldı:", target.relative_to(ROOT))
    if "--icons" in sys.argv:
        icons()
        print("simgeler yazıldı")
    return 0


if __name__ == "__main__":
    sys.exit(main())
