// The release build and cmdvpn update, against a made-up GitHub. Usage: node --test test/update.test.js
const test = require('node:test'), A = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), { execFileSync } = require('child_process');
const { find, newest, source, update } = require('../app/update');
const repo = path.join(__dirname, '..'), quiet = () => {};
const rel = (tag, x = {}) => ({ tag_name: tag, draft: false, prerelease: false, assets: [], ...x });

// A release built by build.sh, a server that offers it, and an installed "old" version.
async function setup(t, { corrupt = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpngw-update-')), out = path.join(dir, 'dist'), root = path.join(dir, 'root');
  execFileSync('bash', [path.join(repo, 'build.sh')], { env: { ...process.env, VERSION: '2026.12.27.1430', OUT: out }, stdio: 'ignore' });
  if (corrupt) fs.appendFileSync(path.join(out, 'cmdvpn.tar.gz'), 'x');
  fs.mkdirSync(path.join(root, 'app/ui'), { recursive: true });
  fs.writeFileSync(path.join(root, 'app/ui/left-over.js'), ''); fs.writeFileSync(path.join(root, 'app/version.js'), 'old'); fs.writeFileSync(path.join(root, 'setup.sh'), 'old');
  const srv = http.createServer((q, s) => {
    if (q.url !== '/releases') return fs.createReadStream(path.join(out, path.basename(q.url))).pipe(s);
    const assets = ['cmdvpn.tar.gz', 'SHA256SUMS'].map(name => ({ name, browser_download_url: `http://127.0.0.1:${srv.address().port}/${name}` }));
    s.end(JSON.stringify([rel('v2026.12.27.1430', { prerelease: true, assets }), rel('v2026.12.01.0900', { assets })]));
  });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  t.after(() => { srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const read = f => fs.readFileSync(path.join(root, f), 'utf8');
  return { root, read, opt: { api: `http://127.0.0.1:${srv.address().port}/releases`, root, log: quiet, current: '2026.12.01.0900' } };
}

test('Newest: by date, leaving out drafts, other tags and, unless asked, pre-releases', () => {
  const all = [rel('v2026.12.02.0100'), rel('v2026.12.10.0100', { prerelease: true }), rel('v2026.12.09.2359'), rel('v2027.01.01.0000', { draft: true }), rel('v9')];
  A.equal(newest(all, false).tag_name, 'v2026.12.09.2359');
  A.equal(newest(all, true).tag_name, 'v2026.12.10.0100');
  A.equal(newest([], true), undefined);
});

test('Update: installs the release, clears old files and runs its setup', async t => {
  const s = await setup(t), ran = [];
  A.equal(await update({ ...s.opt, apply: () => ran.push('no') }), false, 'a pre-release is not offered unless asked for');
  A.equal(await update({ ...s.opt, pre: true, check: true, apply: () => ran.push('no') }), false);
  A.deepEqual(ran, []);
  A.equal(await update({ ...s.opt, pre: true, apply: (root, offline) => ran.push(offline) }), true);
  A.deepEqual(ran, [false]);
  A.match(s.read('app/version.js'), /'2026\.12\.27\.1430'/);
  A.equal(s.read('setup.sh'), fs.readFileSync(path.join(repo, 'setup.sh'), 'utf8'));
  A.ok(!fs.existsSync(path.join(s.root, 'app/ui/left-over.js')));
  A.deepEqual(fs.readdirSync(s.root).sort(), ['app', 'setup.sh']);
});

test('Update: a damaged download changes nothing', async t => {
  const s = await setup(t, { corrupt: true });
  await A.rejects(update({ ...s.opt, pre: true, apply: () => A.fail('setup ran') }), /checksum/);
  A.equal(s.read('app/version.js'), 'old');
});

test('Update: the old version comes back if the new one does not start', async t => {
  const s = await setup(t), ran = [];
  await A.rejects(update({ ...s.opt, to: 'v2026.12.27.1430', apply: (root, offline) => { ran.push(offline); if (!offline) throw new Error('vpngw-net did not start'); } }), /is back in place: vpngw-net did not start/);
  A.deepEqual(ran, [false, true]);
  A.equal(s.read('app/version.js'), 'old'); A.equal(s.read('setup.sh'), 'old');
  A.ok(fs.existsSync(path.join(s.root, 'app/ui/left-over.js')));
  A.deepEqual(fs.readdirSync(s.root).sort(), ['app', 'setup.sh']);
});

test('Update: an automatic one is undone if no VPN connects, unless there was none before', async t => {
  const s = await setup(t), upd = path.join(s.root, '../upd'), ran = []; process.env.VPNGW_UPDATE = upd; fs.mkdirSync(path.join(upd, 'ask'), { recursive: true }); const { serve } = require('../app/updater'), state = () => JSON.parse(fs.readFileSync(path.join(upd, 'status.json')));
  const go = async (say, up) => { fs.writeFileSync(path.join(upd, 'ask/request'), say); await serve({ ...s.opt, from: { repo: 'x/y', branch: 'main' }, apply: (r, offline) => ran.push(offline), vpn: { up, wait: 30, step: 5 } }); return state(); }; let n = 0;
  let r = await go('install pre auto', async () => !n++); A.match(r.error, /is back in place: no VPN connected/); A.ok(r.auto && r.found.version === '2026.12.27.1430'); A.deepEqual(ran, [false, true]); A.equal(s.read('app/version.js'), 'old');
  await A.rejects(go('install pre to=v1', async () => true), /Not a valid request/); r = await go('check pre', async () => true); A.deepEqual(r.recent.map(x => x.version), ['2026.12.27.1430', '2026.12.01.0900']); A.ok(!r.installed);
  r = await go('install pre auto', async () => false); A.ok(r.installed && !r.error, 'there was no VPN before either'); A.match(s.read('app/version.js'), /1430/);
});

test('Update: a package is replaced by a package, and the one before is kept to go back to', async t => {
  const s = await setup(t), keep = path.join(s.root, '../keep'), ran = [], out = path.join(s.root, '../dist'); fs.writeFileSync(path.join(s.root, 'package'), 'deb\n');
  fs.writeFileSync(path.join(out, 'cmdvpn.deb'), 'a package'); fs.appendFileSync(path.join(out, 'SHA256SUMS'), `${require('crypto').createHash('sha256').update('a package').digest('hex')}  cmdvpn.deb\n`);
  const list = JSON.parse(await (await fetch(s.opt.api)).text()); for (const r of list) r.assets.push({ name: 'cmdvpn.deb', browser_download_url: r.assets[0].browser_download_url.replace(/[^/]*$/, 'cmdvpn.deb') });
  const go = (o, pack = {}) => update({ ...s.opt, pre: true, found: { ...o, releases: list, rel: list[0], version: '2026.12.27.1430', newer: true }, pack: { keep, look() {}, put: (kind, f) => ran.push(`${kind} ${path.relative(keep, f)}`), ...pack } });
  await A.rejects(update({ ...s.opt, branch: 'dev' }), /only packages of releases/);
  await A.rejects(go({}, { look() { if (ran.length === 1) throw new Error('no start'); } }), /2026\.12\.01\.0900 is back in place: no start/); A.deepEqual(ran, ['deb next/cmdvpn.deb', 'deb installed/cmdvpn.deb']); A.equal(fs.readFileSync(path.join(keep, 'installed/version'), 'utf8'), '2026.12.01.0900');
  ran.length = 0; A.equal(await go({}), true); A.deepEqual(ran, ['deb next/cmdvpn.deb']); A.equal(fs.readFileSync(path.join(keep, 'installed/version'), 'utf8'), '2026.12.27.1430'); A.equal(s.read('app/version.js'), 'old', 'only the package changes files');
  fs.appendFileSync(path.join(out, 'cmdvpn.deb'), 'x'); ran.length = 0; fs.rmSync(keep, { recursive: true }); await A.rejects(go({}), /does not match/); A.deepEqual(ran, []);
});

test('Update: a branch other than main installs its newest commit, and is remembered', async t => {
  const s = await setup(t), ran = [], dir = path.join(s.root, '../code'), git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a]).toString().trim();
  execFileSync('git', ['init', '-q', dir]); fs.mkdirSync(path.join(dir, 'app')); fs.writeFileSync(path.join(dir, 'app/version.js'), "module.exports = 'dev';"); fs.writeFileSync(path.join(dir, 'setup.sh'), 'from the branch');
  git('add', '.'); git('commit', '-qm', 'x'); execFileSync('git', ['-C', dir, 'archive', '--format=tar.gz', '--prefix=CMDvpn-dev/', '-o', path.join(s.root, '../dist/dev'), 'HEAD']);
  const version = 'dev ' + git('rev-parse', 'HEAD').slice(0, 12), o = { ...s.opt, code: s.opt.api.replace('releases', ''), apply: () => ran.push('x') };
  A.deepEqual(source(s.root), { repo: 'Cerothen/CMDvpn', branch: 'main' });
  await A.rejects(update({ ...o, branch: '../x' }), /not a branch name/);
  A.equal(await update({ ...o, branch: 'dev', check: true }), false); A.equal(source(s.root).branch, 'main', 'looking does not switch');
  A.equal(await update({ ...o, branch: 'dev' }), true); A.equal(s.read('app/version.js'), `module.exports = '${version}';\n`); A.equal(s.read('setup.sh'), 'from the branch'); A.equal(source(s.root).branch, 'dev');
  A.equal((await find({ ...o, from: source(s.root), current: version })).newer, false); A.equal(await update({ ...o, current: version }), false, 'stays on dev, which has nothing new'); A.equal(ran.length, 1);
  A.equal(await update({ ...o, current: version, branch: 'main' }), true, 'back to releases'); A.equal(source(s.root).branch, 'main'); A.match(s.read('setup.sh'), /Runs inside the container/);
});
