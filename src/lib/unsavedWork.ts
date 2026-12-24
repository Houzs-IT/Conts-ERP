import { useEffect } from 'react';

const held = new Set<symbol>();

export function holdUnsavedWork(): () => void {
  const token = Symbol('unsaved');
  held.add(token);
  return () => { held.delete(token); };
}

export const hasUnsavedWork = (): boolean => held.size > 0;

export function useUnsavedWork(dirty: boolean): void {
  useEffect(() => (dirty ? holdUnsavedWork() : undefined), [dirty]);
}

export const NEW_VERSION_EVENT = 'conts:new-version';
