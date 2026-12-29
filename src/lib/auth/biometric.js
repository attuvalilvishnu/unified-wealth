const BIOMETRIC_ENABLED_KEY = 'uw_biometric_enabled';
const BIOMETRIC_CRED_KEY = 'uw_biometric_cred_id';
const BIOMETRIC_UNLOCKED_KEY = 'uw_biometric_unlocked_at';
const SIGNED_IN_KEY = 'uw_signed_in';

/**
 * A sign-in with a password or Google is enough: the app opens unlocked after it, not asking
 * for Touch ID / Face ID as well. Set when the sign-in is made (or, for Google, started); used
 * once, by the first page after it.
 */
export function markSignedIn() {
  if (typeof window === 'undefined') return;
  window.sessionStorage.setItem(SIGNED_IN_KEY, String(Date.now()));
}

/** True once right after a sign-in (within 15 minutes of it), then false. */
export function takeFreshSignIn(maxAgeMs = 15 * 60 * 1000) {
  if (typeof window === 'undefined') return false;
  const ts = Number(window.sessionStorage.getItem(SIGNED_IN_KEY)) || 0;
  window.sessionStorage.removeItem(SIGNED_IN_KEY);
  if (ts > 0 && Date.now() - ts < maxAgeMs) {
    window.sessionStorage.setItem(BIOMETRIC_UNLOCKED_KEY, String(Date.now()));
    return true;
  }
  return false;
}

function toBase64Url(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str) {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const base64 = (str + pad).replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function randomBytes(len = 32) {
  const arr = new Uint8Array(len);
  window.crypto.getRandomValues(arr);
  return arr;
}

export function isMobileOrTabletDevice() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isMobileOrTabletUa =
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet/i.test(ua);
  // iPadOS 13+ reports Macintosh in UA with maxTouchPoints > 1
  const isIpadOs = /Macintosh/i.test(ua) && Number(navigator.maxTouchPoints || 0) > 1;
  return isMobileOrTabletUa || isIpadOs;
}

export async function isBiometricSupported() {
  if (
    typeof window === 'undefined' ||
    !isMobileOrTabletDevice() ||
    !window.PublicKeyCredential ||
    !navigator.credentials
  ) {
    return false;
  }
  try {
    if (
      typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function'
    ) {
      return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    }
    return true;
  } catch {
    return false;
  }
}

export function isBiometricEnabled() {
  if (typeof window === 'undefined' || !isMobileOrTabletDevice()) return false;
  return (
    window.localStorage.getItem(BIOMETRIC_ENABLED_KEY) === 'true' &&
    Boolean(window.localStorage.getItem(BIOMETRIC_CRED_KEY))
  );
}

export async function registerBiometricLock(userLabel = 'UnifiedWealth User') {
  const supported = await isBiometricSupported();
  if (!supported) {
    throw new Error('Touch ID / Face ID is not available on this device or browser.');
  }

  const credential = await navigator.credentials.create({
    publicKey: {
      challenge: randomBytes(32),
      rp: {
        name: 'UnifiedWealth',
        id: window.location.hostname,
      },
      user: {
        id: randomBytes(16),
        name: userLabel,
        displayName: userLabel,
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 }, // ES256
        { type: 'public-key', alg: -257 }, // RS256
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'preferred',
      },
      timeout: 60000,
      attestation: 'none',
    },
  });

  if (!credential?.rawId) {
    throw new Error('Biometric registration was cancelled.');
  }

  window.localStorage.setItem(BIOMETRIC_CRED_KEY, toBase64Url(credential.rawId));
  window.localStorage.setItem(BIOMETRIC_ENABLED_KEY, 'true');
  window.sessionStorage.setItem(BIOMETRIC_UNLOCKED_KEY, String(Date.now()));
  return true;
}

export async function verifyBiometricLock() {
  const credId = window.localStorage.getItem(BIOMETRIC_CRED_KEY);
  if (!credId) {
    throw new Error('No biometric credential registered on this device.');
  }

  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge: randomBytes(32),
      rpId: window.location.hostname,
      allowCredentials: [
        {
          id: fromBase64Url(credId),
          type: 'public-key',
          transports: ['internal'],
        },
      ],
      userVerification: 'required',
      timeout: 60000,
    },
  });

  if (!assertion) {
    throw new Error('Biometric verification failed.');
  }

  window.sessionStorage.setItem(BIOMETRIC_UNLOCKED_KEY, String(Date.now()));
  return true;
}

export function disableBiometricLock() {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(BIOMETRIC_ENABLED_KEY);
  window.localStorage.removeItem(BIOMETRIC_CRED_KEY);
  window.sessionStorage.removeItem(BIOMETRIC_UNLOCKED_KEY);
}

export function wasRecentlyUnlocked(maxAgeMs = 5 * 60 * 1000) {
  if (typeof window === 'undefined') return true;
  const raw = window.sessionStorage.getItem(BIOMETRIC_UNLOCKED_KEY);
  const ts = raw ? Number(raw) || 0 : 0;
  return ts > 0 && Date.now() - ts < maxAgeMs;
}
