const { test, expect } = require('@playwright/test'), fs = require('fs'), path = require('path');
// Every page and tab, read from the list that the sidebar is built from, so a new one is tested by itself.
const all = []; let page = '';
for (const m of fs.readFileSync(path.join(__dirname, '../../web/src/app/tree.tsx'), 'utf8').matchAll(/id: '(\w+)', label: '([^']+)', (icon|render)(?:: \w+, (tabs))?/g)) {
  if (m[3] === 'icon') { page = m[1]; if (!m[4]) all.push([`/${page}`, m[2]]); } else all.push([`/${page}/${m[1]}`, m[2]]);
}
const go = (p, to) => p.evaluate(x => { history.pushState(null, '', x); dispatchEvent(new PopStateEvent('popstate')); }, to); // as a link does, without loading the page again
const main = p => p.getByRole('main');

let wrong;
test.beforeEach(async ({ page: p }) => {
  wrong = [];
  p.on('pageerror', e => wrong.push(e.message));
  p.on('console', m => { if (m.type() === 'error') wrong.push(m.text()); });
  await p.goto('/'); await p.getByRole('textbox', { name: 'Password' }).fill('demo-password'); await p.getByRole('button', { name: 'Sign in' }).click();
  await expect(main(p)).toContainText('Netherlands'); wrong = []; // asking whether you are signed in is an error until you are
});
test.afterEach(() => expect(wrong, 'errors in the browser').toEqual([]));

test('the list of pages was read', () => expect(all.length).toBeGreaterThan(20));
for (const [url, label] of all) test(`${url} opens, fits and can be left`, async ({ page: p }) => {
  await go(p, url); await expect(p).toHaveURL(new RegExp(`${url}$`));
  if (url.split('/').length > 2) await expect(p.getByRole('tab', { name: label, exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(main(p)).not.toBeEmpty(); await p.waitForTimeout(400);
  expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 'wider than the screen').toBeLessThanOrEqual(0);
  await go(p, '/dashboard'); await expect(main(p)).toContainText('Netherlands');
  await go(p, url); await p.reload(); await expect(p).toHaveURL(new RegExp(`${url}$`)); await expect(main(p)).not.toBeEmpty();
});
test('the way updates are installed can be chosen', async ({ page: p }) => {
  await go(p, '/system/updates'); await expect(main(p)).toContainText('2027.01.02.0900');
  const pick = async name => { await p.getByRole('combobox', { name: 'What to do' }).or(p.getByRole('textbox', { name: 'What to do' })).first().click(); await p.getByRole('option', { name }).click(); }, save = p.getByRole('button', { name: 'Save' });
  await expect(save).toBeDisabled(); await pick('Check, and install it'); await expect(main(p)).toContainText('Time of day'); await expect(save).toBeEnabled();
  await pick('Nothing. I look myself'); await expect(p.getByLabel('Check every')).toHaveCount(0); await pick('Check, and tell me'); await expect(save).toBeDisabled();
});
