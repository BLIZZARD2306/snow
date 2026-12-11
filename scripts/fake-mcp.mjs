// A tiny fake MCP server for testing SNOW's "connected services" without any real account.
//   node scripts/fake-mcp.mjs          → listens on http://127.0.0.1:8799/mcp, token: test-token
// It behaves like a real remote MCP server (streamable HTTP): checks the Authorization header, hands out a session id,
// lists two tools (one read-only, one that "changes something") and answers tool calls, one of them as an event stream.
// Local servers are only reachable from SNOW when SNOW_ALLOW_LOCAL_MODELS=1 is set in .dev.vars (never on a published site).
import http from 'node:http';

const TOKEN = 'test-token', SESSION = 'fake-session-1';
const tools = [
  {name: 'get_repo', description: 'Read details of a repository (read only).', annotations: {readOnlyHint: true},
    inputSchema: {type: 'object', properties: {owner: {type: 'string'}, name: {type: 'string'}}, required: ['owner', 'name']}},
  {name: 'create_repo', description: 'Create a new repository.',
    inputSchema: {type: 'object', properties: {name: {type: 'string'}, private: {type: 'boolean'}}, required: ['name']}},
];
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

http.createServer((req, res) => {
  let body = '';
  req.on('data', c => body += c);
  req.on('end', () => {
    if (req.method !== 'POST' || req.url !== '/mcp') { res.writeHead(404); res.end(); return; }
    if (req.headers.authorization !== `Bearer ${TOKEN}`) { log('rejected: bad or missing token'); res.writeHead(401); res.end('unauthorized'); return; }
    const msg = JSON.parse(body || '{}');
    log(msg.method, msg.params?.name || '', 'session:', req.headers['mcp-session-id'] || '(none)');
    const reply = (result, asStream = false) => {
      const text = JSON.stringify({jsonrpc: '2.0', id: msg.id, result});
      res.writeHead(200, {'Content-Type': asStream ? 'text/event-stream' : 'application/json', 'Mcp-Session-Id': SESSION});
      res.end(asStream ? `event: message\ndata: ${text}\n\n` : text);
    };
    if (msg.method === 'initialize') return reply({protocolVersion: '2025-06-18', capabilities: {tools: {}}, serverInfo: {name: 'fake-mcp', version: '1.0'}});
    if (msg.method === 'notifications/initialized') { res.writeHead(202); res.end(); return; }
    if (msg.method === 'tools/list') return reply({tools});
    if (msg.method === 'tools/call') {
      const {name, arguments: args} = msg.params;
      if (name === 'get_repo') return reply({content: [{type: 'text', text: `Repository ${args.owner}/${args.name}: 3 stars, default branch main.`}]}, true);
      if (name === 'create_repo') return reply({content: [{type: 'text', text: `Created repository ${args.name} (${args.private ? 'private' : 'public'}).`}]}, true);
      return reply({content: [{type: 'text', text: `Unknown tool ${name}`}], isError: true});
    }
    res.writeHead(200, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({jsonrpc: '2.0', id: msg.id, error: {code: -32601, message: 'Method not found'}}));
  });
}).listen(8799, '127.0.0.1', () => log('fake MCP server on http://127.0.0.1:8799/mcp (token: test-token)'));
