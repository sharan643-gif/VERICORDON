/**
 * Example: an AI agent reads documentation through the VeriCordon gateway.
 *
 * It creates an agent, an MCP server (the bundled mock filesystem server),
 * discovers tools and issues a Task Capsule that only allows reading files
 * under docs/. Then it runs two tool calls through the gateway:
 *   1. read_file on docs/README.md  -> allowed, signed receipt produced
 *   2. read_file on .env            -> blocked (outside the capsule scope)
 *   3. delete_repo                  -> blocked (not in the capsule)
 *
 * Requirements:
 *   - API, gateway and OPA are running (npm run dev or docker compose up)
 *   - VERICORDON_API_KEY is set to an API key with member scope
 *
 * Run with:
 *   VERICORDON_API_KEY=vc_live_... npx tsx examples/filesystem-agent/index.ts
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VeriCordonClient } from '@vericordon/sdk';

const here = fileURLToPath(new URL('.', import.meta.url));
const MOCK_MCP = resolve(here, '../../tests/fixtures/mock-mcp-server.mjs');

async function main() {
  const apiKey = process.env.VERICORDON_API_KEY;
  if (!apiKey) {
    console.error('Set VERICORDON_API_KEY to an API key with member scope.');
    process.exit(1);
  }

  const client = new VeriCordonClient({
    apiUrl: process.env.VERICORDON_API_URL ?? 'http://127.0.0.1:4000',
    gatewayUrl: process.env.VERICORDON_GATEWAY_URL ?? 'http://127.0.0.1:4010',
    apiKey,
  });

  const stamp = Date.now().toString(36);

  // 1. Register the AI agent and issue its credential.
  const { agent } = await client.agents.create({ name: `DocsAgent-${stamp}`, description: 'Example documentation agent' });
  const credential = await client.agents.createCredential(agent.id, 'filesystem-example');
  console.log('Agent:', agent.id);

  // 2. Register the MCP server (STDIO) and discover its tools.
  const { server } = await client.mcpServers.create({
    name: `Filesystem MCP ${stamp}`,
    transport: 'stdio',
    command: process.execPath,
    args: [MOCK_MCP],
  });
  const discovered = await client.mcpServers.discover(server.id);
  console.log('MCP server:', server.id, '| tools discovered:', discovered.discovered);

  // 3. Issue a short-lived Task Capsule with task-scoped permissions.
  const capsule = await client.capsules.create({
    agentId: agent.id,
    title: 'Update documentation in the repository',
    description: 'Read files only under docs/. Delete operations are forbidden.',
    maxExecutions: 10,
    expiresInMinutes: 30,
    permissions: [
      {
        serverId: server.id,
        toolName: 'read_file',
        resourceRules: { paths: ['docs/*'] },
      },
    ],
    forbiddenOperations: [{ serverId: server.id, toolName: 'delete_repo' }],
  });
  console.log('Task Capsule:', capsule.capsule.id, '| policy hash:', capsule.capsule.policyHash.slice(0, 12) + '…');

  // 4. Connect to the gateway with the agent token and capsule token.
  const gw = client.gateway({ agentToken: credential.token, capsuleToken: capsule.token, serverId: server.id });
  await gw.initialize();
  const visible = await gw.listTools();
  console.log('Tools visible through the capsule:', visible.map((t) => t.name).join(', '));

  // 5. Allowed operation: read a file inside docs/.
  const allowed = await gw.callTool('read_file', { path: 'docs/README.md' });
  console.log('read_file docs/README.md ->', allowed.ok ? `ALLOWED (receipt ${allowed.receiptId})` : `BLOCKED: ${allowed.reason}`);

  // 6. Blocked operation: read a file outside the allowed scope.
  const outOfScope = await gw.callTool('read_file', { path: '.env' });
  console.log('read_file .env ->', outOfScope.ok ? 'ALLOWED (unexpected)' : `BLOCKED: ${outOfScope.reason}`);

  // 7. Blocked operation: tool not permitted by the capsule.
  const forbidden = await gw.callTool('delete_repo', { repo: 'owner/repo' });
  console.log('delete_repo ->', forbidden.ok ? 'ALLOWED (unexpected)' : `BLOCKED: ${forbidden.reason}`);

  // 8. Verify the signed receipt against the live ledger and gateway key.
  if (allowed.ok && allowed.receiptId) {
    const { receipt } = await client.receipts.get(allowed.receiptId);
    const verification = await client.receipts.verify(receipt);
    console.log('Receipt verification ->', verification.valid ? 'VALID' : 'INVALID', JSON.stringify(verification.checks));
  }

  if (outOfScope.ok || forbidden.ok || !allowed.ok) {
    console.error('Example failed: enforcement did not behave as expected.');
    process.exit(1);
  }
}

main().catch((e) => {
  console.error('Example failed:', e?.message ?? e);
  process.exit(1);
});
