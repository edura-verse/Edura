// What a background job needs to send messages: the same things the API gets from Nest, built once.
// The API sets it at boot (app.module); the worker has no Nest app, so it builds it from the environment.
import { loadEnv } from '../../../platform/config/env.js';
import { SecretBox } from '../../../platform/crypto/secretbox.js';
import { ProviderSecrets } from '../../../platform/secrets/provider-secrets.js';
import type { FetchLike } from './channels/types.js';
import { PlatformSecrets, type SecretsPort } from './ports.js';

export interface CommsRuntime {
  box: SecretBox;
  secrets: SecretsPort;
  nodeEnv: string;
  /** Tests only: a stand-in for the provider's HTTP API. */
  fetch?: FetchLike;
}

let current: CommsRuntime | undefined;
export const setCommsRuntime = (r: CommsRuntime | undefined) => {
  current = r;
};

export function commsRuntime(): CommsRuntime {
  if (!current) {
    const env = loadEnv();
    current = {
      box: new SecretBox(env.APP_ENCRYPTION_KEY),
      secrets: new PlatformSecrets(new ProviderSecrets(env)),
      nodeEnv: env.NODE_ENV,
    };
  }
  return current;
}
