import { Alert, Button, Card, Center, Group, PasswordInput, Stack, Text, Title } from '@mantine/core';
import { useEffect, useState } from 'react';
import { api, connect } from './api';
import { Logo } from './Logo';

export function Login() {
  const [password, setPassword] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false), [sso, setSso] = useState(false);
  useEffect(() => { document.title = 'Sign in · CMDvpn'; api<{ oidc: boolean }>('methods').then((m) => setSso(m.oidc)).catch(() => {}); }, []);
  const enter = async () => {
    setBusy(true); setError('');
    try { await api('login', { password }); await connect(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Center mih="100dvh" p="md" style={{ background: 'var(--app-page)' }}>
      <Card withBorder shadow="md" padding="xl" w={400} maw="100%">
        <form onSubmit={(e) => { e.preventDefault(); void enter(); }}>
          <Stack>
            <Group gap="sm" wrap="nowrap"><Logo size={40} /><div><Title order={3}>CMDvpn</Title><Text size="sm" c="dimmed">Sign in to your VPN gateway</Text></div></Group>
            {error && <Alert color="red" role="alert">{error}</Alert>}
            <PasswordInput label="Password" autoComplete="current-password" autoFocus value={password} onChange={(e) => { setPassword(e.currentTarget.value); setError(''); }} />
            <Button type="submit" loading={busy} disabled={!password}>Sign in</Button>
            {sso && <Button variant="default" component="a" href="/oidc/start">Use single sign-on</Button>}
          </Stack>
        </form>
      </Card>
    </Center>
  );
}
