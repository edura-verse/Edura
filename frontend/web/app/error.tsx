'use client';

import { ServerErrorScreen } from './error-screen';

/** 500: something broke while showing a page. "Try again" re-renders it. */
export default function ErrorPage(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ServerErrorScreen {...props} />;
}
