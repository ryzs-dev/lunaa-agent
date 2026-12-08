"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.websiteRouter = void 0;
exports.startWebsiteSync = startWebsiteSync;
// Website orders (lunaawomencare.com on NEWPAGES): connect, status, sync now, disconnect.
const express_1 = __importDefault(require("express"));
const node_cron_1 = __importDefault(require("node-cron"));
const newpages_1 = require("./newpages");
const products_1 = require("./products");
const sync_1 = require("./sync");
const supabase_1 = require("../supabase");
exports.websiteRouter = express_1.default.Router();
const RETURN_COOKIE = 'web_return';
const ALLOWED_RETURN = [
    /^https:\/\/[a-z0-9-]+\.vercel\.app$/,
    /^https:\/\/([a-z0-9-]+\.)*lunaawomencare\.com$/,
    /^http:\/\/localhost:\d+$/,
];
// NEWPAGES adds the encrypted token to the end of this address.
const callbackUrl = () => `${(process.env.PUBLIC_API_URL || 'https://agent.lunaawomencare.com').replace(/\/$/, '')}/api/website/callback?token=`;
function returnOrigin(req) {
    var _a, _b;
    const cookie = (_b = (_a = req.headers.cookie) === null || _a === void 0 ? void 0 : _a.split(';').map((part) => part.trim().split('=')).find(([name]) => name === RETURN_COOKIE)) === null || _b === void 0 ? void 0 : _b[1];
    const origin = cookie ? decodeURIComponent(cookie) : '';
    return ALLOWED_RETURN.some((pattern) => pattern.test(origin)) ? origin : null;
}
function sendError(res, error) {
    if (error instanceof newpages_1.WebsiteError)
        return res.status(error.status).json({ error: error.message });
    if ((0, sync_1.isMissingTable)(error)) {
        return res.status(503).json({ error: 'The website tables haven’t been created yet.', setupRequired: true });
    }
    console.error('Website error:', error);
    return res.status(500).json({ error: error.message || 'Something went wrong' });
}
const escapeHtml = (value) => value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// The token is whatever NEWPAGES put after "token=". Read from the raw address, because base64
// has "+" in it, which a query parser turns into a space.
function tokenFrom(req) {
    var _a, _b, _c;
    const raw = req.originalUrl;
    const at = raw.lastIndexOf('token=');
    const value = at >= 0 ? raw.slice(at + 'token='.length) : (_b = (_a = raw.split('/callback')[1]) === null || _a === void 0 ? void 0 : _a.replace(/^[/?]+/, '')) !== null && _b !== void 0 ? _b : '';
    return decodeURIComponent((_c = value.split('&')[0]) !== null && _c !== void 0 ? _c : '').trim();
}
// GET / - Whether the server has NEWPAGES keys, the connection and the last sync.
exports.websiteRouter.get('/', async (_req, res) => {
    var _a, _b, _c, _d, _e;
    try {
        const [connection, orders, toCheck] = await Promise.all([(0, sync_1.getConnection)(), (0, sync_1.countOrders)(), (0, sync_1.ordersToCheck)()]);
        return res.json({
            configured: (0, newpages_1.configured)(),
            setupRequired: false,
            connected: !!connection,
            storeName: (_a = connection === null || connection === void 0 ? void 0 : connection.store_name) !== null && _a !== void 0 ? _a : null,
            connectedAt: (_b = connection === null || connection === void 0 ? void 0 : connection.connected_at) !== null && _b !== void 0 ? _b : null,
            lastSyncedAt: (_c = connection === null || connection === void 0 ? void 0 : connection.last_synced_at) !== null && _c !== void 0 ? _c : null,
            lastSyncError: (_d = connection === null || connection === void 0 ? void 0 : connection.last_sync_error) !== null && _d !== void 0 ? _d : null,
            lastResult: (_e = connection === null || connection === void 0 ? void 0 : connection.last_result) !== null && _e !== void 0 ? _e : null,
            syncing: (0, sync_1.isSyncing)(),
            orders,
            toCheck,
        });
    }
    catch (error) {
        if ((0, sync_1.isMissingTable)(error)) {
            return res.json({ configured: (0, newpages_1.configured)(), setupRequired: true, connected: false, orders: 0, toCheck: [] });
        }
        return sendError(res, error);
    }
});
// GET /connect?return=<dashboard origin> - Sends the person to NEWPAGES to approve the CRM.
// NEWPAGES only takes a form POST, so this page posts it straight away.
exports.websiteRouter.get('/connect', (req, res) => {
    var _a;
    const origin = String((_a = req.query.return) !== null && _a !== void 0 ? _a : '');
    if (!ALLOWED_RETURN.some((pattern) => pattern.test(origin))) {
        return res.status(400).send('Invalid return address');
    }
    if (!(0, newpages_1.configured)()) {
        return res.status(503).send('The NEWPAGES developer keys aren’t set on the server yet.');
    }
    res.setHeader('Set-Cookie', `${RETURN_COOKIE}=${encodeURIComponent(origin)}; Path=/api/website; Max-Age=1800; HttpOnly; Secure; SameSite=Lax`);
    return res.type('html').send(`<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connecting to NEWPAGES…</title></head>
<body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;color:#444">
<form id="f" action="${newpages_1.CONNECT_URL}" method="POST">
<input type="hidden" name="unique_id" value="${escapeHtml((0, newpages_1.uniqueId)())}">
<input type="hidden" name="redirect_url" value="${escapeHtml(callbackUrl())}">
<p>Opening NEWPAGES…</p><noscript><button type="submit">Continue to NEWPAGES</button></noscript>
</form>
<script>document.getElementById('f').submit()</script>
</body></html>`);
});
// GET /callback?token=<encrypted> - NEWPAGES sends the person back here after they approve.
exports.websiteRouter.get(['/callback', '/callback/*'], async (req, res) => {
    const origin = returnOrigin(req);
    const back = (params) => {
        var _a;
        if (!origin)
            return res.status(200).send((_a = params.error) !== null && _a !== void 0 ? _a : 'Website connected. You can close this tab.');
        return res.redirect(`${origin}/integrations/website?${new URLSearchParams(params)}`);
    };
    try {
        const encrypted = tokenFrom(req);
        if (!encrypted)
            throw new newpages_1.WebsiteError('NEWPAGES didn’t send a token back. Please try again.');
        const token = (0, newpages_1.decryptToken)(encrypted);
        await (0, newpages_1.orderStatuses)(token);
        await (0, sync_1.saveConnection)(token, await (0, newpages_1.storeName)(token));
        (0, sync_1.syncWebsite)().catch((error) => console.error('First website sync failed:', error.message));
        return back({ connected: '1' });
    }
    catch (error) {
        console.error('Website connect failed:', error.message);
        const message = (0, sync_1.isMissingTable)(error)
            ? 'The website tables haven’t been created yet.'
            : error.message || 'Connecting failed';
        return back({ error: message });
    }
});
// POST /sync - Read paid orders now.
exports.websiteRouter.post('/sync', async (_req, res) => {
    try {
        return res.json(await (0, sync_1.syncWebsite)());
    }
    catch (error) {
        return sendError(res, error);
    }
});
// GET /products - The website's products and the CRM product each one counts as.
exports.websiteRouter.get('/products', async (_req, res) => {
    try {
        const connection = await (0, sync_1.getConnection)();
        if (!connection)
            throw new newpages_1.WebsiteError('The website isn’t connected yet.', 404);
        const [list, { data: crm, error }] = await Promise.all([
            (0, newpages_1.products)(connection.access_token),
            supabase_1.supabase.from('products').select('code, name'),
        ]);
        if (error)
            throw error;
        const names = new Map((crm !== null && crm !== void 0 ? crm : []).map((p) => [p.code, p.name]));
        const rows = list.flatMap((product) => {
            var _a;
            const variants = ((_a = product.variants) === null || _a === void 0 ? void 0 : _a.length) ? product.variants : [null];
            return variants.map((variant) => {
                var _a, _b, _c, _d, _e;
                const code = (0, products_1.productCodeFor)(product.name, variant === null || variant === void 0 ? void 0 : variant.name);
                return {
                    id: `${product.id}:${(_a = variant === null || variant === void 0 ? void 0 : variant.id) !== null && _a !== void 0 ? _a : 0}`,
                    name: product.name,
                    option: (_b = variant === null || variant === void 0 ? void 0 : variant.name) !== null && _b !== void 0 ? _b : null,
                    active: product.active !== '0',
                    price: Number((_d = (_c = variant === null || variant === void 0 ? void 0 : variant.price) !== null && _c !== void 0 ? _c : product.price) !== null && _d !== void 0 ? _d : 0),
                    crmProduct: code ? ((_e = names.get(code)) !== null && _e !== void 0 ? _e : null) : null,
                };
            });
        });
        return res.json({ products: rows });
    }
    catch (error) {
        return sendError(res, error);
    }
});
// DELETE / - Forget the token. Orders already brought in stay.
exports.websiteRouter.delete('/', async (_req, res) => {
    try {
        await (0, sync_1.deleteConnection)();
        return res.status(204).end();
    }
    catch (error) {
        return sendError(res, error);
    }
});
function startWebsiteSync() {
    node_cron_1.default.schedule('*/10 * * * *', async () => {
        try {
            if (!(0, newpages_1.configured)() || !(await (0, sync_1.getConnection)()))
                return;
            await (0, sync_1.syncWebsite)();
        }
        catch (error) {
            if ((0, sync_1.isMissingTable)(error))
                return;
            console.error('Website sync failed:', error.message);
        }
    });
}
