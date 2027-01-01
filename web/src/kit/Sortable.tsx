import { closestCenter, DndContext, KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ActionIcon, Card, Stack } from '@mantine/core';
import { IconArrowDown, IconArrowUp, IconGripVertical } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { t } from '../i18n';

export interface SortParts { /** Left out while the order can't be changed. */ handle?: ReactNode; arrows?: ReactNode }
interface Item { id: string; name: string }
/** Cards in an order that counts, moved by dragging, with the arrows or with the keyboard. Without onMove the order is fixed. */
export function SortableCards<T extends Item>({ items, onMove, small, children }: { items: T[]; /** For links in an editor. */ small?: boolean; onMove?: (from: number, to: number) => void; children: (item: T, at: number, parts: SortParts) => ReactNode }) {
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 4 } }), useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const at = (id: unknown) => items.findIndex((x) => x.id === id);
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={(e) => { if (e.over && e.over.id !== e.active.id) onMove?.(at(e.active.id), at(e.over.id)); }}>
      <SortableContext items={items.map((x) => x.id)} strategy={verticalListSortingStrategy}>
        <Stack gap={small ? 6 : 'xs'}>{items.map((x, i) => <Row key={x.id} small={small} item={x} at={i} last={i === items.length - 1} onMove={onMove}>{(parts) => children(x, i, parts)}</Row>)}</Stack>
      </SortableContext>
    </DndContext>
  );
}
function Row({ item, at, last, small, onMove, children }: { item: Item; small?: boolean; at: number; last: boolean; onMove?: (from: number, to: number) => void; children: (parts: SortParts) => ReactNode }) {
  const drag = useSortable({ id: item.id, disabled: !onMove }), name = item.name;
  const parts: SortParts = !onMove ? {} : {
    handle: <ActionIcon variant="subtle" color="gray" {...drag.attributes} {...drag.listeners} ref={drag.setActivatorNodeRef} aria-label={t('vpns.dragToAnotherPlace', { name })} style={{ cursor: 'grab', touchAction: 'none' }}><IconGripVertical size={16} /></ActionIcon>,
    arrows: <><ActionIcon variant="subtle" disabled={!at} bg="transparent" bd="none" onClick={() => onMove(at, at - 1)} aria-label={t('vpns.moveUp', { name })}><IconArrowUp size={16} /></ActionIcon>
      <ActionIcon variant="subtle" disabled={last} bg="transparent" bd="none" onClick={() => onMove(at, at + 1)} aria-label={t('vpns.moveDown', { name })}><IconArrowDown size={16} /></ActionIcon></>,
  };
  return <Card ref={drag.setNodeRef} withBorder padding={small ? 'xs' : 'sm'} style={{ transform: CSS.Translate.toString(drag.transform), transition: drag.transition, zIndex: drag.isDragging ? 1 : undefined, position: 'relative', opacity: drag.isDragging ? .8 : 1 }}>{children(parts)}</Card>;
}
