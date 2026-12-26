import type { StyleId } from "../engine/types";

/**
 * White is yours, black is what Cadence added, and each style is one flat colour.
 * Every colour keeps white shapes above 3:1 and black text above 5:1.
 */
export const FIELD: Record<StyleId, string> = {
  lofi: "#ff4f8b",
  trap: "#2e86ff",
  house: "#00a65a",
  boombap: "#ff5a1f",
};

export const STAGE = "#000000";
export const YOURS = "#ffffff";
export const ADDED = "#000000";
