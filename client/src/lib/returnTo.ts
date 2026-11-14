// Login/signup can be reached from the Style Vault with ?next=<path> (a
// guest tapping Add to Cart / Rent Now / Share — see public/vault.html
// requireLogin). After signing in, the shopper goes back there instead of
// the home page. Only same-site paths are honoured ("/vault?product=…"),
// never "//host" or an absolute URL, so this can't be used as an open
// redirect.
function safeNext(): string | null {
  const next = new URLSearchParams(window.location.search).get('next') || '';
  return /^\/(?![/\\])[^\s\\]*$/.test(next) ? next : null;
}

export function returnToUrl(): string {
  return safeNext() || '/index.html';
}

// Carries the same `next` across the login <-> signup links.
export function withNext(path: string): string {
  const next = safeNext();
  return next ? `${path}?next=${encodeURIComponent(next)}` : path;
}
