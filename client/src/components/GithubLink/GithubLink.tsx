/* GithubLink — a link that leads only to https://github.com/. Any other href (empty, javascript:,
   another host) renders the fallback, never an anchor (NFR-5). */
"use client";

import React from "react";
import { safeGithubUrl } from "@/lib/github-urls";
import { s } from "./styles";

export interface GithubLinkProps {
  href: string | null;
  children: React.ReactNode;
  fallback?: React.ReactNode;
}

export function GithubLink({ href, children, fallback = null }: GithubLinkProps) {
  const safe = safeGithubUrl(href);
  if (!safe) return <>{fallback}</>;
  return (
    <a href={safe} target="_blank" rel="noopener noreferrer" style={s.link}>
      {children}
    </a>
  );
}
