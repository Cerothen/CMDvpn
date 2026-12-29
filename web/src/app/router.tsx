import { createRootRoute, createRoute, createRouter, redirect } from '@tanstack/react-router';
import { HelpPage } from '../help/HelpPage';
import { PageView, Shell } from './Shell';

const root = createRootRoute({ component: Shell });
const index = createRoute({ getParentRoute: () => root, path: '/', beforeLoad: () => { throw redirect({ to: '/$page', params: { page: 'dashboard' } }); } });
const page = createRoute({ getParentRoute: () => root, path: '/$page', component: PageView });
const tab = createRoute({ getParentRoute: () => root, path: '/$page/$tab', component: PageView });
const help = createRoute({ getParentRoute: () => root, path: '/help', component: HelpPage });
const article = createRoute({ getParentRoute: () => root, path: '/help/$', component: HelpPage });
export const router = createRouter({ routeTree: root.addChildren([index, help, article, page, tab]) });
declare module '@tanstack/react-router' { interface Register { router: typeof router } }
