import { pageJson } from './i18n';
const given = pageJson('globe-config', {});
export const BASE = given.base ?? import.meta.env.BASE_URL;
export const TILES = given.tiles ?? null;
export const PLACES = given.places ?? [
    { id: 'stockholm', name: 'Stockholm', code: 'SE', country: 'Sweden', lat: 59.3293, lon: 18.0686, live: true, places: 100, url: 'https://biruni.pro/atlas?city=stockholm' },
    { id: 'luxembourg', name: 'Luxembourg', code: 'LU', country: 'Luxembourg', lat: 49.6116, lon: 6.1319, live: true, places: 100, url: 'https://biruni.pro/atlas?city=luxembourg' },
    { id: 'gothenburg', name: 'Gothenburg', code: 'SE', country: 'Sweden', lat: 57.7089, lon: 11.9746, live: false },
    { id: 'paris', name: 'Paris', code: 'FR', country: 'France', lat: 48.8566, lon: 2.3522, live: false },
    { id: 'berlin', name: 'Berlin', code: 'DE', country: 'Germany', lat: 52.52, lon: 13.405, live: false },
    { id: 'london', name: 'London', code: 'GB', country: 'United Kingdom', lat: 51.5072, lon: -0.1276, live: false },
];
