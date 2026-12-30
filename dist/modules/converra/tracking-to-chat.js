"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.trackingChatText = trackingChatText;
exports.chatSaleId = chatSaleId;
exports.chatTarget = chatTarget;
exports.sendTrackingToChats = sendTrackingToChats;
/**
 * A tracking number goes back to where the order was placed. Orders logged in a Messenger or
 * Instagram chat in Converra get it in that chat. So do orders staff typed on the WhatsApp order
 * line whose phone number is in a Messenger or Instagram chat. Everything else goes by WhatsApp.
 *
 * Meta only lets a business write freely within 24 hours of the customer's last message. After
 * that Converra sends the Page's approved update (TRACKING_UPDATE) in Messenger. Instagram has no
 * such updates: there, or when a send fails, the order is handed back and goes out by WhatsApp.
 */
const axios_1 = __importDefault(require("axios"));
const supabase_1 = require("../supabase");
const courier_links_1 = require("../order_tracking/courier-links");
const converra_connection_1 = require("./converra-connection");
const CHAT_SOURCES = ['messenger', 'instagram'];
const SALE_REF = 'converra:';
// The update template on Lunaa's Pages, for chats past Meta's 24 hours: number, courier, link.
const TRACKING_UPDATE = { name: 'parcel_tracking', language: 'zh_CN' };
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
/** Where Converra should look for the order's chat; null when it can only go by WhatsApp. */
function chatTarget(order, phone) {
    var _a;
    const saleId = chatSaleId(order);
    if (saleId)
        return { sale_id: saleId };
    // Logged in a WhatsApp chat, or an online shop's order: nothing to look for.
    if (!order || order.external_ref || ![...CHAT_SOURCES, 'whatsapp'].includes((_a = order.source) !== null && _a !== void 0 ? _a : ''))
        return null;
    const digits = (phone !== null && phone !== void 0 ? phone : '').replace(/\D/g, '');
    return digits.length >= 8 ? { chat_phone: digits } : null;
}
const one = (value) => { var _a; return (Array.isArray(value) ? (_a = value[0]) !== null && _a !== void 0 ? _a : null : value !== null && value !== void 0 ? value : null); };
/**
 * Sends each Messenger and Instagram order's tracking number into its chat and marks it sent.
 * Returns the items still to send by WhatsApp: every other order, and any the chat couldn't take.
 */
async function sendTrackingToChats(items) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k;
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
        const phones = new Map(items.map((item) => [item.orderTrackingId, item.phone]));
        const targets = new Map();
        for (const row of (data !== null && data !== void 0 ? data : [])) {
            const target = chatTarget(one(row.orders), phones.get(row.id));
            if (target)
                targets.set(row.id, target);
        }
        if (!targets.size)
            return items;
        const forWhatsApp = [];
        for (const item of items) {
            const target = targets.get(item.orderTrackingId);
            if (!target) {
                forWhatsApp.push(item);
                continue;
            }
            try {
                const { data: sent } = await axios_1.default.post(`${config.baseUrl}/integrations/${config.businessId}/messages`, Object.assign(Object.assign({}, target), { text: trackingChatText(item.tracking, item.courier), update: Object.assign(Object.assign({}, TRACKING_UPDATE), { variables: [item.tracking, (0, courier_links_1.courierName)(item.courier), (0, courier_links_1.trackingUrl)(item.courier, item.tracking)] }), 
                    // One message per parcel, however often the send is retried.
                    idempotency_key: `tracking:${item.orderTrackingId}:${item.tracking}` }), { headers: { 'X-Bridge-Key': config.apiKey }, timeout: 30000 });
                if ((sent === null || sent === void 0 ? void 0 : sent.status) === 'failed')
                    throw new Error('Converra could not deliver the message');
                const { error: saveError } = await supabase_1.supabase
                    .from('order_tracking')
                    .update({
                    message_status: 'sent',
                    last_message_sent_at: new Date().toISOString(),
                    message_id: (_a = sent === null || sent === void 0 ? void 0 : sent.message_id) !== null && _a !== void 0 ? _a : null,
                    message_channel: (_b = sent === null || sent === void 0 ? void 0 : sent.channel) !== null && _b !== void 0 ? _b : null,
                    message_error: null,
                })
                    .eq('id', item.orderTrackingId);
                if (saveError)
                    console.error(`Tracking ${item.tracking} sent to the chat but not marked sent:`, saveError.message);
                console.log(`💬 Tracking ${item.tracking} sent to the customer's ${(_c = sent === null || sent === void 0 ? void 0 : sent.channel) !== null && _c !== void 0 ? _c : 'chat'}`);
            }
            catch (error) {
                const reason = (_g = (_f = (_e = (_d = error === null || error === void 0 ? void 0 : error.response) === null || _d === void 0 ? void 0 : _d.data) === null || _e === void 0 ? void 0 : _e.error) !== null && _f !== void 0 ? _f : error === null || error === void 0 ? void 0 : error.message) !== null && _g !== void 0 ? _g : 'unknown';
                // An order typed on the WhatsApp line is usually just that: no chat has its number.
                if (((_j = (_h = error === null || error === void 0 ? void 0 : error.response) === null || _h === void 0 ? void 0 : _h.data) === null || _j === void 0 ? void 0 : _j.code) !== 'chat_not_found')
                    console.warn(`Tracking ${item.tracking} not sent to the chat (${reason}); sending by WhatsApp`);
                forWhatsApp.push(item);
            }
        }
        return forWhatsApp;
    }
    catch (error) {
        console.error('Could not check which tracking numbers go to a chat; sending all by WhatsApp:', (_k = error === null || error === void 0 ? void 0 : error.message) !== null && _k !== void 0 ? _k : error);
        return items;
    }
}
