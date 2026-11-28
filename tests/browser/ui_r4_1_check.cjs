const assert = require('node:assert/strict');
const { chromium } = require('/usr/src/app/node_modules/playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'en-US' });
    await page.addInitScript(() => localStorage.setItem('lang', 'en'));
    const base = process.env.BASE;
    await page.goto(base + '/');
    await page.locator('#password').fill('r4-browser-fixture-token');
    await page.getByTestId('login-button').click();
    await page.getByTestId('bh-sidebar').waitFor({ state: 'attached' });
    await page.goto(base + '/c/new?ws=pilot');
    const entry = page.getByTestId('bh-subagents-trigger');
    await entry.waitFor();
    assert.match(await entry.innerText(), /Off/);
    await entry.focus();
    await page.keyboard.press('Enter');
    const mode = page.getByRole('combobox', { name: 'Delegation mode' });
    await mode.selectOption('on');
    await page.getByRole('combobox', { name: 'Subagent model' }).selectOption('0');
    await page.getByRole('combobox', { name: 'Reasoning effort' }).selectOption('high');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await page.keyboard.press('Escape');
    await mode.waitFor({ state: 'hidden' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await entry.waitFor();
    assert.match(await entry.innerText(), /On/);
    await entry.click();
    assert.equal(await page.getByRole('combobox', { name: 'Subagent model' }).inputValue(), '0');
    assert.equal(await page.getByRole('combobox', { name: 'Reasoning effort' }).inputValue(), 'high');
    await page.keyboard.press('Escape');
    console.log('PASS same-context Subagent selection survives a reload');
    await page.getByTestId('bh-composer-input').fill('Fixture question: explain what a count table is.');
    const create = page.waitForResponse(res => res.request().method() === 'POST' && res.url().endsWith('/conversations'));
    await page.getByTestId('send-button').click();
    const started = await create;
    assert.equal(started.status(), 201);
    assert.deepEqual(started.request().postDataJSON().subagents, {
      mode: 'on', model_override: { provider_id: 'env-default', model: 'fake-model' }, reasoning_effort: 'high',
    });
    console.log('PASS 390px keyboard/open/escape and explicit ON + child model/high effort in create body');
    const resume = page.getByTestId('bh-resume-task-btn');
    await resume.waitFor({ timeout: 30000 });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await entry.waitFor();
    assert.match(await entry.innerText(), /On/);
    await entry.click();
    assert.equal(await page.getByRole('combobox', { name: 'Subagent model' }).inputValue(), '0');

    await mode.selectOption('auto');
    await page.keyboard.press('Escape');
    const continued = page.waitForResponse(res => res.request().method() === 'POST' && res.url().endsWith('/runs'));
    await resume.click();
    const next = await continued;
    assert.equal(next.status(), 202);
    assert.deepEqual(next.request().postDataJSON().subagents, {
      mode: 'auto', model_override: { provider_id: 'env-default', model: 'fake-model' },
      reasoning_effort: 'high',
    });
    console.log('PASS Resume carries new AUTO selection for the same conversation');
    await page.goto(base + '/c/new?ws=secondary');
    await entry.waitFor();
    assert.match(await entry.innerText(), /Off/);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await entry.waitFor();
    assert.match(await entry.innerText(), /Off/);
    console.log('PASS separate workspace remains OFF on navigation and reload');
    // Route-context isolation tests use synthetic identifiers. No new scientific
    // request is submitted by these navigation-only checks.
    for (const [key, first, second] of [
      ['scope', 'fixture-scope-a', 'fixture-scope-b'],
      ['req', 'fixture-request-a', 'fixture-request-b'],
    ]) {
      await page.goto(base + '/c/new?ws=pilot&' + key + '=' + first);
      await entry.waitFor();
      assert.match(await entry.innerText(), /Off/);
      await entry.click();
      await mode.selectOption('on');
      await page.getByRole('combobox', { name: 'Reasoning effort' }).selectOption('low');
      await page.keyboard.press('Escape');
      await page.goto(base + '/c/new?ws=pilot&' + key + '=' + second);
      await entry.waitFor();
      assert.match(await entry.innerText(), /Off/);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await entry.waitFor();
      assert.match(await entry.innerText(), /Off/);
      await page.goto(base + '/c/new?ws=pilot&' + key + '=' + first);
      await entry.waitFor();
      assert.match(await entry.innerText(), /On/);
      await entry.click();
      assert.equal(await page.getByRole('combobox', { name: 'Reasoning effort' }).inputValue(), 'low');
      await page.keyboard.press('Escape');
      console.log('PASS same-workspace distinct ' + key + ' route identities isolate and restore settings');
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
