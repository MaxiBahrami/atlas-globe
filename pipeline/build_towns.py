"""
Builds public/data/towns.bin from GeoNames (https://www.geonames.org/, CC BY 4.0).

    python3 pipeline/build_towns.py \
        --cities downloads/cities15000.zip --countries downloads/countryInfo.txt \
        --out public/data/towns.bin

It also writes the towns' local names (Göteborg, München, Москва, 京都) next to it, in town-names.txt.

Inputs (from https://download.geonames.org/export/dump/):
    cities15000.zip   every town with at least 15,000 people, and every capital
    countryInfo.txt   country codes and names

Standard library only: nothing to install.
"""

from __future__ import annotations

import argparse
import io
import json
import math
import re
import sys
import unicodedata
import zipfile
from pathlib import Path
from typing import Iterable, TextIO

sys.path.insert(0, str(Path(__file__).resolve().parent))
from towns_format import SMALL_BUCKETS, Town, decode, decode_names, decode_near, decode_small, encode, encode_names, encode_near, encode_small, near_areas, simplify  # noqa: E402

# GeoNames "P" (populated place) codes to leave out: parts of a city, and places that are gone.
SKIP_CODES = {"PPLX", "PPLH", "PPLQ", "PPLW", "PPLCH"}
# Two entries with the same name in the same country this close together are one town.
SAME_TOWN_KM = 10


# Which scripts count as a country's own. A town keeps its other names in Latin letters, plus names in
# its own country's script: Москва for Moscow, 京都 for Kyoto, but not the Chinese or Arabic name of Paris.
OWN_SCRIPTS = {
    "CYRILLIC": "RU BY UA BG RS MK KZ KG TJ MN",
    "GREEK": "GR CY",
    "HEBREW": "IL",
    "ARABIC": "AE BH DZ EG IQ JO KW LB LY MA OM PS QA SA SD SY TN YE IR AF PK MR EH",
    "CJK": "CN TW HK MO JP",
    "HIRAGANA": "JP",
    "KATAKANA": "JP",
    "HANGUL": "KR KP",
    "THAI": "TH",
    "DEVANAGARI": "IN NP",
    "BENGALI": "BD IN",
    "GEORGIAN": "GE",
    "ARMENIAN": "AM",
    "ETHIOPIC": "ET ER",
    "KHMER": "KH",
    "LAO": "LA",
    "MYANMAR": "MM",
    "SINHALA": "LK",
    "TAMIL": "LK IN",
    "TELUGU": "IN",
    "KANNADA": "IN",
    "MALAYALAM": "IN",
    "GUJARATI": "IN",
    "GURMUKHI": "IN",
    "ORIYA": "IN",
}
SCRIPTS_OF: dict[str, set[str]] = {}
for _script, _codes in OWN_SCRIPTS.items():
    for _c in _codes.split():
        SCRIPTS_OF.setdefault(_c, set()).add(_script)


def script_of(name: str) -> str:
    """The script of the first letter, as Unicode names it: LATIN, CYRILLIC, CJK, ..."""
    for ch in name:
        if ch.isalpha():
            return unicodedata.name(ch, "?").split()[0]
    return "?"


def local_names(name: str, ascii_name: str, alternates: str, country: str) -> tuple[str, ...]:
    """The names worth searching by, from GeoNames' comma-separated alternate names. Left out:
    codes (MUC, NYC), names with digits, machine spellings (all lower case), names in other countries' scripts,
    and names that only wrap the main one ("Kyoto-shi"). Names only a letter off stay: Lisboa, Roma and
    Milano are what people there call them.
    Of two spellings that read the same, the one with accents stays: Göteborg, not Goteborg."""
    base = simplify(name)
    seen = {base, simplify(ascii_name)}
    wraps = re.compile(r"(^| )" + re.escape(base) + r"( |$)")
    kept: dict[str, str] = {}
    for a in alternates.split(","):
        a = a.strip()
        if not a or "\t" in a or re.search(r"\d", a) or (a.isupper() and len(a) <= 4):
            continue
        key = simplify(a)
        if not key:
            continue
        if key in kept:
            if kept[key].isascii() and not a.isascii():
                kept[key] = a
            continue
        if key in seen or wraps.search(key):
            continue
        script = script_of(a)
        if script == "LATIN":
            if a[0].islower():
                continue
        elif script not in SCRIPTS_OF.get(country, ()):
            continue
        kept[key] = a
    return tuple(kept.values())


def read_countries(lines: Iterable[str]) -> dict[str, str]:
    """countryInfo.txt: '#' comments, then tab-separated rows; column 0 is the ISO code, 4 the name."""
    names: dict[str, str] = {}
    for line in lines:
        if line.startswith("#") or not line.strip():
            continue
        cols = line.rstrip("\n").split("\t")
        if len(cols) > 4 and len(cols[0]) == 2:
            names[cols[0]] = cols[4]
    return names


def read_country_codes(lines: Iterable[str]) -> dict[str, str]:
    """countryInfo.txt: the ISO numeric code (column 2, "752") to the two-letter one (column 0, "SE"). The borders
    file names countries by number; the browser names them in the page's language from the two letters."""
    codes: dict[str, str] = {}
    for line in lines:
        if line.startswith("#") or not line.strip():
            continue
        cols = line.rstrip("\n").split("\t")
        if len(cols) > 2 and len(cols[0]) == 2 and cols[2].isdigit() and int(cols[2]) > 0:  # Kosovo has no number
            codes[cols[2].zfill(3)] = cols[0]
    return codes


def read_towns(lines: Iterable[str], min_population: int = 0) -> list[Town]:
    """GeoNames cities file: 19 tab-separated columns (name 1, ascii name 2, other names 3, lat 4, lon 5,
    class 6, code 7, country 8, people 14)."""
    towns: list[Town] = []
    for line in lines:
        cols = line.rstrip("\n").split("\t")
        if len(cols) < 15 or cols[6] != "P" or cols[7] in SKIP_CODES:
            continue
        name, country = cols[1].strip(), cols[8].strip()
        try:
            lat, lon, population = float(cols[4]), float(cols[5]), int(cols[14] or 0)
        except ValueError:
            continue
        if not name or len(country) != 2 or population < min_population:
            continue
        towns.append(Town(name, lat, lon, population, country, local_names(name, cols[2], cols[3], country)))
    return towns


def km_between(a: Town, b: Town) -> float:
    p1, p2 = math.radians(a.lat), math.radians(b.lat)
    dp, dl = p2 - p1, math.radians(b.lon - a.lon)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * 6371.0088 * math.asin(min(1.0, math.sqrt(h)))


def without_doubles(towns: list[Town]) -> list[Town]:
    """Keeps the larger of two same-named towns in one country that are really one place."""
    kept: dict[tuple[str, str], list[Town]] = {}
    for t in sorted(towns, key=lambda t: -t.population):
        twins = kept.setdefault((t.name.casefold(), t.country), [])
        if not any(km_between(t, k) < SAME_TOWN_KM for k in twins):
            twins.append(t)
    return [t for group in kept.values() for t in group]


DISTRICT = re.compile(r"^(.+?)\s+\d{1,2}(\s|$)")
DISTRICT_KM = 30


def without_districts(towns: list[Town]) -> list[Town]:
    """Leaves out numbered districts listed as towns ("Paris 06 Luxembourg", "Marseille 01") when the
    city they belong to is in the list too, nearby and bigger."""
    by_name: dict[tuple[str, str], list[Town]] = {}
    for t in towns:
        by_name.setdefault((t.name.casefold(), t.country), []).append(t)

    def is_district(t: Town) -> bool:
        m = DISTRICT.match(t.name)
        if not m:
            return False
        city = by_name.get((m.group(1).casefold(), t.country), [])
        return any(c.population > t.population and km_between(c, t) < DISTRICT_KM for c in city)

    return [t for t in towns if not is_district(t)]


def only_small(small: list[Town], big: list[Town]) -> list[Town]:
    """The towns of the larger list that are not already among the big ones (same name, country, within 10 km)."""
    by_name: dict[tuple[str, str], list[Town]] = {}
    for t in big:
        by_name.setdefault((t.name.casefold(), t.country), []).append(t)
    return [t for t in small if not any(km_between(t, b) < SAME_TOWN_KM for b in by_name.get((t.name.casefold(), t.country), []))]


def open_text(path: Path) -> TextIO:
    """A .txt file, or the one .txt inside a .zip."""
    if path.suffix == ".zip":
        z = zipfile.ZipFile(path)
        inner = [n for n in z.namelist() if n.endswith(".txt")]
        if len(inner) != 1:
            raise SystemExit(f"{path}: expected one .txt inside, found {inner}")
        return io.TextIOWrapper(z.open(inner[0]), encoding="utf-8")
    return path.open(encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cities", type=Path, required=True)
    ap.add_argument("--countries", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--names-out", type=Path, help="local names file (default: town-names.txt next to --out)")
    ap.add_argument("--codes-out", type=Path, help="country codes file (default: country-codes.json next to --out)")
    ap.add_argument("--min-population", type=int, default=0)
    ap.add_argument("--small", type=Path, help="a larger list (cities1000.zip): its other towns are written for search only")
    ap.add_argument("--small-out", type=Path, help="folder for the small towns' files (default: small/ next to --out)")
    ap.add_argument("--near-out", type=Path, help="folder for the small towns by area (default: near/ next to --out)")
    args = ap.parse_args(argv)

    with open_text(args.countries) as f:
        lines = f.readlines()
    countries = read_countries(lines)
    codes = read_country_codes(lines)
    with open_text(args.cities) as f:
        found = read_towns(f, args.min_population)
    towns = without_districts(without_doubles(found))
    data = encode(towns, countries)
    assert len(decode(data).towns) == len(towns)  # the file reads back
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_bytes(data)
    names = encode_names(towns)
    assert len(decode_names(names)) == len(towns)
    names_out = args.names_out or args.out.with_name("town-names.txt")
    names_out.write_bytes(names)
    codes_out = args.codes_out or args.out.with_name("country-codes.json")
    codes_out.write_text(json.dumps(codes, sort_keys=True, separators=(",", ":")), encoding="utf-8")

    if args.small:
        with open_text(args.small) as f:
            small_found = read_towns(f, 1)  # a seat with no count of people would say "0 people"
        # A small town keeps its other names only in another script (Москва, 京都): its Latin spellings tripled the files.
        small = [Town(t.name, t.lat, t.lon, t.population, t.country, tuple(n for n in t.local_names if script_of(n) != "LATIN"))
                 for t in only_small(without_districts(without_doubles(small_found)), towns)]
        files = encode_small(small)
        small_out = args.small_out or args.out.with_name("small")
        small_out.mkdir(parents=True, exist_ok=True)
        for old_file in small_out.glob("*.txt"):
            old_file.unlink()
        for b, data_b in files.items():
            assert decode_small(data_b)[0] == b
            (small_out / f"{b:02x}.txt").write_bytes(data_b)
        index, near = encode_near(near_areas(small))
        near_out = args.near_out or args.out.with_name("near")
        near_out.mkdir(parents=True, exist_ok=True)
        for old_file in near_out.glob("*.txt"):
            old_file.unlink()
        (near_out / "index.txt").write_bytes(index)
        for area, data_a in near.items():
            assert decode_near(data_a)[0] == area
            (near_out / f"{area or 'all'}.txt").write_bytes(data_a)
        print(f"{len(near):,} areas of smaller towns -> {near_out}/ ({sum(len(d) for d in near.values()) / 1024:,.0f} KB, "
              f"largest {max(len(d) for d in near.values()) / 1024:,.0f} KB)")
        size = sum(len(d) for d in files.values())
        print(f"{len(small):,} smaller towns for search -> {small_out}/ ({SMALL_BUCKETS} files, {size / 1024:,.0f} KB, "
              f"largest {max(len(d) for d in files.values()) / 1024:,.0f} KB)")

    missing = sorted({t.country for t in towns} - countries.keys())
    print(f"{len(towns):,} towns ({len(found) - len(towns)} doubles and city districts left out) in "
          f"{len({t.country for t in towns})} countries -> {args.out} ({len(data) / 1024:,.0f} KB)")
    print(f"{sum(len(t.local_names) for t in towns):,} local names -> {names_out} ({len(names) / 1024:,.0f} KB)")
    if missing:
        print(f"no country name for: {', '.join(missing)} (the code is shown instead)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
