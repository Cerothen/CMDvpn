import { Alert, Box, Button, Card, Center, Group, PasswordInput, Stack, Text, Title } from '@mantine/core';
import { useEffect, useState } from 'react';
import { api, connect } from './api';
import { Logo } from './Logo';
import { t } from '../i18n';
import { HelpLink } from '../help/help';

export function Login() {
  const [password, setPassword] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false), [ways, setWays] = useState<{ oidc: boolean; password: boolean } | null>(null);
  useEffect(() => { document.title = t('login.signInCmdvpn'); api<{ oidc: boolean; password: boolean }>('methods').then(setWays).catch(() => setWays({ oidc: false, password: true })); }, []);
  const enter = async () => {
    setBusy(true); setError('');
    try { await api('login', { password }); await connect(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Center mih="100dvh" p="md" style={{ background: 'var(--app-page)' }}>
      <Card withBorder shadow="md" padding="xl" w={400} maw="100%">
        <form onSubmit={(e) => { e.preventDefault(); void enter(); }}>
          <Stack>
            <Group gap="sm" wrap="nowrap" align="flex-start"><Logo size={40} /><div><Title order={3}>{t('login.cmdvpn')}</Title><Text size="sm" c="dimmed">{t('login.signInToYourVpn')}</Text></div><Box ml="auto"><HelpLink to="sign-in.md" icon /></Box></Group>
            {error && <Alert color="red" role="alert">{error}</Alert>}
            {ways?.password && <><PasswordInput label={t('common.password')} autoComplete="current-password" autoFocus value={password} onChange={(e) => { setPassword(e.currentTarget.value); setError(''); }} />
            <Button type="submit" loading={busy} disabled={!password}>{t('login.signIn')}</Button></>}
            {ways?.oidc && <Button variant={ways.password ? 'default' : 'filled'} component="a" href="/oidc/start">{t('login.useSingleSignOn')}</Button>}
            {ways && !ways.password && <Text size="xs" c="dimmed">{t('login.passwordSignInIsTurned')}</Text>}
          </Stack>
        </form>
      </Card>
    </Center>
  );
}
