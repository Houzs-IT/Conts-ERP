export type RowMenuItem = {
  label: string;
  onClick: () => void;
  danger?: boolean;
  divider?: boolean;
};

export type MaybeItem = RowMenuItem | null | false | undefined;

const DIVIDER: RowMenuItem = { label: "", onClick: () => {}, divider: true };

export function buildRowMenu(...groups: MaybeItem[][]): RowMenuItem[] {
  const kept = groups
    .map((g) => g.filter((i): i is RowMenuItem => !!i))
    .filter((g) => g.length > 0);
  return kept.flatMap((g, i) => (i === 0 ? g : [DIVIDER, ...g]));
}

export function dangerItem(label: string, onClick: () => void): RowMenuItem {
  return { label, onClick, danger: true };
}
