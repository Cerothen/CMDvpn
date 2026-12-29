import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import 'mantine-datatable/styles.css';
import '@fontsource/outfit/600.css';
import './app.css';
import { Center, Loader } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { createRoot } from 'react-dom/client';
import { useTranslation } from 'react-i18next';
import { connect, useLive } from './app/api';
import { Login } from './app/Login';
import { router } from './app/router';
import { ThemeProvider } from './app/theme';
import { ABOVE_WINDOWS } from './app/themes';
import { ConfirmProvider } from './kit/Confirm';
import { chosenLanguage, setLanguage, t } from './i18n';
import { HelpProvider } from './help/help';

const queries = new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, retry: 1 } } });

function App() {
  const { phase, status } = useLive();
  if (phase === 'out') return <Login />;
  if (!status) return <Center mih="100dvh" style={{ background: 'var(--app-page)' }}><Loader type="dots" aria-label={t('common.connectingToTheGateway')} /></Center>;
  return <RouterProvider router={router} />;
}

/** In another language everything is drawn anew, because texts are looked up while drawing. */
function Pages() {
  const { i18n } = useTranslation();
  return <ConfirmProvider key={i18n.language}><HelpProvider><App /></HelpProvider></ConfirmProvider>;
}

// The page appears once its language is there.
void Promise.all([setLanguage(chosenLanguage()), connect()]).then(() => createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queries}>
    <ThemeProvider>
      <Notifications position="top-right" zIndex={ABOVE_WINDOWS + 100} />
      <Pages />
    </ThemeProvider>
  </QueryClientProvider>,
));
