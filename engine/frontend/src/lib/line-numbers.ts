export function lineRefs(lineNumbers: readonly number[]): string {
  const ascending = [...new Set(lineNumbers)].sort((first, second) => first - second);
  if (ascending.length < 2) return `Line ${ascending.join('')}`;
  return `Lines ${ascending.slice(0, -1).join(', ')} and ${ascending.slice(-1).join('')}`;
}

export function lineNumbersWhere<Row>(shownRows: readonly Row[], isWanted: (row: Row) => boolean): number[] {
  return shownRows.flatMap((row, position) => (isWanted(row) ? [position + 1] : []));
}

export function noProductMessage(lineNumbers: readonly number[], roomName = ''): string {
  if (lineNumbers.length === 0) return 'A line has no product. Choose one or remove the line.';
  if (new Set(lineNumbers).size > 1) return `${lineRefs(lineNumbers)} have no product. Choose one for each or remove those lines.`;
  return `${lineRefs(lineNumbers)}${roomName ? ` (${roomName})` : ''} has no product. Choose one or remove the line.`;
}
