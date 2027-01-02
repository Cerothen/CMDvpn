const { test, expect } = require('@playwright/test'), fs = require('fs'), path = require('path');
// Every page and tab, read from the list that the sidebar is built from, so a new one is tested by itself.
const en = JSON.parse(fs.readFileSync(path.join(__dirname, '../../web/src/locales/en.json'), 'utf8')), text = key => key.split('.').reduce((o, k) => o[k], en);
const all = []; let page = '';
for (const m of fs.readFileSync(path.join(__dirname, '../../web/src/app/tree.tsx'), 'utf8').matchAll(/id: '(\w+)', label: tk\('([^']+)'\), (icon|render)(?:: \w+, (tabs))?/g)) {
  if (m[3] === 'icon') { page = m[1]; if (!m[4]) all.push([`/${page}`, text(m[2])]); } else all.push([`/${page}/${m[1]}`, text(m[2])]);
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
test('an entry of the activity opens with its reasons, and the log can be filtered', async ({ page: p }) => {
  await go(p, '/activity/list'); const find = p.getByRole('textbox', { name: 'What happened' }); await expect(main(p)).toContainText('Signed in');
  if (!await find.isVisible()) await main(p).getByRole('columnheader', { name: /^What happened/ }).getByRole('button').last().click();
  await find.fill('198.51.101.22'); await p.keyboard.press('Escape'); await main(p).getByText('Connected to "Switzerland", public IP 198.51.101.22').first().click(); const w = p.getByRole('dialog').filter({ hasText: 'What it chose from' }); await expect(w).toContainText('it took over at once'); await expect(w).toContainText('What it chose from'); await expect(w).toContainText('81 Mbps'); await expect(w).toContainText('DNS lookups go to'); await expect(w).not.toContainText('2026.12.31.1646 started');
  await w.getByRole('button', { name: 'Close' }).first().click(); await expect(w).toHaveCount(0); await go(p, '/activity/log'); const log = p.getByRole('region', { name: 'Application log' }); await expect(log).toContainText('"Netherlands" did not pass traffic');
  await p.getByLabel('Contains').fill('did not pass'); await expect(log).not.toContainText('works again'); await expect(log).toContainText('did not pass traffic');
});
test('problems of the leak watch open from the statistics', async ({ page: p }) => {
  await go(p, '/statistics/overview'); await expect(main(p)).toContainText('No leaks'); await expect(main(p).getByRole('button', { name: /^Leak watch/ })).toHaveCount(0);
  await main(p).getByText('30 days', { exact: true }).click(); await main(p).getByRole('button', { name: /^Leak watch/ }).click(); const w = p.getByRole('dialog');
  await expect(w).toContainText('They see your home address 203.0.113.7'); await expect(w).toContainText('Missing: 5094'); await expect(w).not.toContainText('Only the newest');
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/watch-${test.info().project.name}.png` });
  await w.getByText('7 days', { exact: true }).click(); await expect(w).toContainText('found nothing in this period');
});
test('the map follows the path of a client, and opens its editor', async ({ page: p }) => {
  await go(p, '/map'); await main(p).getByRole('button', { name: /^Media server/ }).click(); await expect(main(p).getByRole('status')).toContainText('"United States", from "Streaming"');
  await main(p).getByRole('button', { name: 'Edit' }).click(); await expect(p.getByRole('dialog').getByRole('textbox', { name: 'IP address' })).toHaveValue('192.168.70.51');
});
const top = p => p.getByRole('dialog').last();
test('a client made inside a forwarded port is chosen in it', async ({ page: p }, info) => {
  const name = `Printer ${info.project.name}`, ip = `192.168.70.${info.project.name === 'phone' ? 98 : 97}`;
  await go(p, '/settings/ports'); await main(p).getByRole('button', { name: 'New forwarded port' }).click();
  await top(p).getByRole('textbox', { name: 'Port from the provider' }).fill('5000'); await top(p).getByRole('button', { name: 'New client' }).click();
  await top(p).getByRole('textbox', { name: 'Name', exact: true }).fill(name); await top(p).getByRole('textbox', { name: 'IP address' }).fill(ip); await top(p).getByRole('button', { name: 'Save' }).click();
  await p.getByRole('button', { name: 'Done' }).click(); // the steps for the new device
  await expect(p.getByRole('dialog')).toHaveCount(1); await expect(top(p).getByRole('combobox', { name: 'Client' }).or(top(p).getByRole('textbox', { name: 'Client' })).first()).toHaveValue(new RegExp(name));
  await expect(top(p).getByRole('textbox', { name: 'Port from the provider' })).toHaveValue('5000');
});
test('a group made inside a new client is chosen in it, and the client goes through its VPN', async ({ page: p }, info) => {
  const phone = info.project.name === 'phone', name = `Tablet ${info.project.name}`, group = `Work ${info.project.name}`;
  await go(p, '/clients'); await main(p).getByRole('button', { name: 'New client' }).click(); await top(p).getByRole('textbox', { name: 'Name', exact: true }).fill(name); await top(p).getByRole('textbox', { name: 'IP address' }).fill(`192.168.70.${phone ? 96 : 95}`);
  await top(p).getByText('A group', { exact: true }).click(); await top(p).getByRole('button', { name: 'Save' }).click(); await expect(top(p)).toContainText('Choose a group.');
  await top(p).getByRole('button', { name: 'New group' }).click(); await top(p).getByRole('textbox', { name: 'Name', exact: true }).fill(group); await top(p).getByRole('button', { name: 'Link', exact: true }).click(); await p.getByRole('menuitem', { name: 'Switzerland' }).click();
  await top(p).getByRole('button', { name: 'Save' }).click(); await expect(p.getByRole('dialog')).toHaveCount(1); await expect(top(p).getByRole('combobox', { name: 'A group' }).or(top(p).getByRole('textbox', { name: 'A group' })).first()).toHaveValue(new RegExp(group));
  await top(p).getByRole('button', { name: 'Save' }).click(); await p.getByRole('button', { name: 'Done' }).click();
  await expect(main(p)).toContainText(`${group}Switzerland`, { timeout: 15000 }); await go(p, '/vpns/groups'); await expect(main(p)).toContainText(group); await expect(main(p)).toContainText('Streaming');
});
test('the groups of several VPNs are changed at once', async ({ page: p }, info) => {
  test.skip(info.project.name === 'phone', 'both would change the same VPNs');
  await go(p, '/vpns/list'); for (const n of ['Netherlands', 'United States']) await main(p).getByRole('checkbox', { name: `Select ${n}` }).check(); await main(p).getByRole('button', { name: 'Edit', exact: true }).first().click();
  const pick = top(p).getByRole('combobox', { name: 'VPN groups' }).or(top(p).getByRole('textbox', { name: 'VPN groups' })).first(); await pick.click(); await p.getByRole('option', { name: 'Add' }).click();
  await top(p).getByRole('button', { name: 'Link', exact: true }).click(); await p.getByRole('menuitem', { name: /^Games/ }).click(); await top(p).getByRole('button', { name: 'Save' }).click(); await expect(p.getByRole('dialog')).toHaveCount(0);
  await expect(main(p)).toContainText('In: Streaming, Games');
});
test('the language can be changed, and stays', async ({ page: p }) => {
  await go(p, '/application/personal'); await p.getByRole('combobox', { name: 'Language' }).or(p.getByRole('textbox', { name: 'Language' })).first().click(); await p.getByRole('option', { name: 'Deutsch' }).click();
  await expect(main(p).getByRole('heading', { name: 'Einstellungen' })).toBeVisible(); await p.reload(); await expect(main(p).getByRole('heading', { name: 'Einstellungen' })).toBeVisible();
  await expect(p.locator('html')).toHaveAttribute('lang', 'de');
});
test('the sidebar is in its groups, and old addresses of moved settings still work', async ({ page: p }, info) => {
  if (info.project.name === 'phone') await p.getByRole('button', { name: 'Menu' }).click();
  await expect(p.getByRole('navigation')).toContainText(/Dashboard.*Statistics.*Map.*Connections.*VPNs.*Clients.*Gateway.*Activity.*Alerts.*Checks.*Settings.*Application.*System.*Settings.*Help/s);
  await p.getByRole('navigation').getByRole('button', { name: 'Settings' }).last().click(); await expect(p).toHaveURL(/application$/); await expect(p.getByRole('tab', { name: 'Single sign-on' })).toBeVisible();
  for (const x of ['sso', 'password', 'personal']) { await go(p, `/settings/${x}`); await expect(p).toHaveURL(new RegExp(`/application/${x}$`)); }
});
test('Ctrl+K finds a setting and a field of a client', async ({ page: p }) => {
  const find = async words => { await p.keyboard.press('Control+k'); await top(p).getByRole('textbox').or(top(p).getByRole('combobox')).first().fill(words); await p.waitForTimeout(300); await p.keyboard.press('Enter'); };
  await find('SOCKS5 port'); await expect(p).toHaveURL(/settings\/proxy/); await expect(main(p).getByRole('textbox', { name: 'SOCKS5 port' })).toBeFocused();
  await find('MAC address'); await p.waitForTimeout(300); await p.keyboard.type('Media'); await p.waitForTimeout(300); await p.keyboard.press('Enter');
  await expect(top(p).getByRole('textbox', { name: 'MAC address' })).toBeFocused();
});
test('help opens over an editor and closes alone', async ({ page: p }) => {
  await go(p, '/vpns/list'); await main(p).getByRole('button', { name: 'Edit' }).first().click(); await expect(p.getByRole('dialog')).toHaveCount(1);
  await top(p).getByLabel('Help').first().click(); await expect(p.getByRole('heading', { name: 'Add a VPN' })).toBeVisible();
  await p.keyboard.press('Escape'); await expect(p.getByRole('heading', { name: 'Add a VPN' })).toHaveCount(0); await expect(p.getByRole('dialog')).toHaveCount(1);
});
test('every picture in the help loads', async ({ page: p }) => {
  for (const a of ['dashboard', 'vpns', 'clients']) { await go(p, `/help/${a}`); await expect(main(p).locator('img').first()).toBeVisible(); expect(await main(p).locator('img').first().evaluate(async i => { await i.decode(); return i.naturalWidth; })).toBeGreaterThan(300); }
});
test('the connect window shows commands for a Proxmox container once its number is there', async ({ page: p }) => {
  await p.goto('/clients'); await p.getByText('Media server', { exact: true }).first().click(); await p.getByRole('button', { name: 'How to connect' }).click();
  await p.getByRole('tab', { name: 'Proxmox container' }).click(); const code = p.locator('pre'); await expect(code).toHaveCount(0);
  await p.getByLabel('Container number').fill('105'); await expect(code.first()).toContainText('pct set 105'); await expect(code.first()).toContainText('ip=192.168.70.51/24,gw=192.168.70.60');
});

test('Ookla Speedtest asks for its terms, and can be linked to a VPN', async ({ page: p }) => {
  await go(p, '/checks/providers'); await main(p).getByText('Ookla Speedtest', { exact: true }).first().click();
  await expect(top(p)).toContainText('Not installed'); await expect(top(p)).toContainText('apt-get install speedtest'); await expect(top(p).getByRole('link', { name: 'License' })).toHaveAttribute('href', 'https://www.speedtest.net/about/eula');
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/ookla-${test.info().project.name}.png` });
  await expect(top(p).getByRole('button', { name: 'Save' })).toBeDisabled(); await top(p).getByRole('checkbox', { name: /I have read/ }).check(); await expect(top(p).getByRole('button', { name: 'Save' })).toBeEnabled();
});
