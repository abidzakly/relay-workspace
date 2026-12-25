/**
 * A Google console or admin page opened in the account Relay signed in with (`authuser`), not whichever Google
 * account the browser lists first.
 */
export function inAccount(url: string, account: string | null | undefined): string {
  if (!account || !account.includes('@')) return url;
  const u = new URL(url);
  u.searchParams.set('authuser', account);
  return u.toString();
}
