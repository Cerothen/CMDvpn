import ts from 'typescript';
import { expect, it } from 'vitest';
import en from '../locales/en.json';
import de from '../locales/de.json';
import i18n, { setLanguage } from '../i18n';
import { say } from './gateway';

const files = import.meta.glob(['../../../app/*.js', '!../../../app/{socks,http,pac,version,stats}.js'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
type Node = ts.Node;
const bare = (n: Node): Node => (ts.isParenthesizedExpression(n) ? bare(n.expression) : n);
const isText = (n: Node): boolean => ts.isStringLiteralLike(n) || ts.isTemplateExpression(n) || (ts.isParenthesizedExpression(n) && isText(n.expression)) || (ts.isConditionalExpression(n) && (isText(n.whenTrue) || isText(n.whenFalse)));
/** Every way a text can come out, with {} for what is filled in. */
function ways(node: Node): string[] {
  const n = bare(node);
  if (ts.isStringLiteralLike(n)) return [n.text];
  if (ts.isConditionalExpression(n)) return [...ways(n.whenTrue), ...ways(n.whenFalse)];
  if (!ts.isTemplateExpression(n)) return ['{}'];
  return n.templateSpans.reduce((out, s) => out.flatMap((a) => ways(s.expression).map((b) => a + b + s.literal.text)), [n.head.text]);
}
function textsOf(code: string) {
  const out = new Set<string>();
  const visit = (n: Node) => { if (isText(n) && !(n.parent && ts.isTemplateSpan(n.parent))) ways(n).forEach((x) => out.add(x)); ts.forEachChild(n, visit); };
  visit(ts.createSourceFile('x.js', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS));
  return [...out];
}
const shape = (s: string) => s.replace(/{{\w+}}/g, '{}');

/** English sentences that the page never shows: alerts, the terminal, what goes into configuration files, and names. */
const ELSEWHERE = [
  /^CMDvpn: /, /^CMDvpn {}, times in UTC$/, /^Ookla Speedtest through {}, DNS server/, /^Leak test "{}" started$/, /^Alerts to "/, /^{}\n/, /No VPN works, so clients/, /^All VPNs are down$/, /^A VPN works again$/, /is connected\. There was no VPN for/, /^The one before/, /^It is clearly (faster|better)\.$/, /^None of its VPNs is available, so /, /^It works again and is higher/, /^"{}" dropped: {}\.$/, /^Switched to "/, /^The last check found/, /^Possible leak found$/, /^Encrypted DNS does not work$/, /^Lookups (are blocked until it works again|go to {})\./, /^A leak test found a leak$/, /new devices? (is|are) waiting/, /^Version {} is (installed|out)$/, /^It (was|is) installed/, /^You can read what/, /^The automatic update failed$/, /^{}: {}$/, /^Device {}$/,
  /^Run this as root/, /^Web page on port/, /^Signed in with OIDC/, /^OIDC sign-in failed/, /^Password sign-in turned/, /^(Private|Public|Preshared)Key = /, /^(AllowedIPs|Endpoint|PersistentKeepalive|Address|DNS|MTU|ListenPort|FwMark) = /, /^Bearer /, /^CONNECT /, /^(Hetzner|Leaseweb), /, /^Ookla Speedtest$/, /^Google Chat$/, /^Microsoft Teams$/, /^Home Assistant$/,
  // only in the application log, which is in English
  /^The controller stopped: /, /^Connecting "{}" as /, /^DNS lookups go to {}, from/, /^DNS server {} did not answer \(/, /^Speed test of "/, /^Leak watch: {} checks passed$/, /^Settings: {} was/,
  // parts of longer ones that are in the catalogue whole
  /^Nothing blocks {} traffic/, /^The period of the data limit must be from 1 to {} {}s$/, /^Loading it again did not help$/, /^It was loaded again and is complete now$/, /^LEAK WATCH: possible leak$/, /^Scheduled leak check$/, /^Leak tests$/, /^(They have|It has) no internet until you approve/, /^<!doctype/,
];

it('knows every sentence that the gateway can say', () => {
  const known = new Set(Object.values(en.gw).map(shape));
  const sentences = Object.values(files).flatMap(textsOf).filter((x) => /^(["{}]*[A-Z<])[^\n]* /.test(x) && !ELSEWHERE.some((r) => r.test(x)));
  expect(sentences.length).toBeGreaterThan(300);
  expect([...new Set(sentences)].filter((x) => !known.has(shape(x)) && !known.has(shape(`${x}.`)))).toEqual([]);
});
it('shows messages in the language of the page, and leaves names alone', async () => {
  expect(say('Trying again')).toBe('Trying again');
  await setLanguage('de');
  expect(i18n.language).toBe('de');
  expect(say('Trying again')).toBe(de.gw.tryingAgain);
  expect(say('"Trying again" failed: Interrupted')).toContain('"Trying again"');
  expect(say('"Trying again" failed: Interrupted')).toContain(de.gw.interrupted);
  expect(say('The backup block is missing. The firewall rules are not loaded')).toBe(`${de.gw.theBackupBlockIsMissing}. ${de.gw.theFirewallRulesAreNot}`);
  expect(say('Group "TV" uses "Switzerland"')).toBe(de.gw.laneWhoUsesName.replace('{{who}}', de.gw.laneGroupName.replace('{{name}}', 'TV')).replace('{{name}}', 'Switzerland'));
  expect(say('Something it never heard of')).toBe('Something it never heard of');
  await setLanguage('en');
});
