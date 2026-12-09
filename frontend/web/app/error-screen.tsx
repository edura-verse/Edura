'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { EduBackdrop } from './edu-backdrop';
import { Icon, Logo } from './icons';

/**
 * The one Edura error screen (404, 403, 401, 500, …): logo, code, what happened and what to do.
 * Client-safe, so the error boundaries (which must be client components) can use it too.
 */
export function ErrorScreen({
  code,
  icon,
  title,
  children,
  actions,
  reference,
}: {
  code: string;
  icon: Parameters<typeof Icon>[0]['name'];
  title: string;
  children: ReactNode;
  actions: ReactNode;
  /** Shown small, for quoting to Edura support (an error's digest). */
  reference?: string;
}) {
  return (
    <main className="error-page">
      <EduBackdrop quiet />
      <div className="error-card">
        <Link href="/" className="error-logo" aria-label="Edura home">
          <Logo />
        </Link>
        <span className="error-icon" aria-hidden="true">
          <Icon name={icon} size={28} />
        </span>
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
    </main>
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
