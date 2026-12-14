import { reactive } from "vue";
import { questionTitleZh, questionHintZh, choiceLabelZh } from "../data/predict-zh";
import type { Race } from "../data/types";
import type { Question } from "./predict";

export interface FeedOption {
  Id: number; Value: string; Points: string; Type: number; Position: string; Chance: string;
}
export interface FeedQuestion {
  Id: number; No: number; Text: string; SubText: string; OptionTemplateId: number; Status: number;
  Config: { ChoiceLimit: number; MinValue?: number; MaxValue?: number; StepValue?: number };
  Options: FeedOption[]; Answer: FeedOption[];
}
export interface OfficialRound {
  id: number; season: number; slug: string; name: string; title: string; deadline: string; raceStart: string;
}
export interface OfficialGame {
  id: number; questions: FeedQuestion[];
  roster: { Id: string; Type: number; Value: string; TeamName: string }[];
}
interface Bundle { schedule: OfficialRound[]; games: Record<string, OfficialGame>; updatedAt: string }

export const official = reactive({
  schedule: [] as OfficialRound[], games: {} as Record<string, OfficialGame>,
  updatedAt: "", loading: false, error: "", live: false,
});
const KEY = "overpitted.predict.official-feeds";
export const OFFICIAL_MULTIPLIER = 50;
const keyOf = (round: OfficialRound) => `${round.season}:${round.id}`;
let initializing: Promise<void> | undefined;
const pending = new Map<string, Promise<void>>();

function merge(bundle: Bundle) {
  if (!Array.isArray(bundle.schedule) || !bundle.schedule.length) return;
  official.schedule = bundle.schedule;
  for (const round of bundle.schedule) {
    const game = bundle.games[round.id];
    if (!game?.questions?.length || !Array.isArray(game.roster)) continue;
    const previous = official.games[keyOf(round)];
    for (const question of game.questions) {
      const old = previous?.questions.find(item => item.Id === question.Id);
      if (old && publishedAnswer(old).length && !publishedAnswer(question).length) {
        question.Answer = old.Answer;
        question.Status = old.Status;
      }
    }
    official.games[keyOf(round)] = game;
  }
  official.updatedAt = bundle.updatedAt;
}
function persist() {
  try {
    const games = Object.fromEntries(official.schedule.map((r) => [r.id, official.games[keyOf(r)]]).filter(([, g]) => g));
    localStorage.setItem(KEY, JSON.stringify({ schedule: official.schedule, games, updatedAt: official.updatedAt }));
  } catch { /* 题库缓存失败时仍可在当前窗口使用。 */ }
}
async function fetchJson(url: string) {
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error("官网暂时无法连接，正在使用已保存的题库");
  return response.json();
}

export function initOfficial(): Promise<void> {
  if (initializing) return initializing;
  initializing = (async () => {
    official.loading = true;
    try {
      merge(await fetchJson("/predict/snapshot.json"));
    } catch { /* 已存题库还可使用。 */ }
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Bundle | null;
      if (saved && saved.updatedAt > official.updatedAt) merge(saved);
    } catch { /* 忽略损坏的缓存。 */ }
    try {
      const fresh = await fetchJson("/f1/predict");
      if (!Array.isArray(fresh.schedule) || !fresh.schedule.length) throw new Error("官网赛程尚未发布");
      official.schedule = fresh.schedule;
      official.live = true;
      official.error = "";
    } catch (e) { official.error = String((e as Error).message); }
    finally { official.loading = false; }
  })();
  return initializing;
}

export const roundFor = (race: Race) => official.schedule.find((r) =>
  r.slug === race.slug && r.season === Number(race.startDate.slice(0, 4)),
);
export const gameFor = (race: Race) => {
  const round = roundFor(race);
  return round ? official.games[keyOf(round)] : undefined;
};

export function refreshOfficial(race: Race): Promise<void> {
  const round = roundFor(race);
  if (!round) return Promise.resolve();
  const key = keyOf(round);
  if (pending.has(key)) return pending.get(key)!;
  const request = (async () => {
    try {
      const fresh = await fetchJson(`/f1/predict?gameday=${round.id}`);
      // 赛季切换时不可把新赛季同编号的题目套在旧赛季上。
      if (!fresh.schedule?.some((r: OfficialRound) => r.id === round.id && r.season === round.season && r.slug === round.slug)) {
        throw new Error("本站使用已保存的历史题库");
      }
      if (!fresh.game?.questions?.length || !Array.isArray(fresh.game.roster)) throw new Error("官网尚未公布本站题目");
      merge({ ...fresh, games: { [round.id]: fresh.game } });
      official.live = true;
      official.error = "";
      persist();
    } catch (e) {
      official.error = String((e as Error).message);
      official.live = false;
    }
  })().finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

export const optionLabel = choiceLabelZh;

// 领奖台缺位时不能把后面的车手当成第一名，也不能据此结算。
export function publishedAnswer(q: FeedQuestion): string[] {
  const sorted = [...(q.Answer ?? [])].sort((a, b) => Number(a.Position) - Number(b.Position));
  if (q.OptionTemplateId === 1 && sorted.some((o, i) => Number(o.Position) !== i + 1)) return [];
  const answer = sorted.map(o => o.Value);
  if (answer.length < (q.Config.ChoiceLimit || 1) || new Set(answer).size !== answer.length) return [];
  return answer.every(value => q.Options.some(option => option.Value === value)) ? answer : [];
}

export function officialQuestions(game: OfficialGame): Question[] {
  return [...game.questions].sort((a, b) => a.No - b.No).map((q) => {
    const template = q.OptionTemplateId;
    const ordered = template === 1;
    return {
      id: `official:${q.Id}`, label: questionTitleZh(q.Text),
      originalLabel: q.Text,
      hint: ordered ? "猜中前三获得对应 Pitcoins；名次也猜对，该车手奖励翻倍。" : questionHintZh(q.SubText),
      kind: q.Options.every((o) => o.Type === 1) ? "driver" : q.Options.every((o) => o.Type === 2) ? "team" : "choice",
      multi: q.Config.ChoiceLimit || 1,
      presentation: ordered ? "podium" : template === 2 ? "picker" : template === 7 ? "duel" : template === 6 ? "range" : "choices",
      ordered, official: true, locked: q.Status !== 2 || !!q.Answer?.length,
      options: q.Options.map((o) => ({
        value: o.Value, points: Number(o.Points), chance: Number(o.Chance),
        team: game.roster.find((r) => String(r.Id) === String(o.Id) && r.Type === o.Type)?.TeamName ?? "",
      })),
      answer: publishedAnswer(q),
    };
  });
}

/** 不压缩空槽位，领奖台的第一、二、三名必须保留各自位置。 */
export const selections = (answer = "") => answer.split("|");
export const completeQuestion = (q: Question, answer = "") => {
  const selected = selections(answer);
  return selected.length === q.multi && new Set(selected).size === q.multi &&
    selected.every((v) => q.options.some((o) => o.value === v));
};
export function scoreOfficial(questions: Question[], answers: Record<string, string>, boost: string) {
  let score = 0, total = 0, reward = 0;
  for (const q of questions) {
    total += q.multi;
    const seen = new Set<string>();
    selections(answers[q.id]).slice(0, q.multi).forEach((value, i) => {
      if (!value || seen.has(value)) return;
      seen.add(value);
      if (!q.answer.includes(value)) return;
      score++;
      const points = q.options.find((o) => o.value === value)?.points ?? 0;
      reward += points * (q.ordered && q.answer[i] === value ? 2 : 1) * (boost === q.id ? 2 : 1);
    });
  }
  return { score, total, reward: reward * OFFICIAL_MULTIPLIER };
}
