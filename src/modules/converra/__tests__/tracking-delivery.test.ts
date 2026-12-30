jest.mock('../../supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('../converra-connection', () => ({ getConverraConfig: jest.fn() }));
jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn() } }));

import axios from 'axios';
import { supabase } from '../../supabase';
import { getConverraConfig } from '../converra-connection';
import { checkTrackingDelivery, markFailedItems, trackingFailure } from '../tracking-delivery';

/** A stand-in table: every filter returns itself, awaiting it gives the next prepared answer. */
function table(answers: unknown[], updates: unknown[]) {
  const query: any = {};
  for (const name of ['select', 'eq', 'not', 'gte', 'in']) query[name] = () => query;
  query.update = (value: unknown) => (updates.push(value), query);
  query.then = (resolve: (value: unknown) => void) => resolve({ data: answers.shift(), error: null });
  return query;
}

describe('trackingFailure', () => {
  it('says what to do when the number has no WhatsApp', () => {
    expect(trackingFailure('whatsapp', 131026, 'Message undeliverable')).toContain('Send the tracking number another way');
    expect(trackingFailure('messenger', 551, 'This person is not available')).toContain('Messenger');
  });
});

describe('markFailedItems', () => {
  it('changes only the queued row of that parcel', () => {
    const items = [{ order_tracking_id: 'a', state: 'queued' }, { order_tracking_id: 'b', state: 'queued' }];
    expect(markFailedItems(items, new Map([['a', 'no']]))).toEqual([{ order_tracking_id: 'a', state: 'failed', reason: 'no' }, items[1]]);
    expect(markFailedItems([{ order_tracking_id: 'a', state: 'failed' }], new Map([['a', 'no']]))).toBeNull();
  });
});

describe('checkTrackingDelivery', () => {
  it('marks a parcel failed when Converra says its message never arrived', async () => {
    (getConverraConfig as jest.Mock).mockResolvedValue({ baseUrl: 'https://c', businessId: 'b', apiKey: 'k' });
    (axios.post as jest.Mock).mockResolvedValue({
      data: { data: [
        { message_id: 'm1', status: 'failed', error_code: 131026, error: 'Message undeliverable' },
        { message_id: 'm2', status: 'delivered', error_code: null, error: null },
      ] },
    });
    const updates: any[] = [];
    const query = table([
      [
        { id: 'a', tracking_number: 'T1', message_id: 'm1', message_channel: 'whatsapp' },
        { id: 'b', tracking_number: 'T2', message_id: 'm2', message_channel: 'messenger' },
      ],
      [{ id: 'a' }],
      [{ id: 'a', message_error: 'why' }],
      [{ id: 'run', items: [{ order_tracking_id: 'a', state: 'queued' }, { order_tracking_id: 'b', state: 'queued' }], summary: {} }],
      null,
    ], updates);
    (supabase.from as jest.Mock).mockReturnValue(query);
    expect(await checkTrackingDelivery()).toBe(1);
    expect(updates[0]).toMatchObject({ message_status: 'failed' });
    expect(updates[1].summary).toEqual({ total: 2, failed: 1, queued: 1 });
  });
});
