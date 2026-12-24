import { useMemo } from 'react';
import {
  allCities,
  allPostcodes,
  citiesInState,
  distinctStates,
  postcodesForCity,
  postcodesInCity,
  postcodesInState,
  resolveCityState,
  resolvePostcode,
  type LocalityRow,
} from './localities-queries';

export interface AddressTriple {
  state: string;
  city: string;
  postcode: string;
}

export const cityOptionsFor = (rows: LocalityRow[], state: string): string[] =>
  (state ? citiesInState(rows, state) : allCities(rows));

export const postcodeOptionsFor = (rows: LocalityRow[], state: string, city: string): string[] => {
  if (state && city) return postcodesInCity(rows, state, city);
  if (state) return postcodesInState(rows, state);
  if (city) return postcodesForCity(rows, city);
  return allPostcodes(rows);
};

export const pickState = (nextState: string): AddressTriple =>
  ({ state: nextState, city: '', postcode: '' });

export const pickCity = (
  rows: LocalityRow[],
  current: AddressTriple,
  nextCity: string,
): AddressTriple => {
  const resolved = nextCity ? resolveCityState(rows, nextCity) : null;
  return {
    state: resolved && resolved !== current.state ? resolved : current.state,
    city: nextCity,
    postcode: '',
  };
};

export const pickPostcode = (
  rows: LocalityRow[],
  current: AddressTriple,
  nextPostcode: string,
): AddressTriple => {
  const resolved = nextPostcode ? resolvePostcode(rows, nextPostcode) : null;
  return {
    state: resolved?.state && resolved.state !== current.state ? resolved.state : current.state,
    city: resolved?.city && resolved.city !== current.city ? resolved.city : current.city,
    postcode: nextPostcode,
  };
};

export const cityPlaceholder = (state: string): string =>
  (state ? 'Pick city' : 'Pick city — State fills in');

export const postcodePlaceholder = (state: string, city: string): string => {
  if (city) return 'Pick postcode';
  if (state) return 'Pick postcode — City fills in';
  return 'Pick postcode — State and City fill in';
};

export const useAddressCascade = (
  rows: LocalityRow[],
  state: string,
  city: string,
): { states: string[]; cities: string[]; postcodes: string[] } => {
  const states = useMemo(() => distinctStates(rows), [rows]);
  const cities = useMemo(() => cityOptionsFor(rows, state), [rows, state]);
  const postcodes = useMemo(() => postcodeOptionsFor(rows, state, city), [rows, state, city]);
  return { states, cities, postcodes };
};
