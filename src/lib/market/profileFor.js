// Safe in the browser and on the server (no database access here)

/** A holding's profile from a map keyed by symbol: its own symbol, bare, or with .TO. */
export function profileFor(profiles, ticker) {
  if (!profiles || !ticker) return null;
  const upper = String(ticker).trim().toUpperCase();
  const bare = upper.replace(/\.(TO|NE|V|CN)$/, '');
  return profiles[upper] || profiles[bare] || profiles[`${bare}.TO`] || null;
}
