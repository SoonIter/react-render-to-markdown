import { setImmediate } from 'node:timers/promises';
import React, {
  Suspense,
  createContext,
  use,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { renderToMarkdownString } from '../../../src/index';

describe('Integration - realistic document rendering and concurrency', () => {
  it('renders a complex MDX-like page combining Context, external store, Suspense, code blocks, tables, and task lists without client side effects', async () => {
    const calls: string[] = [];
    const SiteContext = createContext({ name: 'Docs', lang: 'en' });

    const asyncSnippet = new Promise<string>((resolve) =>
      setTimeout(() => resolve('const ready = true;\n'), 10),
    );

    class InteractiveWidget extends React.Component<{
      children: React.ReactNode;
    }> {
      componentDidMount() {
        calls.push('widget-mount');
        window.addEventListener('scroll', () => {});
      }
      componentWillUnmount() {
        calls.push('widget-unmount');
      }
      render() {
        return (
          <section
            ref={(el) => {
              calls.push('widget-ref');
              el?.getBoundingClientRect();
            }}
          >
            {this.props.children}
          </section>
        );
      }
    }

    const AsyncCode = () => {
      const code = use(asyncSnippet);
      return (
        <pre data-lang="ts" data-title="demo.ts">
          <code>{code}</code>
        </pre>
      );
    };

    const StoreBadge = () => {
      const mode = useSyncExternalStore(
        () => {
          calls.push('store-subscribe');
          window.addEventListener('storage', () => {});
          return () => {};
        },
        () => 'client',
        () => 'ssr',
      );
      return <strong>{mode}</strong>;
    };

    const Page = () => {
      const site = useContext(SiteContext);
      const handleRef = useRef<{ focus: () => void } | null>(null);

      useEffect(() => {
        calls.push('page-effect');
        document.title = site.name;
      }, [site.name]);

      useLayoutEffect(() => {
        calls.push('page-layout-effect');
      }, []);

      useImperativeHandle(handleRef, () => {
        calls.push('page-imperative');
        return { focus: () => window.focus() };
      });

      return (
        <main>
          <style>{'.hidden { display: none; }'}</style>
          <h1>{site.name}</h1>
          <p>
            Mode: <StoreBadge /> ({site.lang})
          </p>
          <InteractiveWidget>
            <h2>Checklist</h2>
            <ul>
              <li>
                <input type="checkbox" checked readOnly />
                SSR hooks
              </li>
              <li>
                <input type="checkbox" />
                Next item
              </li>
            </ul>
            <table>
              <thead>
                <tr>
                  <th>Feature</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>SSG-MD</td>
                  <td>Ready</td>
                </tr>
              </tbody>
            </table>
            <Suspense fallback={<p>Loading snippet...</p>}>
              <AsyncCode />
            </Suspense>
          </InteractiveWidget>
        </main>
      );
    };

    const markdown = await renderToMarkdownString(
      <SiteContext.Provider value={{ name: 'Rspress', lang: 'en' }}>
        <Page />
      </SiteContext.Provider>,
    );

    await setImmediate();
    expect(calls).toEqual([]);
    expect(markdown).toMatchInlineSnapshot(`
      "# Rspress

      Mode: **ssr** (en)

      ## Checklist

      - [x] SSR hooks
      - [ ] Next item

      | Feature | Status |
      | --- | --- |
      | SSG-MD | Ready |


      \`\`\`ts title=demo.ts
      const ready = true;

      \`\`\`
      "
    `);
  });

  it('restores ReactSharedInternals.H descriptor cleanly after mixed concurrent successes and failures', async () => {
    const internals = (React as Record<string, unknown>)
      .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE as Record<
      string,
      unknown
    >;
    const descriptorBefore = Object.getOwnPropertyDescriptor(internals, 'H');

    const syncErr = new Error('Sync failure');
    const asyncErr = new Error('Async failure');

    const SyncBroken = (): React.ReactNode => {
      throw syncErr;
    };
    const asyncRejectPromise = Promise.reject(asyncErr);
    // Attach a noop handler so Node does not flag unhandledRejection before React reads it.
    asyncRejectPromise.catch(() => {});
    const AsyncBroken = () => <p>{use(asyncRejectPromise)}</p>;

    const asyncOkPromise = new Promise<string>((resolve) =>
      setTimeout(() => resolve('Async OK'), 5),
    );
    const AsyncOk = () => <p>{use(asyncOkPromise)}</p>;
    const SyncOk = () => <p>Sync OK</p>;

    const results = await Promise.allSettled([
      renderToMarkdownString(<SyncOk />),
      renderToMarkdownString(<SyncBroken />),
      renderToMarkdownString(
        <Suspense fallback={<p>Loading</p>}>
          <AsyncOk />
        </Suspense>,
      ),
      renderToMarkdownString(
        <Suspense fallback={<p>Loading</p>}>
          <AsyncBroken />
        </Suspense>,
      ),
    ]);

    expect(results[0]).toEqual({ status: 'fulfilled', value: 'Sync OK\n\n' });
    expect(results[1]).toEqual({ status: 'rejected', reason: syncErr });
    expect(results[2]).toEqual({ status: 'fulfilled', value: 'Async OK\n\n' });
    expect(results[3]).toEqual({ status: 'rejected', reason: asyncErr });

    const descriptorAfter = Object.getOwnPropertyDescriptor(internals, 'H');
    expect(descriptorAfter?.get).toBe(descriptorBefore?.get);
    expect(descriptorAfter?.set).toBe(descriptorBefore?.set);

    // Host react-dom/server still works normally afterward.
    expect(renderToString(<SyncOk />)).toBe('<p>Sync OK</p>');
  });
});
