"""
The towns file (public/data/towns.bin): every town on Earth in one small binary file that the browser
maps straight into typed arrays, with no parsing step.

Layout, little-endian, columns rather than rows so each column is one typed array:

    offset          size        what
    0               4           magic b"ATWN"
    4               2           version (1)
    6               2           reserved (0)
    8               4           n, the number of towns
    12              4           m, the number of countries
    16              4           bytes of the names block
    20              4           bytes of the countries block
    24              2n          latitude,  int16, lat / 90  * 32767   (about 300 m steps)
    24 + 2n         2n          longitude, int16, lon / 180 * 32767   (about 600 m steps at the equator)
    24 + 4n         4n          population, uint32
    24 + 8n         n           country, uint8, an index into the countries block
    24 + 9n         ...         names, UTF-8, one per line, in town order
    ...             ...         countries, UTF-8, "XX<TAB>Name" one per line

Towns are sorted by population, largest first: a search can stop at the first hits, and the
labels on the globe can take the first towns that fit.

Every column starts on a multiple of its own size (24 + 2n is even and 24 + 4n is a multiple of 4),
so the browser can view them in place: new Int16Array(buffer, 24, n) and so on.
"""

from __future__ import annotations

import struct
from dataclasses import dataclass

MAGIC = b"ATWN"
VERSION = 1
HEADER = struct.Struct("<4sHHIIII")
SCALE = 32767


@dataclass(frozen=True)
class Town:
    name: str
    lat: float
    lon: float
    population: int
    country: str  # ISO 3166 alpha-2, e.g. "SE"


def quantize(value: float, limit: float) -> int:
    return max(-SCALE, min(SCALE, round(value / limit * SCALE)))


def unquantize(q: int, limit: float) -> float:
    return q * limit / SCALE


def encode(towns: list[Town], country_names: dict[str, str]) -> bytes:
    """Packs towns, largest first, with the names of the countries they are in."""
    ordered = sorted(towns, key=lambda t: (-t.population, t.name, t.country))
    codes = sorted({t.country for t in ordered})
    if len(codes) > 256:
        raise ValueError(f"{len(codes)} countries do not fit in one byte each")
    index = {c: i for i, c in enumerate(codes)}
    for t in ordered:
        if "\n" in t.name or not t.name.strip():
            raise ValueError(f"a town name cannot be empty or hold a line break: {t.name!r}")
        if not 0 <= t.population <= 0xFFFFFFFF:
            raise ValueError(f"population out of range for {t.name}: {t.population}")

    n = len(ordered)
    names = "\n".join(t.name for t in ordered).encode("utf-8")
    countries = "\n".join(f"{c}\t{country_names.get(c, c)}" for c in codes).encode("utf-8")
    out = bytearray(HEADER.pack(MAGIC, VERSION, 0, n, len(codes), len(names), len(countries)))
    out += struct.pack(f"<{n}h", *(quantize(t.lat, 90) for t in ordered))
    out += struct.pack(f"<{n}h", *(quantize(t.lon, 180) for t in ordered))
    out += struct.pack(f"<{n}I", *(t.population for t in ordered))
    out += bytes(index[t.country] for t in ordered)
    out += names
    out += countries
    return bytes(out)


@dataclass(frozen=True)
class Decoded:
    towns: list[Town]
    countries: dict[str, str]


def decode(data: bytes) -> Decoded:
    """Reads a towns file back. The browser's reader (src/towns.ts) does the same in TypeScript."""
    magic, version, _, n, m, names_len, countries_len = HEADER.unpack_from(data, 0)
    if magic != MAGIC:
        raise ValueError("not a towns file")
    if version != VERSION:
        raise ValueError(f"towns file version {version}, this reader knows {VERSION}")
    o = HEADER.size
    lats = struct.unpack_from(f"<{n}h", data, o); o += 2 * n
    lons = struct.unpack_from(f"<{n}h", data, o); o += 2 * n
    pops = struct.unpack_from(f"<{n}I", data, o); o += 4 * n
    ccs = data[o:o + n]; o += n
    names = data[o:o + names_len].decode("utf-8").split("\n") if n else []; o += names_len
    rows = [line.split("\t", 1) for line in data[o:o + countries_len].decode("utf-8").split("\n")] if m else []
    if len(names) != n or len(rows) != m or o + countries_len != len(data):
        raise ValueError("towns file is cut short or has extra bytes")
    codes = [r[0] for r in rows]
    towns = [Town(names[i], unquantize(lats[i], 90), unquantize(lons[i], 180), pops[i], codes[ccs[i]]) for i in range(n)]
    return Decoded(towns, {r[0]: r[1] for r in rows})
