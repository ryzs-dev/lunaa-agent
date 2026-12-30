export interface OrderTrackingInput {
  tracking_number: string;
  courier: string;
  status: string;
  message_status: string;
  last_message_sent_at: string | null;
  // Converra's id of the message, to ask later whether it arrived.
  message_id?: string | null;
  message_channel?: string | null;
  // Why it didn't arrive, in words staff can act on.
  message_error?: string | null;
}
