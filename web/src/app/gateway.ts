/**
 * The gateway writes its messages in English, for its log, the terminal and alerts. Here they are shown in the language of
 * the page: `gw` in the catalogues holds each sentence, with {{holes}} for what changes in it.
 */
import i18n, { t } from '../i18n';
import en from '../locales/en.json';

interface Known { key: string; is: RegExp; holes: { name: string; /** A name that someone chose: never translated. */ quoted: boolean }[] }
const plain = new Map<string, string>(), known: Known[] = [];
for (const [key, text] of Object.entries(en.gw)) {
  if (!text.includes('{{')) { plain.set(text, key); continue; }
  const holes: Known['holes'] = [];
  const is = text.split(/({{\w+}})/).map((part, i, all) => {
    if (i % 2 === 0) return part.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
    holes.push({ name: part.slice(2, -2), quoted: all[i - 1].endsWith('"') });
    return '([^]+?)';
  }).join('');
  known.push({ key, is: new RegExp(`^${is}$`), holes });
}
// The most exact one first.
const fixed = (k: Known) => k.is.source.replaceAll('([^]+?)', '').length;
known.sort((a, b) => fixed(b) - fixed(a) || b.holes.length - a.holes.length);

function look(text: string): string | null {
  const same = plain.get(text) ?? (text.endsWith('.') ? undefined : plain.get(`${text}.`));
  if (same) return t(`gw.${same}`);
  for (const k of known) {
    const m = k.is.exec(text);
    if (m) return t(`gw.${k.key}`, Object.fromEntries(k.holes.map((h, i) => [h.name, h.quoted ? m[i + 1] : say(m[i + 1])])));
  }
  return null;
}
const seen = new Map<string, string>();
/** A message of the gateway in the language of the page. One it doesn't know stays as it is. */
export function say(text: string): string {
  if (!text || i18n.language === 'en') return text;
  const key = `${i18n.language} ${text}`, had = seen.get(key);
  if (had !== undefined) return had;
  // Several findings arrive as one text, with a full stop between them.
  const now = look(text) ?? text.split(/(\. |\n)/).map((part, i) => (i % 2 ? part : look(part) ?? part)).join('');
  if (seen.size > 2000) seen.clear();
  seen.set(key, now);
  return now;
}
