import { UUID } from 'crypto';
import { supabase } from '../supabase';
import { customerSearchOrFilter } from '../shared/customer-search';
import { CustomerInput } from './types';

export type CustomerRange = {
  minSpent?: number;
  maxSpent?: number;
  minOrders?: number;
  maxOrders?: number;
};

class CustomerDatabase {
  async getAllCustomers({
    limit,
    offset,
    search,
    sortBy,
    sortOrder,
    filterDate,
    repeatCustomer,
    countryFilter,
    range,
  }: {
    limit: number;
    offset: number;
    search?: string;
    sortBy: string;
    sortOrder: 'asc' | 'desc';
    filterDate?: Date;
    repeatCustomer?: 'returning' | 'new';
    countryFilter?: string;
    range?: CustomerRange;
  }) {
    let query = supabase
      .from('customers')
      .select('*', { count: 'exact' })
      .order(sortBy, { ascending: sortOrder === 'asc', nullsFirst: false })
      .order('id')
      .range(offset, offset + limit - 1);

    if (repeatCustomer) {
      query = query.eq('repeat_customer', repeatCustomer);
    }

    if (search) {
      const filter = customerSearchOrFilter(search);
      if (filter) query = query.or(filter);
    }

    if (filterDate) {
      query = query.gte('last_order_date', filterDate.toISOString());
    }

    if (countryFilter) query = query.or(countryFilter);

    // Spent and order-count groups, [min, max).
    if (range?.minSpent != null) query = query.gte('total_amount_spent', range.minSpent);
    if (range?.maxSpent != null) query = query.lt('total_amount_spent', range.maxSpent);
    if (range?.minOrders != null) query = query.gte('total_purchase_count', range.minOrders);
    if (range?.maxOrders != null) query = query.lt('total_purchase_count', range.maxOrders);

    const { data: customers, error, count } = await query;
    if (error) throw error;
    return { customers: await this.withCleanMeOrders(customers ?? []), count };
  }

  // How many CleanMe orders each customer has: they are in none of the customer's Lunaa totals.
  private async withCleanMeOrders<T extends { id: string }>(customers: T[]) {
    if (!customers.length) return customers;
    const { data, error } = await supabase
      .from('orders')
      .select('customer_id')
      .eq('brand', 'cleanme')
      .is('deleted_at', null)
      .in('customer_id', customers.map((customer) => customer.id));
    if (error) throw error;
    const counts = new Map<string, number>();
    for (const order of data ?? []) counts.set(order.customer_id, (counts.get(order.customer_id) ?? 0) + 1);
    return customers.map((customer) => ({ ...customer, cleanme_orders: counts.get(customer.id) ?? 0 }));
  }

  async getCustomerSummary() {
    const countWhere = async (repeatCustomer?: 'returning' | 'new') => {
      let query = supabase
        .from('customers')
        .select('*', { count: 'exact', head: true });
      if (repeatCustomer) query = query.eq('repeat_customer', repeatCustomer);
      const { count, error } = await query;
      if (error) throw error;
      return count ?? 0;
    };

    const [total, returning, newCustomers] = await Promise.all([
      countWhere(),
      countWhere('returning'),
      countWhere('new'),
    ]);

    return { total, returning, new: newCustomers };
  }

  async getCustomerByPhoneNumber(phoneNumber: string) {
    const { data: customer, error } = await supabase
      .from('customers')
      .select('*')
      .eq('phone_number', phoneNumber)
      .maybeSingle();
    if (error) throw error;
    return customer;
  }

  async getCustomerById(id: string) {
    const { data, error } = await supabase
      .from('customers')
      .select(
        `
      *,
      orders:orders(
        id,
        status,
        order_number,
        order_date,
        total_amount,
        created_at,
        deleted_at,
        shipment_description,
        brand,
        order_items(quantity),
        order_tracking(status, tracking_number, courier)
      ),
      addresses(
        id,
        full_address,
        postcode,
        city,
        state,
        country,
        created_at
      )
    `
      )
      .eq('id', id)
      .order('order_date', { referencedTable: 'orders', ascending: false })
      .order('created_at', { referencedTable: 'addresses', ascending: false })
      .single();

    if (error) throw error;

    return data;
  }

  async upsertCustomer(customer: CustomerInput) {
    const { data: upsertedCustomer, error } = await supabase
      .from('customers')
      .upsert(customer, { onConflict: 'phone_number' })
      .select('*')
      .single();
    if (error) throw error;
    return upsertedCustomer;
  }

  async deleteCustomer(id: UUID) {
    const { error } = await supabase.from('customers').delete().eq('id', id);
    if (error) throw error;
    return true;
  }

  async updateCustomer(id: UUID, updates: Partial<CustomerInput>) {
    const { data: updatedCustomer, error } = await supabase
      .from('customers')
      .update(updates)
      .eq('id', id)
      .select('*')
      .single();
    if (error) throw error;
    return updatedCustomer;
  }

  async getAllCustomerIds({
    search,
    filterDate,
    countryFilter,
  }: {
    search?: string;
    filterDate?: Date;
    countryFilter?: string;
  }) {
    let query = supabase
      .from('customers')
      .select('id', { count: 'exact' })
      .limit(10000); // explicitly override the default 1000 cap

    if (search) {
      const filter = customerSearchOrFilter(search);
      if (filter) query = query.or(filter);
    }

    if (filterDate) {
      query = query.gte('created_at', filterDate.toISOString());
    }

    if (countryFilter) query = query.or(countryFilter);

    const { data, error } = await query;
    if (error) throw error;
    return data.map((r) => r.id) as string[];
  }

  //   async getAllCustomerIds({
  //   search,
  //   filterDate,
  // }: {
  //   search?: string;
  //   filterDate?: Date;
  // }) {
  //   const PAGE_SIZE = 1000;
  //   let allIds: string[] = [];
  //   let offset = 0;

  //   while (true) {
  //     let query = supabase
  //       .from('customers')
  //       .select('id')
  //       .range(offset, offset + PAGE_SIZE - 1);

  //     if (search) {
  //       query = query.or(`name.ilike.%${search}%,phone_number.ilike.%${search}%`);
  //     }

  //     if (filterDate) {
  //       query = query.gte('last_order_date', filterDate.toISOString());
  //     }

  //     const { data, error } = await query;
  //     if (error) throw error;
  //     if (!data || data.length === 0) break;

  //     allIds = allIds.concat(data.map((r) => r.id));

  //     if (data.length < PAGE_SIZE) break; // last page
  //     offset += PAGE_SIZE;
  //   }

  //   return allIds;
  // }
}

export default CustomerDatabase;
