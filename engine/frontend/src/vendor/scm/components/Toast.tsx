import type { ReactNode } from 'react';
import { useToast as useHouzsToast } from '../../../hooks/useToast';

export type ToastVariant = 'success' | 'error' | 'warning' | 'info';

export interface ToastOptions {
  duration?: number;
}

type PushFn = (message: string, opts?: ToastOptions) => void;

export interface ToastApi extends PushFn {
  success: PushFn;
  error: PushFn;
  warning: PushFn;
  info: PushFn;
  push: PushFn;
}

export const useToast = (): ToastApi => {
  const toast = useHouzsToast();
  const make = (variant: ToastVariant): PushFn => (message: string) => {
    toast[variant](message);
  };
  const api = make('info') as ToastApi;
  api.success = make('success');
  api.error = make('error');
  api.warning = make('warning');
  api.info = make('info');
  api.push = make('info');
  return api;
};

export function ToastProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
