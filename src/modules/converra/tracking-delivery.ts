/**
 * "Sent" only means Meta took the message. A few seconds later WhatsApp or Messenger can still say
 * it couldn't be delivered, so every tracking message is checked with Converra afterwards and the
 * order shows "failed" with the reason when it never reached the customer.
 */
import axios from 'axios';
import { supabase } from '../supabase';
import { getConverraConfig } from './converra-connection';

const CHECK_EVERY_MS = 2 * 60 * 1000;
// A phone that is switched off can take a day or two before Meta gives up.
const CHECK_FOR_DAYS = 3;
const BATCH = 100;
const NO_WHATSAPP = 131026;

const APP: Record<string, string> = { messenger: 'Messenger', instagram: 'Instagram', whatsapp: 'WhatsApp' };

type MessageStatus = { message_id: string; status: string; error_code: number | null; error: string | null };

/** Why a tracking message didn't arrive, in words staff can act on. */
export function trackingFailure(channel: string | null | undefined, code?: unknown, error?: unknown): string {
  const app = APP[channel ?? 'whatsapp'] ?? 'WhatsApp';
  if (Number(code) === NO_WHATSAPP) {
    return "WhatsApp couldn't deliver to this phone number. Send the tracking number another way.";
  }
  const reason = typeof error === 'string' ? error.trim() : '';
  return `${app} couldn't deliver it${reason ? `: ${reason}` : ''}. Send the tracking number another way.`;
}

/** An Autopilot run's rows whose message failed turn from queued to failed; null when none did. */
export function markFailedItems<T extends { order_tracking_id?: string; state?: string; reason?: string }>(
  items: T[],
  failures: Map<string, string>
): T[] | null {
  let changed = false;
  const next = items.map((item) => {
    const reason = failures.get(item.order_tracking_id ?? '');
    if (reason === undefined || item.state !== 'queued') return item;
    changed = true;
    return { ...item, state: 'failed', reason };
  });
  return changed ? next : null;
}

async function noteInRunLog(since: string) {
  const { data: rows, error } = await supabase
    .from('order_tracking')
    .select('id, message_error')
    .eq('message_status', 'failed')
    .not('message_error', 'is', null)
    .gte('created_at', since);
  if (error) throw error;
  if (!rows?.length) return;
  const failures = new Map(rows.map((row) => [row.id as string, row.message_error as string]));
  const { data: runs, error: runsError } = await supabase
    .from('autopilot_runs')
    .select('id, items, summary')
    .eq('step', 'tracking')
    .eq('status', 'completed')
    .gte('created_at', since);
  if (runsError) throw runsError;
  for (const run of runs ?? []) {
    const items = markFailedItems((run.items ?? []) as { state?: string }[], failures);
    if (!items) continue;
    const summary: Record<string, number> = { total: items.length };
    for (const item of items) if (item.state) summary[item.state] = (summary[item.state] ?? 0) + 1;
    const { error: saveError } = await supabase.from('autopilot_runs').update({ items, summary }).eq('id', run.id);
    if (saveError) throw saveError;
  }
}

export async function checkTrackingDelivery(): Promise<number> {
  const config = await getConverraConfig();
  if (!config) return 0;
  const since = new Date(Date.now() - CHECK_FOR_DAYS * 24 * 3600 * 1000).toISOString();
  const { data, error } = await supabase
    .from('order_tracking')
    .select('id, tracking_number, message_id, message_channel')
    .eq('message_status', 'sent')
    .not('message_id', 'is', null)
    .gte('last_message_sent_at', since);
  if (error) throw error;
  const rows = data ?? [];
  let failed = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    const { data: answer } = await axios.post(
      `${config.baseUrl}/integrations/${config.businessId}/messages/status`,
      { message_ids: batch.map((row) => row.message_id) },
      { headers: { 'X-Bridge-Key': config.apiKey }, timeout: 30000 }
    );
    const byId = new Map(((answer?.data ?? []) as MessageStatus[]).map((status) => [status.message_id, status]));
    for (const row of batch) {
      const status = byId.get(row.message_id as string);
      if (status?.status !== 'failed') continue;
      const reason = trackingFailure(row.message_channel, status.error_code, status.error);
      const { data: saved, error: saveError } = await supabase
        .from('order_tracking')
        .update({ message_status: 'failed', message_error: reason })
        .eq('id', row.id)
        // Staff may have sent it again in the meantime.
        .eq('message_status', 'sent')
        .select('id');
      if (saveError) throw saveError;
      if (!saved?.length) continue;
      failed += 1;
      console.warn(`Tracking ${row.tracking_number} did not reach the customer: ${reason}`);
    }
  }
  await noteInRunLog(since);
  return failed;
}

let checking = false;

export function startTrackingDeliveryCheck() {
  setInterval(async () => {
    if (checking) return;
    checking = true;
    try {
      await checkTrackingDelivery();
    } catch (error: any) {
      console.error('Could not check whether tracking messages arrived:', error?.response?.data?.error ?? error?.message ?? error);
    } finally {
      checking = false;
    }
  }, CHECK_EVERY_MS);
}
