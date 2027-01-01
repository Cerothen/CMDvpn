import { Box, Button, FileButton, Group, Text } from '@mantine/core';
import { IconFileUpload } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import { api, refresh, useStatus, type Status, type Vpn } from '../app/api';
import { useConfirm } from '../kit/Confirm';
import { act, failed } from '../kit/form';
import { PickLink, type Choice } from '../kit/Links';
import { info } from '../help/help';
import { t } from '../i18n';
import { say } from '../app/gateway';

/** What the VPN list and the VPN editors share. */
export const KIND = { wireguard: 'WireGuard', openvpn: 'OpenVPN' };
export const failedNote = (list: string[]) => failed(list.map(say).join('. '), t('vpns.someLinesInTheFile'));

export function useRemoveVpns() {
  const confirm = useConfirm(), s = useStatus();
  return async (list: Vpn[]) => {
    const n = list.length, one = n === 1, used = list.find((v) => v.current), left = s.profiles.some((v) => v.enabled && !list.some((x) => x.id === v.id));
    const again = one ? t('vpns.youCanAddItsFile') : t('vpns.youCanAddTheFiles');
    const cut = used && [one ? t('vpns.itIsInUse') : t('vpns.isInUse', { name: used.name }), left ? t('vpns.anotherVpnTakesOverAnd') : t('vpns.noOtherVpnIsSwitched')].join(' ');
    const ok = await confirm({
      title: one ? t('vpns.deleteTheVpn', { name: list[0].name }) : t('vpns.deleteVpns', { n }), body: <>{cut && <Text size="sm" mb="xs">{cut}</Text>}{again}</>,
      ...(one ? {} : { listTitle: t('vpns.theseAreDeleted'), list: [...list.slice(0, 10).map((v) => v.name), ...(n > 10 ? [t('statistics.andMore', { n: n - 10 })] : [])] }), confirmLabel: one ? t('common.delete') : t('vpns.deleteVpns2', { n }), danger: true,
    });
    return ok && act(async () => { await api('removeProfiles', { ids: list.map((v) => v.id) }); await refresh(); }, one ? t('common.deleted') : t('vpns.vpnsDeleted', { n }));
  };
}

export const MAX_FILE = 100_000, tooLarge = () => t('vpns.thatFileIsTooLarge');
export const nameFrom = (file: string) => file.replace(/\.\w+$/, '').slice(0, 60);
/** Where VPN files are dropped or chosen. */
export function DropFiles({ many, onFiles, children }: { many: boolean; onFiles: (files: File[]) => void; children: ReactNode }) {
  const [over, setOver] = useState(false), take = (x: FileList | File[] | File | null) => { const l = !x ? [] : x instanceof File ? [x] : [...x]; if (l.length) onFiles(l); };
  const label = many ? t('vpns.chooseFiles') : t('common.chooseFile'), accept = '.conf,.ovpn,.txt', button = (p: { onClick: () => void }) => <Button {...p} variant="light" size="compact-sm" leftSection={<IconFileUpload size={14} />}>{label}</Button>;
  return (
    <Box onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files); }}
      p="md" style={{ border: `1px dashed ${over ? 'var(--mantine-primary-color-filled)' : 'var(--mantine-color-default-border)'}`, borderRadius: 'var(--mantine-radius-md)' }}>
      <Group justify="space-between">
        <Text size="sm">{children}</Text>
        {many ? <FileButton multiple onChange={take} accept={accept}>{button}</FileButton> : <FileButton onChange={take} accept={accept}>{button}</FileButton>}
      </Group>
    </Box>
  );
}

/** The speed test providers that a VPN can be linked to. */
export const providerChoices = (s: Status): Choice[] => s.speed.sources.map((x) => ({ value: x.id, label: x.name, fixed: x.builtIn && x.kind !== 'ookla' }));

/** The saved login a VPN uses, or its own. */
export function LoginPick({ own, value, error, onChange }: { /** Whether a VPN can have a login that isn't saved. */ own?: boolean; value: string; error?: string; onChange: (login: string) => void }) {
  const s = useStatus();
  return <PickLink kind="login" {...info(own ? t('vpns.login') : t('vpns.loginForAllOfThem'), t('about.savedLogin'))} none={own ? t('vpns.onlyForThisVpn') : undefined} placeholder={s.logins.length ? t('vpns.chooseASavedLogin') : t('vpns.noSavedLoginsYet')} options={s.logins.map((l) => ({ value: l.id, label: l.name, hint: l.user }))} value={value} error={error} onChange={onChange} />;
}

