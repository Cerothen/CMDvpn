import { Alert, Button, Card, Group, Menu, NativeSelect, SegmentedControl, Stack, Switch, Text, Textarea, TextInput, Title } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useState } from 'react';
import { api, refresh, useStatus, type Status, type TriedDns } from '../app/api';
import { say } from '../app/gateway';
import { ago, agoMid, number } from '../app/format';
import { info } from '../help/help';
import { act, saved, useForm, useUnsaved } from '../kit/form';
import { Option } from '../kit/Option';
import { Line, Two } from '../kit/parts';
import { t } from '../i18n';

const IP = /^(\d{1,3}\.){3}\d{1,3}$/, SECURE = /^(tls|https|quic):\/\/[^\s/]+\S*$/i;
const split = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean);

/** A DNS choice while it is edited. '' is automatic, or for a client the setting for everyone. */
export interface DnsDraft { kind: '' | 'vpn' | 'plain' | 'secure'; text: string }
export const fromDns = (v: string): DnsDraft => (!v ? { kind: '', text: '' } : v === 'vpn' ? { kind: 'vpn', text: '' } : { kind: v.includes('://') ? 'secure' : 'plain', text: v });
export const toDns = (d: DnsDraft) => (d.kind === '' || d.kind === 'vpn' ? d.kind : d.text.trim());
export const dnsError = (d: DnsDraft) => (d.kind === 'plain' ? (IP.test(d.text.trim()) ? '' : t('lookups.enterAnIp')) : d.kind === 'secure' ? (!split(d.text).length || !split(d.text).every((x) => SECURE.test(x)) ? t('lookups.enterAnAddress') : split(d.text).length > 3 ? t('lookups.upToThree') : '') : '');
/** In a few words, for lists. */
export const dnsText = (v: string) => (!v ? t('lookups.sameAsEveryone') : v === 'vpn' ? t('lookups.vpnsOwn') : v);

type How = 'tls' | 'https' | 'quic';
/** Public servers, with the kinds of encryption that each offers. */
const KNOWN: { name: string; at: Partial<Record<How, string>> }[] = [
  { name: 'Quad9', at: { tls: 'tls://dns.quad9.net', https: 'https://dns.quad9.net/dns-query', quic: 'quic://dns.quad9.net' } },
  { name: 'Cloudflare', at: { tls: 'tls://one.one.one.one', https: 'https://cloudflare-dns.com/dns-query' } },
  { name: 'AdGuard', at: { tls: 'tls://dns.adguard-dns.com', https: 'https://dns.adguard-dns.com/dns-query', quic: 'quic://dns.adguard-dns.com' } },
  { name: 'Google', at: { tls: 'tls://dns.google', https: 'https://dns.google/dns-query' } },
  { name: 'Control D', at: { tls: 'tls://p0.freedns.controld.com', https: 'https://freedns.controld.com/p0' } },
];
const HOW: Record<How, string> = { tls: 'TLS', https: 'HTTPS', quic: 'QUIC' };

/** Which DNS server: for everyone, or for one client. */
export function DnsPick({ value, error, client = false, onChange }: { value: DnsDraft; error?: string; client?: boolean; onChange: (d: DnsDraft) => void }) {
  const connected = useStatus().state === 'connected', [tried, setTried] = useState<{ of: string; list: TriedDns[] } | null>(null), [busy, setBusy] = useState(false), [was, setWas] = useState<Partial<Record<DnsDraft['kind'], string>>>({});
  const { kind, text } = value, known = KNOWN.find((k) => Object.values(k.at).includes(text.trim())), how = known && (Object.keys(known.at) as How[]).find((h) => known.at[h] === text.trim());
  const turn = (to: DnsDraft['kind']) => { setWas((x) => ({ ...x, [kind]: text })); onChange({ kind: to, text: was[to] ?? (to === 'secure' ? KNOWN[0].at.tls! : '') }); };
  const attempt = async () => { setBusy(true); await act(async () => setTried({ of: text, list: (await api<{ results: TriedDns[] }>('tryDns', { dns: text.trim() })).results })); setBusy(false); };
  const label = client ? t('lookups.dnsOfThisClient') : t('settings.dnsServerThroughTheVpn');
  return (
    <Stack gap="xs">
      <NativeSelect {...info(label, client ? t('about.clientDns') : t('about.vpnDns'))} value={kind} onChange={(e) => turn(e.currentTarget.value as DnsDraft['kind'])}
        data={[{ value: '', label: client ? t('lookups.sameAsEveryone') : t('lookups.automatic') }, ...(client ? [{ value: 'vpn', label: t('lookups.vpnsOwn') }] : []), { value: 'secure', label: t('lookups.encrypted') }, { value: 'plain', label: t('lookups.unencrypted') }]} />
      {kind === 'plain' && <TextInput label={t('lookups.serverAddress')} placeholder="9.9.9.9" value={text} error={error} onChange={(e) => onChange({ kind, text: e.currentTarget.value })} />}
      {kind === 'secure' && <>
        <Group align="flex-end" gap="sm">
          <NativeSelect label={t('common.provider')} style={{ flex: '1 1 180px' }} value={known?.name ?? ''} data={[...KNOWN.map((k) => k.name), { value: '', label: t('lookups.another') }]}
            onChange={(e) => { const k = KNOWN.find((x) => x.name === e.currentTarget.value); onChange({ kind, text: k ? k.at[how ?? 'tls'] ?? k.at.tls! : '' }); }} />
          {known && <SegmentedControl aria-label={t('lookups.encryption')} value={how} onChange={(h) => onChange({ kind, text: known.at[h as How]! })} data={(Object.keys(HOW) as How[]).map((h) => ({ value: h, label: HOW[h], disabled: !known.at[h] }))} />}
        </Group>
        <TextInput label={t('lookups.serverAddress')} description={t('lookups.howToWriteIt')} placeholder="tls://dns.example.com" value={text} error={error} onChange={(e) => onChange({ kind, text: e.currentTarget.value })} />
      </>}
      {(kind === 'plain' || kind === 'secure') && <Group gap="sm"><Button variant="light" size="xs" loading={busy} disabled={!connected || !!dnsError(value)} onClick={() => void attempt()}>{t('lookups.tryIt')}</Button>{!connected && <Text size="xs" c="dimmed">{t('lookups.connectToTry')}</Text>}</Group>}
      {tried && tried.of === text && <div role="status">{tried.list.map((r) => <Text key={r.server} size="sm" c={r.ok ? 'green' : 'red'} style={{ overflowWrap: 'anywhere' }}>{r.ok ? t('lookups.answers', { server: r.server, ms: number(r.ms) }) : t('lookups.fails', { server: r.server, error: say(r.error) })}</Text>)}</div>}
    </Stack>
  );
}

/** A failure as the DNS service reports it: the server, a colon and what is wrong. */
export const dnsFailure = (x: string) => { const i = x.indexOf(': '); return i < 0 ? say(x) : t('lookups.fails', { server: x.slice(0, i), error: say(x.slice(i + 2)) }); };
/** Where lookups of everyone go now, for the status cards. */
export function lookupsNow(s: Status) {
  const d = s.dns;
  if (!d.upstream) return t('settings.nowhereTheyAreBlockedWhile');
  if (d.secure) return d.secure.ok === false ? t('lookups.nowhereItFails') : d.secure.server ? t('lookups.encryptedTo', { server: d.secure.server }) : t('lookups.startingWith', { server: d.secure.servers.join(', ') });
  return d.silent ? t('settings.fromBecauseDoesntAnswer', { upstream: d.upstream, source: say(d.source), silent: d.silent }) : t('settings.from', { upstream: d.upstream, source: say(d.source) });
}
/** Encrypted servers that fail: lookups are blocked then, and not sent in the clear. */
export const DnsTrouble = () => {
  const { failing } = useStatus().dns;
  return failing.length ? <Alert color="red" title={t('lookups.encryptedDnsFails')}><Text size="sm" style={{ overflowWrap: 'anywhere' }}>{t('lookups.blockedUntilItWorks', { error: failing.map(dnsFailure).join('. ') })}</Text></Alert> : null;
};

/** Lists that many people use. Each is fetched from where its makers publish it. */
const LISTS = () => [
  { name: t('lookups.listThreats'), url: 'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/ips/tif.txt' },
  { name: t('lookups.listAttackers'), url: 'https://raw.githubusercontent.com/stamparm/ipsum/master/levels/3.txt' },
  { name: t('lookups.listAds'), url: 'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/adblock/pro.txt' },
];
export function Blocklists() {
  const s = useStatus(), b = s.dns.block;
  const f = useForm({ lists: b.lists.map(({ name, url, on }) => ({ name, url, on })), own: b.own, allow: b.allow }, { lists: (d) => (d.lists.every((l) => /^https:\/\/\S+$/i.test(l.url.trim())) ? '' : t('lookups.listsStartWithHttps')) });
  useUnsaved(f.dirty);
  const put = (i: number, x: Partial<(typeof f.d.lists)[number]>) => f.set({ lists: f.d.lists.map((l, j) => (j === i ? { ...l, ...x } : l)) }), add = (l: { name: string; url: string }) => f.set({ lists: [...f.d.lists, { ...l, on: true }] });
  const more = LISTS().filter((l) => !f.d.lists.some((x) => x.url === l.url)), waiting = b.lists.some((l) => l.on && !l.t && !l.error);
  return (
    <Card withBorder>
      <Title order={5} mb={4}>{t('lookups.blocklists')}</Title>
      <Stack gap="sm" maw={716}>
        <Text size="sm" c="dimmed">{t('lookups.blocklistsAre')}</Text>
        {b.on && <Stack gap={6} maw={560}>
          <Line label={t('lookups.entriesInUse')}>{waiting && !b.entries ? t('lookups.beingFetched') : number(b.entries)}</Line>
          <Line label={t('lookups.blockedSinceTheStart')}>{number(b.count)}</Line>
        </Stack>}
        <Option id="blocklists"><Stack gap="sm">
          {f.d.lists.map((l, i) => { const now = b.lists.find((x) => x.url === l.url.trim()); return (
            <Card key={i} withBorder p="sm"><Stack gap="xs">
              <Group justify="space-between" wrap="nowrap"><Switch label={l.name || t('lookups.newList')} checked={l.on} onChange={(e) => put(i, { on: e.currentTarget.checked })} /><Button size="compact-sm" variant="subtle" color="red" style={{ flexShrink: 0 }} onClick={() => f.set({ lists: f.d.lists.filter((_, j) => j !== i) })} aria-label={t('lookups.removeList', { name: l.name || l.url })}>{t('common.remove')}</Button></Group>
              <Group gap="sm" align="flex-start"><TextInput style={{ flex: '1 1 160px' }} label={t('common.name')} maxLength={60} value={l.name} onChange={(e) => put(i, { name: e.currentTarget.value })} /><TextInput style={{ flex: '3 1 260px' }} label={t('common.address')} placeholder="https://lists.example.com/ips.txt" value={l.url} onChange={(e) => put(i, { url: e.currentTarget.value })} /></Group>
              {now && now.on && <Text size="xs" c={now.error ? 'orange' : 'dimmed'}>{[now.t ? t('lookups.listHas', { n: number(now.n), t: agoMid(now.t) }) : now.error ? '' : t('lookups.beingFetched'), now.error && say(now.error)].filter(Boolean).join(' · ')}</Text>}
            </Stack></Card>); })}
          {f.errors.lists && <Text size="xs" c="var(--mantine-color-error)" role="alert">{f.errors.lists}</Text>}
          <Group gap="xs">
            <Menu position="bottom-start"><Menu.Target><Button variant="light" leftSection={<IconPlus size={16} />}>{t('lookups.addAList')}</Button></Menu.Target>
              <Menu.Dropdown>{more.map((l) => <Menu.Item key={l.url} onClick={() => add(l)}>{l.name}</Menu.Item>)}<Menu.Item onClick={() => add({ name: '', url: '' })}>{t('lookups.anotherList')}</Menu.Item></Menu.Dropdown></Menu>
            {b.lists.some((l) => l.on) && <Button variant="light" disabled={s.state !== 'connected'} onClick={() => void act(async () => { await api('refreshLists'); await refresh(); }, t('lookups.listsAreFetchedAgain'))}>{t('lookups.fetchNow')}</Button>}
          </Group>
        </Stack></Option>
        <Option id="blockOwn"><Textarea {...info(t('lookups.alsoBlock'), t('about.blockOwn'))} description={t('lookups.oneOnEachLine')} placeholder={'203.0.113.0/24\nads.example.com'} autosize minRows={2} maxRows={10} spellCheck={false} {...f.text('own')} /></Option>
        <Option id="blockAllow"><Textarea {...info(t('lookups.neverBlock'), t('about.blockAllow'))} description={t('lookups.hostnamesOneOnEachLine')} placeholder="example.com" autosize minRows={2} maxRows={10} spellCheck={false} {...f.text('allow')} /></Option>
      </Stack>
      <Group justify="flex-end" mt="md"><Button disabled={!f.dirty} loading={f.saving} onClick={() => void f.save(async (d) => { await api('blocklists', d); await refresh(); saved(); })}>{t('common.save')}</Button></Group>
      {b.recent.length > 0 && <>
        <Title order={6} mt="md" mb="xs">{t('lookups.recentlyBlocked')}</Title>
        <Stack gap="xs" maw={716}>{b.recent.slice(0, 10).map((r) => (
          <Group key={`${r.t} ${r.name} ${r.client}`} justify="space-between" wrap="nowrap" gap="sm"><div style={{ minWidth: 0 }}><Two sub={[r.ip && t('lookups.leadsTo', { ip: r.ip }), r.own ? t('lookups.yourOwnEntry') : r.list, r.client].filter(Boolean).join(' · ')}><Text size="sm" style={{ overflowWrap: 'anywhere' }}>{r.name}</Text></Two></div><Text size="xs" c="dimmed" ta="right">{ago(r.t)}</Text></Group>))}</Stack>
      </>}
    </Card>
  );
}
