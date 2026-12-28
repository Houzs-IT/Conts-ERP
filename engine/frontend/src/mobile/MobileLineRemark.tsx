export function MobileLineRemark({ text }: { text?: string | null }) {
  const remark = (text ?? "").trim();
  if (!remark) return null;
  return (
    <div style={{ flexBasis: "100%", fontSize: 11, color: "var(--mut)", marginTop: 3, fontStyle: "italic", whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: 1.35 }}>
      {remark}
    </div>
  );
}

export default MobileLineRemark;
