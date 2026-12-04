// F1 Predict 的公开题库；只读取题目与赛程，不调用账号或提交接口。
const BASE = "https://f1predict.formula1.com/feeds/";
const cache = new Map();
const pending = new Map();
const TTL = 60_000;

async function feed(path) {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  if (pending.has(path)) return pending.get(path);
  const request = (async () => {
    const response = await fetch(BASE + path, { signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error(`官网题库暂不可用（HTTP ${response.status}）`);
    const body = await response.json();
    if (!body.Meta?.Success || body.Data?.Value == null) throw new Error("官网题库尚未发布");
    cache.set(path, { at: Date.now(), value: body.Data.Value });
    return body.Data.Value;
  })().finally(() => pending.delete(path));
  pending.set(path, request);
  return request;
}

export function predictionSchedule(rows) {
  return rows.filter((row) => row.SessionType === "Qualifying" && !row.IsBonusRound).map((row) => ({
    id: row.GamedayId,
    season: Number(row.Season),
    slug: row.CircuitLocation.toLowerCase().replace(/\s+/g, "-"),
    name: row.CircuitLocation,
    title: row.MeetingName,
    deadline: row.SessionStartDateISO8601,
    raceStart: rows.find((r) => r.GamedayId === row.GamedayId && r.SessionType === "Race")?.SessionStartDateISO8601 ?? "",
  }));
}

export async function fetchPrediction(gameId) {
  const schedule = predictionSchedule(await feed("schedule/raceday_en.json"));
  if (gameId == null) return { schedule, updatedAt: new Date().toISOString() };
  const id = Number(gameId);
  if (!Number.isInteger(id) || !schedule.some((r) => r.id === id)) throw new Error("无效的预测赛站");
  const [questions, roster] = await Promise.all([
    feed(`questions/questions_${id}_en.json`),
    feed(`drivers/drivers_${id}_en.json`),
  ]);
  if (!Array.isArray(questions.Questions) || !questions.Questions.length || !Array.isArray(roster)) {
    throw new Error("官网尚未公布本站预测题目");
  }
  return { schedule, game: { id, questions: questions.Questions, roster }, updatedAt: new Date().toISOString() };
}
