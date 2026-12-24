import { createContext, useContext, type ComponentType } from 'react';
import type { Release } from './api';
import type { Inventory } from './delivery';

export type GuideProps = { app: string; release: Release; refresh(): void; analytics(): void };

// Only the public entry provides fixtures. The live Console always uses the operator's files.
type Samples = {
  notice: string;
  connect: string;
  publicKey: string;
  release(app: string, dep: string): string;
  artifact(track: Inventory, name: string): { form: FormData; version: string; hash: string };
  Guide: ComponentType<GuideProps>;
  switchUser(name: string, team?: string): void;
};
export const SampleContext = createContext<Samples | null>(null);
export const useSamples = () => useContext(SampleContext);
