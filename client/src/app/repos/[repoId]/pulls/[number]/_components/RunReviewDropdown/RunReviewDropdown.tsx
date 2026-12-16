/* RunReviewDropdown — the "Run Review" button of the PR page. Its menu is the agent
   picker: tick agents, launch one multi-agent review, land on its results page. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button } from "@devdigest/ui";
import { useLaunchMultiAgent } from "@/lib/hooks/multi-agent";
import { AgentPickerMenu } from "./_components/AgentPickerMenu";
import { s } from "./styles";

export function RunReviewDropdown({
  repoId,
  prId,
  size = "sm",
  kind = "primary",
  warnMerged = false,
}: {
  repoId: string;
  prId: string;
  size?: "sm" | "md" | "lg";
  kind?: "primary" | "secondary";
  /** PR is already merged/closed — dim the trigger and warn, but still allow. */
  warnMerged?: boolean;
}) {
  const t = useTranslations("prReview");
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);
  // The trigger stays mounted, so a launch still navigates after the menu closed. Its
  // error is shown only in the menu, so a failure opens the menu again.
  const { launch, busy, error, failedIds } = useLaunchMultiAgent(repoId, prId, () => setOpen(true));

  React.useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  return (
    <div ref={ref} style={s.root}>
      <div onClick={() => setOpen((o) => !o)}>
        <span
          title={warnMerged ? t("runReview.mergedTooltip") : undefined}
          style={warnMerged ? { opacity: 0.6 } : undefined}
        >
          <Button kind={kind} size={size} iconRight="ChevronDown" icon="Sparkles" loading={busy}>
            {busy ? t("runReview.running") : t("runReview.runReview")}
          </Button>
        </span>
      </div>
      {open && (
        <AgentPickerMenu
          warnMerged={warnMerged}
          busy={busy}
          error={error}
          initialIds={failedIds}
          onLaunch={launch}
          onConfigure={() => setOpen(false)}
        />
      )}
    </div>
  );
}
