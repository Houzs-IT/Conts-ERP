export function blurFocusedNumberOnWheel(event: Event): void {
  const target = event.target;
  if (target instanceof HTMLInputElement && target.type === 'number' && target === target.ownerDocument.activeElement) target.blur();
}

export function installNumberWheelGuard(doc: Document = document): () => void {
  doc.addEventListener('wheel', blurFocusedNumberOnWheel, { capture: true, passive: true });
  return () => doc.removeEventListener('wheel', blurFocusedNumberOnWheel, { capture: true });
}
