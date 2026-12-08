// Website orders (lunaawomencare.com on NEWPAGES): connect, status, sync now, disconnect.
import express from 'express';
import cron from 'node-cron';
import {
  CONNECT_URL,
  configured,
  decryptToken,
  orderStatuses,
  products,
  storeName,
  uniqueId,
  WebsiteError,
} from './newpages';
import { productCodeFor } from './products';
import {
  countOrders,
  deleteConnection,
  getConnection,
  isMissingTable,
  isSyncing,
  ordersToCheck,
  saveConnection,
  syncWebsite,
} from './sync';
import { supabase } from '../supabase';

export const websiteRouter = express.Router();

const RETURN_COOKIE = 'web_return';
const ALLOWED_RETURN = [
  /^https:\/\/[a-z0-9-]+\.vercel\.app$/,
  /^https:\/\/([a-z0-9-]+\.)*lunaawomencare\.com$/,
  /^http:\/\/localhost:\d+$/,
];

// NEWPAGES adds the encrypted token to the end of this address.
const callbackUrl = () =>
  `${(process.env.PUBLIC_API_URL || 'https://agent.lunaawomencare.com').replace(/\/$/, '')}/api/website/callback?token=`;

function returnOrigin(req: express.Request) {
  const cookie = req.headers.cookie
    ?.split(';')
    .map((part) => part.trim().split('='))
    .find(([name]) => name === RETURN_COOKIE)?.[1];
  const origin = cookie ? decodeURIComponent(cookie) : '';
  return ALLOWED_RETURN.some((pattern) => pattern.test(origin)) ? origin : null;
}

function sendError(res: express.Response, error: unknown) {
  if (error instanceof WebsiteError) return res.status(error.status).json({ error: error.message });
  if (isMissingTable(error as { code?: string })) {
    return res.status(503).json({ error: 'The website tables haven’t been created yet.', setupRequired: true });
  }
  console.error('Website error:', error);
  return res.status(500).json({ error: (error as Error).message || 'Something went wrong' });
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// The token is whatever NEWPAGES put after "token=". Read from the raw address, because base64
// has "+" in it, which a query parser turns into a space.
function tokenFrom(req: express.Request) {
  const raw = req.originalUrl;
  const at = raw.lastIndexOf('token=');
  const value = at >= 0 ? raw.slice(at + 'token='.length) : raw.split('/callback')[1]?.replace(/^[/?]+/, '') ?? '';
  return decodeURIComponent(value.split('&')[0] ?? '').trim();
}

// GET / - Whether the server has NEWPAGES keys, the connection and the last sync.
websiteRouter.get('/', async (_req, res) => {
  try {
    const [connection, orders, toCheck] = await Promise.all([getConnection(), countOrders(), ordersToCheck()]);
    return res.json({
      configured: configured(),
      setupRequired: false,
      connected: !!connection,
      storeName: connection?.store_name ?? null,
      connectedAt: connection?.connected_at ?? null,
      lastSyncedAt: connection?.last_synced_at ?? null,
      lastSyncError: connection?.last_sync_error ?? null,
      lastResult: connection?.last_result ?? null,
      syncing: isSyncing(),
      orders,
      toCheck,
    });
  } catch (error) {
    if (isMissingTable(error as { code?: string })) {
      return res.json({ configured: configured(), setupRequired: true, connected: false, orders: 0, toCheck: [] });
    }
    return sendError(res, error);
  }
});

// GET /connect?return=<dashboard origin> - Sends the person to NEWPAGES to approve the CRM.
// NEWPAGES only takes a form POST, so this page posts it straight away.
websiteRouter.get('/connect', (req, res) => {
  const origin = String(req.query.return ?? '');
  if (!ALLOWED_RETURN.some((pattern) => pattern.test(origin))) {
    return res.status(400).send('Invalid return address');
  }
  if (!configured()) {
    return res.status(503).send('The NEWPAGES developer keys aren’t set on the server yet.');
  }
  res.setHeader(
    'Set-Cookie',
    `${RETURN_COOKIE}=${encodeURIComponent(origin)}; Path=/api/website; Max-Age=1800; HttpOnly; Secure; SameSite=Lax`
  );
  return res.type('html').send(`<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connecting to NEWPAGES…</title></head>
<body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;color:#444">
<form id="f" action="${CONNECT_URL}" method="POST">
<input type="hidden" name="unique_id" value="${escapeHtml(uniqueId())}">
<input type="hidden" name="redirect_url" value="${escapeHtml(callbackUrl())}">
<p>Opening NEWPAGES…</p><noscript><button type="submit">Continue to NEWPAGES</button></noscript>
</form>
<script>document.getElementById('f').submit()</script>
</body></html>`);
});

// GET /callback?token=<encrypted> - NEWPAGES sends the person back here after they approve.
websiteRouter.get(['/callback', '/callback/*'], async (req, res) => {
  const origin = returnOrigin(req);
  const back = (params: Record<string, string>) => {
    if (!origin) return res.status(200).send(params.error ?? 'Website connected. You can close this tab.');
    return res.redirect(`${origin}/integrations/website?${new URLSearchParams(params)}`);
  };
  try {
    const encrypted = tokenFrom(req);
    if (!encrypted) throw new WebsiteError('NEWPAGES didn’t send a token back. Please try again.');
    const token = decryptToken(encrypted);
    await orderStatuses(token);
    await saveConnection(token, await storeName(token));
    syncWebsite().catch((error) => console.error('First website sync failed:', error.message));
    return back({ connected: '1' });
  } catch (error) {
    console.error('Website connect failed:', (error as Error).message);
    const message = isMissingTable(error as { code?: string })
      ? 'The website tables haven’t been created yet.'
      : (error as Error).message || 'Connecting failed';
    return back({ error: message });
  }
});

// POST /sync - Read paid orders now.
websiteRouter.post('/sync', async (_req, res) => {
  try {
    return res.json(await syncWebsite());
  } catch (error) {
    return sendError(res, error);
  }
});

// GET /products - The website's products and the CRM product each one counts as.
websiteRouter.get('/products', async (_req, res) => {
  try {
    const connection = await getConnection();
    if (!connection) throw new WebsiteError('The website isn’t connected yet.', 404);
    const [list, { data: crm, error }] = await Promise.all([
      products(connection.access_token),
      supabase.from('products').select('code, name'),
    ]);
    if (error) throw error;
    const names = new Map((crm ?? []).map((p: { code: string; name: string }) => [p.code, p.name]));
    const rows = list.flatMap((product) => {
      const variants = product.variants?.length ? product.variants : [null];
      return variants.map((variant) => {
        const code = productCodeFor(product.name, variant?.name);
        return {
          id: `${product.id}:${variant?.id ?? 0}`,
          name: product.name,
          option: variant?.name ?? null,
          active: product.active !== '0',
          price: Number(variant?.price ?? product.price ?? 0),
          crmProduct: code ? (names.get(code) ?? null) : null,
        };
      });
    });
    return res.json({ products: rows });
  } catch (error) {
    return sendError(res, error);
  }
});

// DELETE / - Forget the token. Orders already brought in stay.
websiteRouter.delete('/', async (_req, res) => {
  try {
    await deleteConnection();
    return res.status(204).end();
  } catch (error) {
    return sendError(res, error);
  }
});

export function startWebsiteSync() {
  cron.schedule('*/10 * * * *', async () => {
    try {
      if (!configured() || !(await getConnection())) return;
      await syncWebsite();
    } catch (error) {
      if (isMissingTable(error as { code?: string })) return;
      console.error('Website sync failed:', (error as Error).message);
    }
  });
}
