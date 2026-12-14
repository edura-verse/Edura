import type { SecretsPort } from './ports.js';

export const COMMS_SECRETS = Symbol('COMMS_SECRETS');
export type CommsSecrets = SecretsPort;
