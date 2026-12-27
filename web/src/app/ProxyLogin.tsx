import { Button, Group, Modal, Stack, Text } from '@mantine/core';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { Copy, Line } from '../kit/parts';
import type { Login } from './api';

const Ctx = createContext<(l: Login) => void>(() => {});
/** Shows a new proxy login. This is the only time its password is known. */
export const useShowLogin = () => useContext(Ctx);

export function LoginCard({ children }: { children: ReactNode }) {
  const [login, setLogin] = useState<Login | null>(null);
  return (
    <Ctx.Provider value={setLogin}>
      {children}
      <Modal opened={!!login} onClose={() => setLogin(null)} title="Proxy login" centered zIndex={1000} closeOnClickOutside={false} closeButtonProps={{ 'aria-label': 'Close' }}>
        <Stack gap="sm">
          <Text size="sm">Copy the password now. It isn't shown again, but you can make a new one later.</Text>
          <Line label="SOCKS5 proxy"><Copy value={login?.address ?? ''} label="the address" /></Line>
          <Line label="Username"><Copy value={login?.user ?? ''} label="the username" /></Line>
          <Line label="Password"><Copy value={login?.pass ?? ''} label="the password" /></Line>
          <Group justify="flex-end"><Button onClick={() => setLogin(null)}>Done</Button></Group>
        </Stack>
      </Modal>
    </Ctx.Provider>
  );
}
