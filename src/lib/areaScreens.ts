import { NAV, groupName } from './navigation';

export interface AreaPlace { place: string; screens: string[] }

export function screensByArea(): Map<string, AreaPlace[]> {
  const placesByArea = new Map<string, Map<string, Set<string>>>();
  const addScreen = (areaKey: string, place: string, screen: string) => {
    const places = placesByArea.get(areaKey) ?? new Map<string, Set<string>>();
    places.set(place, (places.get(place) ?? new Set<string>()).add(screen));
    placesByArea.set(areaKey, places);
  };
  for (const navGroup of NAV) {
    const section = groupName(navGroup.label);
    for (const navItem of navGroup.items) {
      const itemArea = navItem.area ?? navItem.key;
      if (!navItem.children) { addScreen(itemArea, section, navItem.label); continue; }
      for (const navChild of navItem.children) addScreen(navChild.area ?? itemArea, `${section} › ${navItem.label}`, navChild.label);
    }
  }
  return new Map([...placesByArea].map(([areaKey, places]) => [areaKey, [...places].map(([place, screens]) => ({ place, screens: [...screens] }))]));
}

const AREA_SCREENS = screensByArea();

export function screensLinesFor(areaKey: string, areaLabel: string): string[] {
  const places = AREA_SCREENS.get(areaKey) ?? [];
  const isOnlyItself = places.length === 1 && places[0].screens.length === 1 && places[0].screens[0].toLowerCase() === areaLabel.toLowerCase();
  return isOnlyItself ? [] : places.map(({ place, screens }) => `${place}: ${screens.join(', ')}`);
}
