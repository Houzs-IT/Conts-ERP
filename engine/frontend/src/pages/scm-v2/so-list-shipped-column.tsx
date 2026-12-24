import type { Column } from "../../components/DataTable";
import { ShippedProgressPill } from "../../components/ShippedProgressPill";
import {
  shippedProgressOf,
  shippedProgressLabel,
  type ShippedProgressFields,
} from "../../vendor/scm/lib/shipped-progress";

export { ShippedProgressPill };

export function shippedProgressColumn<R extends ShippedProgressFields>(): Column<R> {
  return {
    key: "shipped_progress",
    group: "Logistics",
    label: "Delivered",
    width: "120px",
    defaultHidden: true,
    disableSort: true,
    getValue: (r) => {
      const p = shippedProgressOf(r);
      return p.state === "unknown" ? "" : (shippedProgressLabel(p) ?? "");
    },
    sortValue: (r) => {
      const p = shippedProgressOf(r);
      if (p.state === "unknown") return 2;
      return p.deliverable > 0 ? p.shipped / p.deliverable : 1;
    },
    render: (r) => <ShippedProgressPill row={r} />,
  };
}
