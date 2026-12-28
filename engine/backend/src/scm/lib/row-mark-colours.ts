export const ROW_MARK_COLOURS = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'grey'] as const;

export type RowMarkColour = (typeof ROW_MARK_COLOURS)[number];

export function isRowMarkColour(x: string): x is RowMarkColour {
  return (ROW_MARK_COLOURS as readonly string[]).includes(x);
}
