// Public self-test at survey.lunaawomencare.com. The page posts here when the
// person presses its WhatsApp button, so their answers are kept even if they
// never send the WhatsApp message. The CRM lists them on its Survey page.
import express from 'express';
import { supabase } from '../database/supabaseNormalized';
import { normalizePhoneNumber } from '../modules/shared/phone';

const surveyRouter = express.Router();

const text = (value: unknown, max: number) =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

const textList = (value: unknown, maxItems: number, maxLength: number) =>
  Array.isArray(value)
    ? value.map((item) => text(item, maxLength)).filter(Boolean).slice(0, maxItems)
    : [];

// Malaysian numbers typed without the leading 0 (12-345 6789) still match.
function phoneNumberOf(phone: string) {
  const digits = phone.replace(/\D/g, '');
  if (/^1\d{8,9}$/.test(digits)) return `60${digits}`;
  return normalizePhoneNumber(phone);
}

surveyRouter.post('/responses', async (req, res) => {
  const body = req.body ?? {};
  const sessionId = text(body.sessionId, 64);
  const name = text(body.name, 80);
  const phone = text(body.phone, 30);
  const digits = phone.replace(/\D/g, '');

  if (!/^[A-Za-z0-9_-]{8,64}$/.test(sessionId)) {
    return res.status(400).json({ error: 'Invalid session' });
  }
  if (!name) return res.status(400).json({ error: 'Name is required' });
  if (digits.length < 9 || digits.length > 13) {
    return res.status(400).json({ error: 'Invalid phone number' });
  }

  const answers = (Array.isArray(body.answers) ? body.answers : []).slice(0, 20).map((item: any) => ({
    q: text(item?.q, 200),
    a: textList(item?.a, 10, 200),
  }));
  const source: Record<string, string> = {};
  if (body.source && typeof body.source === 'object') {
    for (const [key, value] of Object.entries(body.source).slice(0, 12)) {
      const k = text(key, 40);
      const v = text(value, 300);
      if (k && v) source[k] = v;
    }
  }

  const phoneNumber = phoneNumberOf(phone);
  let customerId: string | null = null;
  if (phoneNumber) {
    const { data: customer } = await supabase
      .from('customers')
      .select('id')
      .eq('phone_number', phoneNumber)
      .maybeSingle();
    customerId = customer?.id ?? null;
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
    const { data: existing, error: findError } = await supabase
      .from('survey_responses')
      .select('id, pressed_count')
      .eq('session_id', sessionId)
      .maybeSingle();
    if (findError) throw findError;

    if (existing) {
      const { error } = await supabase
        .from('survey_responses')
        .update({ ...row, pressed_count: (existing.pressed_count ?? 1) + 1, updated_at: new Date().toISOString() })
        .eq('id', existing.id);
      if (error) throw error;
      return res.status(200).json({ ok: true, id: existing.id });
    }

    const { data, error } = await supabase
      .from('survey_responses')
      .insert({ ...row, session_id: sessionId })
      .select('id')
      .single();
    if (error) throw error;
    res.status(201).json({ ok: true, id: data.id });
  } catch (error) {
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
    let query = supabase
      .from('survey_responses')
      .select(
        'id, survey, name, phone, phone_number, result_type, level, recommended, answers, source, pressed_count, created_at, updated_at, customer:customers(id, name, total_purchase_count, total_amount_spent, last_order_date)',
        { count: 'exact' }
      )
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (search) {
      const digits = search.replace(/\D/g, '');
      const safe = search.replace(/[,()%*]/g, ' ').trim();
      const parts = [`name.ilike.*${safe}*`];
      if (digits.length >= 3) parts.push(`phone_number.like.*${digits}*`);
      query = query.or(parts.join(','));
    }

    const { data, error, count } = await query;
    if (error) throw error;
    res.status(200).json({ data: data ?? [], total: count ?? 0 });
  } catch (error) {
    console.error('Error listing survey responses:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default surveyRouter;
