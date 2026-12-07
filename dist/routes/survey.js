"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
// Public self-test at survey.lunaawomencare.com. The page posts here when the
// person presses its WhatsApp button, so their answers are kept even if they
// never send the WhatsApp message. The CRM lists them on its Survey page.
const express_1 = __importDefault(require("express"));
const supabaseNormalized_1 = require("../database/supabaseNormalized");
const phone_1 = require("../modules/shared/phone");
const surveyRouter = express_1.default.Router();
const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const textList = (value, maxItems, maxLength) => Array.isArray(value)
    ? value.map((item) => text(item, maxLength)).filter(Boolean).slice(0, maxItems)
    : [];
// Malaysian numbers typed without the leading 0 (12-345 6789) still match.
function phoneNumberOf(phone) {
    const digits = phone.replace(/\D/g, '');
    if (/^1\d{8,9}$/.test(digits))
        return `60${digits}`;
    return (0, phone_1.normalizePhoneNumber)(phone);
}
surveyRouter.post('/responses', async (req, res) => {
    var _a, _b, _c;
    const body = (_a = req.body) !== null && _a !== void 0 ? _a : {};
    const sessionId = text(body.sessionId, 64);
    const name = text(body.name, 80);
    const phone = text(body.phone, 30);
    const digits = phone.replace(/\D/g, '');
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(sessionId)) {
        return res.status(400).json({ error: 'Invalid session' });
    }
    if (!name)
        return res.status(400).json({ error: 'Name is required' });
    if (digits.length < 9 || digits.length > 13) {
        return res.status(400).json({ error: 'Invalid phone number' });
    }
    const answers = (Array.isArray(body.answers) ? body.answers : []).slice(0, 20).map((item) => ({
        q: text(item === null || item === void 0 ? void 0 : item.q, 200),
        a: textList(item === null || item === void 0 ? void 0 : item.a, 10, 200),
    }));
    const source = {};
    if (body.source && typeof body.source === 'object') {
        for (const [key, value] of Object.entries(body.source).slice(0, 12)) {
            const k = text(key, 40);
            const v = text(value, 300);
            if (k && v)
                source[k] = v;
        }
    }
    const phoneNumber = phoneNumberOf(phone);
    let customerId = null;
    if (phoneNumber) {
        const { data: customer } = await supabaseNormalized_1.supabase
            .from('customers')
            .select('id')
            .eq('phone_number', phoneNumber)
            .maybeSingle();
        customerId = (_b = customer === null || customer === void 0 ? void 0 : customer.id) !== null && _b !== void 0 ? _b : null;
    }
    const row = {
        survey: text(body.survey, 40) || 'leucorrhea',
        name,
        phone,
        phone_number: phoneNumber,
        customer_id: customerId,
        result_type: text(body.resultType, 60) || null,
        level: text(body.level, 20) || null,
        recommended: textList(body.recommended, 6, 80),
        answers,
        source,
    };
    try {
        const { data: existing, error: findError } = await supabaseNormalized_1.supabase
            .from('survey_responses')
            .select('id, pressed_count')
            .eq('session_id', sessionId)
            .maybeSingle();
        if (findError)
            throw findError;
        if (existing) {
            const { error } = await supabaseNormalized_1.supabase
                .from('survey_responses')
                .update(Object.assign(Object.assign({}, row), { pressed_count: ((_c = existing.pressed_count) !== null && _c !== void 0 ? _c : 1) + 1, updated_at: new Date().toISOString() }))
                .eq('id', existing.id);
            if (error)
                throw error;
            return res.status(200).json({ ok: true, id: existing.id });
        }
        const { data, error } = await supabaseNormalized_1.supabase
            .from('survey_responses')
            .insert(Object.assign(Object.assign({}, row), { session_id: sessionId }))
            .select('id')
            .single();
        if (error)
            throw error;
        res.status(201).json({ ok: true, id: data.id });
    }
    catch (error) {
        console.error('Error saving survey response:', error);
        res.status(500).json({ error: 'Could not save' });
    }
});
// CRM list, newest first.
surveyRouter.get('/responses', async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const search = text(req.query.search, 60);
    try {
        let query = supabaseNormalized_1.supabase
            .from('survey_responses')
            .select('id, survey, name, phone, phone_number, result_type, level, recommended, answers, source, pressed_count, created_at, updated_at, customer:customers(id, name, total_purchase_count, total_amount_spent, last_order_date)', { count: 'exact' })
            .order('created_at', { ascending: false })
            .range(offset, offset + limit - 1);
        if (search) {
            const digits = search.replace(/\D/g, '');
            const safe = search.replace(/[,()%*]/g, ' ').trim();
            const parts = [`name.ilike.*${safe}*`];
            if (digits.length >= 3)
                parts.push(`phone_number.like.*${digits}*`);
            query = query.or(parts.join(','));
        }
        const { data, error, count } = await query;
        if (error)
            throw error;
        res.status(200).json({ data: data !== null && data !== void 0 ? data : [], total: count !== null && count !== void 0 ? count : 0 });
    }
    catch (error) {
        console.error('Error listing survey responses:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});
exports.default = surveyRouter;
