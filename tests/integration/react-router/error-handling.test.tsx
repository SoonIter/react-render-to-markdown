import type { ReactNode } from 'react';
import {
  Outlet,
  type RouteObject,
  ScrollRestoration,
  useLoaderData,
  useRouteError,
} from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { renderRoute } from './helpers';

describe('Integration - React Router error handling', () => {
  it('rejects with the original error even when the route defines an errorElement', async () => {
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    try {
      const renderError = new Error('MDX component failed during SSG-MD');
      const BrokenPage = (): ReactNode => {
        throw renderError;
      };
      const ErrorPage = () => {
        const error = useRouteError();
        return (
          <main>
            <h1>Something went wrong</h1>
            <p>{String(error)}</p>
          </main>
        );
      };

      const routes: RouteObject[] = [
        {
          element: (
            <>
              <Outlet />
              <ScrollRestoration />
            </>
          ),
          children: [
            {
              path: '*',
              element: <BrokenPage />,
              errorElement: <ErrorPage />,
            },
          ],
        },
      ];

      await expect(renderRoute(routes, '/broken')).rejects.toBe(renderError);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('rejects when an error occurs in the root layout route (defaultErrorElement)', async () => {
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    try {
      const layoutError = new Error('Root layout failed');
      const BrokenLayout = (): ReactNode => {
        throw layoutError;
      };

      const routes: RouteObject[] = [
        {
          element: <BrokenLayout />,
          children: [
            {
              path: '*',
              element: <p>Child</p>,
            },
          ],
        },
      ];

      await expect(renderRoute(routes, '/')).rejects.toBe(layoutError);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('rejects non-Error thrown values caught by a route errorElement', async () => {
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    try {
      const BrokenPage = (): ReactNode => {
        throw 'non-error route failure';
      };

      const routes: RouteObject[] = [
        {
          path: '*',
          element: <BrokenPage />,
          errorElement: <p>Error fallback</p>,
        },
      ];

      await expect(renderRoute(routes, '/non-error')).rejects.toBe(
        'non-error route failure',
      );
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('rejects when the route errorElement itself throws', async () => {
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    try {
      const fallbackError = new Error('ErrorRoute itself crashed');
      const BrokenPage = (): ReactNode => {
        throw new Error('Initial page error');
      };
      const BrokenErrorPage = (): ReactNode => {
        throw fallbackError;
      };

      const routes: RouteObject[] = [
        {
          element: <Outlet />,
          children: [
            {
              path: '*',
              element: <BrokenPage />,
              errorElement: <BrokenErrorPage />,
            },
          ],
        },
      ];

      await expect(renderRoute(routes, '/double-fault')).rejects.toBe(
        fallbackError,
      );
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('isolates route failures during concurrent multi-route rendering', async () => {
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    try {
      const boom = new Error('Route /bad failed');
      const Page = () => {
        const { slug } = useLoaderData() as { slug: string };
        if (slug === 'bad') {
          throw boom;
        }
        return (
          <main>
            <h1>Page {slug}</h1>
          </main>
        );
      };

      const createRoutes = (): RouteObject[] => [
        {
          path: '/:slug',
          loader: ({ params }) => ({ slug: params.slug ?? '' }),
          element: <Page />,
          errorElement: <p>Fallback</p>,
        },
      ];

      const results = await Promise.allSettled([
        renderRoute(createRoutes(), '/first'),
        renderRoute(createRoutes(), '/bad'),
        renderRoute(createRoutes(), '/second'),
      ]);

      expect(results[0]).toEqual({
        status: 'fulfilled',
        value: '# Page first\n\n',
      });
      expect(results[1]).toEqual({
        status: 'rejected',
        reason: boom,
      });
      expect(results[2]).toEqual({
        status: 'fulfilled',
        value: '# Page second\n\n',
      });
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });
});
