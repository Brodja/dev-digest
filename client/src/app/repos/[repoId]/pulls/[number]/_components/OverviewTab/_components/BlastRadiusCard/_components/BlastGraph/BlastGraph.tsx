import React from "react";
import { useTranslations } from "next-intl";
import type { DownstreamImpact } from "@devdigest/shared";
import { NODE_H, NODE_W } from "../../constants";
import { layoutGraph, type GraphNode, type GraphNodeKind } from "../../helpers";
import { s } from "./styles";

const STROKE: Record<GraphNodeKind, string> = {
  symbol: "var(--accent)",
  caller: "var(--border-strong)",
  endpoint: "var(--accent-text)",
  cron: "var(--warn)",
};
const nodeWidth = (kind: GraphNodeKind) =>
  kind === "symbol" ? NODE_W.symbol : kind === "caller" ? NODE_W.caller : NODE_W.reach;

function edgePath(a: GraphNode, b: GraphNode): string {
  const x1 = a.x + nodeWidth(a.kind) / 2;
  const x2 = b.x - nodeWidth(b.kind) / 2;
  const mid = (x1 + x2) / 2;
  return `M${x1},${a.y} C${mid},${a.y} ${mid},${b.y} ${x2},${b.y}`;
}

export function BlastGraph({ downstream }: { downstream: DownstreamImpact[] }) {
  const t = useTranslations("blast");
  const layout = React.useMemo(() => layoutGraph(downstream), [downstream]);
  if (layout.nodes.length === 0) return <p>{t("graph.empty")}</p>;

  return (
    <div style={s.wrap}>
      <svg width={layout.width} height={layout.height} style={s.svg} role="img" aria-label={t("graph.ariaLabel")}>
        {layout.edges.map((e) => (
          <path key={e.id} d={edgePath(e.from, e.to)} fill="none" stroke="var(--border-strong)" strokeWidth={1.5} />
        ))}
        {layout.nodes.map((n) => {
          const w = nodeWidth(n.kind);
          return (
            <g key={n.id} transform={`translate(${n.x - w / 2},${n.y - NODE_H / 2})`} data-testid={`blast-node-${n.kind}`}>
              <title>{n.title}</title>
              <rect width={w} height={NODE_H} rx={6} fill="var(--bg-elevated)" stroke={STROKE[n.kind]} strokeWidth={1.25} />
              <text x={w / 2} y={17} textAnchor="middle" fontSize={11} fontFamily="JetBrains Mono, monospace" fill="var(--text-primary)">
                {n.label}
              </text>
            </g>
          );
        })}
      </svg>
      <div style={s.legend}>
        <span>● {t("graph.legend.symbol")}</span>
        <span>● {t("graph.legend.caller")}</span>
        <span>● {t("graph.legend.endpoint")}</span>
        <span>● {t("graph.legend.cron")}</span>
      </div>
    </div>
  );
}
