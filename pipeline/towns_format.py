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


# ---- the smaller towns, for search only ----
#
# Towns of 1,000 to 15,000 people (GeoNames' cities1000, less those already in towns.bin) are only searched, never
# drawn, so they are not fetched with the globe. They are split into SMALL_BUCKETS files, public/data/small/xx.txt
# (xx = the bucket in hex), by the head of each name: its first 4 letters, spaces left out ("San José" is "sanj").
# A word inside a name of 4 letters or more is a head too, so "york" finds "New York". A search fetches only the
# file of what was typed (about 18 KB gzipped, 60 KB at most), from its 4th letter; a name shorter than that has
# its whole self as head, so "ely" still finds Ely.
#
#     ATWN-SMALL<TAB>1<TAB>bucket                         first line: what it is, the version, which bucket
#     key<TAB>name<TAB>as<TAB>lat<TAB>lon<TAB>people<TAB>CC   one row per name of a town in this bucket
#
# key is the name searched (simplify()d), name the town's own name, as the other name it was found by (empty when
# it is the own name), lat and lon in degrees to 3 decimals (about 100 m), CC the country (ISO 3166 alpha-2).
# Rows are largest town first.

SMALL_MAGIC = "ATWN-SMALL"
SMALL_VERSION = 1
SMALL_BUCKETS = 256


HEAD = 4


def head_of(key: str) -> str:
    """The first HEAD letters of a simplified name, spaces left out; the same as headOf() in src/small.ts."""
    return key.replace(" ", "")[:HEAD]


def bucket_of(head: str) -> int:
    """FNV-1a over a head's code points; the same as bucketOf() in src/small.ts."""
    h = 0x811C9DC5
    for c in head:
        h = ((h ^ ord(c)) * 0x01000193) & 0xFFFFFFFF
    return h % SMALL_BUCKETS


def heads(key: str) -> set[str]:
    """Where a name is found: its own head, and the head of each later word of HEAD letters or more."""
    return {head_of(key)} | {w[:HEAD] for w in key.split(" ")[1:] if len(w) >= HEAD}


@dataclass(frozen=True)
class SmallRow:
    key: str
    name: str
    found_as: str
    lat: float
    lon: float
    population: int
    country: str


def small_rows(t: Town) -> list[SmallRow]:
    """One row per name of the town (its own first), each name once."""
    rows, seen = [], set()
    for name, found_as in [(t.name, "")] + [(n, n) for n in t.local_names]:
        key = simplify(name)
        if not key or key in seen:
            continue
        seen.add(key)
        rows.append(SmallRow(key, t.name, found_as, round(t.lat, 3), round(t.lon, 3), t.population, t.country))
    return rows


def encode_small(towns: list[Town]) -> dict[int, bytes]:
    """The small towns' files, by bucket; every bucket has a file, empty ones too (so a search never gets a 404)."""
    lines: dict[int, list[str]] = {b: [f"{SMALL_MAGIC}\t{SMALL_VERSION}\t{b}"] for b in range(SMALL_BUCKETS)}
    for t in in_file_order(towns):
        for r in small_rows(t):
            for v in (r.key, r.name, r.found_as):
                if "\t" in v or "\n" in v:
                    raise ValueError(f"a small town's name cannot hold a tab or line break: {v!r}")
            text = f"{r.key}\t{r.name}\t{r.found_as}\t{r.lat:.3f}\t{r.lon:.3f}\t{r.population}\t{r.country}"
            for b in sorted({bucket_of(h) for h in heads(r.key)}):
                lines[b].append(text)
    return {b: "\n".join(rows).encode("utf-8") for b, rows in lines.items()}


def decode_small(data: bytes) -> tuple[int, list[SmallRow]]:
    """Reads one small towns file back: its bucket and its rows."""
    head, *rows = data.decode("utf-8").split("\n")
    magic, version, bucket = head.split("\t")
    if magic != SMALL_MAGIC or int(version) != SMALL_VERSION:
        raise ValueError(f"not a small towns file, or a version this reader does not know: {head!r}")
    out = []
    for r in rows:
        key, name, found_as, lat, lon, people, cc = r.split("\t")
        out.append(SmallRow(key, name, found_as, float(lat), float(lon), int(people), cc))
    return int(bucket), out


# ---- the smaller towns by area, for their names close up ----
#
# The same smaller towns, by where they are: the world is cut in four (lat at 0, lon at 0), and each quarter in four
# again, until an area holds at most NEAR_MOST towns. An area is named by its path of quarters ("0" south-west,
# "1" south-east, "2" north-west, "3" north-east; "2311..." is the north-west quarter's north-east quarter's ...),
# so its box follows from its name. public/data/near/index.txt lists the areas; public/data/near/<name>.txt holds one:
#
#     ATWN-NEAR<TAB>1<TAB>name                            first line
#     name<TAB>lat<TAB>lon<TAB>people<TAB>CC              one row per town, largest first
#
# The globe fetches the areas in view only when zoomed in close.

NEAR_MAGIC = "ATWN-NEAR"
NEAR_VERSION = 1
NEAR_MOST = 1200
NEAR_DEEPEST = 12


def box_of(area: str) -> tuple[float, float, float, float]:
    """(south, west, north, east) of an area; the same as boxOf() in src/near.ts."""
    s, w, n, e = -90.0, -180.0, 90.0, 180.0
    for q in area:
        mid_lat, mid_lon = (s + n) / 2, (w + e) / 2
        if q in "23": s = mid_lat
        else: n = mid_lat
        if q in "13": w = mid_lon
        else: e = mid_lon
    return s, w, n, e


def quarter_of(t: Town, area: str) -> str:
    s, w, n, e = box_of(area)
    return str((2 if t.lat >= (s + n) / 2 else 0) + (1 if t.lon >= (w + e) / 2 else 0))


def near_areas(towns: list[Town], most: int = NEAR_MOST) -> dict[str, list[Town]]:
    """The areas and their towns, largest first; every area with towns, none empty."""
    out: dict[str, list[Town]] = {}

    def split(area: str, inside: list[Town]):
        if len(inside) <= most or len(area) >= NEAR_DEEPEST:
            if inside:
                out[area] = in_file_order(inside)
            return
        parts: dict[str, list[Town]] = {}
        for t in inside:
            parts.setdefault(area + quarter_of(t, area), []).append(t)
        for name, part in parts.items():
            split(name, part)

    split("", towns)
    return out


def encode_near(areas: dict[str, list[Town]]) -> tuple[bytes, dict[str, bytes]]:
    """The index and one file per area."""
    files = {}
    for area, inside in areas.items():
        rows = [f"{NEAR_MAGIC}\t{NEAR_VERSION}\t{area}"]
        for t in inside:
            if "\t" in t.name or "\n" in t.name:
                raise ValueError(f"a town name cannot hold a tab or line break: {t.name!r}")
            rows.append(f"{t.name}\t{t.lat:.3f}\t{t.lon:.3f}\t{t.population}\t{t.country}")
        files[area] = "\n".join(rows).encode("utf-8")
    index = "\n".join([f"{NEAR_MAGIC}-INDEX\t{NEAR_VERSION}\t{len(areas)}", *sorted(areas)]).encode("utf-8")
    return index, files


def decode_near(data: bytes) -> tuple[str, list[Town]]:
    head, *rows = data.decode("utf-8").split("\n")
    magic, version, area = head.split("\t")
    if magic != NEAR_MAGIC or int(version) != NEAR_VERSION:
        raise ValueError(f"not an area file this reader knows: {head!r}")
    towns = []
    for r in rows:
        name, lat, lon, people, cc = r.split("\t")
        towns.append(Town(name, float(lat), float(lon), int(people), cc))
    return area, towns
