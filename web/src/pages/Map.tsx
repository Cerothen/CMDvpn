import { Badge, Button, Card, Group, Stack, Switch, Text, UnstyledButton } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconDevices, IconStack2, IconWorld } from '@tabler/icons-react';
import { useState, type CSSProperties } from 'react';
import { useStatus } from '../app/api';
import { useEditor } from '../kit/EditorStack';
import { t } from '../i18n';
import { BOX, inUse, layout, leftOf, mapOf, NARROW, trace, WIDTH, type Look, type Node } from './mapData';

const COLOR: Record<Look, string> = { use: 'green', ready: 'blue', wait: 'yellow', bad: 'red', idle: 'gray' };
const LEGEND = (): [Look, string][] => [['use', t('common.inUse')], ['ready', t('map.standingBy')], ['wait', t('common.connecting')], ['bad', t('map.doesntWork')], ['idle', t('map.notInUse')]];
const COLUMNS = () => [[t('common.clients'), IconDevices], [t('map.groups'), IconStack2], [t('nav.vpns'), IconWorld]] as const;

/** The chosen one in words, so that nothing depends on telling the colours apart. */
function Chosen({ n, onClose }: { n: Node; onClose: () => void }) {
  const editor = useEditor();
  return (
    <Card withBorder p="sm" className="ui-map-chosen" role="status">
      <Group justify="space-between" gap="xs">
        <div style={{ flex: '1 1 220px', minWidth: 0 }}><Group gap="xs"><Text fw={600} style={{ overflowWrap: 'anywhere' }}>{n.name}</Text><Badge variant="light" tt="none" color={COLOR[n.look]}>{n.word}</Badge></Group><Text size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>{n.about}</Text></div>
        <Group gap="xs">{n.kind !== 'group' && <Button size="compact-sm" variant="light" onClick={() => editor.open(n.kind, n.id)}>{t('common.edit')}</Button>}<Button size="compact-sm" variant="subtle" onClick={onClose}>{t('map.showAll')}</Button></Group>
      </Group>
    </Card>
  );
}

/** Which client goes through which VPN. It only shows: links are changed in the editors. */
export function Map() {
  const s = useStatus(), [picked, setPicked] = useState(''), [over, setOver] = useState(''), [only, setOnly] = useState(false), width = useMediaQuery('(max-width: 48em)') ? NARROW : WIDTH;
  const all = mapOf(s), map = only ? inUse(all) : all, draw = layout(map, width), chosen = map.nodes.find((n) => n.key === picked), at = map.nodes.some((n) => n.key === over) ? over : chosen?.key;
  const lit = at ? trace(map, at) : null;
  if (!s.profiles.length && !s.clients.length) return <Card withBorder><Text size="sm" c="dimmed" ta="center" py="md">{t('map.nothingYet')}</Text></Card>;
  return (
    <Stack>
      <Group justify="space-between"><Text size="sm" c="dimmed">{t('map.chooseOne')}</Text><Switch label={t('map.onlyInUse')} checked={only} onChange={(e) => setOnly(e.currentTarget.checked)} /></Group>
      <Card withBorder style={{ overflow: 'visible' }}>
        <Group gap="md" mb="md">{LEGEND().map(([look, label]) => <Group key={look} gap={6} wrap="nowrap"><svg width={28} height={6} aria-hidden><line x1={0} x2={28} y1={3} y2={3} className="ui-map-wire" data-look={look} /></svg><Text size="xs">{label}</Text></Group>)}</Group>
        <div className="ui-map-row">{COLUMNS().map(([label, Icon]) => <Group key={label} gap={6} wrap="nowrap" style={{ width: `${width}%` }}><Icon size={16} /><Text size="sm" fw={600} truncate>{label}</Text></Group>)}</div>
        <div style={{ position: 'relative', height: draw.height }}>
          <svg className="ui-map-wires" viewBox={`0 0 100 ${draw.height}`} preserveAspectRatio="none" aria-hidden>
            {draw.paths.map(({ wire, d }) => <path key={`${wire.from} ${wire.to}`} d={d} className="ui-map-wire" data-look={wire.look} data-many={(draw.paths.length > 40 && wire.from.startsWith('group:')) || undefined} data-dim={(lit && !lit.lines.has(wire)) || undefined} />)}
          </svg>
          {map.nodes.map((n) => {
            const { column, y } = draw.at[n.key], style: CSSProperties = { left: `${leftOf(column, width)}%`, width: `${width}%`, top: y, height: BOX };
            return (
              <UnstyledButton key={n.key} className="ui-map-node" data-look={n.look} data-dim={(lit && !lit.on.has(n.key)) || undefined} style={style} title={n.name} aria-label={`${n.name}, ${n.word}`} aria-pressed={n.key === picked}
                onClick={() => setPicked(n.key === picked ? '' : n.key)} onPointerEnter={(e) => { if (e.pointerType === 'mouse') setOver(n.key); }} onPointerLeave={() => setOver('')}>
                <Text size="sm" fw={600} truncate lh={1.3}>{n.name}</Text><Text size="xs" c="dimmed" truncate>{n.word}</Text>
              </UnstyledButton>
            );
          })}
        </div>
      </Card>
      {chosen && <Chosen n={chosen} onClose={() => setPicked('')} />}
    </Stack>
  );
}
