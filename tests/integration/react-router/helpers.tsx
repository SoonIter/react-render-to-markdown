import {
  type RouteObject,
  StaticRouterProvider,
  createStaticHandler,
  createStaticRouter,
} from 'react-router';
import { renderToMarkdownString } from '../../../src/index';

export async function renderRoute(routes: RouteObject[], pathname: string) {
  const { query, dataRoutes } = createStaticHandler(routes);
  const context = await query(new Request(`http://rspress.local${pathname}`));
  if (context instanceof Response) {
    throw new Error(`Unexpected response: ${context.status}`);
  }
  const router = createStaticRouter(dataRoutes, context);
  return renderToMarkdownString(
    <StaticRouterProvider router={router} context={context} hydrate={false} />,
  );
}
