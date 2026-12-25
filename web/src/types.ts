/** What the server sends. The Python side is app/server/console_data.py. */
export interface Message { id: string; author: 'customer' | 'agent' | 'human'; by_name: string; text: string; at: string }
export interface Event { type: string; detail: string; at: string; by_name: string }
export interface Note { id: string; by_name: string; text: string; at: string }
export interface Address { line1: string; landmark: string; city: string; pincode: string }

export interface Detail {
  id: string; awb: string; ndr_id: string; brand: string; status: string; language: string; created_at: string;
  handled_by: 'agent' | 'human'; needs_human: string | null; escalated: string | null; opted_out: boolean;
  outcome: 'reattempt' | 'rto' | 'opted_out' | null; booked: { date: string; slot: string } | null;
  customer: { name: string; phone: string }; address: Address; address_changed: boolean;
  items: { sku: string; name: string; qty: number }[]; amount: number; prepaid: boolean; ai_cost_inr: number;
  reason: string; remark: string; attempted_at: string; attempt_no: number;
  messages: Message[]; timeline: Event[]; notes: Note[]; ready_replies: string[];
}

export interface Row {
  id: string; awb: string; brand: string; reason: string; city: string; name: string; language: string; status: string;
  needs_human: string | null; last_text: string | null; last_by: string; last_at: string;
}
export interface List { rows: Row[]; total: number; page_size: number; brands: string[]; counts: Record<string, number> }

export interface Waiting { id: string; awb: string; name: string; reason: string; since: string }
export interface Alerts { person: string; guest: boolean; urgent: number; queue: number; waiting: Waiting[]; rows: { id: string; awb: string; name: string; reason: string; last_at: string }[] }

/** Sends a change to the server. Returns the problem as text, or an empty string when it worked. */
export type Act = (action: string, body?: object) => Promise<string>;
