import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { ACCESS_KEY } from './access.js';

/** Boot-time guarantee: refuse to start if any route lacks an access declaration. */
@Injectable()
export class AccessCheck implements OnApplicationBootstrap {
  constructor(@Inject(DiscoveryService) private readonly discovery: DiscoveryService) {}

  onApplicationBootstrap(): void {
    const missing: string[] = [];
    for (const wrapper of this.discovery.getControllers()) {
      const instance = wrapper.instance as object | undefined;
      if (!instance) continue;
      const proto = Object.getPrototypeOf(instance) as Record<string, unknown>;
      const classLevel = Reflect.getMetadata(ACCESS_KEY, instance.constructor);
      for (const name of Object.getOwnPropertyNames(proto)) {
        const fn = proto[name];
        if (typeof fn !== 'function' || Reflect.getMetadata('method', fn) === undefined) continue;
        if (!classLevel && !Reflect.getMetadata(ACCESS_KEY, fn)) {
          missing.push(`${instance.constructor.name}.${name}`);
        }
      }
    }
    if (missing.length) {
      throw new Error(
        `Routes without @Public/@SessionOnly/@RequirePermission: ${missing.join(', ')}`,
      );
    }
  }
}
