export function isMissingRpc(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === 'PGRST202' || err.code === '42883') return true;
  return /could not find the function|schema cache|undefined function|does not exist/i.test(err.message ?? '');
}

export function isUnsupportedTransactionRpc(message: string | null | undefined): boolean {
  return /unsupported scm transaction rpc/i.test(message ?? '');
}
