export type ReasonCode =
  | 'CUSTOMER_NOT_REACHABLE' | 'ADDRESS_ISSUE' | 'FUTURE_DELIVERY_REQUESTED'
  | 'CUSTOMER_REFUSED' | 'COD_NOT_READY';
export type Slot = 'morning' | 'afternoon' | 'evening';

export interface Address { line1: string; landmark?: string; city: string; pincode: string }

export interface NdrEvent {
  ndr_id: string; awb: string; brand: string; reason_code: ReasonCode;
  courier_remark: string; attempt_no: number; attempted_at: string;
  payment_mode: string; cod_amount: number;
  customer: { name: string; phone: string; preferred_language: string | null };
  address: Address;
  items: { sku: string; name: string; qty: number }[];
  status?: 'open' | 'closed';
}

export interface NdrPage { data: NdrEvent[]; page: number; per_page: number; total: number; next_page: number | null }

export interface ShipmentState {
  awb: string; status: string; payment_mode: string; address: Address;
  next_attempt: { date: string; slot: Slot } | null;
  opted_out: boolean; payment_link?: string | null;
}
export interface Shipment extends ShipmentState {
  brand: string; cod_amount: number;
  timeline: { at: string; event: string; detail: string }[];
}
export interface Pincode { pincode: string; valid: boolean; serviceable: boolean }

/** Every change we can make to a shipment. */
export type WriteCommand =
  | { action: 'reattempt'; payload: { date: string; slot: Slot; note?: string } }
  | { action: 'address'; payload: { line1: string; landmark: string; city: string; pincode: string } }
  | { action: 'payment-mode'; payload: { mode: 'prepaid' } }
  | { action: 'rto'; payload: { reason: string } }
  | { action: 'opt-out'; payload: Record<string, never> };
