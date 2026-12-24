let navigate: ((to: string) => unknown) | null = null;

export function setNavigate(fn: (to: string) => unknown): void { navigate = fn; }

export function go(to: string): void {
  if (navigate) void navigate(to);
  else window.location.assign(to);
}
