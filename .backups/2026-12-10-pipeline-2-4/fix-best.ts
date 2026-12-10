// Разовый скрипт (2026-12-10, п.4): чистка рекламы в BEST-0033/0034/0036 + дозаполнение шапки BEST-0064.
// Только поле text в БД и JSON. Векторы пересчитывает embed.ts (хэш сменится).
import "dotenv/config";
import { readFileSync, writeFileSync } from "node:fs";
import { prisma } from "../../src/db/prisma";

function mustReplace(text: string, oldStr: string, label: string): string {
  if (!text.includes(oldStr)) throw new Error(`[fix-best] ${label}: фрагмент не найден`);
  return text.replace(oldStr, "");
}

function loadText(id: string): string {
  const j = JSON.parse(readFileSync(`data/chunks/best/${id}.json`, "utf8")) as { text: string };
  return j.text;
}

function saveText(id: string, text: string): void {
  const p = `data/chunks/best/${id}.json`;
  const j = JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
  j.text = text;
  writeFileSync(p, JSON.stringify(j, null, 2) + "\n", "utf8");
}

async function apply(id: string, text: string): Promise<void> {
  await prisma.chunk.update({ where: { id }, data: { text } });
  saveText(id, text);
  console.log(id, "fixed, words=", text.split(/\s+/).filter(Boolean).length);
}

async function main() {
  // BEST-0033: чужой CTA pro-rost-site.ru (середина + финальный блок)
  let t33 = loadText("BEST-0033");
  t33 = mustReplace(
    t33,
    "\n\nИ скинула ссылку: pro-rost-site.ru/?utm_sourc\\...\n\nНа той трансляции показывают:\n\n✅ как выбрать тему сайта\n\n✅ как сделать его без технических навыков\n\n✅ как подключить монетизацию для ежемесячных выплат\n\n✅ почему это честный спокойный способ дополнительного дохода\n\n✅ и почему он так подходит людям 35+\n\nНикакого волшебства. Никаких обещаний.\n\nПросто реальный путь, который подходит тем, кому нужен не миллион, а\nопора под ногами.",
    "BEST-0033 mid CTA",
  );
  t33 = mustReplace(
    t33,
    "\n\n👉🏻 Посмотри трансляцию --- это про то, как перестать жить на грани\nунижения: pro-rost-site.ru/?utm_sourc\\...\n\nНе откладывай. Потом обычно бывает снова \"минус 500 на карте\". А ты\nзаслуживаешь жить по-другому ❤❤❤",
    "BEST-0033 tail CTA",
  );
  await apply("BEST-0033", t33.trim());

  // BEST-0034: вебинарный блок перед финалом
  let t34 = loadText("BEST-0034");
  t34 = mustReplace(
    t34,
    "Есть вариант\n\nВ ближайшее время я проведу бесплатный эфир.\n\nЧто там:\n\nКак выйти на сайтах на 30--150к/мес\n\nЧто писать, если не копирайтер и причем тут нейросети\n\nПочему это реально работает (кейсы, разборы ошибок, расскажу как сам\nсоздал 300+ сайтов)\n\nКак не облажаться и не сдаться на старте\n\n🔥 Доступен только для первых 100 зарегистрировавшихся.\n\nПотом --- всё, поезд ушёл. Без кликбейта.\n\n👉 vk.com/app5898182_-25560260\\...\n\n",
    "BEST-0034 webinar block",
  );
  await apply("BEST-0034", t34.trim());

  // BEST-0036:_tail вебинара с vk.com
  let t36 = loadText("BEST-0036");
  const start36 = t36.indexOf("Конкретные шаги");
  if (start36 === -1) throw new Error("[fix-best] BEST-0036: якорь «Конкретные шаги» не найден");
  t36 = t36.slice(0, start36).trimEnd();
  await apply("BEST-0036", t36);

  // BEST-0064: дозаполнить шапку по телу поста
  let t64 = loadText("BEST-0064");
  t64 = t64.replace(
    "Цель/посыл: (заполнить при необходимости)\n\nКонтекст: (заполнить при необходимости)\n\nМетрика успеха: (заполнить при необходимости)",
    "Цель/посыл: показать, что доход выше желаемого не снимает внутренних установок: установки незаметно переезжают на новый уровень, пока не сформулирована миссия выше заработка\n\nКонтекст: пост из 5 инсайтов человека, который начал стабильно зарабатывать больше 1 000 000 в месяц на доходных сайтах (VK, дата не указана)\n\nМетрика успеха: читатель формулирует цель/миссию выше денег, а не останавливается на денежной планке",
  );
  if (t64.includes("(заполнить")) throw new Error("[fix-best] BEST-0064: плейсхолдер остался");
  await apply("BEST-0064", t64.trim());
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
