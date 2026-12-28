import { Fragment, type CSSProperties } from "react";
import { cn } from "../lib/utils";
import { headerLabel } from "../lib/columnHeaderLabel";
import { BLANK_LINE, BLOCK_LINE, headerRuns, type BlockEdges, type HeaderRun } from "./dataTableHeaderGroups";

export function DataTableHeaderGroupRow<C extends { key: string; headerGroup?: string }>({
  columns, edges, gutters, slack, stickyLeft, stickyRight, stickyRightCount, widthOf,
}: {
  columns: readonly C[];
  edges: BlockEdges;
  gutters: number;
  slack: boolean;
  stickyLeft: readonly number[];
  stickyRight: readonly number[];
  stickyRightCount: number;
  widthOf: (column: C) => number;
}) {
  const runs = headerRuns(columns, stickyLeft.length, stickyRightCount);
  if (runs.length === 0) return null;
  const leftEnd = stickyLeft.length;
  const rightStart = columns.length - stickyRightCount;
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
