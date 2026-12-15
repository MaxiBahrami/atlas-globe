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

Local names (Göteborg, München, Москва, 京都) go in a second file, public/data/town-names.txt, so the
globe never waits for them: the browser fetches it only when someone starts to search.

    ATWN-NAMES<TAB>1<TAB>n          first line: what it is, the version, the number of towns
    name<TAB>name<TAB>...           then one line per town, in the same order as towns.bin (may be empty)

Towns are sorted by population, largest first: a search can stop at the first hits, and the
labels on the globe can take the first towns that fit.

Every column starts on a multiple of its own size (24 + 2n is even and 24 + 4n is a multiple of 4),
so the browser can view them in place: new Int16Array(buffer, 24, n) and so on.
"""

from __future__ import annotations

import re
import struct
import unicodedata
from dataclasses import dataclass, field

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
    local_names: tuple[str, ...] = field(default=(), compare=False)


NAMES_MAGIC = "ATWN-NAMES"
NAMES_VERSION = 1


def simplify(s: str) -> str:
    """The same as simplify() in src/towns.ts: lower case, accents off, anything not a letter or digit is one space."""
    s = "".join(c for c in unicodedata.normalize("NFD", s) if not unicodedata.category(c).startswith("M"))
    return re.sub(r"[\W_]+", " ", s.lower()).strip()


def in_file_order(towns: list[Town]) -> list[Town]:
    """Largest first; the order of both files."""
    return sorted(towns, key=lambda t: (-t.population, t.name, t.country))


def quantize(value: float, limit: float) -> int:
    return max(-SCALE, min(SCALE, round(value / limit * SCALE)))


def unquantize(q: int, limit: float) -> float:
    return q * limit / SCALE


def encode(towns: list[Town], country_names: dict[str, str]) -> bytes:
    """Packs towns, largest first, with the names of the countries they are in."""
    ordered = in_file_order(towns)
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


def encode_names(towns: list[Town]) -> bytes:
    """The local names file, one line per town in the order of encode()."""
    lines = [f"{NAMES_MAGIC}\t{NAMES_VERSION}\t{len(towns)}"]
    for t in in_file_order(towns):
        for n in t.local_names:
            if not n.strip() or "\t" in n or "\n" in n:
                raise ValueError(f"a local name cannot be empty or hold a tab or line break: {n!r}")
        lines.append("\t".join(t.local_names))
    return "\n".join(lines).encode("utf-8")


def decode_names(data: bytes) -> list[tuple[str, ...]]:
    """Reads the local names file back: one tuple per town."""
    head, *rows = data.decode("utf-8").split("\n")
    magic, version, n = head.split("\t")
    if magic != NAMES_MAGIC or int(version) != NAMES_VERSION:
        raise ValueError(f"not a local names file, or a version this reader does not know: {head!r}")
    if len(rows) != int(n):
        raise ValueError(f"{len(rows)} lines for {n} towns")
    return [tuple(r.split("\t")) if r else () for r in rows]
