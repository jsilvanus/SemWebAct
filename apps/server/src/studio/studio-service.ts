import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { validateAdapter } from "../../../../packages/adapter-schema/src/validate.js";
import type { RecordingPackage } from "../../../../packages/recorder-protocol/src/recording.js";
import {
  buildReplayTest,
  generateAdapterYaml,
  inferObjectsFromRecording,
  toActionFromInteractionSequence,
} from "../../../studio/editor/src/studio-workflow.js";
import { DeterministicRecorder } from "../../../studio/recorder/src/recorder.js";
import type { AdapterInstaller } from "../adapters/installer.js";

export interface StudioRecordingSession {
  id: string;
  site: string;
  pageTitle: string;
  startedAt: string;
  recorder: DeterministicRecorder;
}

export interface StudioEventInput {
  type: "click" | "fill" | "press";
  url: string;
  candidateLocators?: string[];
  value?: string;
  semanticLabel?: string;
}

export interface GenerateAdapterOptions {
  id: string;
  name: string;
  version?: string;
  domains: string[];
  actionName?: string;
  actionDescription?: string;
  risk?: "read" | "write" | "sensitive" | "destructive";
  approval?: "none" | "required";
}

export interface GeneratedStudioBundle {
  adapterYaml: string;
  replayTestYaml: string;
  recording: RecordingPackage;
  valid: boolean;
  validationError?: string;
}

export class StudioService {
  private readonly recordings = new Map<string, StudioRecordingSession>();

  constructor(
    private readonly installer?: AdapterInstaller,
    private readonly adaptersDir?: string,
  ) {}

  startRecording(site: string, pageTitle = site): { id: string; site: string; pageTitle: string; startedAt: string } {
    if (!site) {
      throw new Error("site is required");
    }
    const id = crypto.randomUUID();
    const startedAt = new Date().toISOString();
    this.recordings.set(id, {
      id,
      site,
      pageTitle,
      startedAt,
      recorder: new DeterministicRecorder(),
    });
    return { id, site, pageTitle, startedAt };
  }

  listRecordings(): Array<{ id: string; site: string; pageTitle: string; startedAt: string; eventCount: number }> {
    return [...this.recordings.values()].map((rec) => ({
      id: rec.id,
      site: rec.site,
      pageTitle: rec.pageTitle,
      startedAt: rec.startedAt,
      eventCount: rec.recorder.export(rec.site, rec.pageTitle).interactions.length,
    }));
  }

  recordEvent(recordingId: string, event: StudioEventInput): RecordingPackage {
    const session = this.requireRecording(recordingId);
    const locators = event.candidateLocators ?? [];

    if (event.type === "click") {
      session.recorder.recordClick(event.url, locators, event.semanticLabel);
    } else if (event.type === "fill") {
      session.recorder.recordFill(event.url, locators, event.value ?? "", event.semanticLabel);
    } else if (event.type === "press") {
      session.recorder.recordPress(event.url, event.value ?? "Enter", event.semanticLabel);
    } else {
      throw new Error(`Unsupported recording event type: ${String(event.type)}`);
    }

    return session.recorder.export(session.site, session.pageTitle);
  }

  generate(recordingId: string, options: GenerateAdapterOptions): GeneratedStudioBundle {
    const session = this.requireRecording(recordingId);
    const recording = session.recorder.export(session.site, session.pageTitle);
    const objects = inferObjectsFromRecording(recording);
    const actionName = options.actionName ?? "run";
    const action = toActionFromInteractionSequence(
      actionName,
      options.actionDescription ?? `Recorded action for ${options.name}`,
      recording.interactions,
    );

    const adapterYaml = generateAdapterYaml({
      id: options.id,
      name: options.name,
      version: options.version ?? "1.0.0",
      domains: options.domains,
      risk: options.risk ?? "read",
      approval: options.approval ?? "none",
      objects,
      actions: [action],
    });

    const replayTestYaml = buildReplayTest(actionName, {}, {});

    let valid = true;
    let validationError: string | undefined;
    try {
      validateAdapter(parse(adapterYaml));
    } catch (error) {
      valid = false;
      validationError = error instanceof Error ? error.message : String(error);
    }

    return {
      adapterYaml,
      replayTestYaml,
      recording,
      valid,
      validationError,
    };
  }

  async saveAdapter(adapterYaml: string, replayTestYaml?: string, testName = "recorded"): Promise<{ id: string; version: string; filePath?: string }> {
    const parsed = validateAdapter(parse(adapterYaml));

    let filePath: string | undefined;
    if (this.adaptersDir) {
      const safeDir = parsed.id.replace(/[^a-zA-Z0-9._-]/g, "_");
      const targetDir = join(this.adaptersDir, safeDir);
      mkdirSync(targetDir, { recursive: true });
      filePath = join(targetDir, "adapter.yaml");
      writeFileSync(filePath, adapterYaml, "utf8");

      if (replayTestYaml) {
        const testsDir = join(targetDir, "tests");
        mkdirSync(testsDir, { recursive: true });
        writeFileSync(join(testsDir, `${testName}.yaml`), replayTestYaml, "utf8");
      }
    }

    if (this.installer) {
      await this.installer.installFromYaml(adapterYaml, {
        source: "local",
        uri: filePath ?? `studio://${parsed.id}@${parsed.version}`,
      });
    }

    return { id: parsed.id, version: parsed.version, filePath };
  }

  private requireRecording(id: string): StudioRecordingSession {
    const rec = this.recordings.get(id);
    if (!rec) {
      throw new Error(`Unknown studio recording: ${id}`);
    }
    return rec;
  }
}
