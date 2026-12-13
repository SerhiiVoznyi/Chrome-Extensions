"""Generate the extension's PNG icons using only the Python standard library.

Usage:  python tools/make_icons.py
"""

import os
import struct
import zlib

SIZES = (16, 32, 48, 128)
SUPERSAMPLE = 4
ACCENT = (79, 70, 229)
WHITE = (255, 255, 255)
OUT_DIR = os.path.join(os.path.dirname(__file__), "..", "extension", "icons")


def in_rounded_rect(x, y, x0, y0, x1, y1, r):
    if x < x0 or x > x1 or y < y0 or y > y1:
        return False
    cx = min(max(x, x0 + r), x1 - r)
    cy = min(max(y, y0 + r), y1 - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def in_triangle(x, y, a, b, c):
    def sign(p, q, r):
        return (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1])

    d1, d2, d3 = sign((x, y), a, b), sign((x, y), b, c), sign((x, y), c, a)
    has_neg = d1 < 0 or d2 < 0 or d3 < 0
    has_pos = d1 > 0 or d2 > 0 or d3 > 0
    return not (has_neg and has_pos)


def sample(u, v):
    """Return (rgb, alpha) for a point in unit coordinates (0..1)."""
    if not in_rounded_rect(u, v, 0.0, 0.0, 1.0, 1.0, 0.22):
        return None
    # Arrow shaft
    if in_rounded_rect(u, v, 0.43, 0.17, 0.57, 0.52, 0.03):
        return WHITE
    # Arrow head
    if in_triangle(u, v, (0.24, 0.46), (0.76, 0.46), (0.5, 0.72)):
        return WHITE
    # Tray
    if in_rounded_rect(u, v, 0.22, 0.77, 0.78, 0.86, 0.045):
        return WHITE
    return ACCENT


def render(size):
    rows = []
    n = SUPERSAMPLE
    for py in range(size):
        row = bytearray([0])  # filter type: none
        for px in range(size):
            r = g = b = a = 0
            for sy in range(n):
                for sx in range(n):
                    u = (px + (sx + 0.5) / n) / size
                    v = (py + (sy + 0.5) / n) / size
                    color = sample(u, v)
                    if color:
                        r += color[0]
                        g += color[1]
                        b += color[2]
                        a += 1
            if a:
                row += bytes((r // a, g // a, b // a, round(255 * a / (n * n))))
            else:
                row += b"\x00\x00\x00\x00"
        rows.append(bytes(row))
    return b"".join(rows)


def png(size, raw):
    def chunk(tag, data):
        body = tag + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    for size in SIZES:
        path = os.path.join(OUT_DIR, f"icon{size}.png")
        with open(path, "wb") as f:
            f.write(png(size, render(size)))
        print("wrote", os.path.normpath(path))


if __name__ == "__main__":
    main()
