import { expect, it } from 'vitest';
import { editorKinds } from '../kit/EditorStack';
import { kinds, tree, views } from './tree';

const code = Object.values(import.meta.glob('../pages/**/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>).join('\n');
const unique = (l: string[]) => [...new Set(l)].sort();
/** An id can be on several pages, such as a data limit. */
const inCode = unique([...code.matchAll(/<Option id="([\w-]+)"/g)].map((m) => m[1]));
const inTree = unique([...tree.flatMap((g) => g.pages).flatMap((p) => [p, ...(p.tabs ?? [])]), ...kinds].flatMap((x) => x.options ?? []).map((o) => o.id));

it('maps every option that is on a page or in an editor, and no other', () => expect(inTree).toEqual(inCode));
it('maps every kind of window (leak results, their logs and editing several items at once belong to their page)', () => expect(unique([...kinds, ...views].map((k) => k.id))).toEqual(unique(editorKinds().filter((k) => !['event', 'leak', 'testLog', 'watchfound', 'vpnbulk', 'clientbulk'].includes(k)))));
