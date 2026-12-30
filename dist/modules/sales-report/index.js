"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.COST_KINDS = void 0;
exports.addressKey = addressKey;
exports.marketplaceCounts = marketplaceCounts;
exports.getTarget = getTarget;
exports.setTarget = setTarget;
exports.getCosts = getCosts;
exports.setCosts = setCosts;
exports.monthRoas = monthRoas;
exports.salesReport = salesReport;
exports.reportXlsx = reportXlsx;
const XLSX = __importStar(require("xlsx"));
const supabase_1 = require("../supabase");
const settings_1 = require("../meta-ads/settings");
const timezone_1 = require("../../utils/timezone");
const KEYS = [
    'ad_spend',
    'messages',
    'ad_comments',
    'wa_orders',
    'wa_new',
    'wa_repeat',
    'wa_sales',
    'distributor_orders',
    'distributor_sales',
    'group_buy_orders',
    'group_buy_sales',
    'shopee_orders',
    'lazada_orders',
    'website_orders',
    'website_sales',
    'mp_new',
    'mp_repeat',
    'mp_sales',
    'orders',
    'sales',
    'cleanme_orders',
    'cleanme_sales',
];
const div = (a, b) => (b ? a / b : null);
const round = (n, places = 2) => (n == null ? null : Math.round(n * 10 ** places) / 10 ** places);
// Her formulas: cost per message = spend ÷ messages; cost per conversion =
// spend ÷ new message orders; conversion = new message orders ÷ messages;
// repeat % = repeat message orders ÷ message orders; ROAS = all sales ÷
// spend; AOV = all sales ÷ all orders. A message order (the wa_ figures) is
// one sold in chat: WhatsApp, Messenger or Instagram.
// Group buy orders (sold through an influencer, paid for with a fee that is
// not ad spend) are in all orders and all sales, but not in the message
// figures and not in the sales ROAS is worked out from.
function derive(c) {
    const marketplace = c.shopee_orders + c.lazada_orders;
    return Object.assign(Object.assign({}, c), { marketplace_orders: marketplace, cost_per_message: round(div(c.ad_spend, c.messages)), repeat_pct: round(div(c.wa_repeat * 100, c.wa_orders)), mp_repeat_pct: round(div(c.mp_repeat * 100, marketplace)), cost_per_conversion: c.ad_spend ? round(div(c.ad_spend, c.wa_new)) : null, conversion_rate: round(div(c.wa_new * 100, c.messages)), roas: round(div(c.sales - c.group_buy_sales, c.ad_spend)), aov: round(div(c.sales, c.orders)) });
}
function todayInMalaysia() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone_1.APP_TIMEZONE }).format(new Date());
}
function monthBounds(month) {
    const [y, m] = month.split('-').map(Number);
    const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    return { first: `${month}-01`, last, daysInMonth: Number(last.slice(8)) };
}
const SHORT_FORMS = [
    [/\bjln\b/g, 'jalan'],
    [/\blrg\b/g, 'lorong'],
    [/\btmn\b/g, 'taman'],
];
// The same address however it was typed; too little text to tell apart gives null.
function addressKey(address) {
    let text = (address !== null && address !== void 0 ? address : '').toLowerCase();
    for (const [short, full] of SHORT_FORMS)
        text = text.replace(short, full);
    const key = text.replace(/[^a-z0-9]/g, '');
    return key.length >= 12 ? key : null;
}
// Shopee and Lazada orders have no customer record, so a repeat buyer is
// someone whose delivery address was used on an earlier order. Names alone
// join strangers who share one; they're only the fallback for orders without
// a usable address.
function marketplaceCounts(orders, first, last) {
    var _a, _b, _c;
    const sorted = [...orders].sort((a, b) => a.sales_day.localeCompare(b.sales_day) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
    const seen = new Set();
    const byDay = new Map();
    for (const order of sorted) {
        const address = addressKey((_a = order.addresses) === null || _a === void 0 ? void 0 : _a.full_address);
        const name = ((_b = order.buyer_name) !== null && _b !== void 0 ? _b : '').trim().toLowerCase();
        const repeat = address ? seen.has(`a:${address}`) : Boolean(name) && seen.has(`n:${name}`);
        if (address)
            seen.add(`a:${address}`);
        if (name)
            seen.add(`n:${name}`);
        if (order.sales_day < first || order.sales_day > last)
            continue;
        const day = (_c = byDay.get(order.sales_day)) !== null && _c !== void 0 ? _c : { mp_new: 0, mp_repeat: 0 };
        if (repeat)
            day.mp_repeat += 1;
        else
            day.mp_new += 1;
        byDay.set(order.sales_day, day);
    }
    return byDay;
}
async function marketplaceOrders(until) {
    const out = [];
    for (let from = 0;; from += 1000) {
        const { data, error } = await supabase_1.supabase
            .from('orders')
            .select('id, sales_day, created_at, buyer_name, addresses(full_address)')
            .in('source', ['shopee', 'lazada'])
            .is('deleted_at', null)
            .or('is_distributor.is.null,is_distributor.eq.false')
            .eq('brand', 'lunaa')
            .lte('sales_day', until)
            .order('id')
            .range(from, from + 999);
        if (error)
            throw error;
        out.push(...(data !== null && data !== void 0 ? data : []));
        if (!data || data.length < 1000)
            return out;
    }
}
async function getTarget(month) {
    const { data, error } = await supabase_1.supabase.from('sales_targets').select('target').eq('month', `${month}-01`).maybeSingle();
    if (error)
        throw error;
    return data ? Number(data.target) : null;
}
async function setTarget(month, target) {
    if (target == null) {
        const { error } = await supabase_1.supabase.from('sales_targets').delete().eq('month', `${month}-01`);
        if (error)
            throw error;
        return;
    }
    const { error } = await supabase_1.supabase
        .from('sales_targets')
        .upsert({ month: `${month}-01`, target, updated_at: new Date().toISOString() });
    if (error)
        throw error;
}
// Costs staff enter themselves for the month. Meta ad spend comes from Meta and is not one.
exports.COST_KINDS = ['shopee_ads', 'lazada_ads', 'tiktok_ads', 'group_buy'];
async function getCosts(month) {
    const { data, error } = await supabase_1.supabase.from('sales_costs').select('kind, amount').eq('month', `${month}-01`);
    if (error)
        throw error;
    const costs = Object.fromEntries(exports.COST_KINDS.map((kind) => [kind, null]));
    for (const row of data !== null && data !== void 0 ? data : []) {
        if (exports.COST_KINDS.includes(row.kind))
            costs[row.kind] = Number(row.amount);
    }
    return costs;
}
// Only the kinds given are changed; null clears one.
async function setCosts(month, costs) {
    const day = `${month}-01`;
    const kinds = exports.COST_KINDS.filter((kind) => kind in costs);
    const cleared = kinds.filter((kind) => costs[kind] == null);
    const entered = kinds.filter((kind) => costs[kind] != null);
    if (cleared.length) {
        const { error } = await supabase_1.supabase.from('sales_costs').delete().eq('month', day).in('kind', cleared);
        if (error)
            throw error;
    }
    if (entered.length) {
        const { error } = await supabase_1.supabase
            .from('sales_costs')
            .upsert(entered.map((kind) => ({ month: day, kind, amount: costs[kind], updated_at: new Date().toISOString() })));
        if (error)
            throw error;
    }
}
// The month's ROAS: all sales ÷ everything spent (Meta ads and the costs entered). Group buy
// sales count only once their cost has been entered; until then they are left out, so sales
// never stand against a cost that is missing.
function monthRoas(totals, costs) {
    const spend = totals.ad_spend + exports.COST_KINDS.reduce((sum, kind) => { var _a; return sum + ((_a = costs[kind]) !== null && _a !== void 0 ? _a : 0); }, 0);
    const sales = totals.sales - (costs.group_buy == null ? totals.group_buy_sales : 0);
    return { total_spend: round(spend), roas: round(div(sales, spend)) };
}
// Comments on the main ad account's ads per day, from the synced ad numbers.
async function adComments(accountId, first, last) {
    var _a, _b;
    const byDay = new Map();
    if (!accountId)
        return byDay;
    for (let from = 0;; from += 1000) {
        const { data, error } = await supabase_1.supabase
            .from('meta_ad_insights')
            .select('date, comments')
            .eq('ad_account_id', accountId)
            .gte('date', first)
            .lte('date', last)
            .range(from, from + 999);
        if (error)
            throw error;
        for (const r of data !== null && data !== void 0 ? data : [])
            byDay.set(r.date, ((_a = byDay.get(r.date)) !== null && _a !== void 0 ? _a : 0) + Number((_b = r.comments) !== null && _b !== void 0 ? _b : 0));
        if (!data || data.length < 1000)
            break;
    }
    return byDay;
}
async function salesReport(month) {
    var _a;
    const today = todayInMalaysia();
    const { first, last, daysInMonth } = monthBounds(month);
    if (first > today)
        throw new Error('That month hasn’t started yet');
    const until = last < today ? last : today;
    const [{ data, error }, target, costs, ads, marketplace] = await Promise.all([
        supabase_1.supabase.rpc('get_sales_report', { first_day: first, last_day: until }),
        getTarget(month),
        getCosts(month),
        (0, settings_1.getRow)().catch(() => null),
        marketplaceOrders(until),
    ]);
    if (error)
        throw error;
    const comments = await adComments((_a = ads === null || ads === void 0 ? void 0 : ads.ad_account_id) !== null && _a !== void 0 ? _a : null, first, until);
    const mpCounts = marketplaceCounts(marketplace, first, until);
    const days = (data !== null && data !== void 0 ? data : []).map((r) => {
        var _a, _b, _c, _d;
        const c = {};
        for (const k of KEYS)
            c[k] = Number((_a = r[k]) !== null && _a !== void 0 ? _a : 0);
        const mp = mpCounts.get(String(r.day));
        c.mp_new = (_b = mp === null || mp === void 0 ? void 0 : mp.mp_new) !== null && _b !== void 0 ? _b : 0;
        c.mp_repeat = (_c = mp === null || mp === void 0 ? void 0 : mp.mp_repeat) !== null && _c !== void 0 ? _c : 0;
        c.ad_comments = (_d = comments.get(String(r.day))) !== null && _d !== void 0 ? _d : 0;
        return Object.assign({ date: String(r.day) }, derive(c));
    });
    const sum = {};
    for (const k of KEYS)
        sum[k] = days.reduce((n, d) => n + d[k], 0);
    sum.ad_spend = round(sum.ad_spend);
    sum.sales = round(sum.sales);
    sum.cleanme_sales = round(sum.cleanme_sales);
    const whole = monthRoas(sum, costs);
    const totals = Object.assign(Object.assign({}, derive(sum)), { roas: whole.roas });
    // What's left to reach the target, and per remaining day (today counts).
    const daysLeft = last < today ? 0 : daysInMonth - Number(today.slice(8)) + 1;
    const toPickUp = target == null ? null : Math.max(0, round(target - totals.sales));
    return {
        month,
        from: first,
        to: until,
        ad_account: (ads === null || ads === void 0 ? void 0 : ads.ad_account_id)
            ? { id: ads.ad_account_id, name: ads.account_name, currency: ads.currency }
            : null,
        target,
        costs,
        total_spend: whole.total_spend,
        to_pick_up: toPickUp,
        days_left: daysLeft,
        sales_per_day_needed: toPickUp != null && daysLeft ? round(toPickUp / daysLeft) : null,
        totals,
        days,
    };
}
const COLUMNS = [
    { label: 'Ads Cost Spend (RM)', value: (r) => r.ad_spend },
    { label: 'Total Messages', value: (r) => r.messages },
    { label: 'Avg Cost / Message', value: (r) => r.cost_per_message },
    { label: 'Message Order Received (Pax)', value: (r) => r.wa_orders },
    { label: 'FB New Order', value: (r) => r.wa_new },
    { label: 'FB Repeat Order', value: (r) => r.wa_repeat },
    { label: 'Message Sales (RM)', value: (r) => r.wa_sales },
    { label: 'Shopee', value: (r) => r.shopee_orders },
    { label: 'LZD', value: (r) => r.lazada_orders },
    { label: 'Shopee/LZD New Order', value: (r) => r.mp_new },
    { label: 'Shopee/LZD Repeat Order', value: (r) => r.mp_repeat },
    { label: 'Website Order', value: (r) => r.website_orders },
    { label: 'Website Sales (RM)', value: (r) => r.website_sales },
    { label: 'Group Buy Order', value: (r) => r.group_buy_orders },
    { label: 'Group Buy Sales (RM)', value: (r) => r.group_buy_sales },
    { label: 'TOTAL ORDER', value: (r) => r.orders },
    { label: 'Repeat Order %', value: (r) => (r.repeat_pct == null ? null : r.repeat_pct / 100) },
    { label: 'Cost / Conversion (RM)', value: (r) => r.cost_per_conversion },
    { label: 'Conversion Rate', value: (r) => (r.conversion_rate == null ? null : r.conversion_rate / 100) },
    { label: 'Sales Amount', value: (r) => r.sales },
    { label: 'ROAS', value: (r) => r.roas },
    { label: 'AOV', value: (r) => r.aov },
];
const PERCENT = new Set(['Repeat Order %', 'Conversion Rate']);
const COUNT = new Set([
    'Total Messages',
    'Message Order Received (Pax)',
    'FB New Order',
    'FB Repeat Order',
    'Shopee',
    'LZD',
    'Shopee/LZD New Order',
    'Shopee/LZD Repeat Order',
    'Website Order',
    'Group Buy Order',
    'TOTAL ORDER',
]);
// CleanMe's own sheet: a row a day, in none of Lunaa's figures.
function cleanmeSheet(r) {
    const line = (label, c) => [label, c.cleanme_orders, c.cleanme_sales, round(div(c.cleanme_sales, c.cleanme_orders))];
    const rows = [
        ['CleanMe Sales Report', r.month],
        [],
        ['Date', 'Orders', 'Sales (RM)', 'AOV (RM)'],
        ...r.days.map((d) => line(d.date, d)),
        line('Total', r.totals),
    ];
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    for (let row = 3; row < rows.length; row++) {
        for (const col of [2, 3]) {
            const cell = sheet[XLSX.utils.encode_cell({ r: row, c: col })];
            if (cell && typeof cell.v === 'number')
                cell.z = '#,##0.00';
        }
    }
    sheet['!cols'] = [{ wch: 22 }, { wch: 12 }, { wch: 14 }, { wch: 12 }];
    return sheet;
}
// Lunaa's sheet laid out like hers: the summary block on top, then a row a day. CleanMe has its own sheet.
function reportXlsx(r) {
    var _a, _b, _c, _d;
    const t = r.totals;
    const pct = (n) => (n == null ? null : n / 100);
    const top = [
        ['Lunaa Sales Report', r.month],
        [],
        ['Total Sales (RM)', t.sales, '', 'Target Sales (RM)', r.target],
        ['Total Ad Spent (RM)', r.total_spend, '', 'Sales to pick up (RM)', r.to_pick_up],
        ['ROAS', t.roas, '', 'Sales / day needed (RM)', r.sales_per_day_needed],
        ['Repeat Order', pct(t.repeat_pct), '', 'Closing Rate', pct(t.conversion_rate)],
        ['AOV (RM)', t.aov, '', 'Shopee/LZD Repeat', pct(t.mp_repeat_pct)],
        ['Total Orders', t.orders, '', 'Ad account', (_b = (_a = r.ad_account) === null || _a === void 0 ? void 0 : _a.name) !== null && _b !== void 0 ? _b : 'Not connected'],
        ['Meta Ads (RM)', t.ad_spend, '', 'Shopee Ads (RM)', r.costs.shopee_ads],
        ['Lazada Ads (RM)', r.costs.lazada_ads, '', 'TikTok Ads (RM)', r.costs.tiktok_ads],
        ['Group Buy Cost (RM)', r.costs.group_buy, '', 'Group Buy Sales (RM)', t.group_buy_sales],
        [],
    ];
    const headerRow = top.length;
    const rows = [
        ...top,
        ['Date', ...COLUMNS.map((c) => c.label)],
        ...r.days.map((d) => [d.date, ...COLUMNS.map((c) => c.value(d))]),
        ['Total', ...COLUMNS.map((c) => c.value(t))],
    ];
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    // Number formats so it reads like her sheet.
    const fmt = (row, col, z) => {
        const cell = sheet[XLSX.utils.encode_cell({ r: row, c: col })];
        if (cell && typeof cell.v === 'number')
            cell.z = z;
    };
    const TOP_FMT = {
        ROAS: '0.00',
        'Repeat Order': '0.00%',
        'Closing Rate': '0.00%',
        'Shopee/LZD Repeat': '0.00%',
        'Total Orders': '0',
    };
    for (let row = 2; row < headerRow; row++) {
        fmt(row, 1, (_c = TOP_FMT[String(rows[row][0])]) !== null && _c !== void 0 ? _c : '#,##0.00');
        fmt(row, 4, (_d = TOP_FMT[String(rows[row][3])]) !== null && _d !== void 0 ? _d : '#,##0.00');
    }
    for (let row = headerRow + 1; row < rows.length; row++) {
        COLUMNS.forEach((c, i) => {
            fmt(row, i + 1, PERCENT.has(c.label) ? '0.00%' : COUNT.has(c.label) ? '0' : c.label === 'ROAS' ? '0.00' : '#,##0.00');
        });
    }
    sheet['!cols'] = [{ wch: 22 }, ...COLUMNS.map((c) => ({ wch: Math.max(12, c.label.length + 2) }))];
    sheet['!cols'][3] = { wch: 26 };
    const book = XLSX.utils.book_new();
    const [y, m] = r.month.split('-').map(Number);
    const name = new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' }) + String(y).slice(2);
    XLSX.utils.book_append_sheet(book, sheet, name);
    XLSX.utils.book_append_sheet(book, cleanmeSheet(r), 'CleanMe');
    return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
}
