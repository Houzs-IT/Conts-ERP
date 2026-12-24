import { roomSectionHeadings } from '../../vendor/shared/renovation-property';

const key = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

export function insertRoomSections<T extends { heading: string }>(
  sections: readonly T[],
  bedrooms: number,
  bathrooms: number,
  make: (heading: string) => T,
  commonFirst = false,
): { sections: T[]; added: string[] } {
  const out = [...sections];
  const added: string[] = [];
  const layoutRooms = roomSectionHeadings(bedrooms, bathrooms);
  const rooms = commonFirst ? [DEFAULT_ROOM, ...layoutRooms.filter((h) => key(h) !== key(DEFAULT_ROOM))] : layoutRooms;
  const indexOf = (h: string) => out.findIndex((s) => key(s.heading) === key(h));
  let last = -1;
  rooms.forEach((h, i) => {
    const at = indexOf(h);
    if (at >= 0) { last = at; return; }
    let pos: number;
    if (last >= 0) pos = last + 1;
    else {
      const later = rooms.slice(i + 1).map(indexOf).filter((x) => x >= 0);
      pos = later.length ? Math.min(...later) : out.length;
    }
    out.splice(pos, 0, make(h));
    added.push(h);
    last = pos;
  });
  return { sections: out, added };
}

export function generateRooms(rooms: readonly string[], bedrooms: number, bathrooms: number): { rooms: string[]; added: string[] } {
  const r = insertRoomSections(rooms.map((heading) => ({ heading })), bedrooms, bathrooms, (heading) => ({ heading }), true);
  return { rooms: r.sections.map((s) => s.heading), added: r.added };
}

export function renameRoom(rooms: readonly string[], from: string, to: string): string[] | null {
  const name = to.trim().replace(/\s+/g, ' ');
  if (!name) return null;
  if (rooms.some((r) => r !== from && key(r) === key(name))) return null;
  return rooms.map((r) => (r === from ? name : r));
}

export function moveRoom(rooms: readonly string[], index: number, dir: -1 | 1): string[] {
  const j = index + dir;
  if (index < 0 || j < 0 || j >= rooms.length) return [...rooms];
  const out = [...rooms];
  [out[index], out[j]] = [out[j]!, out[index]!];
  return out;
}

export function nextRoomName(rooms: readonly string[]): string {
  for (let n = rooms.length + 1; ; n++) {
    const name = `Room ${n}`;
    if (!rooms.some((r) => key(r) === key(name))) return name;
  }
}

export function groupByRoom<T extends { room: string }>(rooms: readonly string[], rows: readonly T[]): { groups: Array<{ room: string; rows: T[] }>; unplaced: T[] } {
  const groups = rooms.map((room) => ({ room, rows: [] as T[] }));
  const unplaced: T[] = [];
  for (const row of rows) {
    const g = groups.find((x) => key(x.room) === key(row.room));
    if (g && row.room.trim()) g.rows.push(row);
    else unplaced.push(row);
  }
  return { groups, unplaced };
}

export function autoRoomsPlan(
  rooms: readonly string[],
  lines: ReadonlyArray<{ key: string; filled: boolean }>,
  layout: { bedrooms: number; bathrooms: number } | null,
): { rooms: string[]; assign: Record<string, string> } | null {
  if (!layout || lines.some((l) => l.filled)) return null;
  const made = generateRooms([], layout.bedrooms, layout.bathrooms).rooms;
  return { rooms: made, assign: Object.fromEntries(lines.map((l) => [l.key, made[0]!])) };
}

export const DEFAULT_ROOM = 'Common area';

export function placeRows<T extends { key: string; room: string }>(rooms: readonly string[], rows: readonly T[]): { rooms: string[]; roomOf: Record<string, string> } {
  const list = rooms.length > 0 ? [...rooms] : [DEFAULT_ROOM];
  const find = (r: string) => list.find((x) => key(x) === key(r));
  const roomOf: Record<string, string> = {};
  for (const row of rows) {
    const hit = row.room.trim() ? find(row.room) : undefined;
    if (hit) { roomOf[row.key] = hit; continue; }
    let common = find(DEFAULT_ROOM);
    if (!common) { list.unshift(DEFAULT_ROOM); common = DEFAULT_ROOM; }
    roomOf[row.key] = common;
  }
  return { rooms: list, roomOf };
}

export interface GroupedRoomRows<T> {
  rooms: string[];
  roomOf: Record<string, string>;
  groups: Array<{ room: string; rows: T[] }>;
  lineNumberOf: Map<string, number>;
}

export function groupRoomRows<T extends { key: string; room: string; group?: string }>(rooms: readonly string[], rows: readonly T[]): GroupedRoomRows<T> {
  const placed = placeRows(rooms, rows);
  const groups = placed.rooms.map((room) => {
    const inRoom = rows.filter((row) => placed.roomOf[row.key] === room);
    const groupLabels = [...new Set(inRoom.map((row) => row.group).filter((label): label is string => !!label))];
    return { room, rows: [...groupLabels.flatMap((label) => inRoom.filter((row) => row.group === label)), ...inRoom.filter((row) => !row.group)] };
  });
  const lineNumberOf = new Map<string, number>();
  let nextLineNumber = 1;
  for (const roomGroup of groups) for (const row of roomGroup.rows) lineNumberOf.set(row.key, nextLineNumber++);
  return { ...placed, groups, lineNumberOf };
}

export type DropPlace = 'before' | 'after';

export function moveKeyNear<T>(items: readonly T[], keyOf: (entry: T) => string, movedKey: string, targetKey: string | null, place: DropPlace): T[] {
  const moved = items.find((entry) => keyOf(entry) === movedKey);
  if (!moved || movedKey === targetKey) return [...items];
  const rest = items.filter((entry) => keyOf(entry) !== movedKey);
  const targetIndex = targetKey === null ? -1 : rest.findIndex((entry) => keyOf(entry) === targetKey);
  if (targetIndex < 0) return [...rest, moved];
  rest.splice(place === 'before' ? targetIndex : targetIndex + 1, 0, moved);
  return rest;
}
