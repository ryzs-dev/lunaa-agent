/**
 * A tracking number goes back to where the order was placed. Orders logged in a Messenger or
 * Instagram chat in Converra get it in that chat; everything else gets the WhatsApp message.
 *
 * Meta only lets a business write to a Messenger or Instagram customer within 24 hours of the
 * customer's last message. When Converra says that time has passed (or the send fails for any
 * other reason) the order is handed back, so the WhatsApp message still reaches the customer.
 */
import axios from 'axios';
import { supabase } from '../supabase';
import { courierName, trackingUrl } from '../order_tracking/courier-links';
import { getConverraConfig } from './converra-connection';

const CHAT_SOURCES = ['messenger', 'instagram'];
const SALE_REF = 'converra:';

export type TrackingItem = { orderTrackingId: string; tracking: string; courier?: string };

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
    const sales = new Map<string, string>();
    for (const row of (data ?? []) as TrackingRow[]) {
      const saleId = chatSaleId(one(row.orders as never));
      if (saleId) sales.set(row.id, saleId);
    }
    if (!sales.size) return items;

    const forWhatsApp: T[] = [];
    for (const item of items) {
      const saleId = sales.get(item.orderTrackingId);
      if (!saleId) {
        forWhatsApp.push(item);
        continue;
      }
      try {
        const { data: sent } = await axios.post(
          `${config.baseUrl}/integrations/${config.businessId}/messages`,
          {
            sale_id: saleId,
            text: trackingChatText(item.tracking, item.courier),
            // One message per parcel, however often the send is retried.
            idempotency_key: `tracking:${item.orderTrackingId}:${item.tracking}`,
          },
          { headers: { 'X-Bridge-Key': config.apiKey }, timeout: 30000 }
        );
        if (sent?.status === 'failed') throw new Error('Converra could not deliver the message');
        const { error: saveError } = await supabase
          .from('order_tracking')
          .update({ message_status: 'sent', last_message_sent_at: new Date().toISOString() })
          .eq('id', item.orderTrackingId);
        if (saveError) console.error(`Tracking ${item.tracking} sent to the chat but not marked sent:`, saveError.message);
        console.log(`💬 Tracking ${item.tracking} sent to the customer's ${sent?.channel ?? 'chat'}`);
      } catch (error: any) {
        const reason = error?.response?.data?.error ?? error?.message ?? 'unknown';
        console.warn(`Tracking ${item.tracking} not sent to the chat (${reason}); sending by WhatsApp`);
        forWhatsApp.push(item);
      }
    }
    return forWhatsApp;
  } catch (error: any) {
    console.error('Could not check which tracking numbers go to a chat; sending all by WhatsApp:', error?.message ?? error);
    return items;
  }
}
