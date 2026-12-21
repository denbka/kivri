import type { SettingInput } from './api';

export type ModulePolicy = {
  platform: 'ios' | 'android';
  mode: 'bundle' | 'split';
  contract: string;
  hostTeam: string;
  modules: Record<string, { team: string; publicKey: string }>;
};

export type ModuleVersion = {
  name: string;
  version: string;
  hash: string;
  requires: Record<string, string>;
};

export type Artifact = ModuleVersion & {
  id: string;
  actor: string;
  keyId: string;
  size: number;
  proof: string;
  createdAt: string;
  source?: string;
};

export type Composition = {
  mode: ModulePolicy['mode'];
  contract: string;
  policyRevision: number;
  policyHash: string;
  base: number;
  hostHash: string;
  hostTeam: string;
  modules: (ModuleVersion & { team: string; publisher: string })[];
  changed: string[];
  requiredTeams: string[];
  firstApprovedAt?: string;
  rejectedTeam?: string;
  previous?: {
    label: string;
    hostTeam: string;
    hostHash: string;
    policyHash: string;
    modules: { name: string; version: string; hash: string; team: string }[];
  };
  approvals: { team: string; actor: string }[];
};

export type Registry = {
  runtime: string;
  revision: number;
  head: number;
  pending: string | null;
};

export type Track = Registry & Pick<ModulePolicy, 'mode' | 'contract' | 'platform'>;

export type Inventory = Registry & {
  config: ModulePolicy;
  current: Composition | null;
  label: string | null;
  artifacts: Artifact[];
  next: string | null;
};

export type ModuleLock = {
  app: string;
  deployment: string;
  runtime: string;
  base: number;
  policyRevision: number;
  policyHash: string;
  modules: Record<string, { version: string; hash: string; proofHash: string }>;
};

export type ModuleMetric = {
  runtime: string;
  label: string;
  name: string;
  version: string;
  team: string;
  loads: number;
  errors: number;
  loadedDevices: number;
  affectedDevices: number;
};

export type ReviewPolicy = { enabled: boolean; locked: boolean };
export type Decision = 'approve' | 'reject';
export type Change = {
  id: string;
  key: string;
  revision: number;
  author: string;
  reviewer: string | null;
  status: 'approved' | 'rejected' | 'pending' | 'disabled' | 'superseded';
  before: SettingInput | null;
  after: SettingInput | null;
  createdAt: string;
  decidedAt: string | null;
};
