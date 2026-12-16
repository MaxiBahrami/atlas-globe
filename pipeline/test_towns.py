"""
Tests for the towns pipeline. Run: python3 -m unittest discover -s pipeline -v

fixtures/sample.bin and fixtures/sample-names.txt are written by this file (UPDATE_FIXTURE=1) and read by
the TypeScript tests too, so the Python writer and the browser's reader are checked against the same bytes.
"""

from __future__ import annotations

import os
import struct
import unittest
from pathlib import Path

from build_towns import km_between, local_names, only_small, read_countries, read_country_codes, read_towns, without_districts, without_doubles
from towns_format import HEADER, SMALL_BUCKETS, Town, box_of, bucket_of, decode_near, encode_near, near_areas, decode, decode_names, decode_small, encode, encode_names, encode_small, head_of, heads, simplify

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "sample.bin"
NAMES_FIXTURE = FIXTURE.with_name("sample-names.txt")


def row(gid, name, lat, lon, code, cc, people, others=""):
    """One line in GeoNames' 19-column layout; `others` is its comma-separated alternate names."""
    cols = [str(gid), name, name, others, str(lat), str(lon), "P", code, cc, "", "", "", "", "", str(people), "", "", "Europe/X", "2026-01-01"]
    return "\t".join(cols) + "\n"


CITIES = [
    row(1, "Stockholm", 59.32938, 18.06871, "PPLC", "SE", 1515017, "Estocolmo,Stokholm,Holmia,STO,Стокгольм"),
    row(2, "Gothenburg", 57.70716, 11.96679, "PPLA", "SE", 572799, "GOT,Goteborg,Göteborg,Gothenburg,göteborg,Gotemburgo,Гётеборг"),
    row(3, "Södermalm", 59.31278, 18.07577, "PPLX", "SE", 99685),       # part of Stockholm: left out
    row(4, "Luxembourg", 49.61167, 6.13, "PPLC", "LU", 76684),
    row(5, "Esch-sur-Alzette", 49.49583, 5.98056, "PPLA", "LU", 36625),
    row(6, "São Paulo", -23.5475, -46.63611, "PPLA", "BR", 10021295, "Sao Paulo,San Paulo,Sampa,Сан-Паулу,圣保罗"),
    row(7, "Springfield", 39.80172, -89.64371, "PPLA", "US", 114394),
    row(8, "Springfield", 42.10148, -72.58981, "PPL", "US", 155929),    # same name, other town: kept
    row(9, "Springfield", 42.11, -72.60, "PPL", "US", 20000),           # 1 km away: the same town, left out
    row(10, "Suva", -18.14161, 178.44149, "PPLC", "FJ", 77366),
    row(11, "Old Town", 10, 10, "PPLQ", "XX", 50000),                    # abandoned: left out
    row(12, "Paris", 48.85341, 2.3488, "PPLC", "FR", 2138551),
    row(13, "Paris 06 Luxembourg", 48.84912, 2.33201, "PPL", "FR", 41100), # a district of Paris: left out
    row(14, "Marseille 01", 43.29973, 5.38365, "PPLA5", "FR", 40919),      # its city is not in the list: kept
    row(15, "Kyoto", 35.02107, 135.75385, "PPLA", "JP", 1459640, "Kioto,Kyoto-shi,京都,京都市,kyoto shi,Quioto,UKY"),
]
COUNTRIES = [
    "#ISO\tISO3\tISO-Numeric\tfips\tCountry\n",
    "SE\tSWE\t752\tSW\tSweden\tStockholm\n",
    "LU\tLUX\t442\tLU\tLuxembourg\tLuxembourg\n",
    "BR\tBRA\t076\tBR\tBrazil\tBrasilia\n",
    "US\tUSA\t840\tUS\tUnited States\tWashington\n",
    "FJ\tFJI\t242\tFJ\tFiji\tSuva\n",
    "FR\tFRA\t250\tFR\tFrance\tParis\n",
    "JP\tJPN\t392\tJA\tJapan\tTokyo\n",
]


def sample_towns() -> list[Town]:
    return without_districts(without_doubles(read_towns(CITIES)))


def sample() -> bytes:
    return encode(sample_towns(), read_countries(COUNTRIES))


def sample_names() -> bytes:
    return encode_names(sample_towns())


class Reading(unittest.TestCase):
    def test_keeps_towns_and_leaves_out_city_parts_and_lost_places(self):
        names = [t.name for t in read_towns(CITIES)]
        self.assertNotIn("Södermalm", names)
        self.assertNotIn("Old Town", names)
        self.assertEqual(names.count("Springfield"), 3)

    def test_a_population_floor(self):
        self.assertEqual({t.name for t in read_towns(CITIES, 1_000_000)}, {"Stockholm", "São Paulo", "Paris", "Kyoto"})

    def test_country_codes_by_number(self):
        codes = read_country_codes(COUNTRIES)
        self.assertEqual(codes["752"], "SE")
        self.assertEqual(codes["076"], "BR")  # kept with its leading zero, as the borders file writes it

    def test_country_names(self):
        self.assertEqual(read_countries(COUNTRIES)["SE"], "Sweden")
        self.assertNotIn("#I", read_countries(COUNTRIES))

    def test_one_town_listed_twice_becomes_one_but_two_springfields_stay_two(self):
        towns = without_doubles(read_towns(CITIES))
        springs = sorted(t.population for t in towns if t.name == "Springfield")
        self.assertEqual(springs, [114394, 155929])

    def test_numbered_districts_of_a_city_in_the_list_are_left_out(self):
        names = {t.name for t in without_districts(read_towns(CITIES))}
        self.assertIn("Paris", names)
        self.assertNotIn("Paris 06 Luxembourg", names)
        self.assertIn("Marseille 01", names)

    def test_distance(self):
        sthlm = Town("a", 59.3293, 18.0686, 0, "SE")
        lux = Town("b", 49.6116, 6.1319, 0, "LU")
        self.assertAlmostEqual(km_between(sthlm, lux), 1323, delta=10)


class LocalNames(unittest.TestCase):
    def names_of(self, name):
        return next(t.local_names for t in read_towns(CITIES) if t.name == name)

    def test_a_countrys_own_script_stays_other_scripts_go(self):
        self.assertEqual(self.names_of("Kyoto"), ("Kioto", "京都", "京都市", "Quioto"))
        self.assertNotIn("Гётеборг", self.names_of("Gothenburg"))  # Cyrillic is not Sweden's
        self.assertNotIn("圣保罗", self.names_of("São Paulo"))

    def test_the_spelling_with_accents_stays(self):
        self.assertEqual(self.names_of("Gothenburg"), ("Göteborg", "Gotemburgo"))

    def test_codes_machine_spellings_and_wrappers_go(self):
        self.assertEqual(self.names_of("Stockholm"), ("Estocolmo", "Stokholm", "Holmia"))  # STO is a code
        self.assertEqual(local_names("Kyoto", "Kyoto", "kyoto shi,Kyoto-shi,UKY", "JP"), ())

    def test_names_a_letter_off_stay(self):
        self.assertEqual(local_names("Lisbon", "Lisbon", "Lisboa,LIS", "PT"), ("Lisboa",))
        self.assertEqual(self.names_of("São Paulo"), ("San Paulo", "Sampa"))

    def test_simplify_matches_the_browser(self):
        self.assertEqual(simplify("Göteborg-Centrum"), "goteborg centrum")

    def test_the_names_file_lines_up_with_the_towns_file(self):
        towns = decode(sample()).towns
        names = decode_names(sample_names())
        self.assertEqual(len(names), len(towns))
        self.assertEqual(names[[t.name for t in towns].index("Gothenburg")], ("Göteborg", "Gotemburgo"))
        self.assertEqual(names[[t.name for t in towns].index("Suva")], ())

    def test_refuses_a_broken_names_file(self):
        data = sample_names()
        with self.assertRaises(ValueError):
            decode_names(b"NOPE" + data[4:])
        with self.assertRaises(ValueError):
            decode_names(data.rsplit(b"\n", 1)[0])
        with self.assertRaises(ValueError):
            encode_names([Town("A", 0, 0, 1, "SE", ("tab\there",))])


class File(unittest.TestCase):
    def test_reads_back_what_was_written_within_a_few_hundred_metres(self):
        towns = without_districts(without_doubles(read_towns(CITIES)))
        back = decode(sample())
        self.assertEqual(len(back.towns), len(towns))
        by_pop = {t.population: t for t in towns}
        for t in back.towns:
            src = by_pop[t.population]
            self.assertEqual((t.name, t.country), (src.name, src.country))
            self.assertLess(km_between(t, src), 0.7)
        self.assertEqual(back.countries["FJ"], "Fiji")

    def test_largest_first(self):
        pops = [t.population for t in decode(sample()).towns]
        self.assertEqual(pops, sorted(pops, reverse=True))
        self.assertEqual(decode(sample()).towns[0].name, "São Paulo")

    def test_every_column_can_be_viewed_in_place(self):
        data = sample()
        n = HEADER.unpack_from(data, 0)[3]
        self.assertEqual((HEADER.size + 2 * n) % 2, 0)
        self.assertEqual((HEADER.size + 4 * n) % 4, 0)

    def test_the_edges_of_the_world(self):
        edge = [Town("N", 90, 180, 1, "AQ"), Town("S", -90, -180, 1, "AQ")]
        back = decode(encode(edge, {})).towns
        self.assertEqual({(t.lat, t.lon) for t in back}, {(90.0, 180.0), (-90.0, -180.0)})
        self.assertEqual(decode(encode(edge, {})).countries["AQ"], "AQ")  # no name: the code stands in

    def test_refuses_what_it_cannot_store(self):
        with self.assertRaises(ValueError):
            encode([Town("Two\nlines", 0, 0, 1, "SE")], {})
        with self.assertRaises(ValueError):
            encode([Town(f"T{i}", 0, 0, 1, f"{chr(65 + i // 26 % 26)}{chr(65 + i % 26)}") for i in range(300)], {})

    def test_refuses_a_broken_file(self):
        data = sample()
        with self.assertRaises(ValueError):
            decode(b"NOPE" + data[4:])
        with self.assertRaises(ValueError):
            decode(data[:-3])
        with self.assertRaises(ValueError):
            decode(data[:4] + struct.pack("<H", 9) + data[6:])

    def test_the_fixture_the_browser_tests_read_is_current(self):
        if os.environ.get("UPDATE_FIXTURE"):
            FIXTURE.write_bytes(sample())
            NAMES_FIXTURE.write_bytes(sample_names())
        hint = "run UPDATE_FIXTURE=1 python3 -m unittest discover -s pipeline"
        self.assertEqual(FIXTURE.read_bytes(), sample(), hint)
        self.assertEqual(NAMES_FIXTURE.read_bytes(), sample_names(), hint)



class SmallTowns(unittest.TestCase):
    """The smaller towns, written for search only (towns_format.py, "the smaller towns")."""

    def test_heads_are_four_letters_without_spaces_and_each_later_long_word(self):
        self.assertEqual(head_of("san jose del monte"), "sanj")
        self.assertEqual(head_of("ely"), "ely")
        self.assertEqual(heads("san jose del monte"), {"sanj", "jose", "mont"})
        self.assertEqual(heads("new york mills"), {"newy", "york", "mill"})

    def test_buckets_are_the_same_numbers_as_in_the_browser(self):
        # src/small.test.ts pins the same numbers: the writer and the reader must agree.
        self.assertEqual([bucket_of(h) for h in ["sanj", "ely", "моск", "京都", "york"]], [109, 167, 64, 130, 70])

    def test_files_read_back_largest_first_with_every_bucket_present(self):
        towns = [
            Town("Skanör med Falsterbo", 55.4004, 12.8501, 7077, "SE"),
            Town("New York Mills", 43.1054, -75.2913, 3308, "US"),
            Town("Ely", 39.2474, -114.8886, 4134, "US"),
            Town("Пушкино", 56.0104, 37.8471, 9000, "RU", ("Пушкино",)),
        ]
        files = encode_small(towns)
        self.assertEqual(len(files), SMALL_BUCKETS)
        bucket, rows = decode_small(files[bucket_of("york")])
        self.assertEqual(bucket, bucket_of("york"))
        mills = [r for r in rows if r.name == "New York Mills"]
        self.assertEqual(len(mills), 1)
        self.assertEqual((mills[0].key, mills[0].found_as, mills[0].lat, mills[0].lon, mills[0].country), ("new york mills", "", 43.105, -75.291, "US"))
        _, ely = decode_small(files[bucket_of("ely")])
        self.assertIn("Ely", [r.name for r in ely])
        # A name the same as the own one once simplified is written once.
        all_rows = [r for d in files.values() for r in decode_small(d)[1]]
        self.assertEqual(sum(1 for r in all_rows if r.name == "Пушкино"), 1)

    def test_the_small_list_leaves_out_the_big_towns(self):
        big = [Town("Lund", 55.7058, 13.1932, 91940, "SE")]
        small = [Town("Lund", 55.70, 13.19, 91940, "SE"), Town("Lund", 63.0, 17.0, 1200, "SE"), Town("Ystad", 55.43, 13.82, 18000, "SE")]
        self.assertEqual([(t.name, t.lat) for t in only_small(small, big)], [("Lund", 63.0), ("Ystad", 55.43)])


class TownsByArea(unittest.TestCase):
    """The smaller towns by area, for their names close up (towns_format.py, "by area")."""

    def test_an_areas_box_follows_from_its_name(self):
        # src/near.test.ts pins the same boxes.
        self.assertEqual(box_of(""), (-90, -180, 90, 180))
        self.assertEqual(box_of("2"), (0, -180, 90, 0))
        self.assertEqual(box_of("31"), (0, 90, 45, 180))
        self.assertEqual(box_of("3021"), (22.5, 22.5, 33.75, 45))

    def test_areas_split_until_small_and_read_back(self):
        towns = [Town(f"T{i}", 55 + i / 1000, 13 + i / 1000, 1000 + i, "SE") for i in range(10)] + [Town("Far", -33.9, 151.2, 5000, "AU")]
        areas = near_areas(towns, most=4)
        self.assertEqual(sum(len(v) for v in areas.values()), 11)
        self.assertTrue(all(len(v) <= 4 or len(k) >= 12 for k, v in areas.items()))
        for area, inside in areas.items():
            s, w, n, e = box_of(area)
            self.assertTrue(all(s <= t.lat <= n and w <= t.lon <= e for t in inside), area)
        index, files = encode_near(areas)
        self.assertEqual(index.decode().split("\n")[1:], sorted(areas))
        area, back = decode_near(files[next(iter(areas))])
        self.assertEqual([t.population for t in back], sorted((t.population for t in back), reverse=True), "largest first")


if __name__ == "__main__":
    unittest.main()