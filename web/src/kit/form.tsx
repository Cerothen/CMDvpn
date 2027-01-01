import { notifications } from '@mantine/notifications';
import { useBlocker } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../app/api';
import { useConfirm } from './Confirm';
import { t } from '../i18n';

export const saved = (message = t('common.saved')) => notifications.show({ message, color: 'green' });
export const failed = (e: unknown, title?: string) => notifications.show({ title, message: e instanceof Error ? e.message : String(e), color: 'red', autoClose: 10_000 });

/** What is wrong with each field, in words that say what to do. An empty text means it is fine. */
export type Rules<T> = Partial<Record<keyof T & string, (d: T) => string>>;

/**
 * One form. Nothing is marked while typing; a field is checked on leaving it, everything on Save, and an error
 * goes away as soon as its field changes. Errors from the gateway appear at the same fields.
 */
export function useForm<T extends object>(start: T, rules: Rules<T> = {}) {
  const [base, setBase] = useState(start), [d, setD] = useState(start);
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({}), [saving, setSaving] = useState(false);
  const dirty = JSON.stringify(d) !== JSON.stringify(base), latest = JSON.stringify(start), clean = useRef(true);
  clean.current = !dirty;
  // Changed somewhere else: follow it, unless something is being typed here.
  useEffect(() => { if (clean.current) { const s = JSON.parse(latest) as T; setBase(s); setD(s); } }, [latest]);

  const put = (x: Partial<T>) => { setD((o) => ({ ...o, ...x })); setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !(k in x)))); };
  /** <TextInput {...f.text('name')} /> */
  const text = (k: keyof T & string) => ({
    value: String(d[k] ?? ''), error: errors[k],
    onChange: (e: { currentTarget: { value: string } }) => put({ [k]: e.currentTarget.value } as Partial<T>),
    onBlur: () => { const v = d[k], wrong = v !== '' && rules[k]?.(d); if (wrong) setErrors((o) => ({ ...o, [k]: wrong })); },
  });
  const save = async (send: (d: T) => Promise<unknown>) => {
    const wrong: Record<string, string> = Object.fromEntries(Object.entries(rules).map(([k, r]) => [k, (r as (d: T) => string)(d)]).filter(([, m]) => m));
    if (Object.keys(wrong).length) {
      setErrors(wrong);
      notifications.show({ title: t('common.notSavedYet'), message: Object.values(wrong).slice(0, 5).map((m) => <div key={m}>{m}</div>), color: 'red', autoClose: 10_000 });
      return false;
    }
    setSaving(true);
    try { await send(d); setBase(d); setErrors({}); return true; } catch (e) {
      if (e instanceof ApiError && e.field && e.field in d) setErrors({ [e.field]: e.message });
      if (!(e instanceof Cancelled)) failed(e, t('common.notSavedYet'));
      return false;
    } finally { setSaving(false); }
  };
  const reset = (x: T) => { setBase(x); setD(x); setErrors({}); };
  return { d, base, set: put, text, errors, dirty, saving, save, reset };
}
/** The person said no to a question on the way. Not an error. */
export class Cancelled extends Error {}

/** For forms that are part of a page: leaving it with unsaved changes asks first. */
export function useUnsaved(dirty: boolean) {
  const confirm = useConfirm();
  useBlocker({
    disabled: !dirty, enableBeforeUnload: dirty,
    shouldBlockFn: async ({ current, next }) => current.pathname !== next.pathname && !(await confirm({ title: t('common.discardChanges'), body: t('common.youHaveUnsavedChangesThey'), confirmLabel: t('common.discardChanges2'), danger: true })),
  });
}
/** Runs something that needs no form, and says how it went. */
export async function act(run: () => Promise<unknown>, done?: string) {
  try { await run(); if (done) saved(done); return true; } catch (e) { failed(e); return false; }
}
