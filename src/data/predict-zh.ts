import hints from "./predict-hints-zh.json";
import names from "./names-zh.json";
const ZH_NAME: Record<string, string> = names;

export const normalizeQuestion = (text: string) => text.normalize("NFKC").replace(/[’‘]/g, "'").replace(/[‑–—]/g, "-").replace(/\s+/g, " ").trim();
const EXACT: Record<string, string> = {
  "Which driver takes pole position?": "哪位车手会获得杆位？",
  "Which driver qualifies highest?": "哪位车手的排位赛名次最高？",
  "Which driver qualifies for the Grand Prix highest?": "哪位车手的大奖赛排位名次最高？",
  "How many teams will get a driver into Q3?": "有多少支车队能让车手进入 Q3？",
  "How many teams will get a car into Q3?": "有多少支车队能进入 Q3？",
  "Which team will set the fastest pitstop time of the race?": "哪支车队会完成正赛最快进站？",
  "Who will set the fastest lap time of the race?": "谁会跑出正赛最快圈？",
  "Which team scores the highest race finishing position?": "哪支车队会取得最高的正赛完赛名次？",
  "How many classified finishers?": "有多少位车手获得完赛排名？",
  "In The Sprint, which driver finishes highest?": "哪位车手的冲刺赛名次最高？",
  "Which of these teams will score the most points over the weekend?": "以下哪支车队会在整个周末拿到最多积分？",
  "Which driver finishes ahead in Grand Prix?": "以下哪位车手的正赛名次最高？",
  "Which driver finishes ahead in the Grand Prix?": "以下哪位车手的正赛名次最高？",
  "Who finishes ahead in the Grand Prix?": "谁的正赛名次更高？",
  "Will both Williams cars get out of Q1?": "两辆威廉姆斯都能通过 Q1 吗？",
  "Who leads the Drivers' Championship after the Miami Grand Prix?": "迈阿密站结束后，谁会领跑车手积分榜？",
  "How many teams score points in the Sprint?": "有多少支车队能在冲刺赛中获得积分？",
  "How many teams scores points in The Sprint?": "有多少支车队能在冲刺赛中获得积分？",
  "How many teams will score points in The Sprint?": "有多少支车队能在冲刺赛中获得积分？",
  "Will both Racing Bulls cars get out of Q1?": "两辆 Racing Bulls 都能通过 Q1 吗？",
  "How many times will the Safety Car or VSC be required during the Grand Prix?": "正赛会出动几次安全车或虚拟安全车？",
  "How many times will the Safety Car or VSC be called upon during the Grand Prix?": "正赛会出动几次安全车或虚拟安全车？",
  "Who's ahead in the Teams' Championship after the Canadian Grand Prix?": "加拿大站结束后，哪支车队的积分排名更高？",
  "Will Aston Martin get a car into Q2?": "阿斯顿·马丁能有一辆赛车进入 Q2 吗？",
  "How many times will the red flag be used during Sunday's race?": "周日正赛会出示几次红旗？",
  "Will we see all 22 cars complete the first lap of the race?": "全部 22 辆赛车都能完成正赛第一圈吗？",
  "Will Audi get a car into Q3?": "奥迪能有一辆赛车进入 Q3 吗？",
  "Will there be a Safety Car or VSC during the GP?": "大奖赛期间会出动安全车或虚拟安全车吗？",
  "Will the Safety Car or VSC be required during the Grand Prix?": "大奖赛期间会出动安全车或虚拟安全车吗？",
  "Will Haas get a car into Q3?": "哈斯能有一辆赛车进入 Q3 吗？",
  "Who leaves Austria 2nd in the Drivers' Championship.": "奥地利站结束后，谁会位列车手积分榜第二？",
  "How many British drivers score points in the Grand Prix on Sunday?": "周日正赛会有多少位英国车手获得积分？",
  "Will a British driver win the Grand Prix on Sunday?": "英国车手会赢得周日的大奖赛吗？",
  "Will Racing Bulls get both cars into Q3?": "Racing Bulls 两辆赛车都能进入 Q3 吗？",
  "Which of these teams will score the most points?": "以下哪支车队会拿到最多积分？",
  "Most positions gained by a driver in the race?": "正赛中单个车手最多能提升多少个名次？",
  "Will we see a new Belgian Grand Prix winner?": "本届比利时大奖赛会出现新的获胜车手吗？",
  "Will Aston Martin get both cars into Q2?": "阿斯顿·马丁两辆赛车都能进入 Q2 吗？",
  "Will we see a new Hungarian Grand Prix winner?": "本届匈牙利大奖赛会出现新的获胜车手吗？",
  "Combining The Sprint and Grand Prix, which of these teams will score the most points ?": "合计冲刺赛和正赛，以下哪支车队得分最多？",
  "Who'll be the fastest driver in qualifying?": "谁会在排位赛中跑出最快成绩？",
  "Will both Aston Martins progress beyond Q1?": "两辆阿斯顿·马丁都能通过 Q1 吗？",
  "How many Haas and Cadillac cars will be classified as finishers?": "哈斯和凯迪拉克共有多少辆赛车能获得完赛排名？",
  "Will a new F1 Drivers' Champion be crowned this weekend?": "本周末会产生新的 F1 车手世界冠军吗？",
  "Which driver will leave Mexico City second in the Championship standings?": "墨西哥城站结束后，谁会位列车手积分榜第二？",
  "Which driver will leave São Paulo second in the Championship standings?": "圣保罗站结束后，谁会位列车手积分榜第二？",
  "Which team takes 3rd place in the Constructors' Championship?": "哪支车队会获得车队年度第三名？",
};
const nameZh = (name: string) => ZH_NAME[name] ?? ({ "Rafael Câmara": "卡马拉", "Aston Martin": "阿斯顿·马丁", "Haas": "哈斯", "Williams": "威廉姆斯", "Audi": "奥迪", "Alpine": "Alpine" } as Record<string, string>)[name] ?? name;

export function questionTitleZh(original: string): string {
  const text = normalizeQuestion(original);
  if (EXACT[text]) return EXACT[text];
  if (/^Predict the podium/.test(text)) return "预测本站领奖台的三位车手";
  if (/^Who qualifies highest for /.test(text)) return "以下哪位车手的本站排位赛名次更高？";
  let match = /^Where (?:will|does) (.+?) finish(?: the race)?\?$/.exec(text);
  if (match) return `${nameZh(match[1]!)}的正赛名次会落在哪个区间？`;
  match = /(?:where does |Where does )(.+?) finish(?: in The Sprint)?\?/.exec(text);
  if (match) return `${nameZh(match[1]!)}的冲刺赛名次会落在哪个区间？`;
  match = /^What is the furthest (?:an? )(.+?) car will progress in qualifying\?$/.exec(text);
  if (match) return `${nameZh(match[1]!)}最远能晋级到排位赛哪一节？`;
  match = /^Will the Safety Car or VSC be required during the first (\d+) laps of the Grand Prix\?$/.exec(text);
  if (match) return `正赛前 ${match[1]} 圈会出动安全车或虚拟安全车吗？`;
  return text;
}
export const questionHintZh = (text: string) => (hints as Record<string, string>)[normalizeQuestion(text)] ?? text;
export function choiceLabelZh(value: string): string {
  const text = value.trim();
  const labels: Record<string, string> = { Podium: "领奖台", "Not Classified": "未获排名", Yes: "是", No: "否", Tied: "并列" };
  if (labels[text]) return labels[text];
  const range = /^(\d+)(?:st|nd|rd|th)\s*-\s*(\d+)(?:st|nd|rd|th)$/.exec(text);
  if (range) return `第 ${range[1]}–${range[2]} 名`;
  return ZH_NAME[text] ?? text;
}
