import { Fieldset, Stack, Switch, Text } from '@mantine/core';
import { useStatus, type Way } from '../app/api';
import { info } from '../help/help';
import { Option } from '../kit/Option';
import { t } from '../i18n';

/** How a client may connect: one switch for each way. known: it has an IP or MAC address. */
export function WayFields({ ways, set, error, known }: { ways: Way[]; set: (ways: Way[]) => void; error?: string; known: boolean }) {
  const { socks, http } = useStatus().settings;
  const all: { way: Way; label: string; /** Why it doesn't work now, although it is on. */ note: string }[] = [
    { way: 'gateway', label: t('ways.gateway'), note: known ? '' : t('ways.needsAnAddress') },
    { way: 'socks', label: t('common.socks5Proxy'), note: socks.enabled ? '' : t('ways.offForEveryone') },
    { way: 'http', label: t('common.httpProxy'), note: http.enabled ? '' : t('ways.offForEveryone') },
  ];
  return (
    <Option id="ways">
      <Fieldset legend={info(t('ways.waysToConnect'), t('about.ways')).label}>
        <Stack gap="xs">
          {all.map((w) => <Switch key={w.way} label={w.label} description={ways.includes(w.way) && w.note} checked={ways.includes(w.way)} onChange={(e) => set(e.currentTarget.checked ? [...ways, w.way] : ways.filter((x) => x !== w.way))} />)}
          {error && <Text size="xs" c="red">{error}</Text>}
        </Stack>
      </Fieldset>
    </Option>
  );
}
