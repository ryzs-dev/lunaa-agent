import { supabase } from '../supabase';
import { channelLabel } from '../orders/channels';
import { pageName } from '../orders/brands';

function csvCell(value: unknown) {
  const text = value == null ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export async function monthOrdersCsv(month: string) {
  const [year, monthIndex] = month.split('-').map(Number);
  const nextMonth =
    monthIndex === 12 ? `${year + 1}-01` : `${year}-${String(monthIndex + 1).padStart(2, '0')}`;

  const rows: Record<string, any>[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('orders')
      .select(
        'order_date, order_number, source, source_page, total_amount, shipment_description, agent_name, buyer_name, customers(name, phone_number)'
      )
      .is('deleted_at', null)
      .or('is_distributor.is.null,is_distributor.eq.false')
      .eq('brand', 'lunaa')
      .gte('sales_day', `${month}-01`)
      .lt('sales_day', `${nextMonth}-01`)
      .order('order_date')
      .order('order_number')
      .range(from, from + 999);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }

  const header = ['Date', 'Order', 'Channel', 'Page', 'Customer', 'Phone', 'Agent', 'Items', 'Total'];
  const lines = [header.join(',')];
  for (const row of rows) {
    const customer = row.customers;
    lines.push(
      [
        String(row.order_date ?? '').slice(0, 10),
        row.order_number,
        channelLabel(row.source),
        pageName(row.source_page) || '',
        customer?.name || row.buyer_name || '',
        customer?.phone_number || '',
        row.agent_name || '',
        row.shipment_description || '',
        row.total_amount ?? '',
      ]
        .map(csvCell)
        .join(',')
    );
  }
  return lines.join('\n');
}
