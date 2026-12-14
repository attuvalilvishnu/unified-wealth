import { Snaptrade, SnaptradeAuth } from 'snaptrade-typescript-sdk';

export function getSnapTradeConfig() {
  const mode = (process.env.SNAPTRADE_MODE || 'personal').toLowerCase();
  const clientId = process.env.SNAPTRADE_CLIENT_ID?.trim() || '';
  const consumerKey = process.env.SNAPTRADE_CONSUMER_KEY?.trim() || '';
  const ownerEmail = process.env.SNAPTRADE_OWNER_EMAIL?.trim().toLowerCase() || '';

  return {
    mode,
    clientId,
    consumerKey,
    ownerEmail,
    configured: Boolean(clientId && consumerKey),
  };
}

export function isAuthorizedForSnapTrade(user) {
  const { mode, ownerEmail } = getSnapTradeConfig();
  if (!user) return false;
  if (mode === 'personal' && ownerEmail) {
    return (user.email || '').toLowerCase() === ownerEmail;
  }
  return true;
}

export function createSnapTradeClient() {
  const { mode, clientId, consumerKey, configured } = getSnapTradeConfig();
  if (!configured) {
    throw new Error('SnapTrade credentials are not configured on the server.');
  }

  if (mode === 'commercial') {
    return new Snaptrade({
      auth: SnaptradeAuth.commercialApiKey({
        clientId,
        consumerKey,
      }),
    });
  }

  return new Snaptrade({
    auth: SnaptradeAuth.personalApiKey({
      clientId,
      consumerKey,
    }),
  });
}
