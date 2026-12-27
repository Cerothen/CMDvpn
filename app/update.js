// Updates the gateway from inside the container, from a release on GitHub. Run as root, through vpngw-update.
const crypto = require('crypto'), fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const API = 'https://api.github.com/repos/Cerothen/CMDvpn/releases?per_page=30';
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
  run('bash', [path.join(root, 'setup.sh'), ...(offline ? ['--offline'] : [])]);
  spawnSync('sleep', ['5']);
  // An older version that is put back has no "names".
  for (const s of SERVICES) if (fs.existsSync(path.join(root, 'app/names.js')) || s !== 'names') if (spawnSync('systemctl', ['is-active', '-q', `vpngw-${s}`]).status !== 0) throw new Error(`vpngw-${s} did not start`);
  if (spawnSync('nft', ['list', 'chain', 'inet', 'vpngw', 'guard']).status !== 0) throw new Error('the firewall did not load');
}

// The release that would be installed. newer: whether it is newer than this one.
async function find({ pre = false, to = '', api = API, current = require('./version') } = {}) {
  if (to && !plain(to)) throw new Error(`"${to}" is not a version. They look like v2026.12.27.1430.`);
  const releases = JSON.parse(await get(api, 'the list of releases'));
  const rel = to ? releases.find(r => !r.draft && plain(r.tag_name) === plain(to)) : newest(releases, pre);
  if (!rel) throw new Error(to ? `There is no release ${to}.` : pre ? 'There are no releases yet.' : 'There is no full release yet. Add --prerelease to include pre-releases.');
  const version = plain(rel.tag_name);
  return { rel, version, newer: !plain(current) || version > current, notes: rel.body || '', prerelease: !!rel.prerelease };
}
async function update({ pre = false, to = '', check = false, api = API, root = '/opt/vpngw', current = require('./version'), apply = setup, log = console.log } = {}) {
  const { rel, version, newer } = await find({ pre, to, api, current });
  if (!to && !newer) { log(`Version ${current} is up to date. The newest release is ${version}.`); return false; }
  if (check) { log(`Version ${version} is available. This is ${current}.`); return false; }

  // Everything is downloaded and checked before anything changes.
  const asset = name => { const a = (rel.assets || []).find(x => x.name === name); if (!a) throw new Error(`Release ${version} has no ${name}.`); return get(a.browser_download_url, name); };
  const [file, sums] = await Promise.all([asset('cmdvpn.tar.gz'), asset('SHA256SUMS')]);
  const want = (/^([0-9a-f]{64}) [ *]cmdvpn\.tar\.gz$/m.exec(sums.toString()) || [])[1];
  if (!want || crypto.createHash('sha256').update(file).digest('hex') !== want) throw new Error('The download does not match its checksum. Nothing changed.');
  const tmp = fs.mkdtempSync(path.join(root, '.update-')); // on the same disk, so the swap below is a rename
  const parts = ['app', 'setup.sh'], swap = (from, dest) => { for (const p of parts) if (fs.existsSync(path.join(from, p))) fs.renameSync(path.join(from, p), path.join(dest, p)); };
  try {
    fs.writeFileSync(path.join(tmp, 'cmdvpn.tar.gz'), file);
    run('tar', ['-xzf', path.join(tmp, 'cmdvpn.tar.gz'), '--no-same-owner', '-C', tmp]);
    const next = path.join(tmp, 'cmdvpn'), old = path.join(tmp, 'old'), bad = path.join(tmp, 'bad');
    if (!parts.every(p => fs.existsSync(path.join(next, p)))) throw new Error('The release is incomplete. Nothing changed.');
    log(`Updating from ${current} to ${version}. Connections drop briefly.`);
    fs.mkdirSync(old); fs.mkdirSync(bad);
    swap(root, old);
    try { swap(next, root); apply(root, false); }
    catch (e) {
      swap(root, bad); swap(old, root);
      try { apply(root, true); } catch (e2) { throw new Error(`The update failed: ${e.message}. Going back to ${current} also failed: ${e2.message}. Look at: journalctl -u 'vpngw-*' -n 50`); }
      throw new Error(`The update failed, so ${current} is back in place: ${e.message}.`);
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  log(`Updated to ${version}.`);
  return true;
}

const USAGE = `usage: vpngw-update [--check] [--prerelease] [--to VERSION]
  --check         only say whether there is a newer version
  --prerelease    include pre-releases
  --to VERSION    install this version, even if it is older or already installed`;
if (require.main === module) {
  const o = {}, a = process.argv.slice(2);
  while (a.length) {
    const x = a.shift();
    if (x === '--check') o.check = true;
    else if (x === '--prerelease') o.pre = true;
    else if (x === '--to' && a.length) o.to = a.shift();
    else { console.error(USAGE); process.exit(x === '--help' ? 0 : 2); }
  }
  if (process.getuid() !== 0) { console.error('Run this as root.'); process.exit(1); }
  update(o).catch(e => { console.error(e.message); process.exit(1); });
}
module.exports = { find, newest, plain, update };
