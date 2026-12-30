jest.mock('../../supabase', () => ({ supabase: {} }));
jest.mock('../converra-connection', () => ({ getConverraConfig: jest.fn() }));

import { chatSaleId, chatTarget, trackingChatText } from '../tracking-to-chat';
import { courierName, trackingUrl } from '../../order_tracking/courier-links';

describe('chatSaleId', () => {
  it('reads the sale of a Messenger or Instagram order logged in Converra', () => {
    expect(chatSaleId({ source: 'messenger', external_ref: 'converra:ff0e7988-9e12-4ac9-9ab3-21ba6760189e' })).toBe(
      'ff0e7988-9e12-4ac9-9ab3-21ba6760189e'
    );
    expect(chatSaleId({ source: 'instagram', external_ref: 'converra:abc' })).toBe('abc');
  });

  it('leaves WhatsApp, marketplace and order-line orders to the WhatsApp message', () => {
    expect(chatSaleId({ source: 'whatsapp', external_ref: 'converra:abc' })).toBeNull();
    expect(chatSaleId({ source: 'shopee', external_ref: 'converra:abc' })).toBeNull();
    expect(chatSaleId({ source: 'messenger', external_ref: null })).toBeNull();
    expect(chatSaleId({ source: 'messenger', external_ref: 'converra:' })).toBeNull();
    expect(chatSaleId(null)).toBeNull();
  });
});

describe('chatTarget', () => {
  const phone = '+60 14-234 5678';
  it('uses the sale when there is one', () => {
    expect(chatTarget({ source: 'messenger', external_ref: 'converra:abc' }, phone)).toEqual({ sale_id: 'abc' });
  });
  it('looks for the chat by phone when staff typed the order on the WhatsApp line', () => {
    expect(chatTarget({ source: 'whatsapp', external_ref: null }, phone)).toEqual({ chat_phone: '60142345678' });
  });
  it('keeps WhatsApp-chat, shop and website orders on WhatsApp', () => {
    expect(chatTarget({ source: 'whatsapp', external_ref: 'converra:abc' }, phone)).toBeNull();
    expect(chatTarget({ source: 'website', external_ref: null }, phone)).toBeNull();
    expect(chatTarget({ source: 'shopee', external_ref: null }, phone)).toBeNull();
    expect(chatTarget({ source: 'whatsapp', external_ref: null }, '')).toBeNull();
    expect(chatTarget(null, phone)).toBeNull();
  });
});

describe('trackingChatText', () => {
  it('carries the tracking number, the courier name and its tracking page', () => {
    const text = trackingChatText('SPXMY0123456789', 'spx');
    expect(text).toContain('单号：SPXMY0123456789');
    expect(text).toContain('邮寄公司： Shopee Express');
    expect(text).toContain('https://spx.com.my/track?SPXMY0123456789');
    // The WhatsApp template's "this number can't take replies" lines don't belong in a chat.
    expect(text).not.toContain('无法接收回复');
  });
});

describe('courier links', () => {
  it('knows couriers by code, alias and spelling', () => {
    expect(courierName('J&T Express')).toBe('J&T Express');
    expect(courierName('spxpromo')).toBe('Shopee Express');
    expect(trackingUrl('pos laju', 'EN123')).toBe('https://tracking.pos.com.my/tracking/EN123');
    expect(trackingUrl('kex', 'abx99')).toBe('https://abxexpress.com.my/tracking');
  });

  it('searches for a courier it has no page for', () => {
    expect(courierName('lineclear')).toBe('Line Clear Express');
    expect(trackingUrl('lineclear', 'LC1')).toContain('google.com/search?q=lineclear%20LC1%20tracking');
  });
});
