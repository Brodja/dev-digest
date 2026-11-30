import type { IntentSource, IntentSourceKind } from "@devdigest/shared";
import { ApiError } from "@/lib/api";
import { CHIP_SOURCE_KINDS } from "./constants";

export type IntentErrorKind = "not_computed" | "unconfigured" | "error";

export function intentErrorKind(err: unknown): IntentErrorKind {
  if (err instanceof ApiError) {
    if (err.code === "intent_not_computed") return "not_computed";
    if (err.code === "intent_model_unconfigured") return "unconfigured";
  }
  return "error";
}

export function chipSources(sources: IntentSource[]): IntentSource[] {
  return sources.filter((src) => (CHIP_SOURCE_KINDS as readonly IntentSourceKind[]).includes(src.kind));
}

export function modelLabel(provider: string | null, model: string | null): string | null {
  if (!model) return null;
  return provider ? `${provider}/${model}` : model;
}
