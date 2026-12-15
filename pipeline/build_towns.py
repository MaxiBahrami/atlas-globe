"""
Builds public/data/towns.bin from GeoNames (https://www.geonames.org/, CC BY 4.0).

    python3 pipeline/build_towns.py \
        --cities downloads/cities15000.zip --countries downloads/countryInfo.txt \
        --out public/data/towns.bin

Inputs (from https://download.geonames.org/export/dump/):
    cities15000.zip   every town with at least 15,000 people, and every capital
    countryInfo.txt   country codes and names

Standard library only: nothing to install.
"""

from __future__ import annotations

import argparse
import io
import math
import re
import sys
import zipfile
from pathlib import Path
from typing import Iterable, TextIO

sys.path.insert(0, str(Path(__file__).resolve().parent))
from towns_format import Town, decode, encode  # noqa: E402

# GeoNames "P" (populated place) codes to leave out: parts of a city, and places that are gone.
SKIP_CODES = {"PPLX", "PPLH", "PPLQ", "PPLW", "PPLCH"}
# Two entries with the same name in the same country this close together are one town.
SAME_TOWN_KM = 10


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


def read_towns(lines: Iterable[str], min_population: int = 0) -> list[Town]:
    """GeoNames cities file: 19 tab-separated columns (name 1, lat 4, lon 5, class 6, code 7, country 8, people 14)."""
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
        towns.append(Town(name, lat, lon, population, country))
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
    ap.add_argument("--min-population", type=int, default=0)
    args = ap.parse_args(argv)

    with open_text(args.countries) as f:
        countries = read_countries(f)
    with open_text(args.cities) as f:
        found = read_towns(f, args.min_population)
    towns = without_districts(without_doubles(found))
    data = encode(towns, countries)
    assert len(decode(data).towns) == len(towns)  # the file reads back
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_bytes(data)

    missing = sorted({t.country for t in towns} - countries.keys())
    print(f"{len(towns):,} towns ({len(found) - len(towns)} doubles and city districts left out) in "
          f"{len({t.country for t in towns})} countries -> {args.out} ({len(data) / 1024:,.0f} KB)")
    if missing:
        print(f"no country name for: {', '.join(missing)} (the code is shown instead)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
