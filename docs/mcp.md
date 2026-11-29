# MCP server

wacrm ships a [Model Context Protocol](https://modelcontextprotocol.io)
server so you can drive your CRM from AI assistants — Claude Desktop,
Claude Code, Cursor, and any other MCP client — in natural language:

> "How many conversations are still open today?"
> "Show the last five messages with +1 415 555 0123."
> "Send the `order_update` template to that contact."

> **Hosted server (recommended):** OgaDesk also serves MCP directly at
> `https://<your-domain>/api/mcp` with the same API key, so nothing needs to be
> installed. Setup snippets for Claude Code, Claude Desktop, Cursor and
> single-link apps are in the API reference under **Connect with MCP** (`/docs`)
> and in **Settings → API & MCP**. The local `wacrm-mcp` package described
> below is the older, self-hosted option.

It lives in [`mcp-server/`](../mcp-server) and is published to npm as
[`wacrm-mcp`](https://www.npmjs.com/package/wacrm-mcp). Under the hood
it's a thin wrapper over the [public API](./public-api.md), so every
request is authenticated and scoped by your instance exactly like any
other API call.

## Quick start

1. Create an API key in the dashboard: **Settings → API keys**. Grant
   only the scopes your assistant needs (a read-only assistant only
   needs the `*:read` scopes).
2. Add the server to your MCP client config:

   ```jsonc
   {
     "mcpServers": {
       "wacrm": {
         "command": "npx",
         "args": ["-y", "wacrm-mcp"],
         "env": {
           "WACRM_BASE_URL": "https://crm.example.com",
           "WACRM_API_KEY": "wacrm_live_xxxxxxxxxxxxxxxxxxxxxxxx"
         }
       }
     }
   }
   ```

That's **read-only** — the safe default. To let the assistant change
data or send messages, add `"WACRM_ENABLE_WRITES": "true"` (and
`"WACRM_ENABLE_BROADCASTS": "true"` for mass sends) to `env`.

## What it exposes

- **Reads (always on):** `whoami`, contacts (list/get), conversations
  (list/get), messages (list), broadcast status.
- **Writes (opt-in):** send a message, create/update a contact.
- **Broadcasts (opt-in):** launch a template broadcast — requires an
  explicit `confirm` and is marked destructive.

## Safety

Because sending WhatsApp messages is a real side effect, the server is
**read-only until you opt in**, layered on top of the API key's own
scopes. Give an assistant a read-only key and read-only config and it
physically cannot send anything. See the
[server README](../mcp-server/README.md) for the full tool list and
safety model.


## Live-chat FAQ

With the `forms:manage` scope, `set_widget_faqs` replaces the FAQ list on a live-chat widget's Help tab (max 30 items, optional categories) without touching its other settings. See [Forms](forms.md#live-chat-widget-conversations-and-faq).

## Custom fields, tables and segments

With the `fields`, `tables` and `segments` scopes (included in the
"Campaign builder" and "Full access" presets) Claude can design the data
model of a custom app and target contacts with it:

- `get_custom_data_reference`: field types, value formats and the filter operators per type. Claude reads this first.
- `list_custom_fields`, `create_custom_field`, `update_custom_field`, `delete_custom_field`
- `list_tables`, `get_table`, `create_table`, `update_table`, `delete_table`
- `list_table_rows`, `create_table_row`, `update_table_row`, `delete_table_row`
- `list_segments`, `get_segment`, `list_segment_contacts`, `create_segment`, `update_segment`, `delete_segment`
- `filter_contacts` (needs `contacts:read`): ad hoc filter, or `count_only` for just the number
- `create_contact` / `update_contact` take `custom_fields`; `send_broadcast` takes `segment_id` or `filter`

Deleting a field, table, row or segment needs `confirm: true`.

## Plan and limits

Every key gets these (no scope needed):

- `get_plan`: the plan, each limit with `used` / `limit` and `near_limit` / `at_limit`, the features included,
  what a lower plan archived (`archived_by_plan`), and `upgrade_url`.
- `list_plans`: prices, trial days, limits and features; with `limit_key` (and `used`) or `feature` it returns
  `recommended_plan_id`, the cheapest plan above the current one that fits.

When a call fails with `plan_limit`, Claude tells the user which limit was hit and gives them `upgrade_url`.
Plans are only changed by a person in Settings > Billing.

## AI agents

With `ai:read` (Read only preset and up) and `ai:write` (Campaign builder and up):

- `list_ai_agent_templates`, `list_ai_agents`, `get_ai_agent`, `create_ai_agent`, `update_ai_agent`, `delete_ai_agent`
- `list_knowledge_sources`, `create_knowledge_source` (text, Q&A, web page, website), `sync_knowledge_source`,
  `delete_knowledge_source`, `link_agent_knowledge`, `search_knowledge` (retrieval only, no credits)
- `list_integrations` (credentials are never returned), `list_ai_tool_calls` (read only), `get_ai_usage`
- `set_conversation_agent`

Agents are created with auto-replies off; Claude turns them on only after you say yes. Provider keys,
connecting integrations, uploading files and approving AI actions stay in the app.

## Workspace and team

- `workspace:read`: `get_workspace`, `list_invitations`, `list_team_members`
- `workspace:manage`: `update_workspace` (name, timezone), `create_invitation` (one-time link), `revoke_invitation`,
  `update_member_role`, `remove_member`. Ownership is never transferred over MCP, and nobody can change their own
  role or remove themselves.
- `workspaces:manage` (Full access keys created in Settings only; a key can never grant it to another key):
  `list_workspaces` (every workspace of the person who created the key) and `create_workspace` (the plan's
  workspaces limit applies). A key works in one workspace only, so to act in a new workspace create a key there.

Removing a member, revoking an invitation and deleting an agent or knowledge source need `confirm: true`.
