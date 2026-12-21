// The verified native launch entry registers functions, not download locations.
type ComponentModule = {
  meta: { version: string; deps: string[] };
  run: (load: (id: string) => unknown, module: { exports: unknown }, exports: unknown) => void;
};
type Registry = Record<string, ComponentModule>;
type Shared = Record<string, unknown>;
export type ModuleSignal = 'moduleLoaded' | 'moduleError';
type Reporter = (name: string, version: string, signal: ModuleSignal) => void;
export type ModuleHost = ReturnType<typeof createModuleHost>;

export function createModuleHost(
  shared: Shared = {},
  report?: Reporter,
  onError?: (error: unknown) => void,
) {
  const registry =
    (globalThis as typeof globalThis & { __NOW_MODULES__?: Registry }).__NOW_MODULES__ ?? {};
  const instances = new Map<string, unknown>();
  const loading = new Set<string>();
  const failed = new Set<string>();
  const owns = (id: string) => Object.prototype.hasOwnProperty.call(registry, id);

  function error(id: string, reason: unknown) {
    if (!owns(id) || failed.has(id)) return;
    failed.add(id);
    report?.(id, registry[id].meta.version, 'moduleError');
    onError?.(reason);
  }
  function load(id: string): unknown {
    if (failed.has(id)) throw Error('Module unavailable ' + id);
    if (instances.has(id)) return instances.get(id);
    if (!owns(id)) throw Error('Missing module ' + id);
    if (loading.has(id)) throw Error('Circular module import ' + id);
    loading.add(id);
    const factory = registry[id];
    const record: { exports: unknown } = { exports: {} };
    function resolve(name: string): unknown {
      if (name.startsWith('@now/')) {
        const dep = name.slice(5);
        if (factory.meta.deps.includes(dep)) return load(dep);
      } else if (Object.prototype.hasOwnProperty.call(shared, name)) return shared[name];
      throw Error('Undeclared import ' + name + ' in ' + id);
    }
    try {
      factory.run(resolve, record, record.exports);
      instances.set(id, record.exports);
      report?.(id, factory.meta.version, 'moduleLoaded');
      return record.exports;
    } catch (reason) {
      error(id, reason);
      throw reason;
    } finally {
      loading.delete(id);
    }
  }

  return {
    versions: Object.freeze(
      Object.fromEntries(Object.entries(registry).map(([id, f]) => [id, f.meta.version])),
    ),
    // Use this for startup-critical modules before the healthy launch signal.
    preload(...names: string[]) {
      (names.length ? names : Object.keys(registry)).forEach(load);
    },
    error,
    module<T>(id: string, fallback: T): T {
      if (!owns(id) || failed.has(id)) return fallback;
      try {
        const value = load(id) as { default?: T } | null;
        const exported = value?.default ?? value;
        if (exported == null || typeof exported !== typeof fallback)
          throw Error('Incompatible export ' + id);
        return exported as T;
      } catch (reason) {
        error(id, reason);
        return fallback;
      }
    },
  };
}
