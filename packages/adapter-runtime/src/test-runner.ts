import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { parse } from "yaml";
import { validateAdapter } from "../../adapter-schema/src/validate.js";
import { AdapterExecutor } from "./executor.js";
import type { BrowserDriver } from "./types.js";

export interface AdapterTestExpectation {
  type?: "list" | "object" | "string" | "number" | "boolean";
  min_items?: number;
  required_fields?: string[];
  equals?: unknown;
  contains?: string;
}

export interface AdapterTestSpec {
  action: string;
  input: Record<string, unknown>;
  expect: Record<string, AdapterTestExpectation>;
}

export interface AdapterTestResult {
  testFile?: string;
  adapterId: string;
  action: string;
  passed: boolean;
  errors: string[];
  output?: Record<string, unknown>;
}

export interface DiscoveredAdapterTest {
  adapterFile: string;
  testFile: string;
}

export function discoverAdapterTests(adaptersDir: string): DiscoveredAdapterTest[] {
  const suites: DiscoveredAdapterTest[] = [];
  if (!existsSync(adaptersDir)) {
    return suites;
  }

  for (const entry of readdirSync(adaptersDir).sort()) {
    const adapterDir = join(adaptersDir, entry);
    if (!statSync(adapterDir).isDirectory()) continue;

    const adapterFile = join(adapterDir, "adapter.yaml");
    const testsDir = join(adapterDir, "tests");
    if (!existsSync(adapterFile) || !existsSync(testsDir)) continue;

    for (const testEntry of readdirSync(testsDir).sort()) {
      if (testEntry.endsWith(".yaml") || testEntry.endsWith(".yml")) {
        suites.push({
          adapterFile,
          testFile: join(testsDir, testEntry),
        });
      }
    }
  }

  return suites;
}

export function verifyAdapterTestExpectations(
  output: Record<string, unknown>,
  expectSpec: Record<string, AdapterTestExpectation>,
): string[] {
  const errors: string[] = [];

  for (const [key, rule] of Object.entries(expectSpec)) {
    const value = output[key];
    if (value === undefined) {
      errors.push(`Missing expected output field "${key}"`);
      continue;
    }

    if (rule.type === "list") {
      if (!Array.isArray(value)) {
        errors.push(`Expected "${key}" to be a list`);
        continue;
      }
      if (typeof rule.min_items === "number" && value.length < rule.min_items) {
        errors.push(`Expected "${key}" to have at least ${rule.min_items} items, got ${value.length}`);
      }
      if (rule.required_fields && value.length > 0) {
        const first = value[0];
        if (typeof first !== "object" || first === null) {
          errors.push(`Expected "${key}[0]" to be an object`);
        } else {
          for (const reqField of rule.required_fields) {
            if (!(reqField in first)) {
              errors.push(`Expected "${key}[0]" to contain field "${reqField}"`);
            }
          }
        }
      }
    } else if (rule.type === "object") {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        errors.push(`Expected "${key}" to be an object`);
      } else if (rule.required_fields) {
        for (const reqField of rule.required_fields) {
          if (!(reqField in value)) {
            errors.push(`Expected "${key}" to contain field "${reqField}"`);
          }
        }
      }
    } else if (rule.type === "string" && typeof value !== "string") {
      errors.push(`Expected "${key}" to be a string`);
    } else if (rule.type === "number" && typeof value !== "number") {
      errors.push(`Expected "${key}" to be a number`);
    } else if (rule.type === "boolean" && typeof value !== "boolean") {
      errors.push(`Expected "${key}" to be a boolean`);
    }

    if (rule.equals !== undefined && JSON.stringify(value) !== JSON.stringify(rule.equals)) {
      errors.push(`Expected "${key}" to equal ${JSON.stringify(rule.equals)}`);
    }

    if (rule.contains !== undefined) {
      const serialized = typeof value === "string" ? value : JSON.stringify(value);
      if (!serialized.includes(rule.contains)) {
        errors.push(`Expected "${key}" to contain "${rule.contains}"`);
      }
    }
  }

  return errors;
}

export async function runAdapterTestSpec(
  rawAdapter: unknown,
  rawTestSpec: unknown,
  driver: BrowserDriver,
  testFile?: string,
): Promise<AdapterTestResult> {
  const adapter = validateAdapter(rawAdapter);
  const spec = rawTestSpec as AdapterTestSpec;

  if (!spec || typeof spec.action !== "string" || !spec.action) {
    throw new Error(`Invalid adapter test spec${testFile ? ` (${testFile})` : ""}: missing action`);
  }

  const output = await new AdapterExecutor(adapter, driver).execute(spec.action, spec.input ?? {});
  const errors = verifyAdapterTestExpectations(output, spec.expect ?? {});

  return {
    testFile,
    adapterId: adapter.id,
    action: spec.action,
    passed: errors.length === 0,
    errors,
    output,
  };
}

export async function runAdapterTestFile(
  testFile: string,
  driver: BrowserDriver,
  adapterFile = join(dirname(dirname(testFile)), "adapter.yaml"),
): Promise<AdapterTestResult> {
  const rawAdapter = parse(readFileSync(adapterFile, "utf8"));
  const rawSpec = parse(readFileSync(testFile, "utf8"));
  return runAdapterTestSpec(rawAdapter, rawSpec, driver, testFile);
}
