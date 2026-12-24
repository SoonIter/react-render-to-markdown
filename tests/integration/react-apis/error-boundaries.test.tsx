import { setImmediate } from 'node:timers/promises';
import React, { type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { renderToMarkdownString } from '../../../src/index';

describe('React APIs - error boundaries and error propagation', () => {
  it('rejects uncaught Error instances with the exact thrown reference', async () => {
    const error = new Error('Uncaught boom');
    const Broken = (): ReactNode => {
      throw error;
    };

    expect(() => renderToString(<Broken />)).toThrow(error);
    await expect(renderToMarkdownString(<Broken />)).rejects.toBe(error);
  });

  it('rejects non-Error thrown values (string, null, object, undefined)', async () => {
    const customObj = { code: 'E_RENDER', detail: 42 };
    const cases: unknown[] = ['string failure', null, customObj, undefined];

    for (const thrown of cases) {
      const Broken = (): ReactNode => {
        throw thrown;
      };
      await expect(renderToMarkdownString(<Broken />)).rejects.toBe(thrown);
    }
  });

  it('rejects when caught by a getDerivedStateFromError-only boundary', async () => {
    const error = new Error('Derived boundary error');
    const Broken = (): ReactNode => {
      throw error;
    };

    class DerivedOnlyBoundary extends React.Component<{ children: ReactNode }> {
      state = { failed: false };
      static getDerivedStateFromError() {
        return { failed: true };
      }
      render() {
        return this.state.failed ? <p>Fallback</p> : this.props.children;
      }
    }

    const element = (
      <DerivedOnlyBoundary>
        <Broken />
      </DerivedOnlyBoundary>
    );
    expect(() => renderToString(element)).toThrow(error);
    await expect(renderToMarkdownString(element)).rejects.toBe(error);
  });

  it('rejects when caught by a componentDidCatch-only boundary', async () => {
    const error = new Error('DidCatch boundary error');
    const Broken = (): ReactNode => {
      throw error;
    };

    class DidCatchOnlyBoundary extends React.Component<{
      children: ReactNode;
    }> {
      state = { failed: false };
      componentDidCatch() {
        this.setState({ failed: true });
      }
      render() {
        return this.state.failed ? <p>Fallback</p> : this.props.children;
      }
    }

    const element = (
      <DidCatchOnlyBoundary>
        <Broken />
      </DidCatchOnlyBoundary>
    );
    expect(() => renderToString(element)).toThrow(error);
    await expect(renderToMarkdownString(element)).rejects.toBe(error);
  });

  it('rejects nested error boundaries and boundaries whose fallback also throws', async () => {
    const innerError = new Error('Inner render error');
    const fallbackError = new Error('Fallback render error');
    const Broken = (): ReactNode => {
      throw innerError;
    };

    class OuterBoundary extends React.Component<{ children: ReactNode }> {
      state = { failed: false };
      static getDerivedStateFromError() {
        return { failed: true };
      }
      componentDidCatch() {}
      render() {
        return this.state.failed ? <p>Outer fallback</p> : this.props.children;
      }
    }

    class ThrowingFallbackBoundary extends React.Component<{
      children: ReactNode;
    }> {
      state = { failed: false };
      static getDerivedStateFromError() {
        return { failed: true };
      }
      componentDidCatch() {}
      render() {
        if (this.state.failed) {
          throw fallbackError;
        }
        return this.props.children;
      }
    }

    // Without outer boundary, throwing fallback surfaces fallbackError.
    await expect(
      renderToMarkdownString(
        <ThrowingFallbackBoundary>
          <Broken />
        </ThrowingFallbackBoundary>,
      ),
    ).rejects.toBe(fallbackError);

    // Nested boundary still rejects instead of emitting Outer fallback.
    await expect(
      renderToMarkdownString(
        <OuterBoundary>
          <ThrowingFallbackBoundary>
            <Broken />
          </ThrowingFallbackBoundary>
        </OuterBoundary>,
      ),
    ).rejects.toBe(fallbackError);
  });

  it('rejects errors thrown inside a class component constructor even under an error boundary', async () => {
    const ctorError = new Error('Ctor failed under boundary');

    class BrokenCtor extends React.Component {
      constructor(props: Record<string, never>) {
        super(props);
        throw ctorError;
      }
      render() {
        return <p>Never</p>;
      }
    }

    class Boundary extends React.Component<{ children: ReactNode }> {
      state = { failed: false };
      static getDerivedStateFromError() {
        return { failed: true };
      }
      componentDidCatch() {}
      render() {
        return this.state.failed ? <p>Fallback</p> : this.props.children;
      }
    }

    await expect(
      renderToMarkdownString(
        <Boundary>
          <BrokenCtor />
        </Boundary>,
      ),
    ).rejects.toBe(ctorError);
    await setImmediate();
  });
});
