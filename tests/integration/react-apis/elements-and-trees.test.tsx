import { setImmediate } from 'node:timers/promises';
import React, {
  Children,
  Fragment,
  StrictMode,
  cloneElement,
  createContext,
  createElement,
  forwardRef,
  memo,
  useContext,
} from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { renderToMarkdownString } from '../../../src/index';

describe('React APIs - elements, wrappers, refs, and context', () => {
  it('supports Fragment, StrictMode, memo, createElement, cloneElement, and Children utilities', async () => {
    const Badge = memo(({ text }: { text: string }) => <strong>{text}</strong>);

    const ListWrapper = ({ children }: { children: React.ReactNode }) => (
      <ul>
        {Children.map(children, (child) => {
          if (React.isValidElement<{ children?: React.ReactNode }>(child)) {
            return cloneElement(child, {}, `[${child.props.children}]`);
          }
          return child;
        })}
      </ul>
    );

    const element = (
      <StrictMode>
        <Fragment>
          {createElement('h1', null, 'Title')}
          <p>
            <Badge text="Important" />
          </p>
          <ListWrapper>
            <li>first</li>
            <li>second</li>
          </ListWrapper>
        </Fragment>
      </StrictMode>
    );

    expect(renderToString(element)).toContain('<strong>Important</strong>');
    expect(await renderToMarkdownString(element)).toBe(
      '# Title\n\n**Important**\n\n- [first]\n- [second]\n\n',
    );
  });

  it('handles falsy, null, boolean, numeric, and array children identically to React', async () => {
    const items = ['a', 'b', 'c'];
    const element = (
      <p>
        {false}
        {true}
        {null}
        {undefined}
        {0}
        {' - '}
        {items.map((item) => (
          <code key={item}>{item}</code>
        ))}
      </p>
    );

    expect(renderToString(element)).toBe(
      '<p>0<!-- --> - <code>a</code><code>b</code><code>c</code></p>',
    );
    expect(await renderToMarkdownString(element)).toBe('0 - `a``b``c`\n\n');
  });

  it('suppresses callback refs, React 19 ref cleanup functions, object refs, and forwardRef DOM access', async () => {
    const calls: string[] = [];
    const objRef = React.createRef<HTMLDivElement>();

    const Box = forwardRef<HTMLDivElement, { children: React.ReactNode }>(
      ({ children }, ref) => (
        <div ref={ref} data-box="true">
          {children}
        </div>
      ),
    );

    const Comp = () => (
      <section>
        <Box
          ref={(el) => {
            calls.push('forwardRef-callback');
            el?.getBoundingClientRect();
            return () => {
              calls.push('forwardRef-cleanup');
            };
          }}
        >
          <p
            ref={(el) => {
              calls.push('host-callback');
              el?.focus();
              return () => {
                calls.push('host-cleanup');
              };
            }}
          >
            Safe ref content
          </p>
        </Box>
        <div ref={objRef}>
          <p>Object ref content</p>
        </div>
      </section>
    );

    expect(renderToString(<Comp />)).toContain('Safe ref content');
    expect(await renderToMarkdownString(<Comp />)).toBe(
      'Safe ref content\n\nObject ref content\n\n',
    );
    expect(objRef.current).toBeNull();
    await setImmediate();
    expect(calls).toEqual([]);
  });

  it('supports nested and shadowed Context providers (both Context.Provider and React 19 <Context>)', async () => {
    const createTree = () => {
      const LevelContext = createContext('root');
      const Read = () => <span>{useContext(LevelContext)}</span>;
      return (
        <p>
          <Read />
          {' > '}
          <LevelContext.Provider value="mid">
            <Read />
            {' > '}
            <LevelContext value="leaf">
              <Read />
            </LevelContext>
            {' > '}
            <Read />
          </LevelContext.Provider>
        </p>
      );
    };

    expect(renderToString(createTree())).toBe(
      '<p><span>root</span> &gt; <span>mid</span> &gt; <span>leaf</span> &gt; <span>mid</span></p>',
    );
    expect(await renderToMarkdownString(createTree())).toBe(
      'root > mid > leaf > mid\n\n',
    );
  });
});
