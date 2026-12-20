import { WEALTHSIMPLE_PLANS } from '@/lib/portfolio/wealthsimplePlan';

const PRICING_URL = 'https://www.wealthsimple.com/en-ca/pricing';
const REGISTERED_URL = 'https://www.wealthsimple.com/en-ca/accounts/registered-savings';
const DAY_SECONDS = 24 * 60 * 60;
const TIMEOUT_MS = 2500;
const RETRY_MS = 60 * 60 * 1000;
const MAX_RATE = 10;

function pageText(html) {
  return String(html || '')
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/\s+/g, ' ');
}

/** Core, Premium and Generation, or null unless they look like real rates in that order. */
function checkedRates(values) {
  const [core, premium, generation] = values.map(Number);
  const inOrder = core > 0 && core <= premium && premium <= generation && generation <= MAX_RATE;
  return inOrder ? { core, premium, generation } : null;
}

/** Savings and chequing rates from the plan table of the pricing page. */
export function parsePricingPage(html) {
  const text = pageText(html);
  if (!/core premium generation/i.test(text)) return null;
  const ratesFor = (account) => {
    const match = text.match(
      new RegExp(
        `paid monthly directly into your ${account} account\\. Rates are subject to change\\. ` +
          '([\\d.]+) ?% ([\\d.]+) ?% ([\\d.]+) ?%',
        'i'
      )
    );
    return match && checkedRates(match.slice(1));
  };
  const savings = ratesFor('savings');
  const chequing = ratesFor('chequing');
  return savings && chequing ? { savings, chequing } : null;
}

/** Rates for a TFSA, RRSP or FHSA savings account. */
export function parseRegisteredPage(html) {
  const match = pageText(html).match(
    /Interest Generation & Premium clients: ([\d.]+) ?% Core clients: ([\d.]+) ?%/i
  );
  return match && checkedRates([match[2], match[1], match[1]]);
}

// After a failure, pages should not each wait for another attempt.
let retryAt = 0;

async function loadPage(url) {
  const res = await fetch(url, {
    next: { revalidate: DAY_SECONDS },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Wealthsimple answered ${res.status}`);
  return res.text();
}

/**
 * The published rates of every plan, checked once a day. `live` is false when they could not be
 * read, and the rates built into the app are used instead.
 */
export async function loadWealthsimpleRates() {
  const builtIn = { plans: WEALTHSIMPLE_PLANS, live: false };
  if (Date.now() < retryAt) return builtIn;
  try {
    const [pricingHtml, registeredHtml] = await Promise.all([
      loadPage(PRICING_URL),
      loadPage(REGISTERED_URL),
    ]);
    const pricing = parsePricingPage(pricingHtml);
    const registered = parseRegisteredPage(registeredHtml);
    if (!pricing || !registered) throw new Error('The published rates were not recognised');
    const plans = Object.fromEntries(
      Object.entries(WEALTHSIMPLE_PLANS).map(([plan, { label }]) => [
        plan,
        {
          label,
          registered: registered[plan],
          savings: pricing.savings[plan],
          chequing: pricing.chequing[plan],
        },
      ])
    );
    return { plans, live: true };
  } catch (error) {
    retryAt = Date.now() + RETRY_MS;
    console.warn('[wealthsimple-rates] Using the built-in rates:', error?.message);
    return builtIn;
  }
}
