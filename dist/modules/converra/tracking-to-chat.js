"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.trackingChatText = trackingChatText;
exports.chatSaleId = chatSaleId;
exports.sendTrackingToChats = sendTrackingToChats;
/**
 * A tracking number goes back to where the order was placed. Orders logged in a Messenger or
 * Instagram chat in Converra get it in that chat; everything else gets the WhatsApp message.
 *
 * Meta only lets a business write to a Messenger or Instagram customer within 24 hours of the
 * customer's last message. When Converra says that time has passed (or the send fails for any
 * other reason) the order is handed back, so the WhatsApp message still reaches the customer.
 */
const axios_1 = __importDefault(require("axios"));
const supabase_1 = require("../supabase");
const courier_links_1 = require("../order_tracking/courier-links");
const converra_connection_1 = require("./converra-connection");
const CHAT_SOURCES = ['messenger', 'instagram'];
const SALE_REF = 'converra:';
/** Lunaa's WhatsApp tracking message, without the lines about a number that can't take replies. */
function trackingChatText(tracking, courier) {
    return [
        'Hi ，抱歉久等了 🙏',
        '这是你的产品和订单单号噢！',
        `单号：${tracking}`,
        `邮寄公司： ${(0, courier_links_1.courierName)(courier)}`,
        '.',
        '你可以透过这个网站自行查询包裹状态噢 ✨',
        '',
        (0, courier_links_1.trackingUrl)(courier, tracking),
        '',
        '收到货后，请先打开检查数量和产品是否正确，如有任何问题，请在收到货后3天内与我们联系哦，逾期恕不受理哦～',
        '谢谢你的支持，收到了记得通知我哦🥰',
    ].join('\n');
}
/** The Converra sale an order came from, when it was logged in a Messenger or Instagram chat. */
function chatSaleId(order) {
    var _a, _b;
    if (!order || !CHAT_SOURCES.includes((_a = order.source) !== null && _a !== void 0 ? _a : ''))
        return null;
    const ref = (_b = order.external_ref) !== null && _b !== void 0 ? _b : '';
    return ref.startsWith(SALE_REF) && ref.length > SALE_REF.length ? ref.slice(SALE_REF.length) : null;
}
const one = (value) => { var _a; return (Array.isArray(value) ? (_a = value[0]) !== null && _a !== void 0 ? _a : null : value !== null && value !== void 0 ? value : null); };
/**
 * Sends each Messenger and Instagram order's tracking number into its chat and marks it sent.
 * Returns the items still to send by WhatsApp: every other order, and any the chat couldn't take.
 */
async function sendTrackingToChats(items) {
    var _a, _b, _c, _d, _e, _f;
    if (!items.length)
        return items;
    try {
        const config = await (0, converra_connection_1.getConverraConfig)();
        if (!config)
            return items;
        const { data, error } = await supabase_1.supabase
            .from('order_tracking')
            .select('id, orders!inner(source, external_ref)')
            .in('id', items.map((item) => item.orderTrackingId));
        if (error)
            throw error;
        const sales = new Map();
        for (const row of (data !== null && data !== void 0 ? data : [])) {
            const saleId = chatSaleId(one(row.orders));
            if (saleId)
                sales.set(row.id, saleId);
        }
        if (!sales.size)
            return items;
        const forWhatsApp = [];
        for (const item of items) {
            const saleId = sales.get(item.orderTrackingId);
            if (!saleId) {
                forWhatsApp.push(item);
                continue;
            }
            try {
                const { data: sent } = await axios_1.default.post(`${config.baseUrl}/integrations/${config.businessId}/messages`, {
                    sale_id: saleId,
                    text: trackingChatText(item.tracking, item.courier),
                    // One message per parcel, however often the send is retried.
                    idempotency_key: `tracking:${item.orderTrackingId}:${item.tracking}`,
                }, { headers: { 'X-Bridge-Key': config.apiKey }, timeout: 30000 });
                if ((sent === null || sent === void 0 ? void 0 : sent.status) === 'failed')
                    throw new Error('Converra could not deliver the message');
                const { error: saveError } = await supabase_1.supabase
                    .from('order_tracking')
                    .update({ message_status: 'sent', last_message_sent_at: new Date().toISOString() })
                    .eq('id', item.orderTrackingId);
                if (saveError)
                    console.error(`Tracking ${item.tracking} sent to the chat but not marked sent:`, saveError.message);
                console.log(`💬 Tracking ${item.tracking} sent to the customer's ${(_a = sent === null || sent === void 0 ? void 0 : sent.channel) !== null && _a !== void 0 ? _a : 'chat'}`);
            }
            catch (error) {
                const reason = (_e = (_d = (_c = (_b = error === null || error === void 0 ? void 0 : error.response) === null || _b === void 0 ? void 0 : _b.data) === null || _c === void 0 ? void 0 : _c.error) !== null && _d !== void 0 ? _d : error === null || error === void 0 ? void 0 : error.message) !== null && _e !== void 0 ? _e : 'unknown';
                console.warn(`Tracking ${item.tracking} not sent to the chat (${reason}); sending by WhatsApp`);
                forWhatsApp.push(item);
            }
        }
        return forWhatsApp;
    }
    catch (error) {
        console.error('Could not check which tracking numbers go to a chat; sending all by WhatsApp:', (_f = error === null || error === void 0 ? void 0 : error.message) !== null && _f !== void 0 ? _f : error);
        return items;
    }
}
