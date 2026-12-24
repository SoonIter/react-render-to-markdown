import { setImmediate } from 'node:timers/promises';
import type React from 'react';
import {
  createContext,
  use,
  useActionState,
  useCallback,
  useContext,
  useDebugValue,
  useDeferredValue,
  useEffect,
  useId,
  useImperativeHandle,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useOptimistic,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { renderToMarkdownString } from '../../../src/index';

describe('React APIs - hooks', () => {
  it('supports useState with direct and lazy initializers', async () => {
    let initializerCalls = 0;
    const Comp = () => {
      const [direct] = useState('hello');
      const [lazy] = useState(() => {
        initializerCalls++;
        return 'world';
      });
      return (
        <p>
          {direct} {lazy}
        </p>
      );
    };

    expect(await renderToMarkdownString(<Comp />)).toBe('hello world\n\n');
    expect(initializerCalls).toBe(1);
  });

  it('supports useReducer with initial state and init function', async () => {
    const reducer = (state: number, action: number) => state + action;
    const Comp = () => {
      const [direct] = useReducer(reducer, 10);
      const [initialized] = useReducer(reducer, 5, (n) => n * 3);
      return <p>{`${direct},${initialized}`}</p>;
    };

    expect(renderToString(<Comp />)).toBe('<p>10,15</p>');
    expect(await renderToMarkdownString(<Comp />)).toBe('10,15\n\n');
  });

  it('supports useMemo, useCallback, useRef, and useDebugValue', async () => {
    const useCustom = (label: string) => {
      useDebugValue(label, (v) => `debug:${v}`);
      const ref = useRef(`ref:${label}`);
      const format = useCallback((s: string) => `[${s}]`, []);
      return useMemo(() => format(ref.current), [format]);
    };

    const Comp = () => <p>{useCustom('ok')}</p>;

    expect(renderToString(<Comp />)).toBe('<p>[ref:ok]</p>');
    expect(await renderToMarkdownString(<Comp />)).toBe('[ref:ok]\n\n');
  });

  it('supports useContext and React 19 use(Context)', async () => {
    const createTree = () => {
      const ThemeContext = createContext('light');
      const LangContext = createContext('en');

      const Comp = () => {
        const theme = useContext(ThemeContext);
        const lang = use(LangContext);
        return <p>{`${theme}:${lang}`}</p>;
      };

      return (
        <ThemeContext.Provider value="dark">
          <LangContext value="zh">
            <Comp />
          </LangContext>
        </ThemeContext.Provider>
      );
    };

    expect(renderToString(createTree())).toBe('<p>dark:zh</p>');
    expect(await renderToMarkdownString(createTree())).toBe('dark:zh\n\n');
  });

  it('generates non-empty distinct IDs via useId across siblings and concurrent renders', async () => {
    const Pair = () => {
      const first = useId();
      const second = useId();
      return (
        <p>
          {first}|{second}
        </p>
      );
    };

    const [a, b] = await Promise.all([
      renderToMarkdownString(<Pair />),
      renderToMarkdownString(<Pair />),
    ]);
    const [a1, a2] = a.trim().split('|');
    const [b1, b2] = b.trim().split('|');

    expect(a1).toBeTruthy();
    expect(a2).toBeTruthy();
    expect(a1).not.toBe(a2);
    expect(b1).toBeTruthy();
    expect(b2).toBeTruthy();
    expect(b1).not.toBe(b2);
  });

  it('suppresses useEffect, useLayoutEffect, useInsertionEffect, and useImperativeHandle', async () => {
    const calls: string[] = [];
    const Child = ({ ref }: { ref?: React.Ref<{ ping: () => void }> }) => {
      useEffect(() => {
        calls.push('useEffect');
        document.title = 'never';
        return () => {
          calls.push('useEffect-cleanup');
        };
      }, []);
      useLayoutEffect(() => {
        calls.push('useLayoutEffect');
        window.scrollTo(0, 0);
        return () => {
          calls.push('useLayoutEffect-cleanup');
        };
      }, []);
      useInsertionEffect(() => {
        calls.push('useInsertionEffect');
        return () => {
          calls.push('useInsertionEffect-cleanup');
        };
      }, []);
      useImperativeHandle(ref, () => {
        calls.push('useImperativeHandle');
        return { ping: () => window.alert('never') };
      });
      return <p>SSR safe</p>;
    };

    const Parent = () => {
      const handleRef = useRef<{ ping: () => void } | null>(null);
      return <Child ref={handleRef} />;
    };

    expect(renderToString(<Parent />)).toBe('<p>SSR safe</p>');
    expect(await renderToMarkdownString(<Parent />)).toBe('SSR safe\n\n');
    await setImmediate();
    expect(calls).toEqual([]);
  });

  it('uses getServerSnapshot for useSyncExternalStore without subscribing and throws when missing', async () => {
    const calls: string[] = [];
    const Good = () => {
      const value = useSyncExternalStore(
        () => {
          calls.push('subscribe');
          window.addEventListener('resize', () => {});
          return () => {};
        },
        () => {
          calls.push('client');
          return 'client';
        },
        () => {
          calls.push('server');
          return 'server';
        },
      );
      return <p>{value}</p>;
    };

    expect(renderToString(<Good />)).toBe('<p>server</p>');
    expect(await renderToMarkdownString(<Good />)).toBe('server\n\n');
    await setImmediate();
    expect(calls.every((call) => call === 'server')).toBe(true);

    const MissingServerSnapshot = () => {
      const value = useSyncExternalStore(
        () => () => {},
        () => 'client',
      );
      return <p>{value}</p>;
    };
    expect(() => renderToString(<MissingServerSnapshot />)).toThrow(
      'Missing getServerSnapshot',
    );
    await expect(
      renderToMarkdownString(<MissingServerSnapshot />),
    ).rejects.toThrow('Missing getServerSnapshot');
  });

  it('matches server behavior for useTransition, useOptimistic, useDeferredValue, and useActionState', async () => {
    const Comp = () => {
      const [isPending] = useTransition();
      const [optimistic] = useOptimistic('opt');
      const deferredInitial = useDeferredValue('next', 'init');
      const deferredNoInitial = useDeferredValue('curr');
      const deferredNull = useDeferredValue<string | null>('curr', null);
      const [actionState, , actionPending] = useActionState(
        (prev: string) => prev,
        'ready',
      );

      return (
        <p>
          {[
            String(isPending),
            optimistic,
            deferredInitial,
            deferredNoInitial,
            String(deferredNull),
            actionState,
            String(actionPending),
          ].join(',')}
        </p>
      );
    };

    expect(renderToString(<Comp />)).toBe(
      '<p>false,opt,init,curr,null,ready,false</p>',
    );
    expect(await renderToMarkdownString(<Comp />)).toBe(
      'false,opt,init,curr,null,ready,false\n\n',
    );

    const TransitionDuringRender = () => {
      const [, startTransition] = useTransition();
      startTransition(() => {});
      return null;
    };
    const OptimisticDuringRender = () => {
      const [, addOptimistic] = useOptimistic('a');
      addOptimistic('b');
      return null;
    };

    for (const element of [
      <TransitionDuringRender key="t" />,
      <OptimisticDuringRender key="o" />,
    ]) {
      expect(() => renderToString(element)).toThrow();
      await expect(renderToMarkdownString(element)).rejects.toThrow();
    }
  });
});
