import { Inject, Injectable, type OnApplicationBootstrap, RequestMethod } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { ACCESS_KEY, type Access } from '../../platform/authz/access.js';
import { FORBIDDEN, ROUTE_TOOLS } from './allowlist.js';
import { POLICIES } from './privacy.js';

const join = (...p: (string | undefined)[]) =>
  `/${p.filter(Boolean).join('/')}`.replace(/\/+/g, '/').replace(/(.)\/$/, '$1');

/**
 * Every GET route's access declaration, read from the controllers at boot, so
 * tools/list can leave out tools a person's permissions rule out. Boot fails if an allowlisted path
 * is not a GET route, matches FORBIDDEN or has no privacy policy: the allowlist cannot drift from the real routes.
 */
@Injectable()
export class RouteMap implements OnApplicationBootstrap {
  private readonly routes = new Map<string, Access | undefined>();
  constructor(@Inject(DiscoveryService) private readonly discovery: DiscoveryService) {}

  onApplicationBootstrap(): void {
    for (const w of this.discovery.getControllers()) {
      const inst = w.instance as object | undefined;
      if (!inst) continue;
      const ctor = inst.constructor;
      const base = Reflect.getMetadata('path', ctor) as string | undefined;
      const proto = Object.getPrototypeOf(inst) as Record<string, unknown>;
      for (const name of Object.getOwnPropertyNames(proto)) {
        const fn = proto[name];
        if (typeof fn !== 'function') continue;
        if (Reflect.getMetadata('method', fn) !== RequestMethod.GET) continue;
        const sub = Reflect.getMetadata('path', fn) as string | undefined;
        this.routes.set(
          join(base, sub),
          Reflect.getMetadata(ACCESS_KEY, fn) ?? Reflect.getMetadata(ACCESS_KEY, ctor),
        );
      }
    }
    for (const t of ROUTE_TOOLS) {
      if (!this.routes.has(t.path))
        throw new Error(`MCP allowlist: no GET route ${t.path} (${t.name})`);
      if (FORBIDDEN.some((r) => r.test(t.path)))
        throw new Error(`MCP allowlist: forbidden ${t.path}`);
      if (!POLICIES[t.name]) throw new Error(`MCP allowlist: no privacy policy for ${t.name}`);
    }
  }

  access(path: string): Access | undefined {
    return this.routes.get(path);
  }
}
