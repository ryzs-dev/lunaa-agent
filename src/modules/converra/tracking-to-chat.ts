/**
 * A tracking number goes back to where the order was placed. Orders logged in a Messenger or
 * Instagram chat in Converra get it in that chat. So do orders staff typed on the WhatsApp order
 * line whose phone number is in a Messenger or Instagram chat. Everything else goes by WhatsApp.
 *
 * Meta only lets a business write freely within 24 hours of the customer's last message. After
 * that Converra sends the Page's approved update (TRACKING_UPDATE) in Messenger. Instagram has no
 * such updates: there, or when a send fails, the order is handed back and goes out by WhatsApp.
 */
import axios from 'axios';
import { supabase } from '../supabase';
import { courierName, trackingUrl } from '../order_tracking/courier-links';
import { getConverraConfig } from './converra-connection';

const CHAT_SOURCES = ['messenger', 'instagram'];
const SALE_REF = 'converra:';

// The update template on Lunaa's Pages, for chats past Meta's 24 hours: number, courier, link.
const TRACKING_UPDATE = { name: 'parcel_tracking', language: 'zh_CN' };

export type TrackingItem = { orderTrackingId: string; tracking: string; courier?: string; phone?: string };
export type ChatTarget = { sale_id: string } | { chat_phone: string };

/** Lunaa's WhatsApp tracking message, without the lines about a number that can't take replies. */
export function trackingChatText(tracking: string, courier: string | null | undefined): string {
  return [
    'Hi ，抱歉久等了 🙏',
    '这是你的产品和订单单号噢！',
    `单号：${tracking}`,
    `邮寄公司： ${courierName(courier)}`,
    '.',
    '你可以透过这个网站自行查询包裹状态噢 ✨',
    '',
    trackingUrl(courier, tracking),
    '',
    '收到货后，请先打开检查数量和产品是否正确，如有任何问题，请在收到货后3天内与我们联系哦，逾期恕不受理哦～',
    '谢谢你的支持，收到了记得通知我哦🥰',
  ].join('\n');
}

/** The Converra sale an order came from, when it was logged in a Messenger or Instagram chat. */
export function chatSaleId(order: { source?: string | null; external_ref?: string | null } | null | undefined) {
  if (!order || !CHAT_SOURCES.includes(order.source ?? '')) return null;
  const ref = order.external_ref ?? '';
  return ref.startsWith(SALE_REF) && ref.length > SALE_REF.length ? ref.slice(SALE_REF.length) : null;
}

/** Where Converra should look for the order's chat; null when it can only go by WhatsApp. */
export function chatTarget(
  order: { source?: string | null; external_ref?: string | null } | null | undefined,
  phone: string | null | undefined
): ChatTarget | null {
  const saleId = chatSaleId(order);
  if (saleId) return { sale_id: saleId };
  // Logged in a WhatsApp chat, or an online shop's order: nothing to look for.
  if (!order || order.external_ref || ![...CHAT_SOURCES, 'whatsapp'].includes(order.source ?? '')) return null;
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length >= 8 ? { chat_phone: digits } : null;
}

type TrackingRow = { id: string; orders: unknown };
const one = <T>(value: T | T[] | null | undefined): T | null => (Array.isArray(value) ? value[0] ?? null : value ?? null);

/**
 * Sends each Messenger and Instagram order's tracking number into its chat and marks it sent.
 * Returns the items still to send by WhatsApp: every other order, and any the chat couldn't take.
 */
export async function sendTrackingToChats<T extends TrackingItem>(items: T[]): Promise<T[]> {
  if (!items.length) return items;
  try {
    const config = await getConverraConfig();
    if (!config) return items;
    const { data, error } = await supabase
      .from('order_tracking')
      .select('id, orders!inner(source, external_ref)')
      .in('id', items.map((item) => item.orderTrackingId));
    if (error) throw error;
    const phones = new Map(items.map((item) => [item.orderTrackingId, item.phone]));
    const targets = new Map<string, ChatTarget>();
    for (const row of (data ?? []) as TrackingRow[]) {
      const target = chatTarget(one(row.orders as never), phones.get(row.id));
      if (target) targets.set(row.id, target);
    }
    if (!targets.size) return items;

    const forWhatsApp: T[] = [];
    for (const item of items) {
      const target = targets.get(item.orderTrackingId);
      if (!target) {
        forWhatsApp.push(item);
        continue;
      }
      try {
        const { data: sent } = await axios.post(
          `${config.baseUrl}/integrations/${config.businessId}/messages`,
          {
            ...target,
            text: trackingChatText(item.tracking, item.courier),
            update: {
              ...TRACKING_UPDATE,
              variables: [item.tracking, courierName(item.courier), trackingUrl(item.courier, item.tracking)],
            },
            // One message per parcel, however often the send is retried.
            idempotency_key: `tracking:${item.orderTrackingId}:${item.tracking}`,
          },
          { headers: { 'X-Bridge-Key': config.apiKey }, timeout: 30000 }
        );
        if (sent?.status === 'failed') throw new Error('Converra could not deliver the message');
        const { error: saveError } = await supabase
          .from('order_tracking')
          .update({
            message_status: 'sent',
            last_message_sent_at: new Date().toISOString(),
            message_id: sent?.message_id ?? null,
            message_channel: sent?.channel ?? null,
            message_error: null,
          })
          .eq('id', item.orderTrackingId);
        if (saveError) console.error(`Tracking ${item.tracking} sent to the chat but not marked sent:`, saveError.message);
        console.log(`💬 Tracking ${item.tracking} sent to the customer's ${sent?.channel ?? 'chat'}`);
      } catch (error: any) {
        const reason = error?.response?.data?.error ?? error?.message ?? 'unknown';
        // An order typed on the WhatsApp line is usually just that: no chat has its number.
        if (error?.response?.data?.code !== 'chat_not_found') console.warn(`Tracking ${item.tracking} not sent to the chat (${reason}); sending by WhatsApp`);
        forWhatsApp.push(item);
      }
    }
    return forWhatsApp;
  } catch (error: any) {
    console.error('Could not check which tracking numbers go to a chat; sending all by WhatsApp:', error?.message ?? error);
    return items;
  }
}
