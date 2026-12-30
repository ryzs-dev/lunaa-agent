"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.monthOrdersCsv = monthOrdersCsv;
const supabase_1 = require("../supabase");
const channels_1 = require("../orders/channels");
const brands_1 = require("../orders/brands");
function csvCell(value) {
    const text = value == null ? '' : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
async function monthOrdersCsv(month) {
    var _a, _b;
    const [year, monthIndex] = month.split('-').map(Number);
    const nextMonth = monthIndex === 12 ? `${year + 1}-01` : `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
    const rows = [];
    for (let from = 0;; from += 1000) {
        const { data, error } = await supabase_1.supabase
            .from('orders')
            .select('order_date, order_number, source, source_page, total_amount, shipment_description, agent_name, buyer_name, customers(name, phone_number)')
            .is('deleted_at', null)
            .or('is_distributor.is.null,is_distributor.eq.false')
            .eq('brand', 'lunaa')
            .gte('sales_day', `${month}-01`)
            .lt('sales_day', `${nextMonth}-01`)
            .order('order_date')
            .order('order_number')
            .range(from, from + 999);
        if (error)
            throw error;
        rows.push(...(data !== null && data !== void 0 ? data : []));
        if (!data || data.length < 1000)
            break;
    }
    const header = ['Date', 'Order', 'Channel', 'Page', 'Customer', 'Phone', 'Agent', 'Items', 'Total'];
    const lines = [header.join(',')];
    for (const row of rows) {
        const customer = row.customers;
        lines.push([
            String((_a = row.order_date) !== null && _a !== void 0 ? _a : '').slice(0, 10),
            row.order_number,
            (0, channels_1.channelLabel)(row.source),
            (0, brands_1.pageName)(row.source_page) || '',
            (customer === null || customer === void 0 ? void 0 : customer.name) || row.buyer_name || '',
            (customer === null || customer === void 0 ? void 0 : customer.phone_number) || '',
            row.agent_name || '',
            row.shipment_description || '',
            (_b = row.total_amount) !== null && _b !== void 0 ? _b : '',
        ]
            .map(csvCell)
            .join(','));
    }
    return lines.join('\n');
}
