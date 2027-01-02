import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import { buildAiPortfolioContext } from '@/lib/ai/portfolioContext';
import { getFundProfiles } from '@/lib/market/fundProfiles';
import { countAiQuestion } from '@/lib/admin/aiUsage';
import { createAdminClient } from '@/lib/supabase/admin';
import { getConfiguredAiProvider, runPortfolioAssistant } from '@/lib/ai/agent';

const MAX_HISTORY_MESSAGES = 14;
const MAX_MESSAGE_CHARS = 2500;

export async function GET() {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const provider = getConfiguredAiProvider();
  return NextResponse.json({
    provider: provider.provider,
    model: provider.model,
    label: provider.label,
  });
}

export async function POST(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const rawMessages = Array.isArray(body?.messages) ? body.messages : [];
  const sanitizedMessages = rawMessages
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({
      role: m.role,
      content: m.content.trim().slice(0, MAX_MESSAGE_CHARS),
    }))
    .filter((m) => m.content.length > 0)
    .slice(-MAX_HISTORY_MESSAGES);

  if (sanitizedMessages.length === 0 || sanitizedMessages[sanitizedMessages.length - 1].role !== 'user') {
    return NextResponse.json({ error: 'A non-empty user message is required.' }, { status: 400 });
  }

  const requestedCurrency = String(body?.displayCurrency || '').toUpperCase();
  const displayCurrency =
    requestedCurrency === 'USD' || requestedCurrency === 'CAD'
      ? requestedCurrency
      : ctx.profile?.preferred_currency || 'CAD';

  try {
    const data = await loadPortalPortfolioData(ctx);
    const fundProfiles = await getFundProfiles((data.holdings || []).map((h) => h.ticker)).catch(() => ({}));
    const context = buildAiPortfolioContext(data, {
      displayCurrency,
      craRoomOverrides: ctx.profile?.cra_room_overrides || {},
      fundProfiles,
    });
    const result = await runPortfolioAssistant({
      messages: sanitizedMessages,
      context,
    });
    await countAiQuestion(createAdminClient(), ctx.user);

    return NextResponse.json({
      reply: result.reply,
      provider: result.provider,
      model: result.model,
      label: result.label,
      displayCurrency,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || 'Failed to generate AI response.' },
      { status: 500 }
    );
  }
}
