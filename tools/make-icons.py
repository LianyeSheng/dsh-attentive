#!/usr/bin/env python3
"""Recolor the DeepSeek Harness app icon so a notification's outcome is visible at a glance.

Pure Python standard library: decodes and re-encodes RGBA PNG directly, so a new
machine needs nothing but `python3`. The plate stays white; the dark whale ink is
blended toward the outcome color, which keeps the brand shape while giving
success / error / attention three distinguishable icons.

    python3 tools/make-icons.py                 # from config/dsh/icons (default 128 px)
    python3 tools/make-icons.py --source <png>  # any RGBA PNG
    python3 tools/make-icons.py --size 256
"""

import argparse
import struct
import sys
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
PLUGIN = HERE.parent
# The dotfiles repo keeps the hicolor rendering of the app icon one level up.
DEFAULT_SOURCE = PLUGIN.parent.parent / 'icons' / 'hicolor' / '128x128' / 'apps' / 'dsh-harness.png'
OUT = PLUGIN / 'icons'

# Outcome -> ink color. `ok` keeps the original brand ink.
COLORS = {
    'error': (0xE5, 0x48, 0x4D),      # red: something failed
    'attention': (0xE0, 0x9B, 0x2D),  # amber: waiting for a human
}


def read_png(path):
    """Return (width, height, RGBA bytearray) for an 8-bit non-interlaced PNG."""
    data = path.read_bytes()
    if data[:8] != b'\x89PNG\r\n\x1a\n':
        raise ValueError(f'{path}: not a PNG')
    position = 8
    header = None
    idat = bytearray()
    while position < len(data):
        length, kind = struct.unpack('>I4s', data[position:position + 8])
        body = data[position + 8:position + 8 + length]
        position += 12 + length
        if kind == b'IHDR':
            header = struct.unpack('>IIBBBBB', body)
        elif kind == b'IDAT':
            idat += body
        elif kind == b'IEND':
            break
    if header is None:
        raise ValueError(f'{path}: missing IHDR')
    width, height, depth, color_type, _, _, interlace = header
    if (depth, color_type, interlace) != (8, 6, 0):
        raise ValueError(
            f'{path}: need 8-bit RGBA without interlacing, got depth={depth} '
            f'color_type={color_type} interlace={interlace}',
        )
    raw = zlib.decompress(bytes(idat))
    stride = width * 4
    pixels = bytearray(width * height * 4)
    previous = bytearray(stride)
    offset = 0
    for row in range(height):
        filter_type = raw[offset]
        offset += 1
        line = bytearray(raw[offset:offset + stride])
        offset += stride
        for index in range(stride):
            left = line[index - 4] if index >= 4 else 0
            up = previous[index]
            up_left = previous[index - 4] if index >= 4 else 0
            value = line[index]
            if filter_type == 1:
                value += left
            elif filter_type == 2:
                value += up
            elif filter_type == 3:
                value += (left + up) // 2
            elif filter_type == 4:
                estimate = left + up - up_left
                a = abs(estimate - left)
                b = abs(estimate - up)
                c = abs(estimate - up_left)
                value += left if (a <= b and a <= c) else (up if b <= c else up_left)
            elif filter_type != 0:
                raise ValueError(f'{path}: unsupported filter {filter_type}')
            line[index] = value & 0xFF
        pixels[row * stride:(row + 1) * stride] = line
        previous = line
    return width, height, pixels


def write_png(path, width, height, pixels):
    """Write an 8-bit RGBA PNG with filter type 0 on every row."""
    stride = width * 4
    raw = bytearray()
    for row in range(height):
        raw.append(0)
        raw += pixels[row * stride:(row + 1) * stride]
    def chunk(kind, body):
        return struct.pack('>I', len(body)) + kind + body + struct.pack('>I', zlib.crc32(kind + body) & 0xFFFFFFFF)

    header = struct.pack('>IIBBBBB', width, height, 8, 6, 0, 0, 0)
    path.write_bytes(
        b'\x89PNG\r\n\x1a\n'
        + chunk(b'IHDR', header)
        + chunk(b'IDAT', zlib.compress(bytes(raw), 9))
        + chunk(b'IEND', b''),
    )


def recolor(pixels, ink):
    """Blend every ink pixel toward `ink`, keeping the plate and alpha untouched."""
    out = bytearray(len(pixels))
    for index in range(0, len(pixels), 4):
        red, green, blue, alpha = pixels[index:index + 4]
        luminance = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255.0
        # The source ink sits around 0.12 luminance; normalise so it reaches 1.0.
        amount = min(1.0, max(0.0, (1.0 - luminance) / 0.88))
        if amount <= 0.0:
            out[index:index + 4] = bytes((red, green, blue, alpha))
            continue
        # Blend from the local plate colour (near white) to the outcome ink.
        plate = min(red, green, blue) / 255.0
        out[index] = round(255 * (plate * (1.0 - amount) + (ink[0] / 255.0) * amount))
        out[index + 1] = round(255 * (plate * (1.0 - amount) + (ink[1] / 255.0) * amount))
        out[index + 2] = round(255 * (plate * (1.0 - amount) + (ink[2] / 255.0) * amount))
        out[index + 3] = alpha
    return out


def main():
    parser = argparse.ArgumentParser(description='Recolor the dsh icon per notification outcome.')
    parser.add_argument('--source', type=Path, default=DEFAULT_SOURCE)
    parser.add_argument('--out', type=Path, default=OUT)
    parser.add_argument('--size', type=int, default=128, help='unused unless the source matches this size')
    args = parser.parse_args()
    if not args.source.is_file():
        print(f'missing source icon: {args.source}', file=sys.stderr)
        return 1

    width, height, pixels = read_png(args.source)
    args.out.mkdir(parents=True, exist_ok=True)
    for name, ink in COLORS.items():
        target = args.out / f'{name}.png'
        write_png(target, width, height, recolor(pixels, ink))
        print(f'{name:10s} {width}x{height} -> {target.relative_to(PLUGIN)}')
    # `ok` keeps the brand ink, so it is the untouched source.
    write_png(args.out / 'ok.png', width, height, pixels)
    print(f'{"ok":10s} {width}x{height} -> icons/ok.png')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
