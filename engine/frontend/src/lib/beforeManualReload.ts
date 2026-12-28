const hooks = new Set<() => void>();

export function onBeforeManualReload(hook: () => void): () => void {
  hooks.add(hook);
  return () => {
    hooks.delete(hook);
  };
}

export function runBeforeManualReload(): void {
  for (const hook of [...hooks]) {
    try {
      hook();
    } catch {
      // The reload is what the operator asked for; it still happens.
    }
  }
}
