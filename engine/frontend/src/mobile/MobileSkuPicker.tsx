import { useEffect, useMemo, useState } from "react";
import { useMfgProductSearch, type MfgCategory, type MfgProductRow } from "../vendor/scm/lib/mfg-products-queries";
import "./mobile.css";
import { useCategoryOptions } from "../vendor/scm/lib/renovation-catalog-queries";
import { catalogItemReader, groupSkusByItem } from "../vendor/scm/lib/sku-items";

/* Perf cap (parity with SalesOrderNewFromProducts, PR #342) — never render more
   than this many rows at once. The full active catalog is ~1141 SKUs; painting
   every one as a bottom-sheet button froze the sheet on open + on each keystroke.
   Beyond the cap a hint tells the operator to narrow by search / category. */
const RENDER_CAP = 60;
const TOUCH_PX = 44;

const toPickedSku = (product: MfgProductRow): PickedSku => ({
  itemCode: product.code,
  itemGroup: product.category.toLowerCase(),
  name: product.name,
  unitPriceSen: product.sell_price_sen ?? 0,
  category: product.category,
  uom: product.uom ?? null,
});

/* ---------------------------------------------------------------------------
 * MobileSkuPicker — searchable bottom-sheet SKU catalog picker for the mobile
 * Sales Order line editor. Queries the REAL catalog through
 * useMfgProductSearch({ category, search }) (GET /mfg-products?limit=), so a tapped row
 * seeds the line with a genuine item_code + item_group + name (+ the catalog
 * selling price, which still BINDS on tap to default the line's unit price —
 * it is just no longer displayed here; Owner 2026-07-16: "amount 不需要").
 * The server recomputes the honest price on save — this picker never asserts
 * a price.
 *
 * Category is a FILTER chip row inside the sheet (never a mandatory pre-select
 * that blocks item selection): "All" shows every SKU, tapping a chip narrows
 * the list. Presentation reuses the app's bottom-sheet chrome (.sheet-bd /
 * .sheet / .grab / .sheet-head / .sheet-x / .sheet-scroll) + .searchbar /
 * .chips / .chip classes from mobile.css.
 * ------------------------------------------------------------------------- */

/* The line's category axis maps 1:1 to a catalog category. "" (General item)
   shows every SKU with no category filter. */
export type SkuPickerCat = "" | "sofa" | "bedframe";

/** What a picked SKU hands back to the line: the canonical catalog code, the
 *  lowercase item_group the backend variant rule reads, the display name, and
 *  the catalog SELLING price in centi (defaults the line's unit price; the
 *  server recompute stays authoritative on save). */
export type PickedSku = {
  itemCode: string;
  itemGroup: string;
  name: string;
  unitPriceSen: number;
  category: MfgCategory;
  /* The SKU's unit; FT, SQFT and the like allow a decimal qty (owner, 2 Dec 2026). */
  uom?: string | null;
};

export function MobileSkuPicker({
  initialCat,
  onPick,
  onPickMany,
  onClose,
}: {
  /* The line's current category seeds the sheet's default chip so a bedframe
     line opens pre-filtered to bedframes — but the operator can switch to
     "All" or any other chip, so it never BLOCKS selecting another category. */
  initialCat?: SkuPickerCat;
  onPick: (sku: PickedSku) => void;
  /* Optional multi-select. When provided, rows become toggleable and a footer
     "Add N products" button hands back every selected SKU at once. When absent,
     the sheet keeps the single-tap-to-add behaviour (back-compat). */
  onPickMany?: (skus: PickedSku[]) => void;
  onClose: () => void;
}) {
  const multi = typeof onPickMany === "function";
  const seedCat: MfgCategory | "" =
    initialCat === "sofa" ? "SOFA" : initialCat === "bedframe" ? "BEDFRAME" : "";
  const [cat, setCat] = useState<string>(seedCat);
  const categoryOptions = useCategoryOptions();
  /* Search is DEBOUNCED (PR #342 parity) — `searchInput` is the live text box;
     only after a 250ms idle does it commit to `search`, the value that drives the
     server query. Without this every keystroke refetched the whole catalog and
     repainted the sheet, freezing the input while typing. */
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (searchInput !== search) setSearch(searchInput);
    }, 250);
    return () => window.clearTimeout(t);
  }, [searchInput, search]);
  /* Multi-select order-preserving pick list (keyed by catalog id → the picked
     SKU) so "Add N products" hands back selections in the order tapped. */
  const [picked, setPicked] = useState<Array<{ id: string; sku: PickedSku }>>([]);

  // The server searches (audit 20 Nov 2026): the sheet asks for the first RENDER_CAP active SKUs matching the search
  // and the category chip, instead of loading the whole catalogue (2,291 SKUs) to filter here. Below 2 characters
  // and no category chip it still prompts instead of listing arbitrary rows.
  const trimmedSearch = search.trim();
  const gateOpen = trimmedSearch.length >= 2 || cat !== "";
  const productsQ = useMfgProductSearch({ search: trimmedSearch, category: cat, limit: RENDER_CAP, isGroupedByItem: true });
  const shown = useMemo<MfgProductRow[]>(
    () => (gateOpen ? (productsQ.data?.products ?? []) : []),
    [productsQ.data, gateOpen],
  );
  const items = useMemo(() => groupSkusByItem(shown, catalogItemReader), [shown]);
  const hasMore = gateOpen && !!productsQ.data?.more;

  const pickSku = (product: MfgProductRow) => {
    if (!multi) {
      onPick(toPickedSku(product));
      onClose();
      return;
    }
    setPicked((previous) =>
      previous.some((entry) => entry.id === product.id)
        ? previous.filter((entry) => entry.id !== product.id)
        : [...previous, { id: product.id, sku: toPickedSku(product) }],
    );
  };

  return (
    <div className="sheet-bd" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="grab" />
        <div className="sheet-head">
          <div>
            <div className="ey" style={{ color: "#a16a2e" }}>Catalog</div>
            <div style={{ fontSize: 16, fontWeight: 800, color: "#11140f", marginTop: 2 }}>Pick a product</div>
          </div>
          <button className="sheet-x" onClick={onClose}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>

        <div style={{ padding: "0 14px 10px", display: "flex", flexDirection: "column", gap: 9, flex: "none" }}>
          <div className="searchbar">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#9aa093" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search code or name"
              autoFocus
            />
          </div>
          <div className="chips">
            {[{ value: "", label: "All" }, ...categoryOptions].map((c) => (
              <button
                key={c.value || "all"}
                className={`chip${cat === c.value ? " on" : ""}`}
                onClick={() => setCat(c.value)}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        <div className="sheet-scroll" style={{ gap: 7 }}>
          {!gateOpen ? (
            <div style={{ textAlign: "center", color: "#9aa093", fontSize: 12, padding: "28px 0" }}>Type at least 2 characters, or pick a category, to browse the catalog.</div>
          ) : productsQ.isLoading ? (
            <div style={{ textAlign: "center", color: "#9aa093", fontSize: 12, padding: "28px 0" }}>Loading catalog{"…"}</div>
          ) : productsQ.isError ? (
            <div style={{ textAlign: "center", color: "#b23a3a", fontSize: 12, padding: "28px 0" }}>Couldn{"’"}t load the catalog. Pull down and try again.</div>
          ) : items.length === 0 ? (
            <div style={{ textAlign: "center", color: "#9aa093", fontSize: 12, padding: "28px 0" }}>No products match{search.trim() ? ` "${search.trim()}"` : ""}.</div>
          ) : (
            <>
            {items.map(({ key, parentCode, parentName, skus }) => {
              if (parentCode != null) {
                return (
                  <div key={key} role="group" aria-label={parentName ?? parentCode} style={{ flex: "none", border: "1px solid var(--line)", borderRadius: 11, background: "var(--card)", padding: "10px 12px" }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: "var(--ink)", overflowWrap: "anywhere" }}>{parentName ?? parentCode}</div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
                      {skus.map((sku) => {
                        const isSizeOn = multi && picked.some((entry) => entry.id === sku.id);
                        return (
                          <button
                            key={sku.id}
                            type="button"
                            className={`chip${isSizeOn ? " on" : ""}`}
                            aria-pressed={multi ? isSizeOn : undefined}
                            aria-label={sku.name}
                            onClick={() => pickSku(sku)}
                            style={{ height: TOUCH_PX, minWidth: TOUCH_PX, fontSize: 13 }}
                          >
                            {isSizeOn ? "✓ " : ""}{sku.size_label ?? sku.code}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              }
              const product = skus[0];
              const isOn = multi && picked.some((entry) => entry.id === product.id);
              return (
                <button
                  key={product.id}
                  type="button"
                  onClick={() => pickSku(product)}
                  style={{
                    textAlign: "left", width: "100%", boxSizing: "border-box",
                    border: `1px solid ${isOn ? "#0c3f39" : "rgba(34,31,32,.12)"}`, borderRadius: 11,
                    background: isOn ? "#f0f6f2" : "#fff",
                    padding: "10px 12px", cursor: "pointer", fontFamily: "inherit",
                    display: "flex", alignItems: "center", gap: 10,
                  }}
                >
                  {multi && (
                    <span
                      aria-hidden
                      style={{
                        flex: "none", width: 18, height: 18, borderRadius: 5,
                        border: `1.6px solid ${isOn ? "#0c3f39" : "rgba(34,31,32,.28)"}`,
                        background: isOn ? "#0c3f39" : "#fff",
                        display: "flex", alignItems: "center", justifyContent: "center",
                      }}
                    >
                      {isOn && (
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12l5 5L20 6" /></svg>
                      )}
                    </span>
                  )}
                  {/* Description only — desktop parity (SoLineCard picker rows,
                      Commander 2026-05-27: "picker rows show description only —
                      one scannable line per SKU. The code still binds on click").
                      Owner 2026-07-16: mobile still stacked a redundant
                      "<code> · <CATEGORY>" line under the name and squeezed the
                      name into a nowrap/ellipsis column. The name now takes the
                      row's full width and WRAPS instead of truncating; category
                      stays available as the chip filter above. toPickedSku() still
                      binds product.code / product.category on tap — display-only change. */}
                  <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 700, color: "#11140f", overflowWrap: "anywhere" }}>{product.name}</span>
                </button>
              );
            })}
            {hasMore && (
              <div style={{ textAlign: "center", color: "#9aa093", fontSize: 11, padding: "10px 0 4px" }}>
                Showing the first {RENDER_CAP} products — narrow by search or category.
              </div>
            )}
            </>
          )}
        </div>

        {multi && (
          <div className="sheet-foot">
            <span style={{ flex: 1, fontSize: 12, fontWeight: 700, color: picked.length ? "#11140f" : "#9aa093" }}>
              {picked.length} selected
            </span>
            <button
              type="button"
              className="btn"
              disabled={picked.length === 0}
              onClick={() => {
                if (picked.length === 0) return;
                onPickMany?.(picked.map((x) => x.sku));
                onClose();
              }}
              /* width:auto overrides the shared `.hz-m .btn`'s width:100% —
                 without it the button forces itself to the whole sheet's
                 content width, squishes "N selected" to a strip and overflows
                 past the viewport's right edge (owner screenshot 2026-09-11). */
              style={{ flex: "none", width: "auto", opacity: picked.length === 0 ? 0.5 : 1, padding: "10px 16px" }}
            >
              {picked.length <= 1 ? "Add product" : `Add ${picked.length} products`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
