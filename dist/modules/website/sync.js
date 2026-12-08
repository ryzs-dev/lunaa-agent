"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.isSyncing = exports.isMissingTable = void 0;
exports.getConnection = getConnection;
exports.saveConnection = saveConnection;
exports.ordersToCheck = ordersToCheck;
exports.countOrders = countOrders;
exports.deleteConnection = deleteConnection;
exports.syncWebsite = syncWebsite;
// Paid orders from lunaawomencare.com become CRM orders with source 'website', so they count in
// each customer's spending and repeat orders, the dashboard and the sales report.
//
// Staff used to key website orders in by hand as chat orders. A website order that matches one of
// those (same customer, the same total with or without shipping, order date within 3 days) is
// that order: it is marked as the website order instead of being added again, whichever came
// first. Orders cancelled or refunded on the website are removed from the CRM.
const supabase_1 = require("../supabase");
const service_1 = __importDefault(require("../customer/service"));
const service_2 = require("../google/service");
const database_1 = require("../orders/database");
const order_number_1 = require("../orders/order-number");
const phone_1 = require("../shared/phone");
const newpages_1 = require("./newpages");
const products_1 = require("./products");
const SOURCE = 'website';
const REF_PREFIX = 'newpages:';
// Every sync reads the last 14 days, so a late payment or a cancellation is still picked up. The
// first sync reads only those 14 days too: older website orders were keyed in by staff already.
const REREAD_SECONDS = 14 * 24 * 60 * 60;
// Orders paid this recently also get a row on the order sheet staff pack from.
const SHEET_ROW_MS = 2 * 24 * 60 * 60 * 1000;
const MATCH_DAYS = 3;
const MALAYSIA_OFFSET_MS = 8 * 60 * 60 * 1000;
const CHAT_SOURCES = ['whatsapp', 'messenger', 'instagram'];
const customerService = new service_1.default();
let sheetService = null;
const isMissingTable = (error) => (error === null || error === void 0 ? void 0 : error.code) === '42P01' || (error === null || error === void 0 ? void 0 : error.code) === 'PGRST205';
exports.isMissingTable = isMissingTable;
async function getConnection() {
    var _a;
    const { data, error } = await supabase_1.supabase.from('website_connection').select('*').eq('id', 1).maybeSingle();
    if (error)
        throw error;
    return (_a = data) !== null && _a !== void 0 ? _a : null;
}
async function saveConnection(accessToken, storeName) {
    const { error } = await supabase_1.supabase.from('website_connection').upsert({
        id: 1,
        access_token: accessToken,
        store_name: storeName,
        connected_at: new Date().toISOString(),
        last_sync_error: null,
        updated_at: new Date().toISOString(),
    });
    if (error)
        throw error;
}
// Website orders with an item that isn't a CRM product, newest first. Staff fix the items on
// the order; the note stays in the remark until they clear it.
async function ordersToCheck() {
    const { data, error } = await supabase_1.supabase
        .from('orders')
        .select('id, order_number, buyer_name, remark, order_date')
        .eq('source', SOURCE)
        .is('deleted_at', null)
        .ilike('remark', '%Not matched to a product%')
        .order('created_at', { ascending: false })
        .limit(20);
    if (error)
        throw error;
    return data !== null && data !== void 0 ? data : [];
}
async function countOrders() {
    const { count, error } = await supabase_1.supabase
        .from('orders')
        .select('id', { count: 'exact', head: true })
        .eq('source', SOURCE)
        .is('deleted_at', null);
    if (error)
        throw error;
    return count !== null && count !== void 0 ? count : 0;
}
async function deleteConnection() {
    const { error } = await supabase_1.supabase.from('website_connection').delete().eq('id', 1);
    if (error)
        throw error;
}
async function recordSync(fields) {
    const { error } = await supabase_1.supabase
        .from('website_connection')
        .update(Object.assign(Object.assign({}, fields), { updated_at: new Date().toISOString() }))
        .eq('id', 1);
    if (error)
        throw error;
}
const money = (value) => Math.round(Number(value || 0) * 100) / 100;
const clean = (value) => (typeof value === 'string' ? value.trim() : '') || null;
function malaysiaDate(ms) {
    return new Date(ms + MALAYSIA_OFFSET_MS).toISOString().slice(0, 10);
}
function shiftDate(date, days) {
    return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}
// Paid time when NEWPAGES gives it, otherwise when the order was placed.
function orderedAt(order) {
    const seconds = Number(order.payment_date || order.created_at);
    return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Date.now();
}
function readItems(order, productIds) {
    var _a, _b;
    const quantities = new Map();
    const unmatched = [];
    for (const item of (_a = order.items) !== null && _a !== void 0 ? _a : []) {
        const quantity = Math.max(1, Math.round(Number(item.quantity) || 1));
        const code = (0, products_1.productCodeFor)(item.name, item.option_name);
        const productId = code ? productIds.get(code) : undefined;
        const label = `${item.name}${item.option_name ? ` (${item.option_name})` : ''} × ${quantity}`;
        if (!code || !productId) {
            unmatched.push(label);
            continue;
        }
        quantities.set(code, ((_b = quantities.get(code)) !== null && _b !== void 0 ? _b : 0) + quantity);
    }
    const items = [...quantities].map(([code, quantity]) => ({ code, product_id: productIds.get(code), quantity }));
    return { items, unmatched };
}
async function findCustomer(order) {
    var _a;
    const phone = (0, phone_1.normalizePhoneNumber)((_a = order.phone_number) !== null && _a !== void 0 ? _a : '');
    if (!phone)
        return null;
    const { data, error } = await supabase_1.supabase.from('customers').select('id').eq('phone_number', phone).maybeSingle();
    if (error)
        throw error;
    if (data)
        return data.id;
    const name = clean(order.full_name) || clean(order.billing_name) || phone;
    const created = await customerService.createCustomer(Object.assign({ name, phone_number: phone }, (clean(order.email) ? { email: clean(order.email) } : {})));
    return created.id;
}
const totalsOf = (order) => {
    const total = money(order.total_amount);
    const withoutShipping = money(total - money(order.shipping_fee));
    return [...new Set([total, withoutShipping])].filter((n) => n > 0);
};
// An order staff keyed in for this sale.
async function keyedInOrder(customerId, totals, orderDate) {
    var _a;
    if (!totals.length)
        return null;
    const { data, error } = await supabase_1.supabase
        .from('orders')
        .select('id, order_date, remark')
        .eq('customer_id', customerId)
        .is('deleted_at', null)
        .is('external_ref', null)
        .in('source', CHAT_SOURCES)
        .in('total_amount', totals)
        .gte('order_date', shiftDate(orderDate, -MATCH_DAYS))
        .lte('order_date', shiftDate(orderDate, MATCH_DAYS));
    if (error)
        throw error;
    const day = Date.parse(orderDate);
    return ((_a = (data !== null && data !== void 0 ? data : []).sort((a, b) => Math.abs(Date.parse(a.order_date) - day) - Math.abs(Date.parse(b.order_date) - day))[0]) !== null && _a !== void 0 ? _a : null);
}
async function importOrder(order, productIds, productsById) {
    var _a, _b, _c, _d, _e, _f;
    const ref = `${REF_PREFIX}${order.order_id}`;
    const at = orderedAt(order);
    const orderDate = malaysiaDate(at);
    const total = money(order.total_amount);
    const buyer = clean(order.full_name) || clean(order.billing_name);
    const { items, unmatched } = readItems(order, productIds);
    const note = [
        `Website order ${order.order_no}`,
        clean(order.payment_method) ? `paid by ${clean(order.payment_method)}` : null,
    ]
        .filter(Boolean)
        .join(', ');
    const remark = [note, unmatched.length ? `Not matched to a product: ${unmatched.join('; ')}` : null]
        .filter(Boolean)
        .join('. ');
    const customerId = await findCustomer(order);
    if (customerId) {
        const existing = await keyedInOrder(customerId, totalsOf(order), orderDate);
        if (existing) {
            const { error } = await supabase_1.supabase
                .from('orders')
                .update({
                source: SOURCE,
                external_ref: ref,
                remark: [existing.remark, `From ${note.charAt(0).toLowerCase()}${note.slice(1)}`].filter(Boolean).join(' · '),
            })
                .eq('id', existing.id);
            if (error)
                throw error;
            return { outcome: 'adopted', unmatched };
        }
    }
    let addressId = null;
    const fullAddress = clean(order.billing_address);
    if (fullAddress) {
        const { data: address, error } = await supabase_1.supabase
            .from('addresses')
            .insert({
            customer_id: customerId,
            full_address: fullAddress,
            postcode: (_c = (_a = clean(order.billing_postcode)) !== null && _a !== void 0 ? _a : (_b = fullAddress.match(/\b\d{5}\b/)) === null || _b === void 0 ? void 0 : _b[0]) !== null && _c !== void 0 ? _c : null,
            city: clean(order.billing_city),
            state: clean(order.billing_state),
            country: (_d = clean(order.billing_country)) !== null && _d !== void 0 ? _d : 'Malaysia',
        })
            .select('id')
            .single();
        if (error)
            throw error;
        addressId = address.id;
    }
    const fields = {
        customer_id: customerId,
        address_id: addressId,
        order_date: orderDate,
        created_at: new Date(at).toISOString(),
        status: 'paid',
        total_amount: total,
        currency: (_e = clean(order.currency)) !== null && _e !== void 0 ? _e : 'MYR',
        payment_method: clean(order.payment_method),
        buyer_name: buyer,
        shipment_description: (0, database_1.shipmentDescriptionFor)(items, productsById) || null,
        remark,
        source: SOURCE,
        external_ref: ref,
    };
    // The website's own order number, so staff can find it in NEWPAGES. Left for the CRM to number
    // if that is somehow taken.
    let { data: created, error } = await supabase_1.supabase
        .from('orders')
        .insert(Object.assign(Object.assign({}, fields), { order_number: order.order_no }))
        .select('id')
        .single();
    if ((error === null || error === void 0 ? void 0 : error.code) === '23505' && /order_number/.test((_f = error.message) !== null && _f !== void 0 ? _f : '')) {
        ({ data: created, error } = await supabase_1.supabase
            .from('orders')
            .insert(Object.assign(Object.assign({}, fields), { order_number: await (0, order_number_1.generateOrderNumber)() }))
            .select('id')
            .single());
    }
    if (error)
        throw error;
    if (items.length) {
        const { error: itemsError } = await supabase_1.supabase
            .from('order_items')
            .insert(items.map(({ product_id, quantity }) => ({ order_id: created.id, product_id, quantity })));
        if (itemsError)
            throw itemsError;
    }
    if (Date.now() - at < SHEET_ROW_MS) {
        await addSheetRow(order, { orderDate, total, items, productsById, remark, fullAddress, customerId });
    }
    return { outcome: 'created', unmatched };
}
// A row on the order sheet staff pack from, written the way an order from the WhatsApp order line is.
async function addSheetRow(order, o) {
    var _a, _b, _c, _d, _e, _f, _g, _h;
    try {
        sheetService = sheetService !== null && sheetService !== void 0 ? sheetService : new service_2.GoogleSheetService();
        const phone = (_c = (_b = (0, phone_1.normalizePhoneNumber)((_a = order.phone_number) !== null && _a !== void 0 ? _a : '')) !== null && _b !== void 0 ? _b : clean(order.phone_number)) !== null && _c !== void 0 ? _c : '';
        const result = await sheetService.createOrder({
            customer: { name: clean(order.full_name) || clean(order.billing_name) || '', phone_number: phone },
            order: {
                order_date: o.orderDate,
                order_items: o.items.map(({ product_id, quantity }) => ({ product_id, quantity })),
                shipment_description: (0, database_1.shipmentDescriptionFor)(o.items, o.productsById),
                total_amount: o.total,
            },
            address: {
                full_address: (_d = o.fullAddress) !== null && _d !== void 0 ? _d : '',
                postcode: (_e = clean(order.billing_postcode)) !== null && _e !== void 0 ? _e : '',
                city: (_f = clean(order.billing_city)) !== null && _f !== void 0 ? _f : '',
                state: (_g = clean(order.billing_state)) !== null && _g !== void 0 ? _g : '',
                country: (_h = clean(order.billing_country)) !== null && _h !== void 0 ? _h : 'Malaysia',
            },
            remark: o.remark,
        });
        if (!(result === null || result === void 0 ? void 0 : result.success))
            console.error('[website] Order sheet row not written for', order.order_no);
    }
    catch (error) {
        console.error('[website] Order sheet row failed for', order.order_no, error.message);
    }
}
// A website order brought in before staff keyed the same sale in by hand: the staff order is kept
// (it may already have its shipment) and becomes the website order; the copy brought in is removed.
async function mergeLateKeyedIn(since) {
    var _a, _b;
    const { data, error } = await supabase_1.supabase
        .from('orders')
        .select('id, customer_id, total_amount, order_date, external_ref, remark, order_tracking(id)')
        .eq('source', SOURCE)
        .like('external_ref', `${REF_PREFIX}%`)
        .like('remark', 'Website order %')
        .is('deleted_at', null)
        .not('customer_id', 'is', null)
        .gte('order_date', since);
    if (error)
        throw error;
    let merged = 0;
    for (const imported of data !== null && data !== void 0 ? data : []) {
        const tracking = imported.order_tracking;
        if (tracking === null || tracking === void 0 ? void 0 : tracking.length)
            continue;
        const staffOrder = await keyedInOrder(imported.customer_id, [money(imported.total_amount)], imported.order_date);
        if (!staffOrder)
            continue;
        const note = String((_a = imported.remark) !== null && _a !== void 0 ? _a : '').split('. ')[0];
        const { error: removeError } = await supabase_1.supabase
            .from('orders')
            .update({ deleted_at: new Date().toISOString(), external_ref: null, remark: `${(_b = imported.remark) !== null && _b !== void 0 ? _b : ''} · Keyed in by staff as another order` })
            .eq('id', imported.id);
        if (removeError)
            throw removeError;
        const { error: markError } = await supabase_1.supabase
            .from('orders')
            .update({
            source: SOURCE,
            external_ref: imported.external_ref,
            remark: [staffOrder.remark, `From ${note.charAt(0).toLowerCase()}${note.slice(1)}`].filter(Boolean).join(' · '),
        })
            .eq('id', staffOrder.id);
        if (markError)
            throw markError;
        merged++;
    }
    return merged;
}
async function knownRefs(refs) {
    const known = new Map();
    for (let i = 0; i < refs.length; i += 200) {
        const { data, error } = await supabase_1.supabase
            .from('orders')
            .select('id, external_ref, deleted_at')
            .in('external_ref', refs.slice(i, i + 200));
        if (error)
            throw error;
        for (const row of data !== null && data !== void 0 ? data : [])
            known.set(row.external_ref, { id: row.id, deleted: row.deleted_at !== null });
    }
    return known;
}
let running = null;
function syncWebsite() {
    if (running)
        return running;
    running = runSync().finally(() => {
        running = null;
    });
    return running;
}
const isSyncing = () => running !== null;
exports.isSyncing = isSyncing;
async function runSync() {
    var _a;
    const connection = await getConnection();
    if (!connection)
        throw new newpages_1.WebsiteError('The website isn’t connected yet.', 404);
    const startedAt = new Date();
    try {
        const token = connection.access_token;
        const now = Math.floor(Date.now() / 1000);
        const start = Math.floor(Date.parse((_a = connection.last_synced_at) !== null && _a !== void 0 ? _a : startedAt.toISOString()) / 1000) - REREAD_SECONDS;
        const end = now + 86400;
        const { data: products, error: productsError } = await supabase_1.supabase.from('products').select('id, code, name');
        if (productsError)
            throw productsError;
        const list = (products !== null && products !== void 0 ? products : []);
        const productIds = new Map(list.map((p) => [p.code, p.id]));
        const productsById = new Map(list.map((p) => [p.id, p]));
        const paid = await (0, newpages_1.paidOrders)(token, start, end);
        const known = await knownRefs(paid.map((order) => `${REF_PREFIX}${order.order_id}`));
        const result = {
            read: paid.length,
            created: 0,
            adopted: 0,
            merged: 0,
            removed: 0,
            unmatched: [],
            finished_at: '',
        };
        // Oldest first, so a customer's orders go in the order they were placed.
        for (const order of [...paid].sort((a, b) => orderedAt(a) - orderedAt(b))) {
            if (known.has(`${REF_PREFIX}${order.order_id}`))
                continue;
            const { outcome, unmatched } = await importOrder(order, productIds, productsById);
            result[outcome]++;
            if (unmatched.length) {
                result.unmatched.push({
                    order_no: order.order_no,
                    buyer: clean(order.full_name) || clean(order.billing_name),
                    items: unmatched,
                });
            }
        }
        result.merged = await mergeLateKeyedIn(malaysiaDate(start * 1000));
        // Cancelled or refunded on the website: take it out of the CRM.
        for (const status of newpages_1.CANCELLED_STATUSES) {
            const cancelled = await (0, newpages_1.ordersWithStatus)(token, status, start, end);
            const refs = await knownRefs(cancelled.map((order) => `${REF_PREFIX}${order.order_id}`));
            const live = [...refs.values()].filter((row) => !row.deleted).map((row) => row.id);
            if (live.length) {
                const { error } = await supabase_1.supabase
                    .from('orders')
                    .update({ deleted_at: new Date().toISOString() })
                    .in('id', live);
                if (error)
                    throw error;
                result.removed += live.length;
            }
        }
        result.unmatched = result.unmatched.slice(0, 50);
        result.finished_at = new Date().toISOString();
        await recordSync({ last_synced_at: startedAt.toISOString(), last_sync_error: null, last_result: result });
        if (result.created || result.adopted || result.merged || result.removed) {
            const { read, created, adopted, merged, removed } = result;
            console.log('[website] Sync:', { read, created, adopted, merged, removed });
        }
        return result;
    }
    catch (error) {
        const message = error.message || 'Sync failed';
        await recordSync({ last_sync_error: message }).catch(() => undefined);
        throw error;
    }
}
