import { useEffect, useMemo, useState } from "react";
import { useMfgProductSearch, type MfgCategory, type MfgProductRow } from "../vendor/scm/lib/mfg-products-queries";
import "./mobile.css";
import { useCategoryOptions } from "../vendor/scm/lib/renovation-catalog-queries";

const RENDER_CAP = 60;

export type SkuPickerCat = "" | "sofa" | "bedframe";

export type PickedSku = {
  itemCode: string;
  itemGroup: string;
  name: string;
  unitPriceSen: number;
  category: MfgCategory;
  uom?: string | null;
};

export function MobileSkuPicker({
  initialCat,
  onPick,
  onPickMany,
  onClose,
}: {
  initialCat?: SkuPickerCat;
  onPick: (sku: PickedSku) => void;
  onPickMany?: (skus: PickedSku[]) => void;
  onClose: () => void;
}) {
  const multi = typeof onPickMany === "function";
  const seedCat: MfgCategory | "" =
    initialCat === "sofa" ? "SOFA" : initialCat === "bedframe" ? "BEDFRAME" : "";
  const [cat, setCat] = useState<string>(seedCat);
  const categoryOptions = useCategoryOptions();
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (searchInput !== search) setSearch(searchInput);
    }, 250);
    return () => window.clearTimeout(t);
  }, [searchInput, search]);
  const [picked, setPicked] = useState<Array<{ id: string; sku: PickedSku }>>([]);

  const trimmedSearch = search.trim();
  const gateOpen = trimmedSearch.length >= 2 || cat !== "";
  const productsQ = useMfgProductSearch({ search: trimmedSearch, category: cat, limit: RENDER_CAP });
  const shown = useMemo<MfgProductRow[]>(
    () => (gateOpen ? (productsQ.data?.products ?? []) : []),
    [productsQ.data, gateOpen],
  );
  const rows = shown;
  const hasMore = gateOpen && !!productsQ.data?.more;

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
          ) : rows.length === 0 ? (
            <div style={{ textAlign: "center", color: "#9aa093", fontSize: 12, padding: "28px 0" }}>No products match{search.trim() ? ` "${search.trim()}"` : ""}.</div>
          ) : (
            <>
            {shown.map((p) => {
              const skuOf = (): PickedSku => ({
                itemCode: p.code,
                itemGroup: p.category.toLowerCase(),
                name: p.name,
                unitPriceSen: p.sell_price_sen ?? 0,
                category: p.category,
                uom: p.uom ?? null,
              });
              const isOn = multi && picked.some((x) => x.id === p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    if (multi) {
                      setPicked((prev) =>
                        prev.some((x) => x.id === p.id)
                          ? prev.filter((x) => x.id !== p.id)
                          : [...prev, { id: p.id, sku: skuOf() }],
                      );
                      return;
                    }
                    onPick(skuOf());
                    onClose();
                  }}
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
                  <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 700, color: "#11140f", overflowWrap: "anywhere" }}>{p.name}</span>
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
