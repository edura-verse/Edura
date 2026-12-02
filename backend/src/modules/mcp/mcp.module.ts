import { ConnectionsController } from './connections.controller.js';
import { McpController } from './mcp.controller.js';
import { McpGate } from './mcp-gate.js';
import { Pseudonyms } from './pseudonyms.js';
import { RouteMap } from './route-map.js';
import { SchoolTools } from './school-tools.js';

/**
 * Everything Edura MCP adds to the API (spec docs/superpowers/specs/2026-11-30-edura-mcp-design.md),
 * listed here so app.module.ts only spreads these two arrays.
 */
export const MCP_CONTROLLERS = [ConnectionsController, McpController];
export const MCP_PROVIDERS = [McpGate, Pseudonyms, RouteMap, SchoolTools];
