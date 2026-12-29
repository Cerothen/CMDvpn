## 13. Recipes

**List page.** `Stack` › row with extras left and *New* right › table. No card around the table.

**Settings page.** One card per topic, or one card with fieldsets. A dimmed sentence at the top says what the page is for. *Save* is at the bottom right of the card and disabled until something changed.

**Report page.** Row with who and from/to dates (the last 7 days at first) › fieldset per table › report table.

**Status card.** Name with colour dot, one tonal action at the top right, then lines with the label dimmed on the left and the value on the right, bars where a share matters, and a row of `compact-xs` text buttons at the bottom.

**Waiting for an answer.** One card, one line per request with its facts joined by " · ", *Approve* filled and *Deny* outlined at the end. One press answers it.

**Sign-in.** Illustration or plain page, a 400 px card in the middle with logo, name, title and fields. Errors in a red `Alert` above the fields.

**First run.** While there is nothing, the dashboard shows three numbered steps, each with an *Open* button.

**A new kind of thing**

1. Copy `src/pages/Ports.tsx`, about 70 lines. It uses `ItemList` and `useForm`, so only what is special about the kind is left to write.
2. Give it columns, a form (or tabs), its checks, and its `kind.*` texts in all four languages.
3. Register its editor with `registerEditor`, so every other editor can open and create it.
4. Put its list, its kind and the options of its editor on the map, with a *Used by* column in the list.
5. Link it: `PickLink` or `LinkList` in each editor that refers to it.
6. Write its article in `docs/guide/`, add it to `index.md`, and name it in `topics.ts` for its page and editor.
7. Give unclear fields an (i).
