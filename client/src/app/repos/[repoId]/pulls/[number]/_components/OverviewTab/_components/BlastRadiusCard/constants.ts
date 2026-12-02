/** Graph geometry (px). Layout only — these never cap how much data is drawn. */
export const COL_X = { symbol: 80, caller: 300, reach: 520 } as const;
export const ROW_H = 36;
export const GRAPH_PAD = 12;
export const NODE_W = { symbol: 130, caller: 150, reach: 160 } as const;
export const NODE_H = 26;
export const GRAPH_LABEL_MAX = 18;

export const VIEWS = ["tree", "graph"] as const;
export type BlastView = (typeof VIEWS)[number];
