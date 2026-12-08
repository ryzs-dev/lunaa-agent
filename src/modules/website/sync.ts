// Paid orders from lunaawomencare.com become CRM orders with source 'website', so they count in
// each customer's spending and repeat orders, the dashboard and the sales report.
//
// Staff used to key website orders in by hand as chat orders. A website order that matches one of
// those (same customer, the same total with or without shipping, order date within 3 days) is
// that order: it is marked as the website order instead of being added again, whichever came
// first. Orders cancelled or refunded on the website are removed from the CRM.
import { supabase } from '../supabase';
import CustomerService from '../customer/service';
import { GoogleSheetService } from '../google/service';
import { shipmentDescriptionFor } from '../orders/database';
import { generateOrderNumber } from '../orders/order-number';
import { normalizePhoneNumber } from '../shared/phone';
import {
  CANCELLED_STATUSES,
  NewpagesOrder,
  ordersWithStatus,
  paidOrders,
  WebsiteError,
} from './newpages';
import { productCodeFor } from './products';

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

const customerService = new CustomerService();
let sheetService: GoogleSheetService | null = null;

export interface Connection {
  access_token: string;
  store_name: string | null;
  connected_at: string;
  last_synced_at: string | null;
  last_sync_error: string | null;
  last_result: SyncResult | null;
}

export interface SyncResult {
  read: number;
  created: number;
  adopted: number;
  merged: number;
  removed: number;
  unmatched: { order_no: string; buyer: string | null; items: string[] }[];
  finished_at: string;
}

export const isMissingTable = (error: { code?: string } | null) =>
  error?.code === '42P01' || error?.code === 'PGRST205';

export async function getConnection(): Promise<Connection | null> {
  const { data, error } = await supabase.from('website_connection').select('*').eq('id', 1).maybeSingle();
  if (error) throw error;
  return (data as Connection | null) ?? null;
}

export async function saveConnection(accessToken: string, storeName: string | null) {
  const { error } = await supabase.from('website_connection').upsert({
    id: 1,
    access_token: accessToken,
    store_name: storeName,
    connected_at: new Date().toISOString(),
    last_sync_error: null,
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

// Website orders with an item that isn't a CRM product, newest first. Staff fix the items on
// the order; the note stays in the remark until they clear it.
export async function ordersToCheck() {
  const { data, error } = await supabase
    .from('orders')
    .select('id, order_number, buyer_name, remark, order_date')
    .eq('source', SOURCE)
    .is('deleted_at', null)
    .ilike('remark', '%Not matched to a product%')
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) throw error;
  return data ?? [];
}

export async function countOrders() {
  const { count, error } = await supabase
    .from('orders')
    .select('id', { count: 'exact', head: true })
    .eq('source', SOURCE)
    .is('deleted_at', null);
  if (error) throw error;
  return count ?? 0;
}

export async function deleteConnection() {
  const { error } = await supabase.from('website_connection').delete().eq('id', 1);
  if (error) throw error;
}

async function recordSync(fields: Partial<Connection>) {
  const { error } = await supabase
    .from('website_connection')
    .update({ ...fields, updated_at: new Date().toISOString() })
    .eq('id', 1);
  if (error) throw error;
}

const money = (value: unknown) => Math.round(Number(value || 0) * 100) / 100;
const clean = (value: unknown) => (typeof value === 'string' ? value.trim() : '') || null;

function malaysiaDate(ms: number) {
  return new Date(ms + MALAYSIA_OFFSET_MS).toISOString().slice(0, 10);
}

function shiftDate(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

// Paid time when NEWPAGES gives it, otherwise when the order was placed.
function orderedAt(order: NewpagesOrder) {
  const seconds = Number(order.payment_date || order.created_at);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Date.now();
}

function readItems(order: NewpagesOrder, productIds: Map<string, string>) {
  const quantities = new Map<string, number>();
  const unmatched: string[] = [];
  for (const item of order.items ?? []) {
    const quantity = Math.max(1, Math.round(Number(item.quantity) || 1));
    const code = productCodeFor(item.name, item.option_name);
    const productId = code ? productIds.get(code) : undefined;
    const label = `${item.name}${item.option_name ? ` (${item.option_name})` : ''} × ${quantity}`;
    if (!code || !productId) {
      unmatched.push(label);
      continue;
    }
    quantities.set(code, (quantities.get(code) ?? 0) + quantity);
  }
  const items = [...quantities].map(([code, quantity]) => ({ code, product_id: productIds.get(code)!, quantity }));
  return { items, unmatched };
}

async function findCustomer(order: NewpagesOrder) {
  const phone = normalizePhoneNumber(order.phone_number ?? '');
  if (!phone) return null;
  const { data, error } = await supabase.from('customers').select('id').eq('phone_number', phone).maybeSingle();
  if (error) throw error;
  if (data) return data.id as string;
  const name = clean(order.full_name) || clean(order.billing_name) || phone;
  const created = await customerService.createCustomer({
    name,
    phone_number: phone,
    ...(clean(order.email) ? { email: clean(order.email) } : {}),
  } as never);
  return created.id as string;
}

const totalsOf = (order: NewpagesOrder) => {
  const total = money(order.total_amount);
  const withoutShipping = money(total - money(order.shipping_fee));
  return [...new Set([total, withoutShipping])].filter((n) => n > 0);
};

// An order staff keyed in for this sale.
async function keyedInOrder(customerId: string, totals: number[], orderDate: string) {
  if (!totals.length) return null;
  const { data, error } = await supabase
    .from('orders')
    .select('id, order_date, remark')
    .eq('customer_id', customerId)
    .is('deleted_at', null)
    .is('external_ref', null)
    .in('source', CHAT_SOURCES)
    .in('total_amount', totals)
    .gte('order_date', shiftDate(orderDate, -MATCH_DAYS))
    .lte('order_date', shiftDate(orderDate, MATCH_DAYS));
  if (error) throw error;
  const day = Date.parse(orderDate);
  return (
    (data ?? []).sort(
      (a, b) => Math.abs(Date.parse(a.order_date) - day) - Math.abs(Date.parse(b.order_date) - day)
    )[0] ?? null
  );
}

async function importOrder(
  order: NewpagesOrder,
  productIds: Map<string, string>,
  productsById: Map<string, { code: string; name: string }>
) {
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
      const { error } = await supabase
        .from('orders')
        .update({
          source: SOURCE,
          external_ref: ref,
          remark: [existing.remark, `From ${note.charAt(0).toLowerCase()}${note.slice(1)}`].filter(Boolean).join(' · '),
        })
        .eq('id', existing.id);
      if (error) throw error;
      return { outcome: 'adopted' as const, unmatched };
    }
  }

  let addressId: string | null = null;
  const fullAddress = clean(order.billing_address);
  if (fullAddress) {
    const { data: address, error } = await supabase
      .from('addresses')
      .insert({
        customer_id: customerId,
        full_address: fullAddress,
        postcode: clean(order.billing_postcode) ?? fullAddress.match(/\b\d{5}\b/)?.[0] ?? null,
        city: clean(order.billing_city),
        state: clean(order.billing_state),
        country: clean(order.billing_country) ?? 'Malaysia',
      })
      .select('id')
      .single();
    if (error) throw error;
    addressId = address.id;
  }

  const fields = {
    customer_id: customerId,
    address_id: addressId,
    order_date: orderDate,
    created_at: new Date(at).toISOString(),
    status: 'paid',
    total_amount: total,
    currency: clean(order.currency) ?? 'MYR',
    payment_method: clean(order.payment_method),
    buyer_name: buyer,
    shipment_description: shipmentDescriptionFor(items, productsById) || null,
    remark,
    source: SOURCE,
    external_ref: ref,
  };
  // The website's own order number, so staff can find it in NEWPAGES. Left for the CRM to number
  // if that is somehow taken.
  let { data: created, error } = await supabase
    .from('orders')
    .insert({ ...fields, order_number: order.order_no })
    .select('id')
    .single();
  if (error?.code === '23505' && /order_number/.test(error.message ?? '')) {
    ({ data: created, error } = await supabase
      .from('orders')
      .insert({ ...fields, order_number: await generateOrderNumber() })
      .select('id')
      .single());
  }
  if (error) throw error;

  if (items.length) {
    const { error: itemsError } = await supabase
      .from('order_items')
      .insert(items.map(({ product_id, quantity }) => ({ order_id: created!.id, product_id, quantity })));
    if (itemsError) throw itemsError;
  }

  if (Date.now() - at < SHEET_ROW_MS) {
    await addSheetRow(order, { orderDate, total, items, productsById, remark, fullAddress, customerId });
  }
  return { outcome: 'created' as const, unmatched };
}

// A row on the order sheet staff pack from, written the way an order from the WhatsApp order line is.
async function addSheetRow(
  order: NewpagesOrder,
  o: {
    orderDate: string;
    total: number;
    items: { product_id: string; quantity: number }[];
    productsById: Map<string, { code: string; name: string }>;
    remark: string;
    fullAddress: string | null;
    customerId: string | null;
  }
) {
  try {
    sheetService = sheetService ?? new GoogleSheetService();
    const phone = normalizePhoneNumber(order.phone_number ?? '') ?? clean(order.phone_number) ?? '';
    const result = await sheetService.createOrder({
      customer: { name: clean(order.full_name) || clean(order.billing_name) || '', phone_number: phone },
      order: {
        order_date: o.orderDate,
        order_items: o.items.map(({ product_id, quantity }) => ({ product_id, quantity })),
        shipment_description: shipmentDescriptionFor(o.items, o.productsById),
        total_amount: o.total,
      },
      address: {
        full_address: o.fullAddress ?? '',
        postcode: clean(order.billing_postcode) ?? '',
        city: clean(order.billing_city) ?? '',
        state: clean(order.billing_state) ?? '',
        country: clean(order.billing_country) ?? 'Malaysia',
      },
      remark: o.remark,
    } as never);
    if (!result?.success) console.error('[website] Order sheet row not written for', order.order_no);
  } catch (error) {
    console.error('[website] Order sheet row failed for', order.order_no, (error as Error).message);
  }
}

// A website order brought in before staff keyed the same sale in by hand: the staff order is kept
// (it may already have its shipment) and becomes the website order; the copy brought in is removed.
async function mergeLateKeyedIn(since: string) {
  const { data, error } = await supabase
    .from('orders')
    .select('id, customer_id, total_amount, order_date, external_ref, remark, order_tracking(id)')
    .eq('source', SOURCE)
    .like('external_ref', `${REF_PREFIX}%`)
    .like('remark', 'Website order %')
    .is('deleted_at', null)
    .not('customer_id', 'is', null)
    .gte('order_date', since);
  if (error) throw error;
  let merged = 0;
  for (const imported of data ?? []) {
    const tracking = imported.order_tracking as unknown as unknown[] | null;
    if (tracking?.length) continue;
    const staffOrder = await keyedInOrder(imported.customer_id, [money(imported.total_amount)], imported.order_date);
    if (!staffOrder) continue;
    const note = String(imported.remark ?? '').split('. ')[0];
    const { error: removeError } = await supabase
      .from('orders')
      .update({ deleted_at: new Date().toISOString(), external_ref: null, remark: `${imported.remark ?? ''} · Keyed in by staff as another order` })
      .eq('id', imported.id);
    if (removeError) throw removeError;
    const { error: markError } = await supabase
      .from('orders')
      .update({
        source: SOURCE,
        external_ref: imported.external_ref,
        remark: [staffOrder.remark, `From ${note.charAt(0).toLowerCase()}${note.slice(1)}`].filter(Boolean).join(' · '),
      })
      .eq('id', staffOrder.id);
    if (markError) throw markError;
    merged++;
  }
  return merged;
}

async function knownRefs(refs: string[]) {
  const known = new Map<string, { id: string; deleted: boolean }>();
  for (let i = 0; i < refs.length; i += 200) {
    const { data, error } = await supabase
      .from('orders')
      .select('id, external_ref, deleted_at')
      .in('external_ref', refs.slice(i, i + 200));
    if (error) throw error;
    for (const row of data ?? []) known.set(row.external_ref, { id: row.id, deleted: row.deleted_at !== null });
  }
  return known;
}

let running: Promise<SyncResult> | null = null;

export function syncWebsite() {
  if (running) return running;
  running = runSync().finally(() => {
    running = null;
  });
  return running;
}

export const isSyncing = () => running !== null;

async function runSync(): Promise<SyncResult> {
  const connection = await getConnection();
  if (!connection) throw new WebsiteError('The website isn’t connected yet.', 404);
  const startedAt = new Date();
  try {
    const token = connection.access_token;
    const now = Math.floor(Date.now() / 1000);
    const start = Math.floor(Date.parse(connection.last_synced_at ?? startedAt.toISOString()) / 1000) - REREAD_SECONDS;
    const end = now + 86400;

    const { data: products, error: productsError } = await supabase.from('products').select('id, code, name');
    if (productsError) throw productsError;
    const list = (products ?? []) as { id: string; code: string; name: string }[];
    const productIds = new Map(list.map((p) => [p.code, p.id]));
    const productsById = new Map(list.map((p) => [p.id, p]));

    const paid = await paidOrders(token, start, end);
    const known = await knownRefs(paid.map((order) => `${REF_PREFIX}${order.order_id}`));
    const result: SyncResult = {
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
      if (known.has(`${REF_PREFIX}${order.order_id}`)) continue;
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
    for (const status of CANCELLED_STATUSES) {
      const cancelled = await ordersWithStatus(token, status, start, end);
      const refs = await knownRefs(cancelled.map((order) => `${REF_PREFIX}${order.order_id}`));
      const live = [...refs.values()].filter((row) => !row.deleted).map((row) => row.id);
      if (live.length) {
        const { error } = await supabase
          .from('orders')
          .update({ deleted_at: new Date().toISOString() })
          .in('id', live);
        if (error) throw error;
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
  } catch (error) {
    const message = (error as Error).message || 'Sync failed';
    await recordSync({ last_sync_error: message }).catch(() => undefined);
    throw error;
  }
}
