import { Snaptrade, SnaptradeAuth } from 'snaptrade-typescript-sdk';

export function getSnapTradeConfig() {
  const clientId = process.env.SNAPTRADE_CLIENT_ID?.trim() || '';
  const consumerKey = process.env.SNAPTRADE_CONSUMER_KEY?.trim() || '';

  return {
    clientId,
    consumerKey,
    configured: Boolean(clientId && consumerKey),
  };
}

/**
 * Uses the commercial API key: every call is scoped to a single app user through
 * the per-user credentials from `resolveSnapTradeAuthParams`.
 */
export function createSnapTradeClient() {
  const { clientId, consumerKey, configured } = getSnapTradeConfig();
  if (!configured) {
    throw new Error('SnapTrade credentials are not configured on the server.');
  }

  return new Snaptrade({
    auth: SnaptradeAuth.commercialApiKey({
      clientId,
      consumerKey,
    }),
  });
}
