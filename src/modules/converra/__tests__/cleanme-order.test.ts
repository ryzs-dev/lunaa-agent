const createOrder = jest.fn(async (input: unknown) => ({ id: 'o1', order_number: 'ORD-1', input }));
const writeSheet = jest.fn(async () => ({ success: true }));
const products = [{ id: 'p-b', code: 'b', name: 'Blossom' }];

jest.mock('../../queue', () => ({ __esModule: true, default: {} }));
jest.mock('../../supabase', () => {
  const chain = (data: unknown): any =>
    new Proxy(() => undefined, {
      get: (_t, key) => (key === 'then' ? (done: any) => Promise.resolve({ data, error: null }).then(done) : () => chain(data)),
    });
  return { supabase: { from: (table: string) => chain(table === 'products' ? products : []) } };
});
jest.mock('../../customer/service', () => ({
  __esModule: true,
  default: class { createCustomer = async () => ({ id: 'c1', name: 'Ah Hua', phone_number: '60123456789' }); },
}));
jest.mock('../../address/service', () => ({ __esModule: true, default: class { createAddress = async () => ({ id: 'a1' }); } }));
jest.mock('../../orders/service', () => ({
  __esModule: true,
  default: class {
    findSimilarOrder = async () => null;
    createOrder = (input: unknown) => createOrder(input);
  },
}));
jest.mock('../../google/service', () => ({ GoogleSheetService: class { createOrder = writeSheet; } }));
jest.mock('../../orders/database', () => ({ shipmentDescriptionFor: () => '1b' }));

import { itemsAsText, orderFromConverra } from '../converra-order-intake';
import { brandOfPage, pageName, readPageId } from '../../orders/brands';

const CLEANME = 'a9e36715-e1fc-487f-bb29-3edddfa25a92';
const LUNAA = 'eb26430e-a06f-4e3b-9532-f5e40e0298bb';
const sale = (page: unknown, items: unknown) => ({
  page, items, channel: 'messenger', name: 'Ah Hua', phone: '60123456789', address: '1 Jalan Satu, 52000 Kuala Lumpur',
  amount: '380.00', payment: 'paid', sale_id: 's1',
});

beforeEach(() => { createOrder.mockClear(); writeSheet.mockClear(); });

it('keeps a sale from the CleanMe Page as a CleanMe order, items as staff typed them, off the sheet', async () => {
  const result = await orderFromConverra(sale(CLEANME, [{ name: '3送1', quantity: 1 }]));
  expect(result.status).toBe(200);
  expect(createOrder.mock.calls[0][0]).toMatchObject({
    source_page: CLEANME, brand: 'cleanme', is_distributor: false, shipment_description: '3送1', order_items: [], total_amount: 380, external_ref: 'converra:s1',
  });
  expect(writeSheet).not.toHaveBeenCalled();
});

it('leaves a Lunaa sale as it was', async () => {
  const result = await orderFromConverra(sale(LUNAA, [{ name: 'b', quantity: 1 }]));
  expect(result.status).toBe(200);
  expect(createOrder.mock.calls[0][0]).not.toHaveProperty('brand');
  expect(createOrder.mock.calls[0][0]).toMatchObject({ source_page: LUNAA, order_items: [{ product_id: 'p-b', quantity: 1 }] });
  expect(writeSheet).toHaveBeenCalledTimes(1);
});

it('still refuses a Lunaa sale whose items are not products', async () => {
  expect((await orderFromConverra(sale(LUNAA, [{ name: '3送1', quantity: 1 }]))).status).toBe(422);
  expect((await orderFromConverra(sale(undefined, [{ name: '3送1', quantity: 1 }]))).status).toBe(422);
});

it('reads an unknown or missing Page as Lunaa', () => {
  for (const page of [undefined, '', '{{integration_id}}', LUNAA]) expect(brandOfPage(page)).toBe('lunaa');
  expect(brandOfPage(CLEANME)).toBe('cleanme');
  expect(pageName(CLEANME)).toBe('CleanMe排油王');
  expect(readPageId('{{integration_id}}')).toBeNull();
});

it('writes quantities above one', () => {
  expect(itemsAsText([{ name: 'box', quantity: 4 }, { name: 'sachet', quantity: 1 }])).toBe('4 x box, sachet');
});
