// Мини-парсер заголовков канала → title-examples (tsx).
//   tsx src/features/generation/title/titleParser/titleParser.ts [--months 6] [--out <path>] [--channel webpuzat] [--delay 1500]
// Собирает заголовки постов (первая строка каждого) из публичного t.me/s/ за N месяцев,
// фильтрует по §4 плана, пишет Markdown-список. Без БД/LLM. Идемпотентно (перезапись).
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { ParserConfig, ParserStats, RawPost, TitleCandidate } from "./titleParser.types";

const DEFAULT_OUT = "docs/Info_ForGeneration/generation/title/title-examples.md";
const MIN_LEN = 10;
const MAX_LEN = 120;
const T_ME = "https://t.me";

// --- CLI ---

function readFlag(argv: string[], name: string): string | null {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === name) return argv[i + 1] ?? null;
    if (argv[i].startsWith(`${name}=`)) return argv[i].slice(name.length + 1);
  }
  return null;
}

function parseConfig(argv: string[]): ParserConfig {
  const months = Number(readFlag(argv, "--months") ?? 6);
  const delay = Number(readFlag(argv, "--delay") ?? 1500);
  return {
    months: Number.isFinite(months) && months > 0 ? months : 6,
    out: readFlag(argv, "--out") ?? DEFAULT_OUT,
    channel: (readFlag(argv, "--channel") ?? "webpuzat").replace(/^@/, ""),
    delayMs: Number.isFinite(delay) && delay >= 0 ? delay : 1500,
  };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// --- HTML → посты (regex по классам, без внешних зависимостей) ---

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

// Текст .tgme_widget_message_text: <br> → \n, <b>/<i>/… → снять теги, decode entities.
function extractText(html: string): string {
  const m = html.match(/<div[^>]*class="[^"]*tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
  if (!m) return "";
  const inner = m[1]
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  return decodeEntities(inner).replace(/\n{3,}/g, "\n\n").trim();
}

// Разбивает страницу t.me/s/ на посты. Граница блока — data-post="channel/id".
export function parsePosts(pageHtml: string, channel: string): RawPost[] {
  const posts: RawPost[] = [];
  const re = new RegExp(`data-post="${channel}/(\\d+)"`, "g");
  const marks: Array<{ id: string; start: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(pageHtml)) !== null) marks.push({ id: m[1], start: m.index });
  for (let i = 0; i < marks.length; i += 1) {
    const start = marks[i].start;
    const end = i + 1 < marks.length ? marks[i + 1].start : pageHtml.length;
    const block = pageHtml.slice(start, end);
    const dateM = block.match(/<time[^>]*datetime="([^"]+)"/);
    posts.push({
      id: marks[i].id,
      url: `${T_ME}/${channel}/${marks[i].id}`,
      date: dateM ? dateM[1] : null,
      text: extractText(block),
    });
  }
  return posts;
}

// --- Фильтры §4 ---

function normalize(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

// Первая непустая строка сырого текста.
function firstLine(text: string): string {
  const lines = text.split("\n");
  const idx = lines.findIndex((l) => l.trim().length > 0);
  return idx === -1 ? "" : lines[idx].trim();
}

function isServiceLine(line: string): boolean {
  return /^(https?:|@|#)/i.test(line);
}

export function selectTitles(posts: RawPost[]): { kept: TitleCandidate[]; stats: Omit<ParserStats, "pages" | "posts"> } {
  const kept: TitleCandidate[] = [];
  const seen = new Set<string>();
  const stats = { emptyOrService: 0, outOfRange: 0, duplicates: 0, kept: 0 };

  for (const p of posts) {
    const line = firstLine(p.text);
    if (!line || isServiceLine(line)) {
      stats.emptyOrService += 1;
      continue;
    }
    const title = normalize(line);
    if (title.length < MIN_LEN || title.length > MAX_LEN) {
      stats.outOfRange += 1;
      continue;
    }
    const key = title.toLowerCase();
    if (seen.has(key)) {
      stats.duplicates += 1;
      continue;
    }
    seen.add(key);
    kept.push({ title, id: p.id, url: p.url, date: p.date });
  }

  kept.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  stats.kept = kept.length;
  return { kept, stats };
}

// --- Сбор (пагинация ?before=) ---

async function fetchPage(channel: string, before: string | null): Promise<string> {
  const url = before ? `${T_ME}/s/${channel}?before=${before}` : `${T_ME}/s/${channel}`;
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; title-parser/1.0)" } });
  if (!res.ok) throw new Error(`t.me/s ${res.status} для ${url}`);
  return res.text();
}

function cutoffDate(months: number): Date {
  const d = new Date();
  d.setMonth(d.getMonth() - months);
  return d;
}

export async function collect(cfg: ParserConfig): Promise<{ kept: TitleCandidate[]; stats: ParserStats }> {
  const cutoff = cutoffDate(cfg.months);
  const all: RawPost[] = [];
  const total: ParserStats = { pages: 0, posts: 0, emptyOrService: 0, outOfRange: 0, duplicates: 0, kept: 0 };

  let before: string | null = null;
  for (let page = 0; page < 200; page += 1) {
    const html = await fetchPage(cfg.channel, before);
    total.pages += 1;
    const posts = parsePosts(html, cfg.channel);
    if (posts.length === 0) break;
    all.push(...posts);
    total.posts += posts.length;

    const oldest = posts.reduce<string | null>((acc, p) => {
      if (!p.date) return acc;
      return acc === null || p.date < acc ? p.date : acc;
    }, null);
    console.log(`[parser] стр. ${total.pages}: +${posts.length} постов (oldest ${oldest ?? "?"})`);

    if (oldest && new Date(oldest) < cutoff) break;
    // Посты в DOM по возрастанию id → самый старый = минимальный id.
    const oldestId = posts.reduce((acc, p) => (Number(p.id) < Number(acc) ? p.id : acc), posts[0].id);
    before = oldestId;
    await sleep(cfg.delayMs);
  }

  const { kept, stats } = selectTitles(all);
  return { kept, stats: { ...total, ...stats, posts: total.posts } };
}

// --- Вывод ---

export function toMarkdown(kept: TitleCandidate[], months = 6): string {
  const period = months >= 12 ? "год" : months === 6 ? "полгода" : `${months} мес.`;
  const header = `# Примеры заголовков (webpuzat, посты, ${period})\n\n`;
  return header + kept.map((k) => `- ${k.title}`).join("\n") + "\n";
}

async function main() {
  const cfg = parseConfig(process.argv.slice(2));
  console.log(`[parser] канал=${cfg.channel} месяцев=${cfg.months} out=${cfg.out} delay=${cfg.delayMs}ms`);

  const { kept, stats } = await collect(cfg);
  const out = resolve(process.cwd(), cfg.out);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, toMarkdown(kept, cfg.months), "utf8");

  console.log(
    `[parser] итого: страниц=${stats.pages} постов=${stats.posts} ` +
      `пусто/служеб=${stats.emptyOrService} ` +
      `вне.диапазона=${stats.outOfRange} дубли=${stats.duplicates} → осталось=${stats.kept}`,
  );
  console.log(`[parser] записано: ${out}`);
}

// Запуск только при прямом вызове (не при импорте из тестов).
if (process.argv[1] && /titleParser\.(ts|js|mts)$/.test(process.argv[1])) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}