"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.orderRouter = void 0;
const express_1 = __importDefault(require("express"));
const service_1 = __importDefault(require("../modules/orders/service"));
const service_2 = __importDefault(require("../modules/order_tracking/service"));
const converra_forwarder_1 = require("../modules/converra/converra-forwarder");
const converra_order_event_1 = require("../modules/converra/converra-order-event");
const service_3 = require("../modules/parcel-daily/service");
const rules_1 = require("../modules/shipping/rules");
const database_1 = require("../modules/orders/database");
const brands_1 = require("../modules/orders/brands");
exports.orderRouter = express_1.default.Router();
const orderService = new service_1.default();
const orderTrackingService = new service_2.default();
orderService
    .getOrderStatusSummary()
    .catch((error) => console.error('Error warming order summary:', error));
const PARCEL_DAILY_API_URL = process.env.PARCEL_DAILY_API_URL || 'http://localhost:4002/api/parceldaily';
const parcelDailyService = new service_3.ParcelDailyService(PARCEL_DAILY_API_URL);
// GET /api/orders - Get all orders with optional pagination, search, and sorting
exports.orderRouter.get('/', async (req, res) => {
    const { limit, offset, search, sortBy, status, tracking, location, sortOrder: sortOrderQuery, dateFrom, dateTo, } = req.query;
    try {
        const { orders, pagination } = await orderService.getAllOrders({
            limit: limit ? Number(limit) : undefined,
            offset: offset ? Number(offset) : 0,
            search: search,
            status: status,
            tracking: tracking,
            location: location,
            sortBy: sortBy || 'created_at',
            sortOrder: (sortOrderQuery === 'asc' ? 'asc' : 'desc'),
            dateFrom: dateFrom ? new Date(dateFrom) : undefined,
            dateTo: dateTo ? new Date(dateTo) : undefined,
            source: req.query.source,
            brand: (0, brands_1.isBrand)(req.query.brand) ? req.query.brand : undefined,
            orderType: req.query.order_type,
        });
        res.status(200).json({
            success: true,
            orders,
            pagination,
        });
    }
    catch (error) {
        console.error('Error fetching orders:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});
// GET /api/orders/summary - Order counts per delivery status group
exports.orderRouter.get('/summary', async (req, res) => {
    try {
        const orderType = req.query.order_type;
        const summary = await orderService.getOrderStatusSummary(orderType === 'customer' || orderType === 'distributor' ? orderType : 'all');
        res.status(200).json(summary);
    }
    catch (error) {
        console.error('Error fetching order summary:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});
// GET /api/orders/pages - the Pages and numbers an order can come from
exports.orderRouter.get('/pages', (_req, res) => {
    res.json({ pages: brands_1.SALES_PAGES });
});
// GET /api/orders/:id - Get order by ID
exports.orderRouter.get('/:id', async (req, res) => {
    const { id } = req.params;
    const orderId = id;
    try {
        const order = await orderService.getOrderById(orderId);
        res.status(200).json({ success: true, order });
    }
    catch (error) {
        console.error('Error fetching order:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});
exports.orderRouter.get('/customer/:customerId', async (req, res) => {
    const { customerId } = req.params;
    const custId = customerId;
    try {
        const orders = await orderService.getOrdersByCustomerId(custId);
        res.status(200).json({ success: true, orders });
    }
    catch (error) {
        console.error('Error fetching orders by customer ID:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});
// POST /api/orders - Create a new order
exports.orderRouter.post('/', async (req, res) => {
    const orderData = req.body;
    try {
        const newOrder = await orderService.createOrder(orderData);
        res.status(201).json({
            success: true,
            message: 'Order created successfully',
            order: newOrder,
        });
        // Fire-and-forget, so the dashboard response is never delayed by it.
        void (0, converra_order_event_1.announceOrderToConverra)(Object.assign(Object.assign({}, newOrder), { customer_id: orderData.customer_id }));
    }
    catch (error) {
        console.error('Error creating order:', error);
        const message = error instanceof Error
            ? error.message
            : typeof error === 'object' &&
                error !== null &&
                'message' in error &&
                typeof error.message === 'string'
                ? error.message
                : 'Internal server error';
        res.status(500).json({ error: message });
    }
});
// POST /api/orders/create/bulk - Create Parcel Daily shipments for multiple CRM orders
exports.orderRouter.post('/create/bulk', async (req, res) => {
    const { order_ids: orderIds, is_dropoff: isDropoff, service_provider: serviceProvider, } = req.body;
    if (!Array.isArray(orderIds) || orderIds.length === 0) {
        return res.status(400).json({ error: 'order_ids array is required' });
    }
    if (orderIds.length > 50) {
        return res.status(400).json({ error: 'Maximum 50 orders per bulk request' });
    }
    const results = [];
    for (const rawId of orderIds) {
        const orderId = String(rawId);
        try {
            const order = await orderService.getOrderById(orderId);
            // COD orders use the COD courier and collect the total; a failed
            // booking is retried with the fallback courier (Settings → Shipping).
            const booking = await (0, rules_1.bookShipment)(order, {
                courier: serviceProvider,
                isDropoff: isDropoff === true,
            });
            if (!booking.success) {
                results.push({
                    order_id: orderId,
                    success: false,
                    error: booking.error,
                    data: booking.data,
                });
                continue;
            }
            results.push(Object.assign({ order_id: orderId, success: true, data: booking.data }, (booking.note && { note: booking.note })));
        }
        catch (error) {
            const message = error instanceof Error ? error.message : 'Unexpected error';
            results.push({ order_id: orderId, success: false, error: message });
        }
    }
    const succeeded = results.filter((r) => r.success).length;
    return res.status(200).json({
        success: succeeded > 0,
        message: `Created ${succeeded} of ${orderIds.length} shipments`,
        succeeded,
        failed: orderIds.length - succeeded,
        results,
    });
});
// PATCH /api/orders/:id - Update an existing order
exports.orderRouter.patch('/:id', async (req, res) => {
    var _a;
    const { id } = req.params;
    console.log('Update request for order ID:', id);
    if (!id || typeof id !== 'string') {
        return res.status(400).json({ error: 'Invalid order ID' });
    }
    const orderId = id;
    const updates = req.body;
    if (!updates || typeof updates !== 'object') {
        return res.status(400).json({ error: 'Invalid update payload' });
    }
    try {
        const updatedOrder = await orderService.updateOrder(orderId, updates);
        res.status(200).json({ success: true, order: updatedOrder });
    }
    catch (error) {
        if (error instanceof database_1.OrderValidationError) {
            return res.status(400).json({ error: error.message });
        }
        console.error('Error updating order:', error);
        if (error instanceof Error && ((_a = error.message) === null || _a === void 0 ? void 0 : _a.includes('duplicate key'))) {
            return res.status(400).json({ error: 'Duplicate order item detected' });
        }
        res.status(500).json({ error: 'Internal server error' });
    }
});
// POST /api/orders/group-buy { ids, group_buy } - mark orders as group buy, or take the mark off
exports.orderRouter.post('/group-buy', async (req, res) => {
    var _a;
    const { ids, group_buy: groupBuy } = (_a = req.body) !== null && _a !== void 0 ? _a : {};
    const validIds = Array.isArray(ids) && ids.length > 0 && ids.every((id) => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id));
    if (!validIds || typeof groupBuy !== 'boolean') {
        return res.status(400).json({ error: 'ids and group_buy are required' });
    }
    try {
        const orders = await orderService.setGroupBuy(ids, groupBuy);
        res.json({ success: true, updated: orders.length, orders });
    }
    catch (error) {
        console.error('Error changing group buy:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});
// POST /api/orders/brand { ids, brand } - say whose sales these orders are: 'lunaa' or 'cleanme'
exports.orderRouter.post('/brand', async (req, res) => {
    var _a;
    const { ids, brand } = (_a = req.body) !== null && _a !== void 0 ? _a : {};
    const validIds = Array.isArray(ids) && ids.length > 0 && ids.every((id) => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id));
    if (!validIds || !(0, brands_1.isBrand)(brand)) {
        return res.status(400).json({ error: 'ids and brand are required' });
    }
    try {
        const orders = await orderService.setBrand(ids, brand);
        res.json({ success: true, updated: orders.length, orders });
    }
    catch (error) {
        console.error('Error changing the shop of orders:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});
// DELETE /api/orders/bulk - Bulk delete orders
exports.orderRouter.delete('/bulk', async (req, res) => {
    console.log('Bulk delete request body:', req.body);
    try {
        const { ids } = req.body;
        if (!ids || !Array.isArray(ids) || ids.length === 0) {
            return res.status(400).json({ error: 'Invalid ids array' });
        }
        const deletedOrders = await orderService.bulkDeleteOrders(ids);
        res.json({
            success: true,
            deletedCount: (deletedOrders === null || deletedOrders === void 0 ? void 0 : deletedOrders.length) || 0,
        });
    }
    catch (error) {
        console.error('Bulk delete error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});
// DELETE /api/orders/:id - Delete an order
exports.orderRouter.delete('/:id', async (req, res) => {
    const { id } = req.params;
    const orderId = id;
    try {
        const existingOrder = await orderService.getOrderById(orderId);
        const deletedOrder = await orderService.deleteOrder(orderId);
        res
            .status(200)
            .json({ success: true, message: 'Order deleted successfully' });
        (0, converra_forwarder_1.forwardToConverra)({
            event_type: 'order.deleted',
            external_event_id: `order-deleted-${orderId}`,
            timestamp: new Date().toISOString(),
            payload: {
                order_id: orderId,
                customer_id: existingOrder.customer_id,
                total_amount: existingOrder.total_amount,
                deleted_at: deletedOrder.deleted_at,
            },
        }).catch((err) => {
            console.error('[order.router] Failed to forward order.deleted to Converra:', err);
        });
    }
    catch (error) {
        console.error('Error deleting order:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});
// GET /api/orders/:id/tracking - Get tracking info for an order
exports.orderRouter.get('/:id/tracking', async (req, res) => {
    const { id } = req.params;
    const orderId = id;
    try {
        const trackingEntries = await orderTrackingService.getTrackingEntriesByOrderId(orderId);
        res.status(200).json({
            success: true,
            tracking_entries: trackingEntries,
            total: trackingEntries.length,
        });
    }
    catch (error) {
        console.error('Error fetching tracking entries:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});
exports.orderRouter.post('/:id/tracking', async (req, res) => {
    const { id } = req.params;
    const orderId = id;
    const trackingData = req.body;
    try {
        const newTrackingEntry = await orderTrackingService.addTrackingEntry(trackingData, orderId);
        res.status(201).json({
            success: true,
            message: 'Tracking entry created successfully',
            tracking_entry: newTrackingEntry,
        });
    }
    catch (error) {
        console.error('Error creating tracking entry:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});
// Order Line Items
exports.orderRouter.patch('/:order_id/line-items', async (req, res) => {
    try {
        const { order_id } = req.params;
        const payload = req.body;
        if (!payload.line_items || !Array.isArray(payload.line_items)) {
            return res.status(400).json({ error: 'line_items is required' });
        }
        if (payload.total_amount === undefined || payload.total_amount < 0) {
            return res.status(400).json({ error: 'total_amount is required' });
        }
        const updatedOrder = await orderService.updateLineItems(order_id, payload);
        return res.status(200).json({ data: updatedOrder });
    }
    catch (err) {
        if (err instanceof database_1.OrderValidationError) {
            return res.status(400).json({ error: err.message });
        }
        console.error('Failed to update line items:', err);
        return res
            .status(500)
            .json({ error: err.message || 'Internal server error' });
    }
});
