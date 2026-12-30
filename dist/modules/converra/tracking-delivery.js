"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.trackingFailure = trackingFailure;
exports.markFailedItems = markFailedItems;
exports.checkTrackingDelivery = checkTrackingDelivery;
exports.startTrackingDeliveryCheck = startTrackingDeliveryCheck;
/**
 * "Sent" only means Meta took the message. A few seconds later WhatsApp or Messenger can still say
 * it couldn't be delivered, so every tracking message is checked with Converra afterwards and the
 * order shows "failed" with the reason when it never reached the customer.
 */
const axios_1 = __importDefault(require("axios"));
const supabase_1 = require("../supabase");
const converra_connection_1 = require("./converra-connection");
const CHECK_EVERY_MS = 2 * 60 * 1000;
// A phone that is switched off can take a day or two before Meta gives up.
const CHECK_FOR_DAYS = 3;
const BATCH = 100;
const NO_WHATSAPP = 131026;
const APP = { messenger: 'Messenger', instagram: 'Instagram', whatsapp: 'WhatsApp' };
/** Why a tracking message didn't arrive, in words staff can act on. */
function trackingFailure(channel, code, error) {
    var _a;
    const app = (_a = APP[channel !== null && channel !== void 0 ? channel : 'whatsapp']) !== null && _a !== void 0 ? _a : 'WhatsApp';
    if (Number(code) === NO_WHATSAPP) {
        return "WhatsApp couldn't deliver to this phone number. Send the tracking number another way.";
    }
    const reason = typeof error === 'string' ? error.trim() : '';
    return `${app} couldn't deliver it${reason ? `: ${reason}` : ''}. Send the tracking number another way.`;
}
/** An Autopilot run's rows whose message failed turn from queued to failed; null when none did. */
function markFailedItems(items, failures) {
    let changed = false;
    const next = items.map((item) => {
        var _a;
        const reason = failures.get((_a = item.order_tracking_id) !== null && _a !== void 0 ? _a : '');
        if (reason === undefined || item.state !== 'queued')
            return item;
        changed = true;
        return Object.assign(Object.assign({}, item), { state: 'failed', reason });
    });
    return changed ? next : null;
}
async function noteInRunLog(since) {
    var _a, _b;
    const { data: rows, error } = await supabase_1.supabase
        .from('order_tracking')
        .select('id, message_error')
        .eq('message_status', 'failed')
        .not('message_error', 'is', null)
        .gte('created_at', since);
    if (error)
        throw error;
    if (!(rows === null || rows === void 0 ? void 0 : rows.length))
        return;
    const failures = new Map(rows.map((row) => [row.id, row.message_error]));
    const { data: runs, error: runsError } = await supabase_1.supabase
        .from('autopilot_runs')
        .select('id, items, summary')
        .eq('step', 'tracking')
        .eq('status', 'completed')
        .gte('created_at', since);
    if (runsError)
        throw runsError;
    for (const run of runs !== null && runs !== void 0 ? runs : []) {
        const items = markFailedItems(((_a = run.items) !== null && _a !== void 0 ? _a : []), failures);
        if (!items)
            continue;
        const summary = { total: items.length };
        for (const item of items)
            if (item.state)
                summary[item.state] = ((_b = summary[item.state]) !== null && _b !== void 0 ? _b : 0) + 1;
        const { error: saveError } = await supabase_1.supabase.from('autopilot_runs').update({ items, summary }).eq('id', run.id);
        if (saveError)
            throw saveError;
    }
}
async function checkTrackingDelivery() {
    var _a;
    const config = await (0, converra_connection_1.getConverraConfig)();
    if (!config)
        return 0;
    const since = new Date(Date.now() - CHECK_FOR_DAYS * 24 * 3600 * 1000).toISOString();
    const { data, error } = await supabase_1.supabase
        .from('order_tracking')
        .select('id, tracking_number, message_id, message_channel')
        .eq('message_status', 'sent')
        .not('message_id', 'is', null)
        .gte('last_message_sent_at', since);
    if (error)
        throw error;
    const rows = data !== null && data !== void 0 ? data : [];
    let failed = 0;
    for (let i = 0; i < rows.length; i += BATCH) {
        const batch = rows.slice(i, i + BATCH);
        const { data: answer } = await axios_1.default.post(`${config.baseUrl}/integrations/${config.businessId}/messages/status`, { message_ids: batch.map((row) => row.message_id) }, { headers: { 'X-Bridge-Key': config.apiKey }, timeout: 30000 });
        const byId = new Map(((_a = answer === null || answer === void 0 ? void 0 : answer.data) !== null && _a !== void 0 ? _a : []).map((status) => [status.message_id, status]));
        for (const row of batch) {
            const status = byId.get(row.message_id);
            if ((status === null || status === void 0 ? void 0 : status.status) !== 'failed')
                continue;
            const reason = trackingFailure(row.message_channel, status.error_code, status.error);
            const { data: saved, error: saveError } = await supabase_1.supabase
                .from('order_tracking')
                .update({ message_status: 'failed', message_error: reason })
                .eq('id', row.id)
                // Staff may have sent it again in the meantime.
                .eq('message_status', 'sent')
                .select('id');
            if (saveError)
                throw saveError;
            if (!(saved === null || saved === void 0 ? void 0 : saved.length))
                continue;
            failed += 1;
            console.warn(`Tracking ${row.tracking_number} did not reach the customer: ${reason}`);
        }
    }
    await noteInRunLog(since);
    return failed;
}
let checking = false;
function startTrackingDeliveryCheck() {
    setInterval(async () => {
        var _a, _b, _c, _d;
        if (checking)
            return;
        checking = true;
        try {
            await checkTrackingDelivery();
        }
        catch (error) {
            console.error('Could not check whether tracking messages arrived:', (_d = (_c = (_b = (_a = error === null || error === void 0 ? void 0 : error.response) === null || _a === void 0 ? void 0 : _a.data) === null || _b === void 0 ? void 0 : _b.error) !== null && _c !== void 0 ? _c : error === null || error === void 0 ? void 0 : error.message) !== null && _d !== void 0 ? _d : error);
        }
        finally {
            checking = false;
        }
    }, CHECK_EVERY_MS);
}
