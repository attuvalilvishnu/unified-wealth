import { buildAssistantSystemPrompt } from './portfolioContext';

export function getConfiguredAiProvider() {
  if (process.env.GEMINI_API_KEY?.trim()) {
    const model = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
    return { provider: 'gemini', model, label: `Gemini (${model})` };
  }
  if (process.env.OPENAI_API_KEY?.trim()) {
    const model = process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini';
    return { provider: 'openai', model, label: `OpenAI (${model})` };
  }
  if (process.env.ANTHROPIC_API_KEY?.trim()) {
    const model = process.env.ANTHROPIC_MODEL?.trim() || 'claude-3-5-sonnet-latest';
    return { provider: 'anthropic', model, label: `Claude (${model})` };
  }
  if (process.env.OLLAMA_BASE_URL?.trim()) {
    const model = process.env.OLLAMA_MODEL?.trim() || 'llama3.1';
    return { provider: 'ollama', model, label: `Ollama (${model})` };
  }
  return {
    provider: 'builtin',
    model: 'portfolio-engine',
    label: 'Portfolio Query Engine',
  };
}

function fmt(amount, currency = 'CAD') {
  const num = Number(amount);
  if (!Number.isFinite(num)) return '$0.00';
  const sign = num < 0 ? '-' : '';
  return `${sign}$${Math.abs(num).toLocaleString('en-CA', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ${currency}`;
}

/**
 * Deterministic fallback when no external LLM API key is configured in .env.local.
 * Answers common portfolio, CRA room, dividend, cash, recurring, and holdings questions
 * directly from live Supabase data.
 */
export function answerFromLocalPortfolioEngine(question, context) {
  const q = String(question || '').toLowerCase();
  const c = context.displayCurrency || 'CAD';
  const lines = [];

  if (/(room|tfsa|fhsa|rrsp|resp|contribut|cra|limit)/.test(q)) {
    lines.push(`**Registered Contributions & Remaining Room (${c})**`);
    for (const r of context.contributions || []) {
      const overNote = r.overContributed > 0 ? ` — **Over by ${fmt(r.overContributed, c)}**` : '';
      if (r.limit == null) {
        lines.push(
          `- **${r.accountType}** (${r.year}): Contributed **${fmt(r.contributedThisYear, c)}** · Total until now: ${fmt(r.totalUntilNow, c)} · ${r.roomNote}`
        );
        continue;
      }
      lines.push(
        `- **${r.accountType}** (${r.year}): Contributed **${fmt(r.contributedThisYear, c)}** of ${fmt(r.limit, c)} ${r.roomNote ? 'estimated limit' : 'limit'} · Remaining: **${fmt(r.remainingRoom, c)}** · Total until now: ${fmt(r.totalUntilNow, c)}${overNote}`
      );
    }
  } else if (/(dividend|payout|yield|income)/.test(q)) {
    const d = context.dividends || {};
    lines.push(`**Dividend Summary (${c})**`);
    lines.push(`- All-time earned: **${fmt(d.totalEarnedAllTime, c)}**`);
    lines.push(`- Year-to-date: **${fmt(d.ytdEarned, c)}**`);
    lines.push(`- Trailing 12 months: **${fmt(d.trailing12Months, c)}**`);
    lines.push(`- Projected annual income: **${fmt(d.projectedAnnual, c)}**`);
    if (d.topPayers?.length) {
      lines.push('');
      lines.push('**Top Dividend Payers:**');
      for (const p of d.topPayers.slice(0, 5)) {
        lines.push(`- **${p.ticker}**: ${fmt(p.totalEarned, c)} (${p.payoutCount} payouts)`);
      }
    }
  } else if (/(recurring|dca|auto|schedule|purchase)/.test(q)) {
    const rec = context.recurringPurchases || {};
    lines.push(
      `**Recurring Purchases:** ${rec.activeCount || 0} active (~${fmt(rec.estimatedMonthlyTotal, c)}/mo)`
    );
    for (const item of (rec.items || []).slice(0, 12)) {
      lines.push(
        `- **${item.ticker}** (${item.brokerage} · ${item.account}): ${fmt(item.orderAmount, item.currency)} · ${item.cadence}`
      );
    }
  } else if (/(cash|uninvested|balance|account)/.test(q)) {
    lines.push(`**Cash & Account Balances** (Total Cash: **${fmt(context.totals.totalCash, c)}**)`);
    for (const a of context.accounts || []) {
      lines.push(
        `- **${a.name}** (${a.brokerage} · ${a.type}): Cash **${fmt(a.cashBalance, a.currency)}** · Total ${fmt(a.totalBalance, a.currency)}`
      );
    }
  } else if (/(sector|exposure|concentration|allocat|overlap)/.test(q)) {
    lines.push(`**Sector Breakdown (${c})**`);
    for (const s of (context.sectors || []).slice(0, 10)) {
      lines.push(`- **${s.sector}**: ${s.weightPct}%`);
    }
  } else if (/(transaction|activity|recent|buy|sell|deposit|withdraw)/.test(q)) {
    lines.push('**Recent Transactions**');
    for (const tx of (context.recentTransactions || []).slice(0, 10)) {
      lines.push(
        `- **${tx.date}** · ${tx.type}${tx.ticker ? ` (${tx.ticker})` : ''}: ${fmt(tx.amount, tx.currency)} — ${tx.account}`
      );
    }
  } else {
    // Check if user asked about a specific ticker
    const matchedHolding = (context.holdings || []).find(
      (h) => h.ticker && q.includes(h.ticker.toLowerCase())
    );
    if (matchedHolding) {
      lines.push(`**${matchedHolding.ticker}** (${matchedHolding.name})`);
      lines.push(`- Shares: **${matchedHolding.shares}** · Avg Cost: ${fmt(matchedHolding.avgCost, matchedHolding.nativeCurrency)} · Price: ${fmt(matchedHolding.currentPrice, matchedHolding.nativeCurrency)}`);
      lines.push(`- Market Value: **${fmt(matchedHolding.marketValueDisplay, c)}** (${matchedHolding.weightPct}% of portfolio)`);
      lines.push(`- Gain or loss on what you hold now: **${fmt(matchedHolding.gainOrLossDisplay, c)}** (${matchedHolding.gainOrLossPct}%)`);
    } else {
      const t = context.totals;
      lines.push(`**Portfolio Overview (${c})**`);
      lines.push(`- Total Portfolio Value: **${fmt(t.totalPortfolioValue, c)}**`);
      lines.push(`- Investments: **${fmt(t.totalInvestments, c)}** · Cash: **${fmt(t.totalCash, c)}**`);
      lines.push(`- Gain or loss on what you hold now: **${fmt(t.totalGainOrLoss, c)}** (${t.totalGainOrLossPct}%)`);
      lines.push('');
      lines.push('**Top Holdings:**');
      for (const h of (context.holdings || []).slice(0, 6)) {
        lines.push(
          `- **${h.ticker}**: ${fmt(h.marketValueDisplay, c)} (${h.weightPct}% · gain or loss ${fmt(h.gainOrLossDisplay, c)})`
        );
      }
    }
  }

  lines.push('');
  lines.push(
    '_Running on the built-in Portfolio Query Engine. To enable full conversational AI for any open-ended question, add `GEMINI_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY` to `.env.local` and restart the server._'
  );
  return lines.join('\n');
}

async function callGemini(messages, systemPrompt, model) {
  const apiKey = process.env.GEMINI_API_KEY.trim();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const contents = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: String(m.content || '') }],
  }));

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: {
        temperature: 0.3,
        maxOutputTokens: 1400,
      },
    }),
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error?.message || `Gemini API error (${res.status})`);
  }
  const text = json?.candidates?.[0]?.content?.parts
    ?.map((p) => p.text || '')
    .join('')
    .trim();
  if (!text) {
    throw new Error('Gemini returned an empty response.');
  }
  return text;
}

async function callOpenAI(messages, systemPrompt, model) {
  const apiKey = process.env.OPENAI_API_KEY.trim();
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.3,
      max_tokens: 1400,
      messages: [
        { role: 'system', content: systemPrompt },
        ...messages.map((m) => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: String(m.content || ''),
        })),
      ],
    }),
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error?.message || `OpenAI API error (${res.status})`);
  }
  const text = json?.choices?.[0]?.message?.content?.trim();
  if (!text) {
    throw new Error('OpenAI returned an empty response.');
  }
  return text;
}

async function callAnthropic(messages, systemPrompt, model) {
  const apiKey = process.env.ANTHROPIC_API_KEY.trim();
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 1400,
      temperature: 0.3,
      system: systemPrompt,
      messages: messages.map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: String(m.content || ''),
      })),
    }),
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error?.message || `Anthropic API error (${res.status})`);
  }
  const text = Array.isArray(json?.content)
    ? json.content
        .filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join('\n')
        .trim()
    : '';
  if (!text) {
    throw new Error('Anthropic returned an empty response.');
  }
  return text;
}

async function callOllama(messages, systemPrompt, model) {
  const baseUrl = process.env.OLLAMA_BASE_URL.trim().replace(/\/$/, '');
  const res = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: false,
      messages: [
        { role: 'system', content: systemPrompt },
        ...messages.map((m) => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: String(m.content || ''),
        })),
      ],
    }),
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Ollama API error (${res.status})`);
  }
  const text = json?.message?.content?.trim();
  if (!text) {
    throw new Error('Ollama returned an empty response.');
  }
  return text;
}

export async function runPortfolioAssistant({ messages, context }) {
  const config = getConfiguredAiProvider();
  const systemPrompt = buildAssistantSystemPrompt(context);
  const latestQuestion = messages[messages.length - 1]?.content || '';

  if (config.provider === 'gemini') {
    const reply = await callGemini(messages, systemPrompt, config.model);
    return { reply, provider: config.provider, model: config.model, label: config.label };
  }
  if (config.provider === 'openai') {
    const reply = await callOpenAI(messages, systemPrompt, config.model);
    return { reply, provider: config.provider, model: config.model, label: config.label };
  }
  if (config.provider === 'anthropic') {
    const reply = await callAnthropic(messages, systemPrompt, config.model);
    return { reply, provider: config.provider, model: config.model, label: config.label };
  }
  if (config.provider === 'ollama') {
    const reply = await callOllama(messages, systemPrompt, config.model);
    return { reply, provider: config.provider, model: config.model, label: config.label };
  }

  const reply = answerFromLocalPortfolioEngine(latestQuestion, context);
  return { reply, provider: config.provider, model: config.model, label: config.label };
}
