import { Button, Card, createTheme, InputWrapper, Modal, NavLink, Notification, Popover, Tooltip, type MantineColorsTuple } from '@mantine/core';

export interface ThemeDef { id: string; name: string; scheme: 'light' | 'dark'; primary: string; page: string; surface: string }

const own: Record<'main' | 'clay', MantineColorsTuple> = {
  main: ['#e6f4f2', '#c8e6e1', '#9dd2ca', '#6dbab0', '#3fa196', '#14827a', '#0a6b63', '#08584f', '#07493f', '#073f3b'],
  clay: ['#fff0ea', '#ffdccf', '#ffbba3', '#ff9c78', '#f77f52', '#d8602f', '#b84a24', '#9a3c1b', '#7e3116', '#652711'],
};
/** Greys of the dark theme in the main hue: text, borders, fields and cards. */
const NIGHT: MantineColorsTuple = ['#e3efec', '#c6d9d5', '#96b2ad', '#6f8f8a', '#1f514c', '#174641', '#0f3a36', '#0a312e', '#062824', '#041d1a'];

/** The first is the light default, the second the dark one. */
export const THEMES: ThemeDef[] = [
  { id: 'temple', name: 'Temple', scheme: 'light', primary: 'main', page: '#f8f4e9', surface: '#fffdf7' },
  { id: 'graphite', name: 'Graphite', scheme: 'dark', primary: 'gray', page: '#161616', surface: '#202020' },
  { id: 'marble', name: 'Marble', scheme: 'light', primary: 'main', page: '#edf4f2', surface: '#ffffff' },
  { id: 'terracotta', name: 'Terracotta', scheme: 'light', primary: 'clay', page: '#faeee6', surface: '#fffaf6' },
  { id: 'dark', name: 'Dark', scheme: 'dark', primary: 'main', page: '#1a1b1e', surface: '#25262b' },
  { id: 'light', name: 'Light', scheme: 'light', primary: 'main', page: '#f8f9fa', surface: '#ffffff' },
  { id: 'midnight', name: 'Midnight', scheme: 'dark', primary: 'indigo', page: '#0b1020', surface: '#131a2e' },
  { id: 'nightfall', name: 'Nightfall', scheme: 'dark', primary: 'main', page: '#052522', surface: '#0a312e' },
  { id: 'forest', name: 'Forest', scheme: 'dark', primary: 'green', page: '#0f1a14', surface: '#16261d' },
  { id: 'plum', name: 'Plum', scheme: 'dark', primary: 'grape', page: '#1a1020', surface: '#25182d' },
  { id: 'ember', name: 'Ember', scheme: 'dark', primary: 'orange', page: '#1c1210', surface: '#2a1b17' },
  { id: 'paper', name: 'Paper', scheme: 'light', primary: 'dark', page: '#f4f1ea', surface: '#fffdf8' },
  { id: 'sky', name: 'Sky', scheme: 'light', primary: 'cyan', page: '#eef6fb', surface: '#ffffff' },
  { id: 'sage', name: 'Sage', scheme: 'light', primary: 'teal', page: '#eef3ee', surface: '#fbfdfb' },
  { id: 'sand', name: 'Sand', scheme: 'light', primary: 'yellow', page: '#f6f0e4', surface: '#fffcf5' },
  { id: 'rose', name: 'Rose', scheme: 'light', primary: 'pink', page: '#fbeff1', surface: '#fffafb' },
];
export const themeById = (id: string | undefined, dark: boolean) => THEMES.find((t) => t.id === id) ?? THEMES[dark ? 1 : 0];

const SYSTEM = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const HEADING = `"Outfit", ${SYSTEM}`;
/** Windows go up to 1000. Lists, menus and hints open from them, so they lie above. */
export const ABOVE_WINDOWS = 1100;

export const mantineTheme = (t: ThemeDef) => createTheme({
  colors: t.id === 'nightfall' ? { ...own, dark: NIGHT } : own,
  primaryColor: t.primary,
  autoContrast: !(t.primary in own),
  ...(t.primary in own ? { primaryShade: { light: 6, dark: 5 } as const } : {}),
  // Mantine's own shade of grey would make main buttons, the active tab and switched-on switches vanish on Graphite.
  ...(t.primary === 'gray' ? { primaryShade: 5 as const } : {}),
  defaultRadius: 'md',
  radius: { md: '10px', lg: '16px' },
  fontFamily: SYSTEM,
  headings: { fontFamily: HEADING, fontWeight: '600' },
  components: {
    Button: Button.extend({ styles: { label: { fontWeight: 600 } } }),
    Card: Card.extend({ defaultProps: { radius: 'lg' } }),
    Modal: Modal.extend({ defaultProps: { radius: 'lg' }, styles: { title: { fontFamily: HEADING, fontWeight: 600 } } }),
    NavLink: NavLink.extend({ styles: { root: { borderRadius: 'var(--mantine-radius-md)' } } }),
    Notification: Notification.extend({ defaultProps: { closeButtonProps: { 'aria-label': 'Close' } } }),
    InputWrapper: InputWrapper.extend({ defaultProps: { inputWrapperOrder: ['label', 'input', 'description', 'error'] } }),
    Popover: Popover.extend({ defaultProps: { zIndex: ABOVE_WINDOWS } }), // selects, menus and date pickers too
    Tooltip: Tooltip.extend({ defaultProps: { zIndex: ABOVE_WINDOWS } }),
  },
});

/** Mantine paints cards, header, sidebar and windows with --mantine-color-body. */
export function applyThemeVars(t: ThemeDef, root = document.documentElement) {
  root.style.setProperty('--mantine-color-body', t.surface);
  root.style.setProperty('--app-page', t.page);
  // Mantine's tonal colours are nearly black for a colour this deep on a dark ground.
  const tint = t.scheme === 'dark' ? { '': 'rgba(63, 161, 150, .2)', '-hover': 'rgba(63, 161, 150, .3)', '-color': own.main[1] } : { '': '', '-hover': '', '-color': '' };
  // Grey badges would be black holes on a coloured dark ground.
  root.style.setProperty('--mantine-color-gray-light', t.scheme === 'dark' ? 'rgba(255, 255, 255, .1)' : '');
  root.style.setProperty('--mantine-color-gray-light-color', t.scheme === 'dark' ? 'var(--mantine-color-dark-0)' : '');
  for (const [k, v] of Object.entries(tint)) root.style.setProperty(`--mantine-color-main-light${k}`, v);
}
