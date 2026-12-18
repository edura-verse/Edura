'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { EduBackdrop } from './edu-backdrop';
import { type Icon, Logo } from './icons';
import { rgFonts } from './register-fonts';
import './error-screen.css';

/** What sits above the title, per code (Figma "edura" O09-O11): a big 404, a stamp, or a note. */
function Mark({ code }: { code: string }) {
  if (code === '404')
    return (
      <p className="error-big" aria-hidden="true">
        404
      </p>
    );
  if (code === '403' || code === '401')
    return (
      <p className="error-stamp" aria-hidden="true">
        {code === '403' ? 'Not for your role' : 'Signed out'}
      </p>
    );
  return (
    <p className="error-note" aria-hidden="true">
      sorry — that’s on us
    </p>
  );
}

/**
 * The one Edura error screen (404, 403, 401, 500, …) in the "Register" look: a mark for the code,
 * what happened and what to do. On its own it fills the window with the logo; `inApp` draws it
 * inside the signed-in portal's menu and top bar instead ((app)/error.tsx and friends).
 * Client-safe, so the error boundaries (which must be client components) can use it too.
 */
export function ErrorScreen({
  code,
  title,
  children,
  actions,
  reference,
  inApp = false,
}: {
  code: string;
  /** Kept for the callers; the Register look shows a mark per code instead of an icon. */
  icon?: Parameters<typeof Icon>[0]['name'];
  title: string;
  children: ReactNode;
  actions: ReactNode;
  /** Shown small, for quoting to Edura support (an error's digest). */
  reference?: string;
  inApp?: boolean;
}) {
  const Box = inApp ? 'section' : 'main';
  return (
    <Box className={`error-page${inApp ? ' in-app' : ''} ${rgFonts}`}>
      {!inApp && <EduBackdrop quiet />}
      <div className={`error-card code-${code}`}>
        {!inApp && (
          <Link href="/" className="error-logo" aria-label="Edura home">
            <Logo />
          </Link>
        )}
        <Mark code={code} />
        <p className="error-code">Error {code}</p>
        <h1>{title}</h1>
        <div className="error-text">{children}</div>
        <div className="error-actions">{actions}</div>
        {reference && (
          <p className="error-ref">
            Reference: <code>{reference}</code>. Quote it to Edura support if this keeps happening.
          </p>
        )}
      </div>
    </Box>
  );
}

/** "Go back" for error pages (server components cannot use onClick). */
export function BackButton() {
  return (
    <button type="button" className="btn secondary" onClick={() => window.history.back()}>
      Go back
    </button>
  );
}

/** 500: something broke while showing a page. "Try again" re-renders it. */
export function ServerErrorScreen({
  error,
  reset,
  inApp,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  inApp?: boolean;
}) {
  return (
    <ErrorScreen
      code="500"
      title="Something went wrong on our side"
      reference={error.digest}
      inApp={inApp}
      actions={
        <>
          <Link className="btn secondary" href="/dashboard">
            Go to dashboard
          </Link>
          <button type="button" className="btn" onClick={reset}>
            Try again
          </button>
        </>
      }
    >
      <p>
        This page could not be shown. Nothing you saved is lost. Try again in a moment; if it keeps
        happening, contact Edura support.
      </p>
    </ErrorScreen>
  );
}

/** 404: a page or record that does not exist (or was removed), e.g. a deleted course. */
export function NotFoundScreen({ signedIn, inApp }: { signedIn: boolean; inApp?: boolean }) {
  return (
    <ErrorScreen
      code="404"
      title="We couldn’t find that page"
      inApp={inApp}
      actions={
        <>
          <BackButton />
          <Link className="btn" href={signedIn ? '/dashboard' : '/home'}>
            {signedIn ? 'Go to dashboard' : 'Go to Edura home'}
          </Link>
        </>
      }
    >
      <p>
        It may have been moved or deleted, or the link has a typo. Records such as a student, course
        or quote disappear here once they are removed.
      </p>
    </ErrorScreen>
  );
}

/** 403: signed in, but this role may not open the page (requirePermission calls forbidden()). */
export function ForbiddenScreen({ inApp }: { inApp?: boolean }) {
  return (
    <ErrorScreen
      code="403"
      title="You don’t have access to this page"
      inApp={inApp}
      actions={
        <>
          <BackButton />
          <Link className="btn" href="/dashboard">
            Go to dashboard
          </Link>
        </>
      }
    >
      <p>
        Your role at this organization does not include it. If you need it for your work, ask your
        organization’s administrator to give your role this permission.
      </p>
    </ErrorScreen>
  );
}
