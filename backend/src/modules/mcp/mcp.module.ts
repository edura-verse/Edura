import { ConnectionsController } from './connections.controller.js';
import { McpGate } from './mcp-gate.js';

/**
 * Everything Edura MCP adds to the API (spec docs/superpowers/specs/2026-11-30-edura-mcp-design.md),
 * listed here so app.module.ts only spreads these two arrays.
 */
export const MCP_CONTROLLERS = [ConnectionsController];
export const MCP_PROVIDERS = [McpGate];
