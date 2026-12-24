import { useEffect, useMemo, type CSSProperties } from "react";
import { useDeleteSoItemPhoto } from "../vendor/scm/lib/sales-order-queries";
import { useScmLinePhoto } from "../vendor/scm/lib/so-line-photo";

const photoTile: CSSProperties = {
  width: 52, height: 52, flex: "none", borderRadius: 9, overflow: "hidden",
  border: "1px solid #d6d9d2", position: "relative",
};
const photoTileInner: CSSProperties = {
  width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center",
};

export function MobileSavedPhotoThumb({
  docNo, itemId, photoKey, onDeleted,
}: {
  docNo: string; itemId: string; photoKey: string; onDeleted: () => void;
}) {
  const photo = useScmLinePhoto("so", photoKey, docNo, itemId);
  const deleteMut = useDeleteSoItemPhoto();
  const busy = deleteMut.isPending;
  return (
    <div style={photoTile}>
      {photo.src ? (
        <img
          src={photo.src}
          alt=""
          onError={photo.onImgError}
          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
        />
      ) : (
        <div style={{ ...photoTileInner, background: "#e1efed", color: "#16695f", fontSize: 8, fontWeight: 700, letterSpacing: ".04em" }}>
          {photo.error ? "ERR" : "..."}
        </div>
      )}
      <button
        type="button"
        onClick={() => {
          if (busy) return;
          deleteMut.mutate({ docNo, itemId, photoKey }, { onSuccess: () => onDeleted() });
        }}
        disabled={busy}
        title="Remove"
        style={{ position: "absolute", top: 2, right: 2, width: 20, height: 20, borderRadius: 999, border: "none", background: "rgba(17,20,15,.75)", color: "#fff", fontSize: 12, lineHeight: 1, cursor: busy ? "wait" : "pointer", display: "flex", alignItems: "center", justifyContent: "center", padding: 0 }}
      >{"✕"}</button>
    </div>
  );
}

export function StagedPhotoThumb({ file, onRemove }: { file: File; onRemove: () => void }) {
  const url = useMemo(() => URL.createObjectURL(file), [file]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return (
    <div style={photoTile}>
      <img src={url} alt={file.name} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
      <button
        type="button"
        onClick={onRemove}
        title="Remove (not uploaded yet)"
        style={{ position: "absolute", top: 2, right: 2, width: 16, height: 16, borderRadius: 999, border: "none", background: "rgba(17,20,15,.7)", color: "#fff", fontSize: 10, lineHeight: 1, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}
      >{"✕"}</button>
    </div>
  );
}
