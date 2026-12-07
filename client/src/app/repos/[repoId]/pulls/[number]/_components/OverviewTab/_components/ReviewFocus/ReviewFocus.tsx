"use client";

import React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Card, SectionLabel, Skeleton } from "@devdigest/ui";
import type { ReviewFocusItem } from "@devdigest/shared";
import { focusHref } from "./helpers";
import { s } from "./styles";

interface ReviewFocusProps {
  items: ReviewFocusItem[];
  /** A generation is running: skeletons replace the list. */
  pending: boolean;
}

/** Where to start reading. Each item opens Files changed at its file and line. Paths and reasons are model output: plain text only. */
export function ReviewFocus({ items, pending }: ReviewFocusProps) {
  const t = useTranslations("brief");
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();

  return (
    <Card pad>
      <SectionLabel icon="Eye" right={pending ? undefined : <span style={s.count}>{items.length}</span>}>
        {t("focus.title")}
      </SectionLabel>

      {pending ? (
        <div style={s.skeleton} aria-label={t("focus.loading")}>
          <Skeleton height={14} width="85%" />
          <Skeleton height={14} width="70%" />
          <Skeleton height={14} width="60%" />
        </div>
      ) : items.length === 0 ? (
        <p style={s.muted}>{t("focus.empty")}</p>
      ) : (
        <ul style={s.list}>
          {items.map((item, i) => (
            <li key={`${item.file}:${item.line}:${i}`}>
              <button type="button" style={s.item} onClick={() => router.push(focusHref(pathname, search, item))}>
                {item.line > 0
                  ? t("focus.itemWithLine", { file: item.file, line: String(item.line), reason: item.reason })
                  : t("focus.item", { file: item.file, reason: item.reason })}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
