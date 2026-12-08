// NEWPAGES Open API (https://open.newpages.com.my/docs/). lunaawomencare.com is a NEWPAGES
// site, and this is how its orders reach the CRM. NEWPAGES has no webhooks, so orders are read
// on a timer. Every call carries the merchant's access token in the "access-token" header.
import axios from 'axios';
import crypto from 'crypto';

const BASE = 'https://open.newpages.com.my';
const PAGE_SIZE = 50;
const MAX_PAGES = 400;

export class WebsiteError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message);
  }
}

// Developer credentials NEWPAGES emails after reviewing the application.
export const uniqueId = () => process.env.NEWPAGES_UNIQUE_ID?.trim() ?? '';
const secretKey = () => process.env.NEWPAGES_SECRET_KEY?.trim() ?? '';
export const configured = () => !!uniqueId() && !!secretKey();

export const CONNECT_URL = `${BASE}/connect`;

// NEWPAGES returns the token encrypted with our secret key: AES-128-CBC, zero IV, base64.
// Their PHP sample uses openssl_decrypt, which cuts a longer key to 16 bytes and pads a
// shorter one with zero bytes; the same is done here.
export function decryptToken(encrypted: string) {
  const key = Buffer.alloc(16);
  Buffer.from(secretKey(), 'utf8').copy(key, 0, 0, 16);
  let token = '';
  try {
    const decipher = crypto.createDecipheriv('aes-128-cbc', key, Buffer.alloc(16));
    token = Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64')), decipher.final()])
      .toString('utf8')
      .trim();
  } catch {
    token = '';
  }
  if (!token || /[^\x21-\x7e]/.test(token)) {
    throw new WebsiteError('NEWPAGES sent back a token that couldn’t be read. Check the secret key on the server.');
  }
  return token;
}

type Envelope<T> = { status?: string | number; data?: T; message?: string; error?: string; msg?: string };

async function call<T>(token: string, method: 'get' | 'post', path: string): Promise<T> {
  const response = await axios.request<Envelope<T>>({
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
    const reason =
      (body && typeof body === 'object' && (body.message || body.error || body.msg)) || `HTTP ${response.status}`;
    throw new WebsiteError(`NEWPAGES didn’t answer ${path.split('/')[0]}: ${reason}`, 502);
  }
  return body.data as T;
}

async function allPages<T>(token: string, path: (page: number) => string, key: 'orders' | 'products') {
  const out: T[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const data = await call<{ total?: string | number } & Record<string, unknown>>(token, 'get', path(page));
    const rows = (Array.isArray(data?.[key]) ? data[key] : []) as T[];
    out.push(...rows);
    const total = Number(data?.total ?? 0);
    if (rows.length < PAGE_SIZE || (total && out.length >= total)) break;
  }
  return out;
}

export interface NewpagesItem {
  id: string;
  product_id: string;
  option_id?: string;
  name: string;
  option_name?: string;
  unit_price: string;
  quantity: string;
  sst_charge?: string;
}

export interface NewpagesOrder {
  order_id: string;
  order_no: string;
  member_id?: string;
  email?: string;
  full_name?: string;
  phone_number?: string;
  currency?: string;
  shipping_fee?: string;
  payment_method?: string;
  sub_total?: string;
  total_amount: string;
  discount_amount?: string;
  status?: string;
  billing_name?: string;
  billing_company?: string;
  billing_address?: string;
  billing_city?: string;
  billing_state?: string;
  billing_postcode?: string;
  billing_country?: string;
  payment_date?: string;
  created_at: string;
  items?: NewpagesItem[];
}

export interface NewpagesProduct {
  id: string;
  active?: string;
  name: string;
  name_cn?: string;
  price?: string;
  sku?: string;
  variants?: { id: string; name: string; sku?: string; price?: string }[];
}

// Cancelled and Refund, from GET /api/order_statuses.
export const CANCELLED_STATUSES = ['3', '9'];

/** Paid orders in a period (unix seconds). */
export function paidOrders(token: string, start: number, end: number) {
  return allPages<NewpagesOrder>(
    token,
    (page) => `orders/paid/start_date/${start}/end_date/${end}/${page}`,
    'orders'
  );
}

/** Orders in one status, e.g. cancelled or refunded, in a period (unix seconds). */
export function ordersWithStatus(token: string, statusId: string, start: number, end: number) {
  return allPages<NewpagesOrder>(
    token,
    (page) => `orders/status/${statusId}/start_date/${start}/end_date/${end}/sort/date_added/desc/${page}`,
    'orders'
  );
}

export function products(token: string) {
  return allPages<NewpagesProduct>(token, (page) => `products/${page}`, 'products');
}

/** Checks the token works. */
export function orderStatuses(token: string) {
  return call<{ order_statuses?: { id: string; name: string }[] }>(token, 'get', 'order_statuses');
}

export async function storeName(token: string) {
  try {
    const profile = await call<{ company_name?: string }>(token, 'post', 'company/profile');
    return profile?.company_name?.trim() || null;
  } catch {
    return null;
  }
}
