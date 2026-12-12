-- The contact panel looks up a contact's appointments and payments by the hidden `contact_id` in the row data.
-- Without an index that scans the whole table for every conversation opened.
CREATE INDEX IF NOT EXISTS idx_custom_records_contact
  ON public.custom_records (table_id, (data->>'contact_id'))
  WHERE data ? 'contact_id';
