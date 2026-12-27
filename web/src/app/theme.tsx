import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { MantineProvider } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { applyThemeVars, mantineTheme, themeById } from './themes';

interface Choice { /** '' follows the device. */ chosen: string; choose: (id: string) => void; /** Wears a theme until it is called with null. */ preview: (id: string | null) => void }
const Ctx = createContext<Choice>({ chosen: '', choose: () => {}, preview: () => {} });
export const useThemeChoice = () => useContext(Ctx);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const dark = useMediaQuery('(prefers-color-scheme: dark)', undefined, { getInitialValueInEffect: false });
  const [chosen, setChosen] = useState(() => localStorage.getItem('theme') ?? ''), [tried, preview] = useState<string | null>(null);
  const th = themeById((tried ?? chosen) || undefined, !!dark), theme = useMemo(() => mantineTheme(th), [th]);
  useEffect(() => { applyThemeVars(th); }, [th]);
  const api = useMemo(() => ({ chosen, preview, choose: (id: string) => { if (id) localStorage.setItem('theme', id); else localStorage.removeItem('theme'); setChosen(id); preview(null); } }), [chosen]);
  return <Ctx.Provider value={api}><MantineProvider theme={theme} forceColorScheme={th.scheme}>{children}</MantineProvider></Ctx.Provider>;
}
