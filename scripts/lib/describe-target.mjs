// What to call a connection string on screen: the Supabase project ref, or the host. Never any part of the user name or
// password. Null when it cannot be read as a URL: the caller then says so and prints nothing of it.
export function describeTarget(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (!/^postgres(ql)?:$/.test(u.protocol)) return null;
  // An unencoded / ? or # in a password moves the rest of it, and the "@", out of the authority.
  if (`${u.pathname}${u.search}${u.hash}`.includes('@')) return '(address not shown: encode the special characters in the password)';
  const ref = u.username.match(/^postgres\.([a-z0-9]{20})$/)?.[1] ?? u.hostname.match(/^db\.([a-z0-9]{20})\.supabase\.co$/)?.[1];
  return ref ?? u.host;
}
