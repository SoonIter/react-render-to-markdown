import { setImmediate } from 'node:timers/promises';
import React, { createContext } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { renderToMarkdownString } from '../../../src/index';

describe('React APIs - class components', () => {
  it('renders class components with state, defaultProps, contextType, and getDerivedStateFromProps', async () => {
    const createTree = () => {
      const PrefixContext = createContext('default');

      class Card extends React.Component<
        { title?: string; count: number },
        { doubled: number }
      > {
        static contextType = PrefixContext;
        declare context: React.ContextType<typeof PrefixContext>;
        static defaultProps = { title: 'Untitled' };

        state = { doubled: 0 };

        static getDerivedStateFromProps(props: { count: number }) {
          return { doubled: props.count * 2 };
        }

        render() {
          return (
            <p>{`${this.context}:${this.props.title}:${this.state.doubled}`}</p>
          );
        }
      }

      return (
        <PrefixContext.Provider value="ctx">
          <Card count={7} />
        </PrefixContext.Provider>
      );
    };

    expect(renderToString(createTree())).toBe('<p>ctx:Untitled:14</p>');
    expect(await renderToMarkdownString(createTree())).toBe(
      'ctx:Untitled:14\n\n',
    );
  });

  it('supports PureComponent and class private fields', async () => {
    class SecretPure extends React.PureComponent<{ label: string }> {
      #prefix = 'pure';

      #format() {
        return `${this.#prefix}:${this.props.label}`;
      }

      render() {
        return <p>{this.#format()}</p>;
      }
    }

    const element = <SecretPure label="ok" />;
    expect(renderToString(element)).toBe('<p>pure:ok</p>');
    expect(await renderToMarkdownString(element)).toBe('pure:ok\n\n');
  });

  it('suppresses componentDidMount, componentDidUpdate, componentWillUnmount, getSnapshotBeforeUpdate, and class refs', async () => {
    const calls: string[] = [];
    const classRef = React.createRef<LifecycleComp>();

    class LifecycleComp extends React.Component {
      componentDidMount() {
        calls.push('componentDidMount');
        window.location.assign('about:blank');
      }
      componentDidUpdate() {
        calls.push('componentDidUpdate');
      }
      componentWillUnmount() {
        calls.push('componentWillUnmount');
        window.removeEventListener('resize', () => {});
      }
      getSnapshotBeforeUpdate() {
        calls.push('getSnapshotBeforeUpdate');
        return null;
      }
      render() {
        return (
          <p
            ref={() => {
              calls.push('host-ref');
            }}
          >
            Class body
          </p>
        );
      }
    }

    const element = <LifecycleComp ref={classRef} />;
    expect(renderToString(element)).toBe('<p>Class body</p>');
    expect(await renderToMarkdownString(element)).toBe('Class body\n\n');
    expect(classRef.current).toBeNull();
    await setImmediate();
    expect(calls).toEqual([]);
  });

  it('rejects when a class component throws in constructor', async () => {
    const ctorError = new Error('Constructor exploded');

    class BrokenCtor extends React.Component {
      constructor(props: Record<string, never>) {
        super(props);
        throw ctorError;
      }
      render() {
        return <p>Unreachable</p>;
      }
    }

    expect(() => renderToString(<BrokenCtor />)).toThrow(ctorError);
    await expect(renderToMarkdownString(<BrokenCtor />)).rejects.toBe(
      ctorError,
    );
  });
});
