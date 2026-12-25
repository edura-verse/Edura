import { Resolver } from 'node:dns/promises';
import { Injectable } from '@nestjs/common';

/** The answer was "no such name" or "no such record": the record is simply not there (yet). */
const ABSENT = new Set(['ENODATA', 'ENOTFOUND', 'NXDOMAIN']);

/**
 * DNS lookups for domain ownership checks. A missing record gives an empty list; any other failure
 * (a timeout, a broken name server) is thrown, so the caller can say "try again" instead of "wrong".
 * One class so tests can replace the lookups.
 */
@Injectable()
export class DnsResolver {
  private readonly resolver = new Resolver({ timeout: 3000, tries: 2 });

  /** Every TXT value at `name`, each record's pieces joined into one string. */
  async txt(name: string): Promise<string[]> {
    try {
      return (await this.resolver.resolveTxt(name)).map((parts) => parts.join(''));
    } catch (e) {
      if (ABSENT.has((e as { code?: string }).code ?? '')) return [];
      throw e;
    }
  }

  /** Every CNAME target at `name`, lower-case, without the trailing dot. */
  async cname(name: string): Promise<string[]> {
    try {
      return (await this.resolver.resolveCname(name)).map((c) =>
        c.toLowerCase().replace(/\.$/, ''),
      );
    } catch (e) {
      if (ABSENT.has((e as { code?: string }).code ?? '')) return [];
      throw e;
    }
  }
}
