import { Writable } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import type React from 'react';
import { Suspense, lazy, use } from 'react';
import { renderToPipeableStream } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { renderToMarkdownString } from '../../../src/index';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function renderAllToHtml(element: React.ReactElement): Promise<string> {
  let html = '';
  await new Promise<void>((resolve, reject) => {
    const destination = new Writable({
      write(chunk, _encoding, next) {
        html += chunk.toString();
        next();
      },
    });
    destination.on('finish', resolve);
    destination.on('error', reject);
    const stream = renderToPipeableStream(element, {
      onAllReady() {
        stream.pipe(destination);
      },
      onError: reject,
    });
  });
  return html;
}

describe('React APIs - Suspense and async rendering', () => {
  it('resolves React.lazy components inside Suspense', async () => {
    const LazyArticle = lazy(
      () =>
        new Promise<{ default: React.ComponentType }>((resolve) => {
          setTimeout(() => {
            resolve({
              default: () => (
                <article>
                  <h2>Lazy Section</h2>
                  <p>Loaded via React.lazy</p>
                </article>
              ),
            });
          }, 10);
        }),
    );

    const element = (
      <Suspense fallback={<p>Loading...</p>}>
        <LazyArticle />
      </Suspense>
    );

    const html = await renderAllToHtml(element);
    expect(html).toContain('<h2>Lazy Section</h2>');

    expect(await renderToMarkdownString(element)).toBe(
      '## Lazy Section\n\nLoaded via React.lazy\n\n',
    );
  });

  it('waits for nested and sibling Suspense boundaries to all resolve', async () => {
    const outer = createDeferred<string>();
    const inner = createDeferred<string>();
    const sibling = createDeferred<string>();

    const Inner = () => <p>{use(inner.promise)}</p>;
    const Outer = () => (
      <section>
        <h2>{use(outer.promise)}</h2>
        <Suspense fallback={<p>Loading inner...</p>}>
          <Inner />
        </Suspense>
      </section>
    );
    const Sibling = () => <p>{use(sibling.promise)}</p>;

    const renderPromise = renderToMarkdownString(
      <div>
        <Suspense fallback={<p>Loading outer...</p>}>
          <Outer />
        </Suspense>
        <Suspense fallback={<p>Loading sibling...</p>}>
          <Sibling />
        </Suspense>
      </div>,
    );

    await setImmediate();
    outer.resolve('Outer Heading');
    await setImmediate();
    sibling.resolve('Sibling Ready');
    await setImmediate();
    inner.resolve('Inner Ready');

    expect(await renderPromise).toBe(
      '## Outer Heading\n\nInner Ready\n\nSibling Ready\n\n',
    );
  });

  it('preserves hidden text and elements correctly when Suspense reveals', async () => {
    const deferred = createDeferred<string>();
    let revealStarted = false;

    const Async = () => {
      revealStarted = true;
      return <span>{use(deferred.promise)}</span>;
    };

    const renderPromise = renderToMarkdownString(
      <Suspense fallback={<p>Fallback text</p>}>
        <p>
          Prefix <Async /> Suffix
        </p>
      </Suspense>,
    );

    await expect.poll(() => revealStarted).toBe(true);
    deferred.resolve('Middle');

    expect(await renderPromise).toBe('Prefix Middle Suffix\n\n');
  });

  it('rejects when React.lazy loader rejects', async () => {
    const loadError = new Error('Failed to load chunk');
    const BrokenLazy = lazy(() => Promise.reject(loadError));

    await expect(
      renderToMarkdownString(
        <Suspense fallback={<p>Loading...</p>}>
          <BrokenLazy />
        </Suspense>,
      ),
    ).rejects.toBe(loadError);
  });
});
