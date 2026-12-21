/** The address of the picture that came with Google sign-in; null for any other address. */
export function googlePictureOf(user) {
  try {
    const url = new URL(user?.user_metadata?.avatar_url);
    const isGoogle = url.protocol === 'https:' && url.hostname.endsWith('.googleusercontent.com');
    return isGoogle ? url.href : null;
  } catch {
    return null;
  }
}
