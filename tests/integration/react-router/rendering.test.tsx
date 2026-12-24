import {
  Outlet,
  type RouteObject,
  ScrollRestoration,
  useLoaderData,
  useLocation,
} from 'react-router';
import { describe, expect, it } from 'vitest';
import { renderRoute } from './helpers';

describe('Integration - React Router rendering', () => {
  it('renders nested routes with loader data, Outlet, and ScrollRestoration', async () => {
    const Page = () => {
      const data = useLoaderData() as { title: string; body: string };
      const { pathname } = useLocation();
      return (
        <article>
          <h1>{data.title}</h1>
          <p>{data.body}</p>
          <p>Path: {pathname}</p>
        </article>
      );
    };

    const routes: RouteObject[] = [
      {
        element: (
          <>
            <Outlet />
            <ScrollRestoration storageKey="test-scroll" />
          </>
        ),
        children: [
          {
            path: '/guide/:slug',
            loader: async ({ params }) => ({
              title: `Guide: ${params.slug}`,
              body: 'Rendered via StaticRouterProvider.',
            }),
            element: <Page />,
          },
        ],
      },
    ];

    const markdown = await renderRoute(routes, '/guide/ssg-md');
    expect(markdown).toBe(
      '# Guide: ssg-md\n\nRendered via StaticRouterProvider.\n\nPath: /guide/ssg-md\n\n',
    );
  });

  it('renders multiple routes concurrently with isolated loader data and locations', async () => {
    const Page = () => {
      const { slug } = useLoaderData() as { slug: string };
      const { pathname } = useLocation();
      return (
        <main>
          <h1>{`Page ${slug}`}</h1>
          <p>{pathname}</p>
        </main>
      );
    };

    const createRoutes = (): RouteObject[] => [
      {
        path: '/docs/:slug',
        loader: async ({ params }) => ({ slug: params.slug ?? '' }),
        element: <Page />,
      },
    ];

    const [a, b] = await Promise.all([
      renderRoute(createRoutes(), '/docs/intro'),
      renderRoute(createRoutes(), '/docs/api'),
    ]);

    expect(a).toBe('# Page intro\n\n/docs/intro\n\n');
    expect(b).toBe('# Page api\n\n/docs/api\n\n');
  });
});
