/// <reference lib="dom" />
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { MOCK_MCP, REPO_ROOT, TestStack } from '../helpers/harness';

function findChrome(): string | null {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean) as string[];
  return candidates.find((p) => existsSync(p)) ?? null;
}

const WEB_DIST = resolve(REPO_ROOT, 'apps', 'web', 'dist');

describe('browser E2E: real UI against a live API + gateway', () => {
  let stack: TestStack;
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let serverId = '';
  let ownerEmail = '';
  const ownerPassword = 'E2e-Password-12345';
  const stamp = Date.now().toString(36);
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const chrome = findChrome();

  const bodyText = () => page.evaluate(() => document.body.innerText);

  async function waitText(re: RegExp, timeout = 10000): Promise<void> {
    try {
      await page.waitForFunction((src) => new RegExp(src, 'i').test(document.body.innerText), re.source, { timeout });
    } catch {
      const alerts = await page.locator('.alert').allInnerTexts().catch(() => []);
      const ta = await page.locator('textarea').first().inputValue().catch(() => '');
      const full = await bodyText();
      throw new Error(`Timed out waiting for page text ${re}. Alerts: ${JSON.stringify(alerts)}. Textarea chars: ${ta.length}. Body tail: ${full.slice(-1800)}`);
    }
  }

  before(async () => {
    // The API serves the built web app from apps/web/dist (production single-origin mode).
    if (!existsSync(resolve(WEB_DIST, 'index.html'))) {
      return;
    }
    stack = new TestStack('e2e');
    await stack.start();
    const reg = await stack.register({ orgName: `E2E Org ${stamp}`, email: `e2e-owner-${stamp}@example.com`, password: ownerPassword });
    ownerEmail = reg.email;

    // Seed one MCP server (its stdio mock) through the real API; the UI flows create the rest.
    const srv = await stack.api('POST', '/mcp-servers', {
      name: `e2e-docs-${stamp}`,
      description: 'Mock documentation server for the E2E run',
      transport: 'stdio',
      command: process.execPath,
      args: [MOCK_MCP],
      env: { MOCK_MCP_LOG: resolve(stack.dataDir, 'e2e-mock.log') },
    });
    assert.equal(srv.status, 201, srv.text);
    serverId = srv.body.server.id;
    assert.equal((await stack.api('POST', `/mcp-servers/${serverId}/test`)).body.ok, true);
    assert.equal((await stack.api('POST', `/mcp-servers/${serverId}/discover`)).body.added, 8);
    const detail = await stack.api('GET', `/mcp-servers/${serverId}`);
    for (const tool of detail.body.tools) {
      assert.equal((await stack.api('POST', `/mcp-servers/${serverId}/tools/${tool.id}/approve`)).status, 200);
    }
  });

  after(async () => {
    try {
      await browser?.close();
    } catch {
      /* ignore */
    }
    await stack?.stop();
  });

  it('registers, logs in, issues a capsule through the wizard, approves an operation and verifies a receipt', async (t) => {
    if (!chrome) {
      t.skip('Chrome/Chromium not found. Set CHROME_PATH to run browser E2E tests.');
      return;
    }
    if (!existsSync(resolve(WEB_DIST, 'index.html'))) {
      t.skip('apps/web/dist is missing. Build the web app first (npm run build -w @vericordon/web).');
      return;
    }
    browser = await chromium.launch({ executablePath: chrome, headless: true });

    // ------------------------------------------------------------------
    // 0. Public pages + self-service registration in a separate context.
    // ------------------------------------------------------------------
    const regCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const regPage = await regCtx.newPage();
    await regPage.goto(`${stack.apiUrl}/`, { waitUntil: 'domcontentloaded' });
    assert.match(await regPage.locator('h1').first().innerText(), /Every AI action deserves permission/i);
    assert.match(await regPage.title(), /VeriCordon/i);
    assert.match(await regPage.locator('body').innerText(), /VeriCordon/i);

    await regPage.goto(`${stack.apiUrl}/register`, { waitUntil: 'domcontentloaded' });
    await regPage.fill('input[placeholder="Ada Lovelace"]', 'E2E Founder');
    await regPage.fill('input[type="email"]', `e2e-new-${stamp}@example.com`);
    await regPage.fill('input[placeholder="Acme Labs"]', `E2E New Org ${stamp}`);
    await regPage.fill('input[type="password"]', 'E2e-New-Password-123');
    await regPage.click('button[type="submit"]');
    await regPage.waitForURL('**/dashboard**', { timeout: 15000 });
    await regPage.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    await regPage.waitForFunction(() => /Dashboard/i.test(document.body.innerText), null, { timeout: 10000 });
    // A brand-new org has no agents: the UI must show the real empty state, not fake data.
    await regPage.goto(`${stack.apiUrl}/agents`, { waitUntil: 'domcontentloaded' });
    await regPage.waitForFunction(() => /No agents registered yet/i.test(document.body.innerText), null, { timeout: 10000 });
    await regPage.click('button[aria-label="Log out"]');
    await regPage.waitForURL('**/login**', { timeout: 10000 });
    await regCtx.close();

    // ------------------------------------------------------------------
    // 1. Sign in through the real login form (seeded owner organisation).
    // ------------------------------------------------------------------
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    page = await context.newPage();
    page.on('pageerror', (e) => pageErrors.push(`${page.url()} :: ${e.message.slice(0, 300)}`));
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      const text = m.text();
      if (/401 \(Unauthorized\)/.test(text)) return; // expected: /auth/me probe before login
      consoleErrors.push(`${page.url()} :: ${text.slice(0, 300)}`);
    });

    await page.goto(`${stack.apiUrl}/login`, { waitUntil: 'domcontentloaded' });
    await page.fill('input[type="email"]', ownerEmail);
    await page.fill('input[type="password"]', ownerPassword);
    await page.click('button[type="submit"]');
    await page.waitForURL('**/dashboard**', { timeout: 15000 });
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    await page.waitForFunction(() => /Dashboard/i.test(document.body.innerText), null, { timeout: 10000 });

    // ------------------------------------------------------------------
    // 2. Register an agent through the UI and generate its credential.
    // ------------------------------------------------------------------
    await page.goto(`${stack.apiUrl}/agents`, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    await page.locator('button', { hasText: 'Register agent' }).first().click();
    await page.fill('input[placeholder="DocumentationAgent-01"]', 'E2EAgent-01');
    await page.fill('textarea[placeholder="What is this agent responsible for?"]', 'Documentation agent created by the E2E test');
    await page.locator('.modal-foot button', { hasText: 'Register agent' }).click();
    await waitText(/E2EAgent-01/);
    // Registering an agent shows its first credential token once; store it and close the modal.
    const firstTokenModal = page.locator('.modal-foot button', { hasText: 'I have stored this token' });
    await firstTokenModal.waitFor({ state: 'visible', timeout: 10000 });
    const firstTokenShown = await page.locator('.modal-body .code-block').first().innerText();
    assert.match(firstTokenShown, /^vc_agt_/);
    await firstTokenModal.click();
    await page.locator('tr.clickable', { hasText: 'E2EAgent-01' }).first().click();
    await page.waitForURL('**/agents/agt_*', { timeout: 10000 });
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});

    await page.locator('button', { hasText: 'Generate credential' }).first().click();
    const [credRes] = await Promise.all([
      page.waitForResponse((r) => /\/api\/v1\/agents\/[^/]+\/credentials$/.test(r.url()) && r.request().method() === 'POST'),
      page.locator('.modal-foot button', { hasText: 'Generate token' }).click(),
    ]);
    const cred = await credRes.json();
    const agentToken: string = cred.token;
    assert.match(agentToken, /^vc_agt_/);
    await page.locator('.modal-foot button', { hasText: 'I have stored this token' }).click();

    // ------------------------------------------------------------------
    // 3. Issue a Task Capsule with the real wizard.
    // ------------------------------------------------------------------
    await page.goto(`${stack.apiUrl}/capsules/new`, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    await page.locator('button.tool-option', { hasText: 'E2EAgent-01' }).first().click();
    await page.fill('input[placeholder="Update documentation"]', 'E2E documentation task');
    await page.locator('button', { hasText: 'Continue' }).click();

    await waitText(/Select tools/i);
    await page.locator('label.tool-option', { hasText: 'read_file' }).first().click();
    await page.locator('label.tool-option', { hasText: 'execute_shell' }).first().click();
    await page.locator('button', { hasText: 'Continue' }).click();

    // Step 3: read_file scope = docs/*; execute_shell requires human approval.
    await page.locator('textarea[placeholder="docs/*"]').first().fill('docs/*');
    const shellCard = page.locator('.permission-card', { hasText: 'execute_shell' }).first();
    await shellCard.locator('[role="switch"]').click();
    await page.locator('button', { hasText: 'Continue' }).click();

    // Step 4: limits & policy (defaults are valid) -> review.
    await page.waitForTimeout(300);
    await page.locator('button', { hasText: 'Continue' }).click();
    await waitText(/Review & sign/i);

    const [capRes] = await Promise.all([
      page.waitForResponse((r) => /\/api\/v1\/capsules$/.test(r.url()) && r.request().method() === 'POST'),
      page.locator('button', { hasText: 'Sign & issue Task Capsule' }).click(),
    ]);
    assert.equal(capRes.status(), 201, `capsule creation failed: ${await capRes.text()}`);
    const issued = await capRes.json();
    const capsuleId: string = issued.capsule.id;
    const capsuleToken: string = issued.token;
    assert.match(capsuleId, /^cap_/);
    assert.ok(capsuleToken.length > 40);
    await waitText(/Signed and active/i);
    await page.locator('button', { hasText: 'Open capsule' }).click();
    await page.waitForURL(`**/capsules/${capsuleId}`, { timeout: 10000 });
    await waitText(/E2E documentation task/);

    // ------------------------------------------------------------------
    // 4. Gateway: an allowed call, a scope denial and an approval-gated call.
    // ------------------------------------------------------------------
    const allow = await stack.rpc('tools/call', { name: 'read_file', arguments: { path: 'docs/guide.md' } }, { agentToken, capsuleToken, serverId, requestId: `e2e-allow-${stamp}` }, 1);
    assert.ok(allow.body?.result, `allowed read_file failed: ${JSON.stringify(allow.body)}`);
    const allowReceiptId = allow.headers.get('x-vericordon-receipt-id') ?? '';
    assert.match(allowReceiptId, /^rcpt_/);

    const traversal = await stack.rpc('tools/call', { name: 'read_file', arguments: { path: 'docs/../etc/passwd' } }, { agentToken, capsuleToken, serverId, requestId: `e2e-traversal-${stamp}` }, 2);
    assert.ok(traversal.body?.error, 'traversal must be denied');

    const shellArgs = { command: `echo e2e-${stamp}` };
    const pending = await stack.rpc('tools/call', { name: 'execute_shell', arguments: shellArgs }, { agentToken, capsuleToken, serverId, requestId: `e2e-shell-pending-${stamp}` }, 3);
    const approvalId: string = pending.body?.error?.data?.approvalId ?? '';
    assert.match(approvalId, /^apr_/, `expected approval request: ${JSON.stringify(pending.body)}`);

    // ------------------------------------------------------------------
    // 5. Approve the operation through the Approvals UI.
    // ------------------------------------------------------------------
    await page.goto(`${stack.apiUrl}/approvals`, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    await waitText(/execute_shell/);
    // Exact match: the 'Approved' status pill also contains the substring 'Approve'.
    await page.locator('button', { hasText: /^Approve$/ }).first().click();
    await page.locator('.modal-body textarea').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('.modal-body textarea').fill('Approved by E2E test');
    const [approveRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes(`/api/v1/approvals/${approvalId}/approve`) && r.request().method() === 'POST'),
      page.locator('.modal-foot button', { hasText: 'Approve and issue token' }).click(),
    ]);
    assert.equal(approveRes.status(), 200, `approve failed: ${await approveRes.text()}`);
    const approvalToken: string = (await approveRes.json()).approvalToken;
    assert.match(approvalToken, /^vc_apr_/);
    await waitText(/Operation approved .* token issued/i);
    await page.locator('.modal-foot button', { hasText: 'Done' }).click();

    // Retry with the one-time token: allowed, receipt issued.
    const shellOk = await stack.rpc('tools/call', { name: 'execute_shell', arguments: shellArgs }, { agentToken, capsuleToken, serverId, requestId: `e2e-shell-approved-${stamp}`, approvalToken }, 4);
    assert.ok(shellOk.body?.result, `approved shell call failed: ${JSON.stringify(shellOk.body)}`);
    const shellReceiptId = shellOk.headers.get('x-vericordon-receipt-id') ?? '';
    assert.match(shellReceiptId, /^rcpt_/);
    // Replaying the same approval token is denied.
    const shellReplay = await stack.rpc('tools/call', { name: 'execute_shell', arguments: shellArgs }, { agentToken, capsuleToken, serverId, requestId: `e2e-shell-replay-${stamp}`, approvalToken }, 5);
    assert.ok(shellReplay.body?.error, 'approval replay must be denied');

    // The consumed approval is visible in the Consumed tab, linked to its receipt.
    await page.waitForTimeout(400);
    await page.locator('button.pill', { hasText: 'Consumed' }).click();
    await waitText(/execute_shell/);
    await waitText(new RegExp(shellReceiptId));

    // ------------------------------------------------------------------
    // 6. Verify a genuine receipt and a tampered one in the browser.
    // ------------------------------------------------------------------
    const full = await stack.api('GET', `/receipts/${allowReceiptId}`);
    assert.equal(full.status, 200);
    const receipt = full.body.receipt;

    await page.goto(`${stack.apiUrl}/verify`, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    await page.locator('textarea').first().fill(JSON.stringify(receipt));
    const apiCheck = await stack.api('POST', '/receipts/verify', { receipt });
    console.log('DEBUG api verify', JSON.stringify(apiCheck.body).slice(0, 900));
    const [verifyRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/receipts/verify')),
      page.locator('button', { hasText: 'Verify receipt' }).click(),
    ]);
    console.log('DEBUG browser verify', (await verifyRes.text()).slice(0, 900));
    await waitText(/Receipt is valid/);

    const tampered = { ...receipt, toolName: 'execute_shell' };
    await page.locator('textarea').first().fill(JSON.stringify(tampered));
    await page.locator('button', { hasText: 'Verify receipt' }).click();
    await waitText(/Receipt verification failed/);

    // "Load latest from ledger" loads the newest receipt and verifies it too.
    await page.locator('button', { hasText: 'Load latest from ledger' }).click();
    await page.waitForFunction(() => (document.querySelector('textarea')?.value ?? '').includes('rcpt_'), null, { timeout: 10000 });
    await page.locator('button', { hasText: 'Verify receipt' }).click();
    await waitText(/Receipt is valid/);

    // ------------------------------------------------------------------
    // 7. Other pages reflect the real ledger, with no error alerts.
    // ------------------------------------------------------------------
    await page.goto(`${stack.apiUrl}/audit`, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    await waitText(/read_file/);
    await waitText(/execute_shell/);

    await page.goto(`${stack.apiUrl}/security`, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    await waitText(/Security events/i);

    await page.goto(`${stack.apiUrl}/policies`, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    await waitText(/baseline-default/);

    await page.goto(`${stack.apiUrl}/blockchain`, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    await waitText(/Blockchain/i);

    await page.goto(`${stack.apiUrl}/dashboard`, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    await waitText(/Dashboard/i);
    const dash = await bodyText();
    assert.match(dash, /E2E documentation task|read_file|execute_shell|receipt/i, 'dashboard should show real activity');
    const errorAlerts = await page.locator('.alert.error').allInnerTexts();
    assert.deepEqual(errorAlerts, [], `dashboard rendered error alerts: ${errorAlerts.join(' | ')}`);

    // No uncaught errors or unexpected console errors during the whole session.
    assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join('\n')}`);
    assert.deepEqual(consoleErrors, [], `console errors: ${consoleErrors.join('\n')}`);
  });
});
