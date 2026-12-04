/**
 * 车队颜色表：当代车队来自官网结果表，历史车队官网没有颜色，这里按队名给一份常用的。
 * 名称按小写包含匹配，先比完整名再比关键字。
 */
import seasonColors from "./season-team-colors.json" with { type: "json" };
const COLORS = [
  // 当代
  ["mercedes", "#27F4D2"],
  ["ferrari", "#E8002D"],
  ["mclaren", "#FF8000"],
  ["red bull", "#3671C6"],
  ["racing bulls", "#6692FF"],
  ["toro rosso", "#C8102E"],
  ["alphatauri", "#2B2B33"],
  ["williams", "#1868DB"],
  ["aston martin", "#229971"],
  ["alpine", "#00A1E8"],
  ["haas", "#B6BABD"],
  ["audi", "#FF2D00"],
  ["cadillac", "#AAAAAD"],
  ["sauber", "#2B4A8B"],
  ["kick sauber", "#00E701"],
  ["bmw sauber", "#0C2E5C"],
  ["toyota", "#E30613"],
  ["honda", "#C8102E"],
  ["brawn", "#B9FF5A"],
  ["force india", "#F5A6C9"],
  ["racing point", "#F5A6C9"],
  ["benetton", "#00A650"],
  ["renault", "#FFD800"],
  ["jordan", "#FFD800"],
  ["jaguar", "#0E4C3A"],
  ["stewart", "#0A3A2A"],
  ["bar", "#C8102E"],
  ["lotus", "#007A33"],
  ["tyrrell", "#1C3F94"],
  ["matra", "#1C3F94"],
  ["ligier", "#1C3F94"],
  ["brabham", "#0C2D6B"],
  ["cooper", "#0F5A2D"],
  ["brm", "#0B6E4F"],
  ["vanwall", "#1B6B3A"],
  ["alfa romeo", "#A6192E"],
  ["maserati", "#C41E3A"],
  ["march", "#C8102E"],
  ["arrows", "#E4572E"],
  ["shadow", "#2B2B2B"],
  ["wolf", "#C9A227"],
  ["hesketh", "#B04A1E"],
  ["minardi", "#F2C200"],
  [" leyton house", "#00A3A3"],
  ["leyton house", "#00A3A3"],
  ["dallara", "#1C3F94"],
  ["lola", "#1C3F94"],
  ["jordan grand prix", "#FFD800"],
  ["prost", "#1C3F94"],
  ["super aguri", "#C8102E"],
  ["virgin", "#B30000"],
  ["caterham", "#007A33"],
  ["marussia", "#B30000"],
  ["manor", "#B30000"],
  ["hrT", "#B0B0B0"],
  ["lotus f1", "#C9A227"],
  ["racing point force india", "#F5A6C9"],
];

const FALLBACK = "#9A9AA2";

export function teamIdentity(name) {
  const n = String(name ?? "").toLowerCase().trim();
  if (/^(?:rb|rb f1 team)(?:\s|$)/.test(n)) return "rb";
  const matches = COLORS.map(([key]) => key.trim().toLowerCase()).filter((key) => n.includes(key));
  matches.sort((a,b) => n.indexOf(a)-n.indexOf(b) || b.length-a.length);
  const key = matches[0] ?? n;
  return key === "kick sauber" ? "sauber" : key === "racing point force india" ? "racing point" : key;
}

export function colorForTeam(name, year) {
  const key = teamIdentity(name);
  const annualColors = seasonColors.seasons[year] ?? {};
  // 历史表可能写赞助商名（Kick Sauber），查找时与成绩表使用同一身份。
  const annual = annualColors[key] ?? Object.entries(annualColors).find(([name]) => teamIdentity(name) === key)?.[1];
  if (annual) return annual;
  const hit = COLORS.find(([k]) => k.trim().toLowerCase() === key);
  return hit?.[1] ?? FALLBACK;
}

export { FALLBACK as TEAM_COLOR_FALLBACK };
