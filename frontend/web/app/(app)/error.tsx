'use client';

import { ServerErrorScreen } from '../error-screen';

/** 500 inside the portal: the menu and top bar stay, so the way on is one click away (Figma O11). */
export default function PortalError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ServerErrorScreen {...props} inApp />;
}
