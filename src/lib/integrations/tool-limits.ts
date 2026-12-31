// How many tools a workspace keeps and may switch on. Pure: used by the server and the Integrations page.

/** Switched on across all integrations. A reply never loads more, so more would be silently ignored. */
export const MAX_ENABLED_TOOLS = 64
/** Listed per MCP server (switched on or off). */
export const MAX_STORED_TOOLS = 250
