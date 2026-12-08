"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CANCELLED_STATUSES = exports.CONNECT_URL = exports.configured = exports.uniqueId = exports.WebsiteError = void 0;
exports.decryptToken = decryptToken;
exports.paidOrders = paidOrders;
exports.ordersWithStatus = ordersWithStatus;
exports.products = products;
exports.orderStatuses = orderStatuses;
exports.storeName = storeName;
// NEWPAGES Open API (https://open.newpages.com.my/docs/). lunaawomencare.com is a NEWPAGES
// site, and this is how its orders reach the CRM. NEWPAGES has no webhooks, so orders are read
// on a timer. Every call carries the merchant's access token in the "access-token" header.
const axios_1 = __importDefault(require("axios"));
const crypto_1 = __importDefault(require("crypto"));
const BASE = 'https://open.newpages.com.my';
const PAGE_SIZE = 50;
const MAX_PAGES = 400;
class WebsiteError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}
exports.WebsiteError = WebsiteError;
// Developer credentials NEWPAGES emails after reviewing the application.
const uniqueId = () => { var _a, _b; return (_b = (_a = process.env.NEWPAGES_UNIQUE_ID) === null || _a === void 0 ? void 0 : _a.trim()) !== null && _b !== void 0 ? _b : ''; };
exports.uniqueId = uniqueId;
const secretKey = () => { var _a, _b; return (_b = (_a = process.env.NEWPAGES_SECRET_KEY) === null || _a === void 0 ? void 0 : _a.trim()) !== null && _b !== void 0 ? _b : ''; };
const configured = () => !!(0, exports.uniqueId)() && !!secretKey();
exports.configured = configured;
exports.CONNECT_URL = `${BASE}/connect`;
// NEWPAGES returns the token encrypted with our secret key: AES-128-CBC, zero IV, base64.
// Their PHP sample uses openssl_decrypt, which cuts a longer key to 16 bytes and pads a
// shorter one with zero bytes; the same is done here.
function decryptToken(encrypted) {
    const key = Buffer.alloc(16);
    Buffer.from(secretKey(), 'utf8').copy(key, 0, 0, 16);
    let token = '';
    try {
        const decipher = crypto_1.default.createDecipheriv('aes-128-cbc', key, Buffer.alloc(16));
        token = Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64')), decipher.final()])
            .toString('utf8')
            .trim();
    }
    catch (_a) {
        token = '';
    }
    if (!token || /[^\x21-\x7e]/.test(token)) {
        throw new WebsiteError('NEWPAGES sent back a token that couldn’t be read. Check the secret key on the server.');
    }
    return token;
}
async function call(token, method, path) {
    const response = await axios_1.default.request({
        method,
        url: `${BASE}/api/${path}`,
        headers: { 'access-token': token },
        timeout: 30000,
        validateStatus: () => true,
    });
    const body = response.data;
    if (response.status === 401 || response.status === 403) {
        throw new WebsiteError('NEWPAGES refused the access token. Connect the website again.', 401);
    }
    if (response.status >= 400 || !body || typeof body !== 'object' || String(body.status) !== '1') {
        const reason = (body && typeof body === 'object' && (body.message || body.error || body.msg)) || `HTTP ${response.status}`;
        throw new WebsiteError(`NEWPAGES didn’t answer ${path.split('/')[0]}: ${reason}`, 502);
    }
    return body.data;
}
async function allPages(token, path, key) {
    var _a;
    const out = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
        const data = await call(token, 'get', path(page));
        const rows = (Array.isArray(data === null || data === void 0 ? void 0 : data[key]) ? data[key] : []);
        out.push(...rows);
        const total = Number((_a = data === null || data === void 0 ? void 0 : data.total) !== null && _a !== void 0 ? _a : 0);
        if (rows.length < PAGE_SIZE || (total && out.length >= total))
            break;
    }
    return out;
}
// Cancelled and Refund, from GET /api/order_statuses.
exports.CANCELLED_STATUSES = ['3', '9'];
/** Paid orders in a period (unix seconds). */
function paidOrders(token, start, end) {
    return allPages(token, (page) => `orders/paid/start_date/${start}/end_date/${end}/${page}`, 'orders');
}
/** Orders in one status, e.g. cancelled or refunded, in a period (unix seconds). */
function ordersWithStatus(token, statusId, start, end) {
    return allPages(token, (page) => `orders/status/${statusId}/start_date/${start}/end_date/${end}/sort/date_added/desc/${page}`, 'orders');
}
function products(token) {
    return allPages(token, (page) => `products/${page}`, 'products');
}
/** Checks the token works. */
function orderStatuses(token) {
    return call(token, 'get', 'order_statuses');
}
async function storeName(token) {
    var _a;
    try {
        const profile = await call(token, 'post', 'company/profile');
        return ((_a = profile === null || profile === void 0 ? void 0 : profile.company_name) === null || _a === void 0 ? void 0 : _a.trim()) || null;
    }
    catch (_b) {
        return null;
    }
}
