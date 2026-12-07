#!/usr/bin/env python3
"""Generate the optimized same-origin background image for GitHub Pages."""

from pathlib import Path
from PIL import Image

SOURCE = Path("github/assets/background-water.png")
TARGET = Path("site/assets/background-water.webp")
QUALITY = 82

if not SOURCE.is_file():
    raise SystemExit(f"Background source file not found: {SOURCE}")

TARGET.parent.mkdir(parents=True, exist_ok=True)

with Image.open(SOURCE) as image:
    image.load()
    image.save(TARGET, format="WEBP", quality=QUALITY, method=6)

with Image.open(TARGET) as optimized:
    if optimized.format != "WEBP":
        raise SystemExit("Generated background is not a WebP image")
    optimized.verify()

source_size = SOURCE.stat().st_size
target_size = TARGET.stat().st_size
if target_size >= source_size:
    raise SystemExit(
        f"WebP image is not smaller than source PNG: {target_size} >= {source_size}"
    )

reduction = (1 - target_size / source_size) * 100
print(
    f"Generated {TARGET}: {source_size:,} -> {target_size:,} bytes "
    f"({reduction:.1f}% smaller)"
)
