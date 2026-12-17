import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export async function GET(request) {
  const { searchParams, origin } = new URL(request.url);
  const forwardedHost = request.headers.get('x-forwarded-host');
  const forwardedProto = request.headers.get('x-forwarded-proto') || 'https';
  const baseUrl =
    process.env.NODE_ENV !== 'development' && forwardedHost
      ? `${forwardedProto}://${forwardedHost}`
      : origin;
  const code = searchParams.get('code');
  const tokenHash = searchParams.get('token_hash');
  const type = searchParams.get('type');
  const nextPath = searchParams.get('next') || '/dashboard';
  const safeNext = nextPath.startsWith('/') ? nextPath : '/dashboard';

  const supabase = await createClient();
  if (supabase) {
    if (code) {
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (!error) {
        return NextResponse.redirect(`${baseUrl}${safeNext}`);
      }
    } else if (tokenHash && type) {
      const { error } = await supabase.auth.verifyOtp({
        type,
        token_hash: tokenHash,
      });
      if (!error) {
        return NextResponse.redirect(`${baseUrl}${safeNext}`);
      }
    }
  }

  if (safeNext === '/reset-password') {
    return NextResponse.redirect(`${baseUrl}/forgot-password?error=link_invalid`);
  }

  return NextResponse.redirect(`${baseUrl}/login?error=auth_callback_failed`);
}
