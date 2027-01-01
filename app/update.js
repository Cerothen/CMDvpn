// Updates the gateway from inside the container, from GitHub. Run as root, as "update" or vpngw-update.
// On the branch main it installs releases. On any other branch it installs that branch's newest commit.
const crypto = require('crypto'), fs = require('fs'), path = require('path'), zlib = require('zlib'), { spawnSync } = require('child_process');
const REPO = 'Cerothen/CMDvpn';
// Where this gateway was installed from. install.sh writes it: "Cerothen/CMDvpn main".
const isBranch = b => /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(b) && !b.includes('..');
function source(root = path.join(__dirname, '..')) {
  let l = []; try { l = fs.readFileSync(path.join(root, 'source'), 'utf8').trim().split(/\s+/); } catch { /* the defaults below */ }
  return { repo: /^[\w.-]+\/[\w.-]+$/.test(l[0] || '') ? l[0] : REPO, branch: isBranch(l[1] || '') ? l[1] : 'main' };
}
// Without vpngw-alert: an update while the VPN is down can't install what that needs, and is no reason to undo it.
// A gateway installed from a package gets its updates as packages too, so the system's own list of what is installed stays right.
// Each has the release's file, and the commands to try to install it, the first without internet. {} is the file.
const PACKAGES = {
  deb: { file: 'cmdvpn.deb', put: [['dpkg', '-i', '{}'], ['apt-get', 'install', '-y', '-q', '--allow-downgrades', '{}']], test: ['dpkg', '-i', '--dry-run', '{}'] },
  rpm: { file: 'cmdvpn.rpm', put: [['rpm', '-U', '--oldpackage', '--replacepkgs', '{}'], ['dnf', 'install', '-y', '--nogpgcheck', '{}']], test: ['rpm', '-U', '--test', '--oldpackage', '--replacepkgs', '{}'] },
  arch: { file: 'cmdvpn.pkg.tar.zst', put: [['pacman', '-U', '--noconfirm', '{}']] },
  apk: { file: 'cmdvpn.apk', put: [['apk', 'add', '-q', '--no-network', '--allow-untrusted', '{}'], ['apk', 'add', '-q', '--allow-untrusted', '{}']] },
};
const kindOf = root => { try { const k = fs.readFileSync(path.join(root, 'package'), 'utf8').trim(); return PACKAGES[k] && k; } catch { return ''; } };
const SERVICES = ['lockdown', 'net', 'web', 'socks', 'ovpn', 'test', 'names'];

// Versions are dates (YYYY.MM.DD.HHmm, UTC) of fixed width, so they sort as text. Tags have a "v" in front.
const plain = tag => (/^v?(\d{4}\.\d{2}\.\d{2}\.\d{4})$/.exec(tag || '') || [])[1] || '';
const newest = (releases, pre) => releases.filter(r => !r.draft && plain(r.tag_name) && (pre || !r.prerelease))
  .sort((a, b) => (plain(a.tag_name) < plain(b.tag_name) ? 1 : -1))[0];

async function get(url, what) {
  let r;
  try { r = await fetch(url, { headers: { 'User-Agent': 'CMDvpn-update' }, signal: AbortSignal.timeout(300000) }); }
  catch (e) { throw new Error(`Could not reach GitHub for ${what} (${(e.cause && e.cause.message) || e.message}). The gateway only has internet while its VPN is connected.`); }
  if (!r.ok) throw new Error(`GitHub answered ${r.status} for ${what}.${r.status === 404 ? ' The repository may be private.' : ''}`);
  return Buffer.from(await r.arrayBuffer());
}

function run(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed`);
}
// Runs a version's setup.sh, then makes sure the services run and the full firewall is loaded.
function setup(root, offline) {
  run('bash', [path.join(root, 'setup.sh'), ...(offline ? ['--offline'] : [])]); running(root);
}
function running(root) {
  spawnSync('sleep', ['5']);
  if (kindOf(root) === 'apk') { if (spawnSync('sh', ['-c', 'rc-service cmdvpn status && [ -S /run/vpngw/control.sock ]']).status !== 0) throw new Error('cmdvpn did not start'); }
  else for (const s of SERVICES) if (spawnSync('systemctl', ['is-active', '-q', `vpngw-${s}`]).status !== 0) throw new Error(`vpngw-${s} did not start`);
  // Only the start-up lockdown is there until the controller has loaded the full rules. That takes seconds, or longer on a slow machine.
  for (let i = 0; spawnSync('nft', ['list', 'chain', 'inet', 'vpngw', 'guard'], { stdio: 'ignore' }).status !== 0; i++) { if (i >= 60) throw new Error('the firewall did not load'); spawnSync('sleep', ['1']); }
}

// Installs a package. Its own script then runs setup.sh.
function install(kind, file) {
  const p = PACKAGES[kind], fill = a => a.map(x => x === '{}' ? file : x), [first, ...more] = p.put;
  if (more.length && p.test && spawnSync(p.test[0], fill(p.test.slice(1))).status !== 0) return run(more[0][0], fill(more[0].slice(1)));
  const r = spawnSync(first[0], fill(first.slice(1)), { stdio: 'inherit' }); if (r.status === 0) return undefined;
  if (!more.length) throw new Error(`${first[0]} failed`);
  return run(more[0][0], fill(more[0].slice(1)));
}
// Keeps the package that is installed now, because going back must work without internet.
async function updatePackage({ kind, root, current, version, fetchFile, releases, log, after, keep = '/var/lib/cmdvpn', put = install, look = running }) {
  const { file } = PACKAGES[kind], kept = path.join(keep, 'installed', file), next = path.join(keep, 'next', file);
  fs.mkdirSync(path.dirname(kept), { recursive: true, mode: 0o755 }); fs.rmSync(path.dirname(next), { recursive: true, force: true }); fs.mkdirSync(path.dirname(next));
  const has = (() => { try { return fs.readFileSync(path.join(keep, 'installed/version'), 'utf8') === current && fs.existsSync(kept); } catch { return false; } })();
  if (!has) {
    const rel = releases.find(r => plain(r.tag_name) === current); if (!rel) throw new Error(`Version ${current} is no longer on GitHub, so this could not be undone if it failed. Nothing changed. Install the new package by hand`);
    fs.writeFileSync(kept, await fetchFile(rel, file)); fs.writeFileSync(path.join(keep, 'installed/version'), current);
  }
  fs.writeFileSync(next, await fetchFile(null, file));
  log(`Updating from ${current} to ${version}. Connections drop briefly.`);
  try { put(kind, next); look(root); if (after) await after(); }
  catch (e) {
    try { put(kind, kept); look(root); } catch (e2) { throw new Error(`The update failed: ${e.message}. Going back to ${current} also failed: ${e2.message}. The old package is ${kept}`); }
    throw new Error(`The update failed, so ${current} is back in place: ${e.message}.`);
  }
  fs.renameSync(next, kept); fs.writeFileSync(path.join(keep, 'installed/version'), version);
}

// What would be installed. newer: whether it is newer than this one.
async function find({ pre = false, to = '', from = source(), branch = from.branch, api = `https://api.github.com/repos/${from.repo}/releases?per_page=30`, code = `https://codeload.github.com/${from.repo}/tar.gz/refs/heads/`, current = require('./version') } = {}) {
  if (branch !== 'main' && !to && !pre) {
    const file = await get(code + branch, `the branch ${branch}`);
    // GitHub writes the commit at the start of the archive.
    const commit = (/ comment=([0-9a-f]{40})\n/.exec(zlib.gunzipSync(file).toString('latin1', 0, 2048)) || [])[1]; if (!commit) throw new Error(`The download of the branch ${branch} is damaged.`);
    const version = `${branch} ${commit.slice(0, 12)}`; return { file, version, newer: version !== current, notes: '', prerelease: false, recent: [] };
  }
  if (to && !plain(to)) throw new Error(`"${to}" is not a version. They look like v2026.12.27.1430.`);
  const releases = JSON.parse(await get(api, 'the list of releases'));
  const rel = to ? releases.find(r => !r.draft && plain(r.tag_name) === plain(to)) : newest(releases, pre);
  if (!rel) throw new Error(to ? `There is no release ${to}.` : pre ? 'There are no releases yet.' : 'There is no full release yet. Add --prerelease to include pre-releases.');
  const version = plain(rel.tag_name), text = r => String(r.body || '');
  // The page lists these. Going back to an older one is left to the command, so nobody who gets into the page can bring back an old flaw.
  const recent = releases.filter(r => !r.draft && plain(r.tag_name)).sort((a, b) => (a.tag_name < b.tag_name ? 1 : -1)).slice(0, 8).map(r => ({ version: plain(r.tag_name), prerelease: !!r.prerelease, notes: text(r).slice(0, 4000) }));
  return { recent, releases, rel, version, newer: !plain(current) || version > current, notes: rel.body || '', prerelease: !!rel.prerelease };
}
// found: what find() returned, if that was just done. after: a last test of the new version, which throws if it isn't good enough.
async function update({ check = false, root = '/opt/vpngw', current = require('./version'), apply = setup, log = console.log, found, after, ...o } = {}) {
  const from = o.from || source(root), branch = o.branch || from.branch;
  if (!isBranch(branch)) throw new Error(`"${branch}" is not a branch name.`);
  const kind = kindOf(root); if (kind && branch !== 'main') throw new Error('This gateway was installed from a package, and there are only packages of releases. Add --prerelease for the newest ones.');
  const { rel, releases, version, newer, file: ready } = found || await find({ ...o, from, branch, current });
  const remember = () => { if (branch !== from.branch) { fs.writeFileSync(path.join(root, 'source'), `${from.repo} ${branch}\n`); log(`Updates now come from ${branch}.`); } };
  if (!o.to && !newer) { log(`Version ${current} is up to date. The newest is ${version}.`); if (!check) remember(); return false; }
  if (check) { log(`Version ${version} is available. This is ${current}.`); return false; }

  // Everything is downloaded and checked before anything changes.
  const asset = (name, r = rel) => { const a = (r.assets || []).find(x => x.name === name); if (!a) throw new Error(`Release ${plain(r.tag_name)} has no ${name}.`); return get(a.browser_download_url, name); };
  if (kind) {
    const fetchFile = async (r, name) => {
      const [file, sums] = await Promise.all([asset(name, r || rel), asset('SHA256SUMS', r || rel)]), line = String(sums).split('\n').find(l => l.slice(66) === name) || '';
      if (crypto.createHash('sha256').update(file).digest('hex') !== line.slice(0, 64)) throw new Error('The download does not match its checksum. Nothing changed.'); return file;
    };
    await updatePackage({ kind, root, current, version, fetchFile, releases, log, after, ...o.pack }); log(`Updated to ${version}.`); return true;
  }
  const [file, sums] = ready ? [ready] : await Promise.all([asset('cmdvpn.tar.gz'), asset('SHA256SUMS')]);
  const want = (/^([0-9a-f]{64}) [ *]cmdvpn\.tar\.gz$/m.exec(String(sums)) || [])[1]; // a branch has no checksums
  if (!ready && (!want || crypto.createHash('sha256').update(file).digest('hex') !== want)) throw new Error('The download does not match its checksum. Nothing changed.');
  const tmp = fs.mkdtempSync(path.join(root, '.update-')); // on the same disk, so the swap below is a rename
  const parts = ['app', 'setup.sh'], swap = (from, dest) => { for (const p of parts) if (fs.existsSync(path.join(from, p))) fs.renameSync(path.join(from, p), path.join(dest, p)); };
  try {
    fs.writeFileSync(path.join(tmp, 'cmdvpn.tar.gz'), file);
    const next = path.join(tmp, 'new'); fs.mkdirSync(next);
    run('tar', ['-xzf', path.join(tmp, 'cmdvpn.tar.gz'), '--no-same-owner', '--strip-components=1', '-C', next]);
    const old = path.join(tmp, 'old'), bad = path.join(tmp, 'bad');
    if (!parts.every(p => fs.existsSync(path.join(next, p)))) throw new Error('The download is incomplete. Nothing changed.');
    if (ready) fs.writeFileSync(path.join(next, 'app/version.js'), `module.exports = '${version}';\n`);
    log(`Updating from ${current} to ${version}. Connections drop briefly.`);
    fs.mkdirSync(old); fs.mkdirSync(bad);
    swap(root, old);
    try { swap(next, root); apply(root, false); if (after) await after(); }
    catch (e) {
      swap(root, bad); swap(old, root);
      try { apply(root, true); } catch (e2) { throw new Error(`The update failed: ${e.message}. Going back to ${current} also failed: ${e2.message}. Look at: journalctl -u 'vpngw-*' -n 50`); }
      throw new Error(`The update failed, so ${current} is back in place: ${e.message}.`);
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  log(`Updated to ${version}.`); remember();
  return true;
}

const USAGE = `usage: update [--check] [--branch=NAME] [--prerelease] [--to VERSION]
  Installs the newest version from the branch this gateway was installed from.
  --check         only say whether there is a newer version
  --branch=NAME   switch to another branch: main for full releases, dev for the development version
  --prerelease    include pre-releases
  --to VERSION    install this version, even if it is older or already installed`;
if (require.main === module) {
  const o = {}, a = process.argv.slice(2);
  while (a.length) {
    const x = a.shift();
    if (x === '--check') o.check = true;
    else if (x.startsWith('--branch=')) o.branch = x.slice(9);
    else if (x === '--prerelease') o.pre = true;
    else if (x === '--to' && a.length) o.to = a.shift();
    else { console.error(USAGE); process.exit(x === '--help' ? 0 : 2); }
  }
  if (process.getuid() !== 0) { console.error('Run this as root.'); process.exit(1); }
  update(o).catch(e => { console.error(e.message); process.exit(1); });
}
module.exports = { find, newest, plain, source, update };
