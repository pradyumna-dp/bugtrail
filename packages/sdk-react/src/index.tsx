'use client';

import type { BugtrailClient } from 'bugtrail-sdk-web';
import { Component, createContext, type ErrorInfo, type ReactNode, useContext } from 'react';

export type { BugtrailClient, BugtrailOptions, CaptureOptions } from 'bugtrail-sdk-web';
export { init } from 'bugtrail-sdk-web';

const MAX_COMPONENTS = 20;

const ClientContext = createContext<BugtrailClient | null>(null);

/** Makes the client available to `useBugtrail` and to every `ErrorBoundary` below. */
export function BugtrailProvider(props: { client: BugtrailClient; children?: ReactNode }) {
  return <ClientContext.Provider value={props.client}>{props.children}</ClientContext.Provider>;
}

/** The client, to report errors you catch yourself, such as in an event handler. */
export function useBugtrail(): BugtrailClient {
  const client = useContext(ClientContext);
  if (!client) throw new Error('useBugtrail needs a <BugtrailProvider> above it');
  return client;
}

// "at Price (https://a.co/app.js:1:42)", "at main", or "Price@https://a.co/app.js:1:42" in Firefox.
const COMPONENT = /^([\w$.]+)(?=\s|@|$)/;
const PLACE = /(?:[a-z][\w+.-]*:\/\/[^/\s]*)?(\/[^\s?#()]*)(?:[?#][^\s()]*?)?:(\d+):(\d+)\)?$/i;

/**
 * "Price (/app.js:1:42) < main < App (/app.js:1:90)", from the component that failed up to the root.
 * A build shortens the names, so the server looks up the real ones by place and removes the places.
 */
export function componentPath(stack: string | null | undefined): string {
  return (stack ?? '')
    .split('\n')
    .map((line) => {
      const name = COMPONENT.exec(line.replace(/^\s*(?:at |in )?/, ''))?.[1];
      const place = PLACE.exec(line);
      if (!place) return name;
      return `${name ?? '?'} (${place[1]}:${place[2]}:${place[3]})`;
    })
    .filter((component) => component !== undefined)
    .slice(0, MAX_COMPONENTS)
    .join(' < ');
}

function report(client: BugtrailClient, error: unknown, info: { componentStack?: unknown }) {
  const { componentStack } = info;
  const components = componentPath(typeof componentStack === 'string' ? componentStack : null);
  client.captureException(error, components ? { context: { components } } : {});
}

export interface FallbackProps {
  error: unknown;
  /** Shows the children again, for a "Try again" button. */
  reset: () => void;
}

export interface ErrorBoundaryProps {
  children?: ReactNode;
  /** Shown instead of the children after an error. Nothing by default. */
  fallback?: ReactNode | ((props: FallbackProps) => ReactNode);
  /** Runs after the error was reported. */
  onError?: (error: unknown) => void;
  /** Needed only without a `BugtrailProvider` above. */
  client?: BugtrailClient;
}

/** Reports errors from rendering the components below it, and shows a fallback in their place. */
export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  { failed: boolean; error: unknown }
> {
  static override contextType = ClientContext;
  override state = { failed: false, error: undefined as unknown };

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, error };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    const client = this.props.client ?? (this.context as BugtrailClient | null);
    if (client) report(client, error, info);
    else
      console.error('<ErrorBoundary> cannot report this: it has no client and no provider', error);
    this.props.onError?.(error);
  }

  reset = () => this.setState({ failed: false, error: undefined });

  override render() {
    if (!this.state.failed) return this.props.children;
    const { fallback = null } = this.props;
    return typeof fallback === 'function'
      ? fallback({ error: this.state.error, reset: this.reset })
      : fallback;
  }
}

/**
 * Options for React 19's `createRoot` and `hydrateRoot`. They report errors that no boundary caught,
 * and errors React recovered from, together with the components they came from.
 */
export function rootErrorHandlers(client: BugtrailClient) {
  const handle = (error: unknown, info: { componentStack?: string | undefined }) => {
    report(client, error, info);
    // React leaves logging to these handlers once they are set.
    console.error(error);
  };
  return { onUncaughtError: handle, onCaughtError: handle, onRecoverableError: handle };
}
