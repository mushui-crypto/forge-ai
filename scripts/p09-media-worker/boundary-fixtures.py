"""Synthetic PNGs for the approved byte, pixel and edge boundaries."""
import struct
import sys
import zlib
from pathlib import Path


def chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))


def png(width, height, *, size=None, scanlines=True):
    header = struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)
    compressor = zlib.compressobj()
    row = bytes(1 + 3 * max(width, 1))
    compressed = b''.join(compressor.compress(row) for _ in range(height if scanlines else 1))
    body = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', header) + chunk(b'IDAT', compressed + compressor.flush())
    end = chunk(b'IEND', b'')
    if size:
        body += chunk(b'vpAg', bytes(size - len(body) - len(end) - 12))
    return body + end


if __name__ == '__main__':
    directory = Path(sys.argv[1])
    directory.mkdir(parents=True, exist_ok=True)
    cases = {
        'edge-max': (16384, 1, {}), 'edge-over': (16385, 1, {}),
        'pixels-max': (8000, 5000, {}), 'pixels-over': (8000, 5001, {}),
        'bytes-max': (2, 3, {'size': 50 * 1024**2}),
        'bytes-over': (2, 3, {'size': 50 * 1024**2 + 1}),
        'pixels-truncated': (2, 3, {'scanlines': False}),
        'zero-width': (0, 3, {}),
    }
    for name, (width, height, options) in cases.items():
        (directory / (name + '.bin')).write_bytes(png(width, height, **options))
