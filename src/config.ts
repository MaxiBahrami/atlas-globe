import type { Streets } from './streets';
import { pageJson } from './i18n';

/**
 * What a host page can set, as JSON in <script type="application/json" id="globe-config">. On its own (GitHub Pages,
 * local) the globe uses the defaults below; EDUFY's Atlas passes its own cities, counts and addresses.
 */
export interface Place {
  id: string;
  name: string;
  code: string;      // the country, ISO 3166 alpha-2 ("SE")
  country: string;   // its English name, when the browser cannot name it
  lat: number;
  lon: number;
  live: boolean;
  places?: number;
  url?: string;
  /** Its stories cover the whole country (Luxembourg): every town there opens this card. */
  wholeCountry?: boolean;
}

interface Config {
  /** Where the data and textures folders are: '/' locally, '/atlas-globe/' on GitHub Pages. */
  base?: string;
  /** Close-up pictures: an address with {layer} (day, night), {z}, {row}, {col}. Default: NASA GIBS itself. */
  tiles?: string;
  /** Yesterday's clouds: an address with {sat} (NOAA20, NOAA21), {date} and {width}. Default: NASA GIBS itself. */
  clouds?: string;
  /** A street map to zoom into (streets.ts). None: the globe's closest view is the end. */
  streets?: Streets;
  places?: Place[];
}

const given: Config = pageJson('globe-config', {});

export const BASE = given.base ?? import.meta.env.BASE_URL;
export const TILES = given.tiles ?? null;
export const CLOUDS = given.clouds ?? null;
export const STREETS = given.streets ?? null;

export const PLACES: Place[] = given.places ?? [
  { id: 'stockholm', name: 'Stockholm', code: 'SE', country: 'Sweden', lat: 59.3293, lon: 18.0686, live: true, places: 100, url: 'https://biruni.pro/atlas?city=stockholm' },
  { id: 'luxembourg', name: 'Luxembourg', code: 'LU', country: 'Luxembourg', lat: 49.6116, lon: 6.1319, live: true, places: 100, url: 'https://biruni.pro/atlas?city=luxembourg', wholeCountry: true },
  { id: 'gothenburg', name: 'Gothenburg', code: 'SE', country: 'Sweden', lat: 57.7089, lon: 11.9746, live: false },
  { id: 'paris', name: 'Paris', code: 'FR', country: 'France', lat: 48.8566, lon: 2.3522, live: false },
  { id: 'berlin', name: 'Berlin', code: 'DE', country: 'Germany', lat: 52.52, lon: 13.405, live: false },
  { id: 'london', name: 'London', code: 'GB', country: 'United Kingdom', lat: 51.5072, lon: -0.1276, live: false },
];
