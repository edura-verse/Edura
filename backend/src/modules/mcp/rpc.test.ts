import { describe, expect, it } from 'vitest';
import { handleRpc, type ToolSet } from './rpc.js';

const tools: ToolSet = {
  list: async () => [{ name: 'echo', description: 'echo', inputSchema: { type: 'object' } }],
  call: async (name, args) =>
    name === 'echo' ? { content: [{ type: 'text', text: JSON.stringify(args) }] } : null,
};
const S = { name: 'edura', version: '1' };
const rpc = (method: string, params?: unknown, id: number | null = 1) =>
  handleRpc({ jsonrpc: '2.0', ...(id === null ? {} : { id }), method, params }, tools, S);

describe('handleRpc', () => {
  it('initialize echoes a supported version and offers tools only', async () => {
    const r = await rpc('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'x', version: '1' },
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      jsonrpc: '2.0',
      id: 1,
      result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: S },
    });
  });

  it('initialize with an unknown version answers our default', async () => {
    const r = await rpc('initialize', { protocolVersion: '1999-01-01' });
    expect((r.body as { result: { protocolVersion: string } }).result.protocolVersion).toBe(
      '2025-06-18',
    );
  });

  it('notifications get 202 and no body', async () => {
    expect(await rpc('notifications/initialized', undefined, null)).toEqual({ status: 202 });
  });

  it('ping, tools/list, tools/call', async () => {
    expect((await rpc('ping')).body).toMatchObject({ result: {} });
    expect((await rpc('tools/list')).body).toMatchObject({ result: { tools: [{ name: 'echo' }] } });
    expect((await rpc('tools/call', { name: 'echo', arguments: { a: 1 } })).body).toMatchObject({
      result: { content: [{ type: 'text', text: '{"a":1}' }] },
    });
  });

  it('errors are JSON-RPC errors, never throws', async () => {
    expect((await rpc('tools/call', { name: 'nope' })).body).toMatchObject({
      error: { code: -32602 },
    });
    expect((await rpc('resources/list')).body).toMatchObject({ error: { code: -32601 } });
    const batch = await handleRpc([{ jsonrpc: '2.0', id: 1, method: 'ping' }], tools, S);
    expect(batch.status).toBe(400);
    expect(batch.body).toMatchObject({ error: { code: -32600 } });
    expect((await handleRpc('garbage', tools, S)).body).toMatchObject({ error: { code: -32600 } });
    const badArgs = await handleRpc(
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'echo', arguments: 'x' } },
      tools,
      S,
    );
    expect(badArgs.body).toMatchObject({ error: { code: -32602 } });
  });

  it('a tool that throws becomes an isError result, not a crash or a leak', async () => {
    const bad: ToolSet = {
      list: tools.list,
      call: async () => {
        throw new Error('boom secret');
      },
    };
    const r = await handleRpc(
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'echo' } },
      bad,
      S,
    );
    expect(r.body).toMatchObject({ result: { isError: true } });
    expect(JSON.stringify(r.body)).not.toContain('boom');
  });
});
