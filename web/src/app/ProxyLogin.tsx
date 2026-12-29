import { Button, Group, Modal, Stack, Text } from '@mantine/core';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { Copy, Line } from '../kit/parts';
import type { Login } from './api';
import { t } from '../i18n';

const Ctx = createContext<(l: Login) => void>(() => {});
/** Shows a new proxy login. This is the only time its password is known. */
export const useShowLogin = () => useContext(Ctx);

export function LoginCard({ children }: { children: ReactNode }) {
  const [login, setLogin] = useState<Login | null>(null);
  return (
    <Ctx.Provider value={setLogin}>
      {children}
      <Modal opened={!!login} onClose={() => setLogin(null)} title={t('proxyLogin.proxyLogin')} centered zIndex={1000} closeOnClickOutside={false} closeButtonProps={{ 'aria-label': t('common.close') }}>
        <Stack gap="sm">
          <Text size="sm">{t('common.copyThePasswordNowIt')}</Text>
          <Line label={t('common.socks5Proxy')}><Copy value={login?.address ?? ''} label={t('proxyLogin.theAddress')} /></Line>
          <Line label={t('common.username')}><Copy value={login?.user ?? ''} label={t('common.theUsername')} /></Line>
          <Line label={t('common.password')}><Copy value={login?.pass ?? ''} label={t('common.thePassword')} /></Line>
          <Group justify="flex-end"><Button onClick={() => setLogin(null)}>{t('common.done')}</Button></Group>
        </Stack>
      </Modal>
    </Ctx.Provider>
  );
}
