/* CiRefreshErrors — why a refresh from GitHub failed: one line per repository, or the message of
   the failed request. Plain text (NFR-5); nothing to show renders nothing. */
"use client";

import { useTranslations } from "next-intl";
import type { CiRunList } from "@devdigest/shared";
import { s } from "./styles";

export function CiRefreshErrors({ errors, failure }: { errors: CiRunList["errors"]; failure: string | null }) {
  const t = useTranslations("ci");
  if (failure === null && errors.length === 0) return null;
  return (
    <div role="alert" style={s.box}>
      {failure !== null && <div>{t("runs.refreshFailed", { message: failure })}</div>}
      {errors.map((e) => (
        <div key={e.repo}>{t("runs.refreshError", { repo: e.repo, message: e.message })}</div>
      ))}
    </div>
  );
}
