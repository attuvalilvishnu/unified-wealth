// Which notifications were read: everything up to `seenAt` (ms), plus the single ones in `ids`.
// It is saved in the user_settings table; ids are shortened and limited, newest kept. The limit is
// well above the 14 shown, so ids cleared on one device are not crowded out by another's.
const MAX_IDS = 300;
const DAY_MS = 86400000;
const SHORT_ID = /^#[0-9a-z]{1,11}$/;

export const EMPTY_READ_STATE = { seenAt: 0, ids: [] };

/** A short stand-in for a notification id (cyrb53 hash). Short ids are returned unchanged. */
export function shortNotificationId(id) {
  const text = String(id);
  if (SHORT_ID.test(text)) return text;
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `#${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}`;
}

export function normalizeReadState(saved) {
  const seenAt = Number(saved?.seenAt);
  const ids = Array.isArray(saved?.ids) ? saved.ids : [];
  return {
    // A device with a wrong clock must not hide everything to come.
    seenAt: Number.isFinite(seenAt) && seenAt > 0 ? Math.min(seenAt, Date.now() + DAY_MS) : 0,
    ids: [
      ...new Set(ids.filter((id) => typeof id === 'string' && id).map(shortNotificationId)),
    ].slice(-MAX_IDS),
  };
}

/**
 * Joins two states. What was read in either one stays read; if the ids are over the limit, the
 * second state's are the ones kept, so pass the newer one second.
 */
export function mergeReadStates(a, b) {
  const left = normalizeReadState(a);
  const right = normalizeReadState(b);
  return normalizeReadState({
    seenAt: Math.max(left.seenAt, right.seenAt),
    ids: [...left.ids, ...right.ids],
  });
}

/** Ids past this many are trimmed to the notifications still in the feed. */
export const TRIM_AT = 100;

/**
 * The read state with only the ids of notifications in `items`: one gone from the feed needs no
 * id kept, so the list never fills and pushes out ids that are still needed.
 */
export function keepIdsOf(read, items) {
  const inFeed = new Set(
    (Array.isArray(items) ? items : [])
      .map((item) => item?.id)
      .filter(Boolean)
      .map(shortNotificationId)
  );
  const state = normalizeReadState(read);
  return { seenAt: state.seenAt, ids: state.ids.filter((id) => inFeed.has(id)) };
}

/**
 * `latest` with the ids trimmed to `items`, but only those that were in `earlier` and are gone
 * from the feed: an id saved in between (a clear on another device) is always kept.
 */
export function trimReadIds(earlier, latest, items) {
  const before = normalizeReadState(earlier);
  const kept = new Set(keepIdsOf(before, items).ids);
  const dropped = new Set(before.ids.filter((id) => !kept.has(id)));
  const state = normalizeReadState(latest);
  return { seenAt: state.seenAt, ids: state.ids.filter((id) => !dropped.has(id)) };
}

export function isNotificationUnread(item, read) {
  if (item.id && read.ids.includes(shortNotificationId(item.id))) return false;
  if (item.priority === 'high') return true;
  if (!item.timestamp) return false;
  const time = new Date(item.timestamp).getTime();
  return Number.isFinite(time) && time > read.seenAt;
}

const SEEN_STORAGE_KEY = 'uw_notifications_seen_at';
const SEEN_IDS_STORAGE_KEY = 'uw_notifications_seen_ids';

/** What this browser knows was read. The login keeps the same for every device. */
export function loadLocalReadState() {
  if (typeof window === 'undefined') return EMPTY_READ_STATE;
  try {
    return mergeReadStates(EMPTY_READ_STATE, {
      seenAt: window.localStorage.getItem(SEEN_STORAGE_KEY),
      ids: JSON.parse(window.localStorage.getItem(SEEN_IDS_STORAGE_KEY) || '[]'),
    });
  } catch {
    return EMPTY_READ_STATE;
  }
}

export function saveLocalReadState(read) {
  try {
    window.localStorage.setItem(SEEN_STORAGE_KEY, String(read.seenAt));
    window.localStorage.setItem(SEEN_IDS_STORAGE_KEY, JSON.stringify(read.ids));
  } catch {
    // Still saved with the login
  }
}

/** On log out, so the next person on this browser does not inherit it. */
export function clearLocalReadState() {
  try {
    window.localStorage.removeItem(SEEN_STORAGE_KEY);
    window.localStorage.removeItem(SEEN_IDS_STORAGE_KEY);
  } catch {
    // Nothing stored
  }
}
