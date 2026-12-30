"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getRepeatOrderValue = getRepeatOrderValue;
exports.getChannelTotals = getChannelTotals;
const supabase_1 = require("../supabase");
const channels_1 = require("../orders/channels");
const CUSTOMER_ID_CHUNK_SIZE = 200;
// Malaysia calendar day of a moment, to compare with orders.sales_day.
function malaysiaDay(d) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(d);
}
// An order counts as a repeat order when the same customer has an earlier active order.
async function getRepeatOrderValue(start, end) {
    let periodQuery = supabase_1.supabase
        .from('orders')
        .select('id, customer_id, total_amount, created_at')
        .is('deleted_at', null)
        .or('is_distributor.is.null,is_distributor.eq.false')
        .eq('brand', 'lunaa')
        .gte('sales_day', malaysiaDay(start));
    if (end) {
        periodQuery = periodQuery.lt('sales_day', malaysiaDay(end));
    }
    const { data: periodOrders, error: periodError } = await periodQuery
        .order('sales_day', { ascending: true })
        .order('created_at', { ascending: true });
    if (periodError)
        throw periodError;
    const orders = (periodOrders || []).filter((order) => order.customer_id);
    const customerIds = [...new Set(orders.map((order) => order.customer_id))];
    const customersWithPriorOrders = new Set();
    for (let i = 0; i < customerIds.length; i += CUSTOMER_ID_CHUNK_SIZE) {
        const chunk = customerIds.slice(i, i + CUSTOMER_ID_CHUNK_SIZE);
        const { data: priorOrders, error: priorError } = await supabase_1.supabase
            .from('orders')
            .select('customer_id')
            .is('deleted_at', null)
            .or('is_distributor.is.null,is_distributor.eq.false')
            .eq('brand', 'lunaa')
            .lt('sales_day', malaysiaDay(start))
            .in('customer_id', chunk);
        if (priorError)
            throw priorError;
        priorOrders === null || priorOrders === void 0 ? void 0 : priorOrders.forEach((order) => customersWithPriorOrders.add(order.customer_id));
    }
    const seenCustomers = new Set(customersWithPriorOrders);
    const repeatCustomerIds = new Set();
    let repeatOrders = 0;
    let repeatRevenue = 0;
    let newOrders = 0;
    let newRevenue = 0;
    for (const order of orders) {
        const amount = Number(order.total_amount || 0);
        if (seenCustomers.has(order.customer_id)) {
            repeatOrders += 1;
            repeatRevenue += amount;
            repeatCustomerIds.add(order.customer_id);
        }
        else {
            newOrders += 1;
            newRevenue += amount;
            seenCustomers.add(order.customer_id);
        }
    }
    const totalRevenue = repeatRevenue + newRevenue;
    const round = (value) => parseFloat(value.toFixed(2));
    return {
        repeatCustomers: repeatCustomerIds.size,
        repeatOrders,
        repeatRevenue: round(repeatRevenue),
        repeatAverageOrderValue: round(repeatOrders > 0 ? repeatRevenue / repeatOrders : 0),
        repeatRevenueShare: round(totalRevenue > 0 ? (repeatRevenue / totalRevenue) * 100 : 0),
        newOrders,
        newRevenue: round(newRevenue),
        newAverageOrderValue: round(newOrders > 0 ? newRevenue / newOrders : 0),
    };
}
// Month boundaries follow Malaysia time (UTC+8, no DST).
function getMonthRange(month) {
    const [year, monthIndex] = month.split('-').map(Number);
    const nextMonth = monthIndex === 12 ? `${year + 1}-01` : `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
    return {
        start: new Date(`${month}-01T00:00:00+08:00`),
        end: new Date(`${nextMonth}-01T00:00:00+08:00`),
    };
}
const PAGE_SIZE = 1000;
async function getChannelTotals(start, end) {
    const totals = Object.fromEntries(channels_1.ORDER_CHANNELS.map((channel) => [channel, { orders: 0, revenue: 0 }]));
    for (let from = 0;; from += PAGE_SIZE) {
        const { data, error } = await supabase_1.supabase
            .from('orders')
            .select('source, total_amount')
            .is('deleted_at', null)
            .or('is_distributor.is.null,is_distributor.eq.false')
            .eq('brand', 'lunaa')
            .gte('sales_day', malaysiaDay(start))
            .lt('sales_day', malaysiaDay(end))
            .order('id')
            .range(from, from + PAGE_SIZE - 1);
        if (error)
            throw error;
        for (const row of data !== null && data !== void 0 ? data : []) {
            const key = (0, channels_1.orderChannel)(row.source);
            totals[key].orders += 1;
            totals[key].revenue += Number(row.total_amount || 0);
        }
        if (!data || data.length < PAGE_SIZE)
            break;
    }
    for (const channel of Object.values(totals)) {
        channel.revenue = parseFloat(channel.revenue.toFixed(2));
    }
    return totals;
}
class StatsDatabase {
    async getDashboardStats(month) {
        var _a, _b, _c, _d, _e;
        const monthStart = `${month}-01`;
        const { count: total_customers, error: customerError } = await supabase_1.supabase
            .from('customers')
            .select('*', { count: 'exact', head: true });
        if (customerError)
            throw customerError;
        // People who only ever bought from CleanMe are not Lunaa customers.
        const { count: otherShopOnly, error: otherShopError } = await supabase_1.supabase
            .from('customers')
            .select('id, orders!inner(id)', { count: 'exact', head: true })
            .eq('total_purchase_count', 0)
            .eq('orders.brand', 'cleanme')
            .is('orders.deleted_at', null);
        if (otherShopError)
            throw otherShopError;
        const { data: statsData, error: statsError } = await supabase_1.supabase.rpc('get_dashboard_stats', { month_start: monthStart });
        if (statsError)
            throw statsError;
        const statsRow = (_a = statsData === null || statsData === void 0 ? void 0 : statsData[0]) !== null && _a !== void 0 ? _a : {};
        const { data: revenueChart, error: chartError } = await supabase_1.supabase.rpc('get_monthly_revenue_chart', { month_start: monthStart });
        if (chartError)
            throw chartError;
        const { data: customerAcquisition, error: customerAcquisitionError } = await supabase_1.supabase.rpc('get_customer_acquisition_6_months', {
            month_start: monthStart,
        });
        if (customerAcquisitionError)
            throw customerAcquisitionError;
        const { start, end } = getMonthRange(month);
        const [repeatOrderValue, channels] = await Promise.all([
            getRepeatOrderValue(start, end),
            getChannelTotals(start, end),
        ]);
        return {
            repeatOrderValue,
            channels,
            stats: {
                total_customers: (total_customers !== null && total_customers !== void 0 ? total_customers : 0) - (otherShopOnly !== null && otherShopOnly !== void 0 ? otherShopOnly : 0),
                total_orders: (_b = statsRow.total_orders) !== null && _b !== void 0 ? _b : 0,
                total_revenue: (_c = statsRow.total_revenue) !== null && _c !== void 0 ? _c : 0,
                average_order_value: (_d = statsRow.average_order_value) !== null && _d !== void 0 ? _d : 0,
                mtd_revenue: (_e = statsRow.total_revenue) !== null && _e !== void 0 ? _e : 0,
            },
            charts: {
                revenue: revenueChart !== null && revenueChart !== void 0 ? revenueChart : [],
                customer_acquisition: customerAcquisition !== null && customerAcquisition !== void 0 ? customerAcquisition : [],
            },
        };
    }
    async getProductPerformance(month) {
        const monthStart = `${month}-01`;
        const { data, error } = await supabase_1.supabase.rpc('get_product_performance', {
            month_start: monthStart,
        });
        if (error)
            throw error;
        return (data !== null && data !== void 0 ? data : []).map((row) => {
            var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k;
            return ({
                product_id: row.product_id,
                product_name: row.product_name,
                total_orders: Number((_a = row.total_orders) !== null && _a !== void 0 ? _a : 0),
                total_revenue: Number((_b = row.total_revenue) !== null && _b !== void 0 ? _b : 0),
                average_order_value: Number((_c = row.average_order_value) !== null && _c !== void 0 ? _c : 0),
                quantity_sold: Number((_d = row.quantity_sold) !== null && _d !== void 0 ? _d : 0),
                unique_customers: Number((_e = row.unique_customers) !== null && _e !== void 0 ? _e : 0),
                repeat_customers: Number((_f = row.repeat_customers) !== null && _f !== void 0 ? _f : 0),
                repeat_customer_rate: Number((_g = row.repeat_customer_rate) !== null && _g !== void 0 ? _g : 0),
                customer_lifetime_value: Number((_h = row.customer_lifetime_value) !== null && _h !== void 0 ? _h : 0),
                previous_month_revenue: Number((_j = row.previous_month_revenue) !== null && _j !== void 0 ? _j : 0),
                revenue_trend: (_k = row.revenue_trend) !== null && _k !== void 0 ? _k : 'stable',
            });
        });
    }
    async getProductMonthlyTrends(productId, month, monthsBack = 6) {
        const monthStart = `${month}-01`;
        const { data, error } = await supabase_1.supabase.rpc('get_product_monthly_trends', {
            p_product_id: productId,
            month_start: monthStart,
            months_back: monthsBack,
        });
        if (error)
            throw error;
        return (data !== null && data !== void 0 ? data : []).map((row) => {
            var _a, _b, _c, _d, _e, _f;
            return ({
                month_label: row.month_label,
                month_start: row.month_start,
                revenue: Number((_a = row.revenue) !== null && _a !== void 0 ? _a : 0),
                quantity_sold: Number((_b = row.quantity_sold) !== null && _b !== void 0 ? _b : 0),
                total_orders: Number((_c = row.total_orders) !== null && _c !== void 0 ? _c : 0),
                first_time_buyers: Number((_d = row.first_time_buyers) !== null && _d !== void 0 ? _d : 0),
                returning_buyers: Number((_e = row.returning_buyers) !== null && _e !== void 0 ? _e : 0),
                repeat_customer_rate: Number((_f = row.repeat_customer_rate) !== null && _f !== void 0 ? _f : 0),
            });
        });
    }
    async getDailyBreakdown(month) {
        const { data, error } = await supabase_1.supabase.rpc('get_daily_breakdown', {
            month_start: `${month}-01`,
        });
        if (error)
            throw error;
        return (data !== null && data !== void 0 ? data : []).map((row) => {
            var _a, _b, _c, _d, _e;
            return ({
                day: row.day,
                orders: Number((_a = row.orders) !== null && _a !== void 0 ? _a : 0),
                revenue: Number((_b = row.revenue) !== null && _b !== void 0 ? _b : 0),
                new_customers: Number((_c = row.new_customers) !== null && _c !== void 0 ? _c : 0),
                returning_customers: Number((_d = row.returning_customers) !== null && _d !== void 0 ? _d : 0),
                returning_revenue: Number((_e = row.returning_revenue) !== null && _e !== void 0 ? _e : 0),
                ad_spend: row.ad_spend == null ? null : Number(row.ad_spend),
            });
        });
    }
    // Each customer once for the whole period: new or returning.
    async getCustomerMix(firstDay, lastDay) {
        var _a, _b, _c, _d, _e, _f;
        const { data, error } = await supabase_1.supabase.rpc('get_customer_mix', { first_day: firstDay, last_day: lastDay });
        if (error)
            throw error;
        const row = (_a = data === null || data === void 0 ? void 0 : data[0]) !== null && _a !== void 0 ? _a : {};
        return {
            customers: Number((_b = row.customers) !== null && _b !== void 0 ? _b : 0),
            new_customers: Number((_c = row.new_customers) !== null && _c !== void 0 ? _c : 0),
            returning_customers: Number((_d = row.returning_customers) !== null && _d !== void 0 ? _d : 0),
            returning_orders: Number((_e = row.returning_orders) !== null && _e !== void 0 ? _e : 0),
            returning_revenue: Number((_f = row.returning_revenue) !== null && _f !== void 0 ? _f : 0),
        };
    }
}
exports.default = StatsDatabase;
