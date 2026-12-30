"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const http_1 = __importDefault(require("http"));
const express_1 = __importDefault(require("express"));
const dotenv_1 = __importDefault(require("dotenv"));
const socket_io_1 = require("socket.io");
const cors_1 = __importDefault(require("cors"));
const track_1 = __importDefault(require("./routes/track"));
const path_1 = __importDefault(require("path"));
const sync_1 = __importDefault(require("./routes/sync"));
const twilio_1 = __importDefault(require("./routes/twilio"));
const inbox_1 = __importDefault(require("./routes/inbox"));
const whatsapp_1 = __importDefault(require("./routes/whatsapp"));
const supabase_1 = __importDefault(require("./routes/supabase"));
const products_1 = __importDefault(require("./routes/products"));
const packages_1 = __importDefault(require("./routes/packages"));
const meta_1 = __importDefault(require("./routes/meta"));
const customers_1 = __importDefault(require("./routes/customers"));
const order_1 = require("./routes/order");
const distributors_1 = require("./routes/distributors");
const autopilot_1 = require("./routes/autopilot");
const receipts_1 = require("./routes/receipts");
const shipping_1 = require("./routes/shipping");
const scheduler_1 = require("./modules/autopilot/scheduler");
const tracking_delivery_1 = require("./modules/converra/tracking-delivery");
const staff_phones_1 = require("./routes/staff-phones");
const scheduler_2 = require("./modules/meta-ads/scheduler");
const meta_ads_1 = require("./routes/meta-ads");
const sales_report_1 = require("./routes/sales-report");
const address_1 = require("./routes/address");
const tracking_1 = require("./routes/tracking");
const route_1 = require("./routes/parcel-daily/route");
const route_2 = require("./routes/webhook/parcel-daily/route");
// import importRouter from './routes/import';
const route_3 = require("./routes/message/route");
const route_4 = require("./routes/stats/route");
const subscriber_1 = require("./modules/pubsub/subscriber");
const audience_router_1 = require("./modules/audience/audience.router");
const broadcast_router_1 = require("./modules/broadcast/broadcast.router");
const converra_event_router_1 = require("./modules/converra/converra-event.router");
const converra_command_router_1 = require("./modules/converra/converra-command.router");
const converra_status_router_1 = require("./modules/converra/converra-status.router");
const router_1 = require("./modules/marketplace/router");
const survey_1 = __importDefault(require("./routes/survey"));
const router_2 = require("./modules/website/router");
dotenv_1.default.config({ path: path_1.default.resolve(__dirname, '../.env.local') });
const app = (0, express_1.default)();
const port = Number(process.env.PORT) || 3001;
app.use(express_1.default.json({ limit: '10mb' }));
app.use(express_1.default.urlencoded({ extended: true, limit: '10mb' }));
app.use((0, cors_1.default)());
// Mount the routes
app.use('/api', track_1.default);
app.use('/api', twilio_1.default);
app.use('/api/inbox', inbox_1.default);
app.use('/sync', sync_1.default);
app.use('/api', whatsapp_1.default);
app.use('/api/supabase', supabase_1.default);
// app.use('/api/import', importRouter);
app.use('/api/products', products_1.default);
app.use('/api/packages', packages_1.default);
app.use('/api/meta', meta_1.default);
app.use('/api/customers', customers_1.default);
app.use('/api/orders', order_1.orderRouter);
app.use('/api/distributors', distributors_1.distributorRouter);
app.use('/api/autopilot', autopilot_1.autopilotRouter);
app.use('/api/receipts', receipts_1.receiptRouter);
app.use('/api/staff-phones', staff_phones_1.staffPhonesRouter);
app.use('/api/shipping', shipping_1.shippingRouter);
app.use('/api/meta-ads', meta_ads_1.metaAdsRouter);
app.use('/api/sales-report', sales_report_1.salesReportRouter);
app.use('/api/addresses', address_1.addressRouter);
app.use('/api/tracking', tracking_1.orderTrackingRouter);
app.use('/api/parcel-daily', route_1.parcelDailyRouter);
app.use('/api/marketplaces', router_1.marketplaceRouter);
app.use('/webhook', route_2.webhookRouter);
app.use('/api/message', route_3.messageRouter);
app.use('/api/stats', route_4.statsRouter);
app.use('/api/whatsapp', route_3.messageRouter);
app.use('/api/audience', audience_router_1.audienceRouter);
app.use('/api/broadcast', broadcast_router_1.broadcastRouter);
app.use('/api/converra/events', converra_event_router_1.converraEventRouter);
app.use('/api/converra/commands', converra_command_router_1.converraCommandRouter);
app.use('/api/converra', converra_status_router_1.converraStatusRouter);
app.use('/api/survey', survey_1.default);
app.use('/api/website', router_2.websiteRouter);
app.get('/health', (req, res) => {
    res.json({
        status: 'ok',
        timestamp: new Date().toISOString(),
    });
});
const server = http_1.default.createServer(app);
const io = new socket_io_1.Server(server, {
    cors: { origin: '*' }, // Adjust for production
});
io.on('connection', (socket) => {
    console.log('New socket connected:', socket.id);
    socket.on('join_room', (conversationId) => {
        socket.join(conversationId);
        console.log(`Socket ${socket.id} joined room: ${conversationId}`);
    });
});
(0, subscriber_1.initParcelDailySubscribers)(io);
server.listen(port, '0.0.0.0', () => {
    console.log(`🚀 Server running on http://0.0.0.0:${port}`);
});
(0, scheduler_1.startAutopilotScheduler)();
(0, tracking_delivery_1.startTrackingDeliveryCheck)();
(0, scheduler_2.startMetaAdsScheduler)();
(0, router_1.startMarketplaceSync)();
(0, router_2.startWebsiteSync)();
