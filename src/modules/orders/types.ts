import { UUID } from 'crypto';
import { Brand } from './brands';
import { OrderChannel } from './channels';

export interface OrderInput {
  created_at?: string | number | Date;
  address_id?: UUID;
  customer_id: UUID;
  order_date: Date;
  order_number?: string;
  status?: 'unpaid' | 'paid' | 'refunded';
  currency?: string;
  total_amount: number;
  payment_method?: string;
  order_items: OrderItemsInput[];
  remark?: string;
  shipment_description?: string;
  is_distributor?: boolean;
  // Sold through an influencer's group buy: counted apart from chat sales in the reports.
  is_group_buy?: boolean;
  // Whose sale it is; the database default is Lunaa.
  brand?: Brand;
  created_by_phone?: string;
  // Where it was sold; the database default is WhatsApp.
  source?: OrderChannel;
  // The Page or number it came in on (Converra's channel id).
  source_page?: string;
}

export type OrderType = 'all' | 'customer' | 'distributor';

export interface OrderItemsInput {
  product_id: UUID;
  quantity: number;
}

export interface UpdateLineItemsInput {
  line_items: {
    product_id: UUID;
    quantity: number;
  }[];
  total_amount: number;
  shipment_description?: string;
}

export interface GetAllOrdersOptions {
  limit?: number;
  offset?: number; // 0-based
  search?: string;
  status?: string;
  sortBy?: string;
  tracking?: string;
  sortOrder?: 'asc' | 'desc';
  dateFrom?: Date;
  dateTo?: Date;
  location?: string;
  source?: string;
  brand?: Brand;
  orderType?: OrderType;
}
