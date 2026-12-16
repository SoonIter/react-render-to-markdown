import React from 'react';
import { MarkdownNode, TextNode, reconciler } from './reconciler.js';

// Access React internals to intercept the hooks dispatcher.
// React 19: __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE.H
// React's Fizz server renderer (renderToString) sets useEffect/useLayoutEffect
// to noop in its HooksDispatcher. We replicate this by intercepting the H
// property on ReactSharedInternals during our render pass.
// https://github.com/facebook/react/blob/c3b0e20e4/packages/react/src/ReactSharedInternals.js
// https://github.com/facebook/react/blob/c3b0e20e4/packages/react-server/src/ReactFizzHooks.js#L817-L822
const ReactSharedInternals: Record<string, unknown> | null = (
  React as Record<string, unknown>
).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE as Record<
  string,
  unknown
> | null;

function noop(): void {}

// Match React Fizz: read the server snapshot without setting up subscriptions.
function useServerSnapshot<T>(
  _subscribe: (onStoreChange: () => void) => () => void,
  _getSnapshot: () => T,
  getServerSnapshot?: () => T,
): T {
  if (getServerSnapshot === undefined) {
    throw new Error(
      'Missing getServerSnapshot, which is required for ' +
        'server-rendered content. Will revert to client rendering.',
    );
  }
  return getServerSnapshot();
}

/**
 * Intercept the React hooks dispatcher so that useEffect, useLayoutEffect,
 * and useInsertionEffect become no-ops — matching React Fizz SSR behavior.
 * useSyncExternalStore only reads its server snapshot and never subscribes.
 *
 * Uses a refcount so multiple concurrent renderToMarkdownString calls
 * (e.g. via p-map) safely share a single interceptor and only restore the
 * original descriptor when the last render completes.
 *
 * Returns a cleanup function that decrements the refcount.
 */
let interceptorRefCount = 0;
let originalDescriptor: PropertyDescriptor | undefined;
let realH: Record<string, unknown> | null = null;
let cachedTarget: unknown = null;
let cachedProxy: unknown = null;

const transparentBlockTypes = new Set([
  'address',
  'article',
  'aside',
  'details',
  'div',
  'figcaption',
  'figure',
  'footer',
  'form',
  'header',
  'main',
  'nav',
  'section',
  'summary',
]);

const markdownBlockTypes = new Set([
  'blockquote',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'li',
  'ol',
  'p',
  'pre',
  'table',
  'ul',
]);

function installEffectInterceptor(): () => void {
  if (!ReactSharedInternals) {
    return noop;
  }

  interceptorRefCount++;
  if (interceptorRefCount === 1) {
    // First caller — save the original descriptor and install the interceptor.
    originalDescriptor = Object.getOwnPropertyDescriptor(
      ReactSharedInternals,
      'H',
    );
    realH = ReactSharedInternals.H as Record<string, unknown> | null;
    cachedTarget = null;
    cachedProxy = null;

    Object.defineProperty(ReactSharedInternals, 'H', {
      get() {
        if (realH == null) {
          return realH;
        }
        // Cache the proxy per dispatcher identity to avoid creating a new one
        // on every property access.
        if (cachedTarget !== realH) {
          cachedTarget = realH;
          cachedProxy = new Proxy(realH, {
            get(target, prop, receiver) {
              if (prop === 'useSyncExternalStore') {
                return useServerSnapshot;
              }
              if (
                prop === 'useEffect' ||
                prop === 'useLayoutEffect' ||
                prop === 'useInsertionEffect'
              ) {
                return noop;
              }
              return Reflect.get(target, prop, receiver);
            },
          });
        }
        return cachedProxy;
      },
      set(value) {
        realH = value;
      },
      configurable: true,
    });
  }

  return () => {
    interceptorRefCount--;
    if (interceptorRefCount === 0) {
      // Last caller — restore the original property descriptor.
      if (originalDescriptor) {
        Object.defineProperty(ReactSharedInternals, 'H', originalDescriptor);
      } else {
        (ReactSharedInternals as Record<string, unknown>).H = undefined;
        ReactSharedInternals.H = realH;
      }
    }
  };
}

function isFlowContainer(type: string): boolean {
  return type === 'root' || transparentBlockTypes.has(type);
}

function isBlockBoundary(child: MarkdownNode | TextNode): boolean {
  return (
    child instanceof MarkdownNode &&
    (transparentBlockTypes.has(child.type) ||
      markdownBlockTypes.has(child.type))
  );
}

function startsWithNewline(value: string): boolean {
  return value.charCodeAt(0) === 10;
}

function endsWithNewline(value: string): boolean {
  return value.charCodeAt(value.length - 1) === 10;
}

function hasBlankLineBoundary(
  previousMarkdown: string,
  markdown: string,
): boolean {
  return (
    previousMarkdown.endsWith('\n\n') ||
    markdown.startsWith('\n\n') ||
    (endsWithNewline(previousMarkdown) && startsWithNewline(markdown))
  );
}

function getBlockSeparator(
  previousChild: MarkdownNode | TextNode,
  child: MarkdownNode | TextNode,
  previousMarkdown: string,
  markdown: string,
): string {
  if (
    previousMarkdown.length === 0 ||
    markdown.length === 0 ||
    (!isBlockBoundary(previousChild) && !isBlockBoundary(child)) ||
    hasBlankLineBoundary(previousMarkdown, markdown)
  ) {
    return '';
  }

  if (endsWithNewline(previousMarkdown) || startsWithNewline(markdown)) {
    return '\n';
  }

  return '\n\n';
}

function escapeTablePipes(text: string, afterBackslash = false): string {
  return text.replace(/\\+\|?|\|/g, (match, offset: number) => {
    if (!match.endsWith('|')) {
      return match;
    }

    const backslashes =
      match.length - 1 + Number(offset === 0 && afterBackslash);
    return backslashes % 2 === 0 ? `${match.slice(0, -1)}\\|` : match;
  });
}

function endsWithUnpairedBackslash(
  text: string,
  afterBackslash: boolean,
): boolean {
  let index = text.length;
  while (index > 0 && text[index - 1] === '\\') {
    index--;
  }

  return (
    (text.length - index + Number(index === 0 && afterBackslash)) % 2 === 1
  );
}

function childToMarkdown(
  child: MarkdownNode | TextNode,
  tableCellBackslash?: boolean,
): string {
  if (child instanceof TextNode) {
    return tableCellBackslash === undefined
      ? child.text
      : escapeTablePipes(child.text, tableCellBackslash);
  }
  return toMarkdown(child, tableCellBackslash);
}

function renderChildren(
  root: MarkdownNode,
  tableCellBackslash?: boolean,
): string {
  const { children } = root;

  if (children.length === 0) {
    return '';
  }

  const shouldSeparateBlocks = isFlowContainer(root.type);
  const parts: string[] = [];
  let previousChild: MarkdownNode | TextNode | undefined;
  let previousMarkdown = '';
  // Carry an unfinished escape across adjacent text and transparent wrappers.
  let afterBackslash = tableCellBackslash;

  for (const child of children) {
    const markdown = childToMarkdown(child, afterBackslash);
    const separator =
      shouldSeparateBlocks && previousChild
        ? getBlockSeparator(previousChild, child, previousMarkdown, markdown)
        : '';

    if (separator) {
      parts.push(separator);
    }

    parts.push(markdown);

    if (markdown.length > 0) {
      if (afterBackslash !== undefined) {
        afterBackslash = endsWithUnpairedBackslash(
          markdown,
          afterBackslash && !separator,
        );
      }
      previousChild = child;
      previousMarkdown = markdown;
    }
  }

  return parts.join('');
}

// Convert node tree to Markdown string
function toMarkdown(root: MarkdownNode, tableCellBackslash?: boolean): string {
  const { type, props, children } = root;
  // Undefined means outside a cell. Inside a cell the boolean carries escape parity.
  const inTableCell = tableCellBackslash !== undefined;

  // Get children's Markdown lazily so ignored nodes do not serialize children.
  const getChildrenMarkdown = () =>
    renderChildren(root, inTableCell ? false : undefined);

  // Generate corresponding Markdown based on element type
  switch (type) {
    case 'root':
      return getChildrenMarkdown();
    case 'h1':
      return `# ${getChildrenMarkdown()}\n\n`;
    case 'h2':
      return `## ${getChildrenMarkdown()}\n\n`;
    case 'h3':
      return `### ${getChildrenMarkdown()}\n\n`;
    case 'h4':
      return `#### ${getChildrenMarkdown()}\n\n`;
    case 'h5':
      return `##### ${getChildrenMarkdown()}\n\n`;
    case 'h6':
      return `###### ${getChildrenMarkdown()}\n\n`;
    case 'p':
      return `${getChildrenMarkdown()}\n\n`;
    case 'strong':
    case 'b':
      return `**${getChildrenMarkdown()}**`;
    case 'em':
    case 'i':
      return `*${getChildrenMarkdown()}*`;
    case 'code': {
      const content = renderChildren(root);
      // When <code> is nested inside <pre>, it represents the code block body,
      // so we must not wrap it with inline backticks (would create nested fences).
      if (root.parent?.type === 'pre') {
        return content;
      }
      // GFM removes one backslash before a pipe even in a code span.
      return `\`${inTableCell ? escapeTablePipes(content) : content}\``;
    }
    case 'pre': {
      const _language =
        props['data-lang'] || props.language || props.lang || '';

      const language = typeof _language === 'string' ? _language : '';
      const title = props['data-title'] || '';
      const block = ['markdown', 'mdx', 'md', ''].includes(language)
        ? '````'
        : '```';

      return `\n${block}${language}${title ? ` title=${title}` : ''}\n${getChildrenMarkdown()}\n${block}\n`;
    }
    case 'a': {
      const href = `${props.href || '#'}`;
      const destination = inTableCell ? href.replaceAll('|', '%7C') : href;
      return `[${getChildrenMarkdown()}](${destination})`;
    }
    case 'img': {
      const alt = `${props.alt || ''}`;
      const src = `${props.src || ''}`;
      const label = inTableCell ? escapeTablePipes(alt) : alt;
      const destination = inTableCell ? src.replaceAll('|', '%7C') : src;
      return `![${label}](${destination})`;
    }
    case 'input':
      if (props.type === 'checkbox') {
        return props.checked || props.defaultChecked ? '[x] ' : '[ ] ';
      }
      return '';
    case 'ul':
      return `${getChildrenMarkdown()}\n`;
    case 'ol':
      return `${getChildrenMarkdown()}\n`;
    case 'li': {
      const isOrdered = root.parent && root.parent.type === 'ol';
      const prefix = isOrdered ? '1. ' : '- ';
      return `${prefix}${getChildrenMarkdown()}\n`;
    }
    case 'blockquote':
      return `> ${getChildrenMarkdown().split('\n').join('\n> ')}\n\n`;
    case 'br':
      return '\n';
    case 'hr':
      return '---\n\n';
    case 'style':
      return '';
    case 'table':
      return `${getChildrenMarkdown()}\n`;
    case 'thead':
      return getChildrenMarkdown();
    case 'tbody':
      return getChildrenMarkdown();
    case 'tr': {
      const cells = children
        .filter((child): child is MarkdownNode => child instanceof MarkdownNode)
        .map((cell) => toMarkdown(cell, false).trim());

      // If it's a header row, add separator
      if (root.parent && root.parent.type === 'thead') {
        const separator = `|${cells.map(() => ' --- ').join('|')}|\n`;
        return `| ${cells.join(' | ')} |\n${separator}`;
      }

      return `| ${cells.join(' | ')} |\n`;
    }
    default:
      return renderChildren(root, tableCellBackslash);
  }
}

// Render function (SSR-like behavior: neither useEffect nor useLayoutEffect run)
export async function renderToMarkdownString(
  element: React.ReactElement,
): Promise<string> {
  const container = new MarkdownNode('root');

  const root = reconciler.createContainer(
    container,
    1, // tag (ConcurrentRoot = 1)
    null, // hydrationCallbacks
    false, // isStrictMode
    false, // concurrentUpdatesByDefaultOverride
    '', // identifierPrefix
    (error, info) => {
      if (process.env.DEBUG) {
        console.error('Reconciler Error:', error, info);
        const message = `Reconciler Error:${error.message}`;
        throw new Error(message);
      }
    }, // onUncaughtError
    () => {}, // onCaughtError
    (...args) => {
      if (process.env.DEBUG) {
        console.log('Reconciler onRecoverable Error:', ...args);
      }
    }, // onRecoverableError
    () => {}, // onDefaultTransitionIndicator
  );

  // Intercept the React hooks dispatcher to make useEffect / useLayoutEffect
  // / useInsertionEffect no-ops, matching React Fizz SSR behavior.
  const removeInterceptor = installEffectInterceptor();

  try {
    // Set up a promise that resolves when commit completes
    let resolveCommit: ((arg: string) => void) | null = null;
    const commitPromise = new Promise<string>((resolve) => {
      resolveCommit = resolve;
    });

    reconciler.updateContainer(element, root, null, () => {
      // This callback is called after commit
      if (resolveCommit) {
        resolveCommit(toMarkdown(container));
      }
    });

    return await commitPromise;
  } finally {
    removeInterceptor();
  }
}
