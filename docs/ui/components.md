<!-- docs/ui/components.md -->
# Components

Look here before writing one, and open a source file only to change it. A test fails if something in `src/kit` is missing here. One line each: what it is for, then how it is used.

| Need | Use |
| --- | --- |
| List page of a kind, with New, open, delete, *Used by* | `ItemList` `<ItemList kind="login" text rows columns={[…]} uses={(x) => usesOf(s, 'login', x.id)} onRemove />`; `uses` left out if nothing links to it, `builtIn` for rows that can't be deleted, `canOpen` if some of those have a window |
| Any other table | `DataTable` `<DataTable rows id name columns onOpen actions onBulkDelete />`. A column: `key, title, value, render?, filter?: 'text' \| 'select', card?: 'title' \| 'badge' \| 'line'` |
| Form state, checks and saving | `useForm` `const f = useForm(start, rules)`; `f.d`, `f.set({…})`, `f.text('name')`, `f.save(send)`. `useUnsaved` asks before leaving a page with changes |
| Do something at the gateway and say how it went | `act` `await act(() => api('…'), t('common.deleted'))`; `saved` and `failed` only say it |
| Save at the bottom right of a settings card | `SaveBar` `<SaveBar f={f} save={…} />` |
| Editor window with header, path, help, Save | `EditorWindow` `<EditorWindow title dirty saving onSave footer? />` |
| Make an editor known to all others | `registerEditor` `registerEditor('login', LoginEditor)`; `editorKinds` lists them |
| Open an editor from anywhere | `useEditor` `useEditor().open('login', id)`; `null` as id makes a new one, `onSaved` gets the new id |
| Holds the open editors (once, in the shell) | `EditorStack` |
| Field for one linked item | `PickLink` `<PickLink kind label value onChange options none? newLabel? />` |
| Several linked items | `LinkList` `<LinkList kind value onChange options ordered? empty? extra? />`; `ordered` if their order counts, `fixed` in an option if it can't be opened |
| Where an item is used | `UsedBy` `<UsedBy uses={usesOf(s, 'client', id)} />` |
| Cards in an order that can be dragged | `SortableCards` `<SortableCards items onMove>{(x, i, parts) => …}</SortableCards>` |
| Question before deleting or losing something | `useConfirm` `if (await confirm({ title, body, list?, confirmLabel, danger? }))`; `ConfirmProvider` once, around the app |
| Mark a setting or field for Ctrl+K | `Option` `<Option id="mac">…</Option>`, the id also in `tree.tsx`; `WantedOption` carries the one to show |
| (i) on a field | `info` of `src/help/help.tsx`: `<TextInput {...info(t('…'), t('about.…'))} />` |
| **?** that opens an article | `HelpLink` of `src/help/help.tsx`: `<HelpLink to="vpns.md#hot-spare" />` |
| Dates and numbers | functions of `src/app/format.ts`: `dateTime`, `size`, `mbps`, `ago`, `duration` |
| A sentence of the gateway in the person's language | `say` of `src/app/gateway.ts` |
| Bars for each day or hour | `Columns` `<Columns bars series format label />` |
| Label left, value right, in a card | `Line` `<Line label={t('…')}>value</Line>` |
| Two lines in one cell, the second small | `Two` `<Two sub="…">text</Two>` |
| A value to copy | `Copy` `<Copy value label? />` |
| Terminal commands to copy, over several lines | `CopyBlock` `<CopyBlock value />` |

**Straight from Mantine:** buttons, text fields, `Select`, `Switch`, `Checkbox`, `SegmentedControl`, `Card`, `Fieldset`, `Stack`, `Group`, `SimpleGrid`, `Alert`, `Badge`, `Tabs`, `Menu`. **Not in pages:** `Modal`, `Drawer`, `Table`, `MultiSelect`, `TagsInput`; ESLint refuses them there.
