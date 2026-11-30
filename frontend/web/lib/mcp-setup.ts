// Ready-to-paste setup for each AI app that can use an Edura key (spec 2026-11-30 §6). Shared by
// Account -> Connected AI apps and the portal's AI apps page.
export interface Setup {
  app: string;
  where: string;
  code: string;
}

export function mcpSetups(url: string, key: string): Setup[] {
  const auth = `Bearer ${key}`;
  const json = (v: unknown) => JSON.stringify(v, null, 2);
  return [
    {
      app: 'VS Code (GitHub Copilot Free)',
      where: '.vscode/mcp.json in your folder',
      code: json({ servers: { edura: { type: 'http', url, headers: { Authorization: auth } } } }),
    },
    {
      app: 'Cursor',
      where: '~/.cursor/mcp.json',
      code: json({ mcpServers: { edura: { url, headers: { Authorization: auth } } } }),
    },
    {
      app: 'Gemini CLI',
      where: '~/.gemini/settings.json',
      code: json({ mcpServers: { edura: { httpUrl: url, headers: { Authorization: auth } } } }),
    },
    {
      app: 'LM Studio (the AI runs on your computer; nothing leaves it)',
      where: 'Program tab, Install, Edit mcp.json',
      code: json({ mcpServers: { edura: { url, headers: { Authorization: auth } } } }),
    },
    {
      app: 'Claude Desktop',
      where: 'Settings, Developer, Edit config (needs Node.js)',
      code: json({
        mcpServers: {
          edura: {
            command: 'npx',
            args: ['-y', 'mcp-remote', url, '--header', `Authorization:${auth}`],
          },
        },
      }),
    },
  ];
}
