-- Sync from Meta used to import a WhatsApp template once per connection, so a business account with two connections
-- on the same WABA ended up with two rows for one Meta template. Keep the newest row of each and delete the extra
-- local copies. Only local rows go: nothing is deleted on Meta, and a row without a Meta id (never submitted) is never
-- touched. Nothing references message_templates by id (broadcasts keep the template name), so this is safe to run
-- while the previous code is still serving.
DELETE FROM message_templates t
USING (
  SELECT id,
         row_number() OVER (
           PARTITION BY account_id, name, language, meta_template_id
           ORDER BY updated_at DESC NULLS LAST, id
         ) AS keep_rank
  FROM message_templates
  WHERE meta_template_id IS NOT NULL
) d
WHERE t.id = d.id
  AND d.keep_rank > 1;
