import { NextResponse } from 'next/server';

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: 'unified-wealth',
    timestamp: new Date().toISOString(),
  });
}
