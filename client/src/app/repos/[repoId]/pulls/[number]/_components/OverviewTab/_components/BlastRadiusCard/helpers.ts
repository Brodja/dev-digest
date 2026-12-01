import type { BlastDegradedReason, BlastRadiusResponse, DownstreamImpact } from "@devdigest/shared";
import { githubBlobUrl } from "@/lib/github-urls";
import { COL_X, GRAPH_LABEL_MAX, GRAPH_PAD, ROW_H } from "./constants";

/** Why the index behind the answer is incomplete, or null when it is whole.
    A partial index arrives as `degraded: false`, so it is derived from `index_status`. */
export function incompleteReason(
  data: Pick<BlastRadiusResponse, "degraded" | "reason" | "index_status">,
): BlastDegradedReason | null {
  if (data.degraded) return data.reason ?? "no_data";
  if (data.index_status === "partial") return "index_partial";
  return null;
}

/** GitHub link to `file:line` at the indexed ref (`blob_ref`), not the PR head. */
export function callerHref(
  repoFullName: string | null | undefined,
  blobRef: string,
  file: string,
  line: number,
): string | null {
  return repoFullName ? githubBlobUrl(repoFullName, blobRef, file, line) : null;
}

export type GraphNodeKind = "symbol" | "caller" | "endpoint" | "cron";
export interface GraphNode {
  id: string;
  kind: GraphNodeKind;
  x: number;
  y: number;
  label: string;
  title: string;
}
export interface GraphEdge {
  id: string;
  from: GraphNode;
  to: GraphNode;
}
export interface GraphLayout {
  width: number;
  height: number;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export function truncateLabel(text: string, max = GRAPH_LABEL_MAX): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Column layout: changed symbol → its callers → its endpoints and crons.
    Each group takes as many rows as its longest column; nothing is dropped. */
export function layoutGraph(downstream: DownstreamImpact[]): GraphLayout {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  let row = 0;
  downstream.forEach((group, g) => {
    const reach = [
      ...group.endpoints_affected.map((label) => ({ kind: "endpoint" as const, label })),
      ...group.crons_affected.map((label) => ({ kind: "cron" as const, label })),
    ];
    const rows = Math.max(group.callers.length, reach.length, 1);
    const y = (r: number) => GRAPH_PAD + (row + r) * ROW_H + ROW_H / 2;
    const symbol: GraphNode = {
      id: `s${g}`,
      kind: "symbol",
      x: COL_X.symbol,
      y: GRAPH_PAD + row * ROW_H + (rows * ROW_H) / 2,
      label: truncateLabel(group.symbol),
      title: group.symbol,
    };
    nodes.push(symbol);
    group.callers.forEach((c, i) => {
      const node: GraphNode = {
        id: `s${g}c${i}`,
        kind: "caller",
        x: COL_X.caller,
        y: y(i),
        label: truncateLabel(c.name),
        title: `${c.name} (${c.file}:${c.line})`,
      };
      nodes.push(node);
      edges.push({ id: `${symbol.id}-${node.id}`, from: symbol, to: node });
    });
    reach.forEach((r, i) => {
      const node: GraphNode = {
        id: `s${g}r${i}`,
        kind: r.kind,
        x: COL_X.reach,
        y: y(i),
        label: truncateLabel(r.label),
        title: r.label,
      };
      nodes.push(node);
      edges.push({ id: `${symbol.id}-${node.id}`, from: symbol, to: node });
    });
    row += rows;
  });
  return {
    width: COL_X.reach + COL_X.symbol,
    height: GRAPH_PAD * 2 + row * ROW_H,
    nodes,
    edges,
  };
}
