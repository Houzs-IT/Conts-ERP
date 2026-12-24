import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { orderLineIdentity } from "@2990s/shared";
import { invalidateDoShared, invalidateInventoryShared, invalidateSoShared } from "./sharedInvalidate";
import {
  useMfgDeliveryOrderDetail,
  useMfgDeliveryOrdersPaged,
  useUpdateMfgDeliveryOrderStatus,
} from "../vendor/scm/lib/delivery-order-queries";
import { uploadSlipFull, ALLOWED_SLIP_MIMES } from "../vendor/scm/lib/slip";
import { useConfirm } from "../vendor/scm/components/ConfirmDialog";
import { useAuth } from "../auth/AuthContext";
import { canOperateDeliveryOrders, canDriverCompleteDelivery } from "../auth/salesAccess";
import { DocAttachments } from "../components/doc-attachments/DocAttachments";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import "./mobile.css";

type DoHeader = {
  id: string;
  do_number: string | null;
  debtor_name: string | null;
  status: string | null;
  phone: string | null;
  city: string | null;
  state: string | null;
  customer_state: string | null;
};
type DoItem = {
  id: string;
  description: string | null;
  description2: string | null;
  item_code: string | null;
  qty: number | null;
  cancelled?: boolean;
};
const DOC_NO_LOOKUP_ROWS = 20;

const isDelivered = (status: string | null): boolean => {
  const s = (status ?? "").toUpperCase();
  return s === "DELIVERED" || s === "INVOICED" || s === "SIGNED";
};
const isCancelled = (status: string | null): boolean => (status ?? "").toUpperCase() === "CANCELLED";

export function MobilePOD({ docNo, onBack, onDone }: { docNo: string; onBack: () => void; onDone?: () => void }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const updateStatus = useUpdateMfgDeliveryOrderStatus();
  /* DO OPERATE gate — mirrors the desktop DeliveryOrderDetailV2 `canWriteDo`
     (canOperateDeliveryOrders) and the SAME gate the delivery-planning board +
     MobileModuleDetail status actions use. Confirming a delivery DEDUCTS STOCK +
     SYNCS THE SO, so a view-only user (the Sales cohort) must not reach it — the
     Confirm action is gated on this; reads stay
     open (off, not hide). MobileApp already withholds the POD entry for these
     users, so this is the defence-in-depth layer on the actions themselves. */
  const { user, can, pageAccess } = useAuth();
  const canOperate = canOperateDeliveryOrders(user, can, pageAccess);
  /* The driver on the job (scm.do.dispatch) confirms their OWN delivery. The
     DO list/detail reads need office access a driver does not hold, so a driver
     reads through the crew-scoped /delivery-planning/do/:ref/pod instead, and the
     server re-checks ownership on the status write. */
  const isCrew = !canOperate && canDriverCompleteDelivery(user);
  const canComplete = canOperate || isCrew;
  const crewQ = useQuery({
    queryKey: ["mfg-delivery-order-pod", docNo],
    queryFn: () => authedFetch<{ deliveryOrder: DoHeader; items: DoItem[] }>(`/delivery-planning/do/${encodeURIComponent(docNo)}/pod`),
    enabled: isCrew,
    staleTime: 30_000,
  });

  const listQ = useMfgDeliveryOrdersPaged({ enabled: !isCrew, page: 0, pageSize: DOC_NO_LOOKUP_ROWS, q: docNo });
  const doId = useMemo(() => {
    const rows = listQ.data?.deliveryOrders;
    if (isCrew) return crewQ.data?.deliveryOrder.id ?? null;
    if (!rows) return null;
    return (rows.find((d: DoHeader) => (d.do_number ?? "") === docNo)?.id ?? null) as string | null;
  }, [listQ.data, docNo, isCrew, crewQ.data]);

  const detailQ = useMfgDeliveryOrderDetail(isCrew ? null : doId);
  const podData = isCrew ? crewQ.data : detailQ.data;

  const h = podData?.deliveryOrder as DoHeader | undefined;
  const items = ((podData?.items ?? []) as DoItem[]).filter((l) => !l.cancelled);

  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const deliveredCount = items.reduce((n, it) => n + (ticked[it.id] ? 1 : 0), 0);

  const sigRef = useRef<HTMLCanvasElement | null>(null);
  const [hasSignature, setHasSignature] = useState(false);
  const [sigClearNonce, setSigClearNonce] = useState(0);
  const [gps, setGps] = useState<{ lat: number; lng: number; accuracyM: number | null; atIso: string } | null>(null);
  const [gpsState, setGpsState] = useState<"idle" | "asking" | "ok" | "denied">("idle");
  const [photoFiles, setPhotoFiles] = useState<File[]>([]);
  const [photoError, setPhotoError] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const delivered = h ? isDelivered(h.status) : false;
  const cancelled = h ? isCancelled(h.status) : false;

  const confirmDelivered = async () => {
    if (busy || !doId || !h || !canComplete) return;
    if (!photoFiles.length) {
      setActionError("Take a POD photo first - a photo of the signed delivery note is fine.");
      return;
    }
    const notes: string[] = [];
    if (deliveredCount < items.length) {
      notes.push(`Only ${deliveredCount} of ${items.length} items are ticked.`);
    }
    if (!hasSignature) notes.push("No customer signature has been captured.");
    if (!(await confirm({
      title: `Mark ${h.do_number ?? docNo} delivered?`,
      body: notes.length ? notes.join(" ") : undefined,
      confirmLabel: "Confirm delivered",
    }))) return;
    setActionError(null);
    setBusy(true);
    try {
      const podKeys: string[] = [];
      for (const f of photoFiles) podKeys.push((await uploadSlipFull({ file: f })).r2Key);
      const podKey = podKeys[0];
      const sig = hasSignature
        ? (() => { try { return sigRef.current?.toDataURL("image/png") ?? ""; } catch { return ""; } })()
        : "";
      await updateStatus.mutateAsync({
        id: doId,
        status: "DELIVERED",
        evidence: {
          signatureData: sig || undefined,
          podKey,
          podKeys,
          ...(gps ? { podLat: gps.lat, podLng: gps.lng, podAccuracyM: gps.accuracyM ?? undefined, podLocatedAt: gps.atIso } : {}),
        },
      });
      await qc.invalidateQueries({ queryKey: ["mobile-so-list-paged"] });
      invalidateDoShared(qc);
      invalidateInventoryShared(qc);
      invalidateSoShared(qc);
      onDone?.();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const captureGps = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGpsState("denied");
      return;
    }
    setGpsState("asking");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGps({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyM: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
          atIso: new Date(pos.timestamp || Date.now()).toISOString(),
        });
        setGpsState("ok");
      },
      () => setGpsState("denied"),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
    );
  };

  const loading = isCrew ? crewQ.isPending : listQ.isPending || (!!doId && detailQ.isPending);
  const notFound = isCrew
    ? crewQ.isError && /not_found|could not be found/i.test(String(crewQ.error))
    : !listQ.isPending && !listQ.error && !doId;
  const loadError = isCrew ? (notFound ? null : crewQ.error) : listQ.error || detailQ.error;
  const pillLabel = cancelled ? "Cancelled" : delivered ? "Delivered" : "Arrived";
  const pillClass = cancelled ? "b-red" : delivered ? "b-green" : "b-brand";

  return (
    <div className="hz-m" style={{ display: "flex", flexDirection: "column", height: "100%", background: "var(--app-bg)" }}>
      <header className="hdr">
        <div className="hdr-row">
          <button className="back" onClick={onBack}>
            <span className="chev">‹</span> Delivery Orders
          </button>
          <span className={`badge ${pillClass}`}>{pillLabel}</span>
        </div>
        <div className="scr-title">Proof of Delivery</div>
        <div style={{ fontSize: 11.5, color: "var(--mut)", marginTop: 2 }} className="tnum">
          {(h?.do_number ?? docNo)}
          {h?.debtor_name ? ` · ${h.debtor_name}` : ""}
          {h?.city || h?.state || h?.customer_state ? ` · ${h.city || h.state || h.customer_state}` : ""}
        </div>
      </header>

      <div className="scroll hz-scroll" style={{ padding: "14px 16px", paddingBottom: 120 }}>
        {loading && <div style={{ textAlign: "center", color: "var(--mut2)", fontSize: 12, padding: "26px 0" }}>Loading{"…"}</div>}
        {notFound && <div style={{ textAlign: "center", color: "var(--red)", fontSize: 12, padding: "26px 0" }}>This delivery could not be found. Please refresh.</div>}
        {!loading && !notFound && loadError && (
          <div style={{ textAlign: "center", color: "var(--red)", fontSize: 12, padding: "26px 0" }}>Couldn{"'"}t load this delivery. Please try again.</div>
        )}

        {!loading && !notFound && !loadError && h && (
          <>
            <div className="fld-l" style={{ marginBottom: 8 }}>
              Items to deliver · {items.length}
              {items.length > 0 ? ` · ${deliveredCount} of ${items.length} delivered` : ""}
            </div>
            {items.length > 0 && <span className="list-note">Tick each item as it comes off the lorry</span>}
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {items.length ? items.map((it) => {
                const on = !!ticked[it.id];
                const ident = orderLineIdentity({ code: it.item_code, description: it.description, variant: it.description2 });
                return (
                  <div
                    key={it.id}
                    onClick={() => setTicked((t) => ({ ...t, [it.id]: !t[it.id] }))}
                    className="card"
                    style={{ display: "flex", alignItems: "center", gap: 10, border: on ? "1.5px solid var(--brand)" : "1px solid var(--line-card)", padding: "11px 13px", cursor: "pointer" }}
                  >
                    <span style={{ width: 22, height: 22, flex: "none", borderRadius: 6, background: on ? "var(--brand)" : "transparent", border: on ? "none" : "1.5px solid var(--brand)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                      {on && (
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M20 6 9 17l-5-5" />
                        </svg>
                      )}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 700, color: "var(--ink)" }}>
                        {ident.primary || "—"}
                      </div>
                      {ident.secondary && (
                        <div style={{ fontSize: 11, color: "var(--mut)" }}>{ident.secondary}</div>
                      )}
                      <div style={{ fontSize: 11, color: "var(--mut2)" }} className="tnum">{"×"}{it.qty ?? 0}</div>
                    </div>
                  </div>
                );
              }) : <div style={{ fontSize: 11.5, color: "var(--mut2)", padding: "9px 2px" }}>No items on this delivery.</div>}
            </div>

            <div className="fld-l" style={{ margin: "18px 0 8px" }}>Delivery photos</div>
            <div style={{ display: "flex", gap: 9 }}>
              <label style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 6, background: "var(--brand)", border: "none", borderRadius: 13, padding: 14, color: "#fff", fontFamily: "inherit", fontSize: 11.5, fontWeight: 700, cursor: "pointer" }}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z" />
                  <circle cx="12" cy="13" r="3" />
                </svg>
                {photoFiles.length ? "Add another photo" : "Take photo"}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  capture="environment"
                  multiple
                  style={{ display: "none" }}
                  onChange={(e) => {
                    const picked = Array.from(e.target.files ?? []);
                    e.target.value = "";
                    if (!picked.length) return;
                    if (picked.some((f) => !ALLOWED_SLIP_MIMES.includes(f.type as (typeof ALLOWED_SLIP_MIMES)[number]))) {
                      setPhotoError("Please use JPEG, PNG or WebP photos.");
                      return;
                    }
                    setPhotoError(null);
                    setPhotoFiles((prev) => [...prev, ...picked].slice(0, 10));
                  }}
                />
              </label>
              <div style={{ flex: 1, borderRadius: 13, minHeight: 70, display: "grid", placeItems: "center", fontSize: 12, fontWeight: 700, color: "var(--mut)", background: photoFiles.length ? "linear-gradient(135deg,#d7ded6,#c7d0c4)" : "linear-gradient(135deg,#eceee9,#e3e6e0)" }}>
                {photoFiles.length ? `${photoFiles.length} photo${photoFiles.length === 1 ? "" : "s"}` : "No photo yet"}
              </div>
            </div>
            {photoFiles.map((f, i) => (
              <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11, color: "var(--mut)", marginTop: 6 }}>
                <span className="tnum">{i + 1}. {f.name}</span>
                <button type="button" onClick={() => setPhotoFiles((prev) => prev.filter((_, j) => j !== i))} style={{ border: "none", background: "none", color: "var(--red)", fontFamily: "inherit", fontSize: 11, fontWeight: 700 }}>Remove</button>
              </div>
            ))}
            {photoError && <div style={{ fontSize: 10.5, color: "var(--red)", marginTop: 6 }}>{photoError}</div>}

            <div className="fld-l" style={{ margin: "18px 0 8px" }}>Customer signature</div>
            <SignaturePad canvasRef={sigRef} onChange={setHasSignature} clearNonce={sigClearNonce} />
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 4 }}>
              <span style={{ fontSize: 11, color: "var(--mut)" }}>{hasSignature ? "Signed" : "Ask the customer to sign above"}</span>
              <span
                onClick={() => { setHasSignature(false); setSigClearNonce((n) => n + 1); }}
                style={{ fontSize: 11.5, fontWeight: 700, color: "var(--brand)", cursor: "pointer" }}
              >
                Clear &amp; re-sign
              </span>
            </div>

            <div className="fld-l" style={{ margin: "18px 0 8px" }}>Delivery location</div>
            <div style={{ background: "var(--card)", border: "1px solid var(--line-card)", borderRadius: 13, padding: "13px 14px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <span className="tnum" style={{ fontSize: 12, color: gpsState === "ok" ? "var(--ink)" : "var(--mut)", minWidth: 0 }}>
                {gpsState === "ok" && gps
                  ? `${gps.lat.toFixed(5)}, ${gps.lng.toFixed(5)}`
                  : gpsState === "asking"
                  ? "Getting location…"
                  : gpsState === "denied"
                  ? "Location unavailable"
                  : "Not captured"}
              </span>
              <button
                type="button"
                onClick={captureGps}
                disabled={gpsState === "asking"}
                style={{ flex: "none", border: "1px solid var(--brand)", background: "var(--card)", color: "var(--brand)", borderRadius: 9, padding: "7px 13px", fontFamily: "inherit", fontSize: 11.5, fontWeight: 700, cursor: gpsState === "asking" ? "default" : "pointer", opacity: gpsState === "asking" ? 0.55 : 1 }}
              >
                {gpsState === "ok" ? "Recapture" : "Capture GPS"}
              </button>
            </div>

            <div style={{ marginTop: 18 }}>
              <DocAttachments
                docType="delivery_order"
                docId={doId}
                canEdit={canOperate && !cancelled}
                title="More delivery photos"
                hint="Loading, at site, signed paperwork. Each photo saves as soon as it is added."
              />
            </div>

            {actionError && <div style={{ marginTop: 14, fontSize: 11.5, color: "var(--red)", textAlign: "center" }}>{actionError}</div>}
          </>
        )}
      </div>

      <footer className="actbar">
        {!loading && !notFound && !loadError && h && !delivered && !cancelled && canComplete && (
          <button type="button" className="btn" disabled={busy} onClick={confirmDelivered} style={{ opacity: busy ? 0.6 : 1, cursor: busy ? "default" : "pointer" }}>
            {busy ? "Working…" : "Confirm delivered →"}
          </button>
        )}
        {!loading && !notFound && !loadError && h && !delivered && !cancelled && !canComplete && (
          <div style={{ textAlign: "center", fontSize: 11.5, color: "var(--mut2)", padding: 6 }}>
            You can view this delivery, but confirming it is handled by the Office team.
          </div>
        )}
        {!loading && !notFound && !loadError && h && delivered && (
          <div style={{ textAlign: "center", fontSize: 11.5, color: "var(--green)", padding: 6, fontWeight: 700 }}>This delivery is confirmed delivered.</div>
        )}
        {!loading && !notFound && !loadError && h && cancelled && (
          <div style={{ textAlign: "center", fontSize: 11.5, color: "var(--mut2)", padding: 6 }}>This delivery order was cancelled.</div>
        )}
        {(loading || notFound || (loadError && !h)) && (
          <button type="button" className="btn-ghost" onClick={onBack}>
            Back
          </button>
        )}
      </footer>
    </div>
  );
}

function SignaturePad({ canvasRef, onChange, clearNonce }: {
  canvasRef: React.MutableRefObject<HTMLCanvasElement | null>;
  onChange: (hasSignature: boolean) => void;
  clearNonce: number;
}) {
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const drew = useRef(false);

  useEffect(() => {
    if (clearNonce === 0) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    drew.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clearNonce]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ratio = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(rect.width * ratio));
    canvas.height = Math.max(1, Math.round(rect.height * ratio));
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.scale(ratio, ratio);
      ctx.lineWidth = 2.4;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#16695f";
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const start = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    drawing.current = true;
    last.current = point(e);
    if (!drew.current) { drew.current = true; onChange(true); }
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* older browsers */ }
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    e.preventDefault();
    const ctx = canvasRef.current?.getContext("2d");
    const p = point(e);
    if (ctx && last.current) {
      ctx.beginPath();
      ctx.moveTo(last.current.x, last.current.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    }
    last.current = p;
  };
  const end = () => { drawing.current = false; last.current = null; };

  return (
    <div style={{ background: "#fff", border: "1px solid var(--line)", borderRadius: 13, padding: 14, position: "relative", height: 120 }}>
      <canvas
        ref={canvasRef}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerLeave={end}
        onPointerCancel={end}
        style={{ width: "100%", height: 64, touchAction: "none", display: "block" }}
      />
      <div style={{ position: "absolute", left: 14, right: 14, bottom: 34, borderBottom: "1px dashed var(--mut2)" }} />
    </div>
  );
}
