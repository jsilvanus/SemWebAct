import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import type { AdapterDefinition } from "../../../../packages/adapter-schema/src/schema.js";
import { validateAdapter } from "../../../../packages/adapter-schema/src/validate.js";
import type { AdapterRegistry } from "./registry.js";

export interface LoadedAdapter {
  filePath: string;
  adapter: AdapterDefinition;
}

function collectAdapterFiles(dirPath: string): string[] {
  const results: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dirPath);
  } catch {
    return results;
  }

  for (const entry of entries) {
    const fullPath = join(dirPath, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      if (entry === "tests" || entry === "node_modules") continue;
      results.push(...collectAdapterFiles(fullPath));
    } else if (entry === "adapter.yaml" || entry.endsWith(".adapter.yaml")) {
      results.push(fullPath);
    }
  }

  return results.sort();
}

export function loadAdaptersFromDirectory(
  dirPath: string,
  registry?: AdapterRegistry,
): LoadedAdapter[] {
  const files = collectAdapterFiles(dirPath);
  const loaded: LoadedAdapter[] = [];

  for (const filePath of files) {
    const raw = parse(readFileSync(filePath, "utf8"));
    const adapter = validateAdapter(raw);
    if (registry) {
      registry.installFromLocal({
        id: adapter.id,
        name: adapter.name,
        version: adapter.version,
        author: adapter.author,
        license: adapter.license,
        site: adapter.site,
        permissions: adapter.permissions,
        risk: adapter.risk,
        uri: filePath,
      });
    }
    loaded.push({ filePath, adapter });
  }

  return loaded;
}
