// The election the lab targets and the bundled recording of a real run. Both are committed JSON:
// lab.target.json is written by scripts/setup-lab-election.ts, lab.recording.json by scripts/record-attack-lab.ts.
import target from "./lab.target.json";
import recording from "./lab.recording.json";
import { parseRecording, type LabRecording, type LabTarget } from "./lab";

export const LAB_TARGET = target as unknown as LabTarget;

export type RecordingState = { ok: true; recording: LabRecording } | { ok: false; error: string };

export function loadRecording(json: unknown = recording): RecordingState {
  try {
    return { ok: true, recording: parseRecording(json) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
