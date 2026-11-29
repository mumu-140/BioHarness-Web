// Actual Chromium + scripted HTTP children + public Core CLI, no paid model or scientific data.
const assert = require('node:assert/strict');
const { chromium } = require('/usr/src/app/node_modules/playwright');

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, locale: 'en-US' });
    const base = process.env.BASE;
    const headers = { Authorization: 'Bearer r4-browser-fixture-token' };
    await page.addInitScript(() => localStorage.setItem('lang', 'en'));
    await page.goto(base + '/');
    await page.locator('#password').fill('r4-browser-fixture-token');
    await page.getByTestId('login-button').click();
    await page.getByTestId('bh-sidebar').waitFor({ state: 'attached' });
    await page.goto(base + '/c/new?ws=pilot');
    await page.getByTestId('bh-subagents-trigger').click();
    await page.getByRole('combobox', { name: 'Delegation mode' }).selectOption('on');
    await page.keyboard.press('Escape');
    await page.getByTestId('bh-composer-input').fill('Fixture question: explain what a count table is.');
    const created = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/conversations'));
    await page.getByTestId('send-button').click();
    const response = await created;
    assert.equal(response.status(), 201);
    const cid = (await response.json()).conversation.id;
    const convoPath = base + '/api/workspaces/pilot/conversations/' + encodeURIComponent(cid);
    let requestId = null;
    for (let i = 0; i < 80 && !requestId; i++) {
      const res = await page.request.get(convoPath, { headers });
      assert.equal(res.status(), 200);
      requestId = (await res.json()).conversation.request_id;
      if (!requestId) await page.waitForTimeout(200);
    }
    assert.ok(requestId);
    const chat = base + '/c/' + encodeURIComponent(cid) + '?ws=pilot&req=' + encodeURIComponent(requestId);
    const batchCard = page.locator('[data-testid^="bh-chat-batch-"]:not([data-testid^="bh-chat-batch-detail-"])');
    await batchCard.first().waitFor({ timeout: 30000 });
    assert.equal(await batchCard.count(), 1);
    await batchCard.first().locator('summary').click();
    await batchCard.first().locator('[data-testid^="bh-chat-child-"]:not([data-testid^="bh-chat-child-detail-"])').first().waitFor();
    console.log('PASS observed chat batch expands during the actual scripted run');
    const workflow = base + '/w/workflow?ws=pilot&req=' + encodeURIComponent(requestId) + '&convo=' + encodeURIComponent(cid);
    await page.goto(workflow);
    const canvas = page.getByTestId('bh-plan-graph-canvas');
    await canvas.waitFor({ timeout: 30000 });
    const strip = canvas.getByTestId('bh-delegate-request-strip');
    await strip.waitFor({ timeout: 30000 });
    const icons = strip.locator('[data-testid^="bh-delegate-icon-"]:not([data-testid="bh-delegate-icon-strip"])');
    await icons.first().waitFor({ timeout: 30000 });
    await icons.first().click();
    await page.getByText(/Latest observed:/).first().waitFor();
    assert.equal(new URL(page.url()).searchParams.get('step'), null);
    await page.keyboard.press('Escape');
    console.log('PASS actual Web delegation appears on the same canvas; icon opens brief without selecting a scientific step');

    let state;
    for (let i = 0; i < 140; i++) {
      const res = await page.request.get(convoPath, { headers });
      state = await res.json();
      if (state.active_run === null) break;
      await page.waitForTimeout(200);
    }
    assert.equal(state.active_run, null);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await canvas.waitFor();
    await strip.waitFor();
    // Load older pages if a successful delegate has already moved off the first page.
    for (let i = 0; i < 8 && !(await strip.getByTestId('bh-delegate-overflow').count()); i++) {
      const older = strip.getByRole('button', { name: 'Load older records' });
      if (!(await older.count())) break;
      await older.click();
      await page.waitForTimeout(500);
    }
    await strip.getByTestId('bh-delegate-overflow').waitFor({ timeout: 15000 });
    assert.equal(await icons.count(), 3);
    assert.match(await strip.innerText(), /Request level.*step not confirmed/s);
    await strip.getByTestId('bh-delegate-overflow').click();
    assert.ok(await page.locator('[data-testid^="bh-delegate-brief-"]').count());
    await page.keyboard.press('Escape');
    console.log('PASS completed run reloads actual children; bounded three-icon strip plus overflow; real Core version absent');

    const success = strip.getByRole('button', { name: /Subagent.*Succeeded/i }).first();
    await success.waitFor();
    const op = (await success.getAttribute('data-testid')).replace('bh-delegate-icon-', '');
    await success.click();
    await page.getByTestId('bh-delegate-detail-' + op).click();
    await page.getByTestId('bh-execution-detail').waitFor({ timeout: 15000 });
    const detailUrl = new URL(page.url());
    assert.equal(detailUrl.searchParams.get('op'), op);
    assert.ok(detailUrl.searchParams.get('run'));
    await page.getByTestId('bh-delegate-report').getByText(/not independently scientifically verified/i).waitFor();
    await page.getByTestId('bh-delegate-report').getByText(/Canvas: .* candidate\./).first().waitFor({ timeout: 15000 });
    console.log('PASS exact operation drill-down and verified candidate retrieval');

    await page.goto(chat);
    await batchCard.first().waitFor({ timeout: 30000 });
    assert.equal(await batchCard.count(), 1);
    assert.match(await batchCard.first().locator('summary').innerText(), /4 observed subagents/);
    assert.match(await batchCard.first().locator('summary').innerText(), /1 Failed/);
    await batchCard.first().locator('summary').click();
    const childRows = batchCard.first().locator('[data-testid^="bh-chat-child-"]:not([data-testid^="bh-chat-child-detail-"])');
    assert.equal(await childRows.count(), 4);
    const failed = childRows.filter({ hasText: 'Canvas: failed report' });
    await failed.getByRole('button', { name: 'View execution details' }).click();
    await page.getByTestId('bh-execution-detail').waitFor();
    assert.match(new URL(page.url()).pathname, /executions/);
    console.log('PASS replayed chat batch retains individual failure and exact child navigation');

    await page.goto(base + '/w/executions?ws=pilot&req=' + encodeURIComponent(requestId) + '&convo=' + encodeURIComponent(cid));
    await page.getByTestId('bh-executions-list').waitFor();
    const older = page.getByTestId('bh-exec-load-older-btn');
    for (let i = 0; i < 8 && await older.count(); i++) {
      await older.click();
      await page.waitForTimeout(500);
    }
    const batches = page.getByTestId('bh-exec-batch-select');
    await batches.waitFor();
    const toggle = page.locator('[data-testid^="bh-exec-toggle-"]').first();
    const childrenBefore = await page.locator('[data-depth="1"]').count();
    assert.ok(childrenBefore > 0);
    const toggleId = await toggle.getAttribute('data-testid');
    await toggle.click();
    assert.equal(await page.getByTestId(toggleId).getAttribute('aria-expanded'), 'false');
    await page.getByTestId(toggleId).click();
    await batches.selectOption({ index: 1 });
    await page.getByTestId('bh-exec-state-select').selectOption('FAILED');
    await page.locator('[data-context-only="true"]').first().waitFor();
    assert.match(await page.getByTestId('bh-exec-page-disclosure').innerText(), /Showing 1 of/);
    console.log('PASS observed hierarchy collapse and exact batch/failure filter preserve parent context');

    await page.goto(workflow);
    await canvas.waitFor();
    // Positive step ownership is a UI-only synthetic contract; never claim live Core exposes a version.
    await page.route('**/api/workspaces/pilot/views/now?*', async route => {
      const res = await route.fetch();
      const data = await res.json();
      if (data?.data?.request_id === requestId) data.data.plan_version = 7;
      await route.fulfill({ response: res, json: data });
    });
    await page.route('**/api/workspaces/pilot/conversations/' + cid + '/invocations*', async route => {
      const res = await route.fetch();
      const data = await res.json();
      for (const item of data.items || []) {
        if (item.kind === 'subagent' || item.kind === 'delegation') {
          item.details = { ...item.details, step_link: {
            request_id: requestId, step_id: 'survey', plan_version: 7, source: 'science_now',
          }};
        }
      }
      await route.fulfill({ response: res, json: data });
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await canvas.waitFor();
    // The parent batch may be on a later page, in which case it is not attached until loaded.
    for (let i = 0; i < 8 && !(await canvas.getByTestId('bh-step-delegates-survey').count()); i++) {
      const older = canvas.getByRole('button', { name: 'Load older records' });
      if (await older.count()) await older.click();
      await page.waitForTimeout(500);
    }
    const toolbar = canvas.getByTestId('bh-step-delegates-survey');
    await toolbar.waitFor({ timeout: 15000 });
    await toolbar.locator('[data-testid^="bh-delegate-icon-"]:not([data-testid="bh-delegate-icon-strip"])').first().click();
    await page.getByText(/Latest observed:/).first().waitFor();
    assert.equal(new URL(page.url()).searchParams.get('step'), null);
    await page.keyboard.press('Escape');
    await page.getByTestId('bh-workflow-toggle-execution').click();
    await toolbar.waitFor({ state: 'hidden' });
    await page.getByTestId('bh-workflow-toggle-execution').click();
    await toolbar.waitFor();
    console.log('PASS synthetic matching owner version mounts a real React Flow NodeToolbar; click/visibility do not alter scientific navigation');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('bh-plan-mode-list').click();
    await page.getByTestId('bh-plan-list-view').waitFor();
    await page.getByTestId('bh-delegate-icon-strip').first().waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    console.log('PASS small-screen list retains compact controls without page overflow');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
