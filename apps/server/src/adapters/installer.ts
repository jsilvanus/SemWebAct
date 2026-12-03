import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { parse } from "yaml";
import type { AdapterDefinition } from "../../../../packages/adapter-schema/src/schema.js";
import { validateAdapter } from "../../../../packages/adapter-schema/src/validate.js";
import type { AdapterRegistry, AdapterTrust, InstalledAdapter } from "./registry.js";
import { verifyAdapterTrust, type TrustVerificationPolicy } from "./trust.js";

const execFileAsync = promisify(execFile);

export interface InstallAdapterOptions {
  source?: "git" | "local" | "registry";
  uri?: string;
  pin?: boolean;
  trust?: AdapterTrust;
  policy?: TrustVerificationPolicy;
}

export interface InstallAdapterResult {
  installed: InstalledAdapter;
  adapter: AdapterDefinition;
  sha256: string;
  trustedPublisher: boolean;
}

export class AdapterInstaller {
  constructor(
    private readonly registry: AdapterRegistry,
    private readonly onInstalled?: (adapter: AdapterDefinition) => Promise<void> | void,
  ) {}

  async installFromYaml(
    yamlContent: string,
    options: InstallAdapterOptions = {},
  ): Promise<InstallAdapterResult> {
    const verification = verifyAdapterTrust(yamlContent, options.trust, options.policy);
    if (!verification.verified) {
      throw new Error(`Adapter trust verification failed: ${verification.reason}`);
    }

    const parsed = parse(yamlContent);
    const adapter = validateAdapter(parsed);
    const source = options.source ?? "registry";

    const installed = this.registry.install({
      id: adapter.id,
      name: adapter.name,
      version: adapter.version,
      source,
      author: adapter.author,
      license: adapter.license,
      site: adapter.site,
      permissions: adapter.permissions,
      risk: adapter.risk,
      uri: options.uri ?? `${source}://${adapter.id}@${adapter.version}`,
      pinned: Boolean(options.pin),
      trust: {
        ...options.trust,
        sha256: verification.sha256,
        trustedPublisher: verification.trustedPublisher,
      },
    });

    if (options.pin) {
      this.registry.pin(adapter.id, adapter.version);
    }

    if (this.onInstalled) {
      await this.onInstalled(adapter);
    }

    return {
      installed,
      adapter,
      sha256: verification.sha256,
      trustedPublisher: verification.trustedPublisher,
    };
  }

  async installFromUrl(
    url: string,
    options: Omit<InstallAdapterOptions, "uri"> = {},
  ): Promise<InstallAdapterResult> {
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
      throw new Error(`Unsupported adapter URL protocol: ${parsedUrl.protocol}`);
    }

    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to fetch adapter from ${url} (${response.status})`);
    }

    const yamlContent = await response.text();
    return this.installFromYaml(yamlContent, {
      ...options,
      source: options.source ?? "registry",
      uri: url,
    });
  }

  async installFromGit(
    repoUrl: string,
    options: Omit<InstallAdapterOptions, "source" | "uri"> & {
      ref?: string;
      adapterPath?: string;
    } = {},
  ): Promise<InstallAdapterResult> {
    const tempDir = mkdtempSync(join(tmpdir(), "semwebact-git-"));
    try {
      const args = ["clone", "--depth", "1"];
      if (options.ref) {
        args.push("--branch", options.ref);
      }
      args.push(repoUrl, tempDir);
      await execFileAsync("git", args);

      const filePath = join(tempDir, options.adapterPath ?? "adapter.yaml");
      const yamlContent = readFileSync(filePath, "utf8");
      return await this.installFromYaml(yamlContent, {
        ...options,
        source: "git",
        uri: repoUrl,
      });
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  }
}
