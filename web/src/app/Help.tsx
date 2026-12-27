import { Accordion, Drawer, List, Stack, Text } from '@mantine/core';
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { help } from '../text';

const Ctx = createContext<{ open: (id: string) => void }>({ open: () => {} });
/** useHelp().open('vpns') opens that topic over the work, so nothing typed is lost. */
export const useHelp = () => useContext(Ctx);

export function HelpTopics({ start }: { start?: string }) {
  return (
    <Accordion variant="separated" radius="md" defaultValue={start} key={start}>
      {help.map((h) => (
        <Accordion.Item key={h.id} value={h.id}>
          <Accordion.Control><Text fw={600} size="sm">{h.title}</Text></Accordion.Control>
          <Accordion.Panel><Stack gap="xs" maw={860}>{h.text.length === 1 ? <Text size="sm">{h.text[0]}</Text> : <List size="sm" spacing="xs">{h.text.map((t, i) => <List.Item key={i}>{t}</List.Item>)}</List>}</Stack></Accordion.Panel>
        </Accordion.Item>
      ))}
    </Accordion>
  );
}
export function HelpProvider({ children }: { children: ReactNode }) {
  const [at, setAt] = useState(''), [opened, setOpened] = useState(false);
  const api = useMemo(() => ({ open: (id: string) => { setAt(id); setOpened(true); } }), []);
  return (
    <Ctx.Provider value={api}>
      {children}
      <Drawer opened={opened} onClose={() => setOpened(false)} position="right" title="Help" zIndex={900} closeButtonProps={{ 'aria-label': 'Close help' }}><HelpTopics start={at} /></Drawer>
    </Ctx.Provider>
  );
}
