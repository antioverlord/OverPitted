import { contentImage } from './content-overrides';
import { f1 } from '../stores/f1';

/**
 * Pic 目录里的图片匹配：文件名就是车手或车队名字（支持中文名、英文名、缩写、slug）。
 * 新增图片后重新启动 dev 即生效；没有匹配时回退到官网头像/车图。
 */
const FILES = import.meta.glob("/Pic/*.{png,PNG,jpg,JPG,jpeg,JPEG,webp,WEBP,avif}", {
  eager: true,
  query: "?url",
  import: "default",
}) as Record<string, string>;

const norm = (s: string) =>
  s
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[（(].*?[)）]/g, "")
    .replace(/[\s\-_.·'’]/g, "")
    .trim();

/** 中文名 → 官网英文名，方便用「维斯塔潘.png」这样的文件名。 */
export const ZH_NAME: Record<string, string> = {
  "Kimi Antonelli": "安东内利",
  "Max Verstappen": "维斯塔潘",
  "George Russell": "拉塞尔",
  "Lewis Hamilton": "汉密尔顿",
  "Lando Norris": "诺里斯",
  "Charles Leclerc": "勒克莱尔",
  "Oscar Piastri": "皮亚斯特里",
  "Isack Hadjar": "哈贾尔",
  "Liam Lawson": "劳森",
  "Pierre Gasly": "加斯利",
  "Arvid Lindblad": "林德布拉德",
  "Franco Colapinto": "科拉平托",
  "Oliver Bearman": "贝尔曼",
  "Gabriel Bortoleto": "博尔托莱托",
  "Nico Hulkenberg": "霍肯伯格",
  "Carlos Sainz": "塞恩斯",
  "Esteban Ocon": "奥康",
  "Fernando Alonso": "阿隆索",
  "Alexander Albon": "阿尔本",
  "Lance Stroll": "斯特罗尔",
  "Valtteri Bottas": "博塔斯",
  "Sergio Perez": "佩雷兹",
  "Rafael Camara": "卡马拉",
  Mercedes: "梅赛德斯",
  Ferrari: "法拉利",
  "Red Bull Racing": "红牛",
  McLaren: "迈凯伦",
  "Racing Bulls": "小红牛",
  Williams: "威廉姆斯",
  "Aston Martin": "阿斯顿马丁",
  Alpine: "阿尔派",
  "Haas F1 Team": "哈斯",
  Audi: "奥迪",
  Cadillac: "凯迪拉克",
};

const INDEX = new Map<string, string>();
for (const [path, url] of Object.entries(FILES)) {
  const name = path.split("/").pop() ?? "";
  INDEX.set(norm(name.replace(/\.[a-z0-9]+$/i, "")), url);
}

/** 已放进 Pic 的图片文件名（调试用）。 */
export const PIC_FILES = Object.keys(FILES).map((p) => p.split("/").pop() ?? p);

export function picFor(...candidates: (string | undefined | null)[]): string {
  const keys = candidates.filter(Boolean).map((c) => norm(String(c)));
  for (const k of keys) {
    if (!k) continue;
    const hit = INDEX.get(k);
    if (hit) return hit;
  }
  // 退一步：文件名里包含候选词，或候选词里包含文件名（至少 4 个字符，避免误配）。
  for (const [k, url] of INDEX) {
    for (const c of keys) {
      if (c.length >= 4 && (k.includes(c) || c.includes(k))) return url;
    }
  }
  return "";
}

export const driverPic = (d: { name: string; code?: string; slug?: string }) => {
  const custom = contentImage(f1.data.season, 'driver', d.name);
  if (custom) return custom;
  // 姓氏相同不代表同一位车手：不能把 Mick / Ralf 的图错配成 Michael。
  for (const candidate of [ZH_NAME[d.name], d.name, d.code, d.slug]) {
    if (candidate && INDEX.has(norm(candidate))) return INDEX.get(norm(candidate))!;
  }
  return "";
};

export const teamPic = (t: { name: string; slug?: string; profile?: { fullName?: string } }) =>
  contentImage(f1.data.season, 'team-car', t.name) || picFor(ZH_NAME[t.name], t.name, t.slug, t.profile?.fullName);
