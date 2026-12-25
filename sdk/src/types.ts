import type { Delivery } from './delivery';
import type { Receipt, Retry } from './recovery';

export type Attributes = Record<string, string | number | boolean>;
export type Entry = {
  label: string;
  hash: string;
  bundleHash: string;
  sequence: number;
  assembled?: boolean;
};
export type Journal = {
  binaryVersion?: string;
  good?: Entry;
  pending?: Entry;
  trial?: Entry;
  failed?: Entry;
  floor?: number;
  reportScope?: string;
  retry?: Retry;
  reports?: Receipt[];
};
export type FileInfo = {
  path: string;
  hash: string;
  size: number;
  chunks: string[];
  sizes?: number[];
  patchHashes?: string[];
};

export type PatchPlan = {
  base: string;
  from?: number;
  target: string;
  size: number;
  sequence: number;
  hash?: string;
  data?: string;
};
export type Update = {
  proof: string;
  files: FileInfo[];
  label: string;
  isMandatory: boolean;
  description?: string;
};
export type Setting = {
  kind: 'flag' | 'config';
  value: unknown;
  revision: number;
  variant: string;
  goal?: string;
  expiresAt?: string;
  fallback?: unknown;
};
export type AssemblyPart = { text: string } | { path: string; digest: string };
export type Store = {
  /** Raw application version reported by the native loader, when available. */
  readonly binaryVersion?: string;
  /** Claim the first visible launch. Returns false after a reload. */
  beginLaunch?(): Promise<boolean>;
  /** Release the native launch screen after the first visible render. */
  finishLaunch?(): Promise<void>;
  /** Commit and reload the verified pending sequence exactly once. */
  activate?(sequence: number): Promise<boolean>;
  /** Persist a cache block only after comparing its SHA-256 with the requested digest. */
  putBlock?(digest: string, base64: string): Promise<void>;
  cached?(ids: string[]): Promise<Record<string, boolean>>;
  /** Read the embedded digest only when a compatible update may reuse it. */
  embeddedHash?(): Promise<string | null>;
  /** Atomically write the verified target and return its SHA-256. */
  applyHermes?(plan: PatchPlan): Promise<string | null>;
  /** Recover missing cache entries on demand from the confirmed or embedded file. */
  reuseBlocks?(ids: string[]): Promise<string[]>;
  join?(path: string, parts: AssemblyPart[], size: number): Promise<string>;
  read(path: string): Promise<string | null>;
  write(path: string, base64: string): Promise<void>;
  verify(publicKey: string, message: string, signature: string): Promise<boolean>;
  nonce?(): Promise<string>;
  prune?(keep: string[]): Promise<void>;
};
export type Options = {
  delivery?: Delivery;
  server: string;
  deploymentKey: string;
  clientUniqueId: string;
  appVersion: string;
  attributes?: Attributes;
  platform?: 'ios' | 'android';
  runtime?: string;
  app?: string;
  deployment?: string;
  publicKey?: string;
  publicKeys?: string[];
  configPublicKey?: string;
  configPublicKeys?: string[];
  /** A new native runtime must explicitly opt in to split delivery. */
  moduleContract?: string;
  moduleKeys?: Record<string, string[]>;
  verifyConfig?: Store['verify'];
  minSequence?: number;
  store?: Store;
  fetch?: typeof fetch;
  timeoutMs?: number;
  concurrency?: number;
  allowLocalHttp?: boolean;
  /** Set false to suppress exposure and conversion events. OTA health reports are independent. */
  trackSettings?: boolean;
  /** Disable module load and failure counters. No exception text is ever submitted. */
  trackModules?: boolean;
  onError?: (error: unknown) => void;
};
