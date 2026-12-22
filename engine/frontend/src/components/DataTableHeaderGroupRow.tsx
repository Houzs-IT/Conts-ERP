import { Fragment, type CSSProperties } from "react";
import { cn } from "../lib/utils";
import { headerLabel } from "../lib/columnHeaderLabel";
import { BLANK_LINE, BLOCK_LINE, headerRuns, type BlockEdges, type HeaderRun } from "./dataTableHeaderGroups";

/**
 * The row above DataTable's column names: one merged cell per block of columns ("Invoice", "Cost", "Margin"), and a
 * blank cell over the columns outside the blocks, so each of those reads as one tall header. Every cell freezes with
 * the columns under it. Nothing is drawn while no block has a column on screen.
 *
 * The cells carry no `data-col-key`: the table takes its column widths from the header cells that have one.
 */
export function DataTableHeaderGroupRow<C extends { key: string; headerGroup?: string }>({
  columns, edges, gutters, slack, stickyLeft, stickyRight, stickyRightCount, widthOf,
}: {
  /** The columns on screen, frozen ones at their edges. */
  columns: readonly C[];
  edges: BlockEdges;
  /** Leading cells that are no column: the tick box, the chevron. */
  gutters: number;
  /** The names row has the blank cell that takes the slack, before the right-frozen columns. */
  slack: boolean;
  /** Offsets of the frozen columns by position, as the names row uses them: no entry = not frozen. */
  stickyLeft: readonly number[];
  stickyRight: readonly number[];
  stickyRightCount: number;
  widthOf: (column: C) => number;
}) {
  const runs = headerRuns(columns, stickyLeft.length, stickyRightCount);
  if (runs.length === 0) return null;
  const leftEnd = stickyLeft.length;
  const rightStart = columns.length - stickyRightCount;
  /* What the frozen columns cover on each side: a block's name stays clear of them while its columns scroll by. */
  const clear: CSSProperties = {
    left: leftEnd > 0 ? stickyLeft[leftEnd - 1] + widthOf(columns[leftEnd - 1]) : 0,
    right: stickyRightCount > 0 ? stickyRight[rightStart] + widthOf(columns[rightStart]) : 0,
  };
  const blank = <th aria-hidden className={cn("bg-surface-dim p-0", edges.blank && BLANK_LINE)} />;

  const cellOf = (run: HeaderRun) => {
    const colSpan = run.to - run.from + 1;
    const left = stickyLeft.at(run.from);
    const right = stickyRight.at(run.to);
    const frozen = left !== undefined || right !== undefined;
    const style: CSSProperties | undefined = frozen
      ? { position: "sticky", zIndex: 30, ...(left !== undefined ? { left } : { right }) }
      : undefined;
    const className = cn(
      "bg-surface-dim p-0",
      edges.at.has(run.from) && BLOCK_LINE,
      run.to === leftEnd - 1 && "border-r border-r-border shadow-freeze-r",
      stickyRightCount > 0 && run.from === rightStart && "border-l border-l-border shadow-freeze-l",
    );
    if (run.label === null) return <th aria-hidden colSpan={colSpan} style={style} className={className} />;
    return (
      <th
        scope="colgroup"
        colSpan={colSpan}
        style={style}
        /* Clip, not hidden: a hidden overflow would make this cell the box the name sticks in, and the name would
           scroll away with the block's middle. */
        className={cn(className, "overflow-clip border-b border-b-border text-center text-[12px] font-bold leading-tight text-ink")}
      >
        <span className="sticky inline-block max-w-full truncate px-3 py-1.5 align-bottom" style={frozen ? undefined : clear}>
          {headerLabel(run.label)}
        </span>
      </th>
    );
  };

  return (
    <tr data-header-groups="">
      {gutters > 0 && <th aria-hidden colSpan={gutters} className="bg-surface-dim p-0" />}
      {runs.map((run) => (
        <Fragment key={run.from}>
          {slack && run.from === rightStart && blank}
          {cellOf(run)}
        </Fragment>
      ))}
      {slack && stickyRightCount === 0 && blank}
    </tr>
  );
}
