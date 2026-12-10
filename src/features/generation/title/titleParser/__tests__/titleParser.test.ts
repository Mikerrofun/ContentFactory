import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePosts, selectTitles, toMarkdown } from "../titpeParser";
import type { RawPost } from "../titpeParser.types";

// Сниппет t.me/s/: пост с картинкой (первая строка — тоже заголовок) + служебный.
const PAGE = `
<div class="tgme_widget_message" data-post="webpuzat/101">
  <div class="tgme_widget_message_text">Как выбрать первый проект<br>и не слить бюджет</div>
  <time datetime="2026-11-20T10:00:00+00:00"></time>
</div>
<div class="tgme_widget_message" data-post="webpuzat/102">
  <div class="tgme_widget_message_photo_wrap"><a class="tgme_widget_message_photo"></a></div>
  <div class="tgme_widget_message_text">Пост с картинкой и подписью</div>
  <time datetime="2026-11-19T10:00:00+00:00"></time>
</div>
<div class="tgme_widget_message" data-post="webpuzat/103">
  <div class="tgme_widget_message_text">@webpuzat подписывайся</div>
  <time datetime="2026-11-18T10:00:00+00:00"></time>
</div>
`;

test("parsePosts: распознаёт id, дату, первую строку", () => {
  const posts = parsePosts(PAGE, "webpuzat");
  assert.equal(posts.length, 3);
  const p = posts[0];
  assert.equal(p.id, "101");
  assert.equal(p.date, "2026-11-20T10:00:00+00:00");
  assert.match(p.text, /Как выбрать первый проект/);
});

test("parsePosts: числовые HTML-сущности раскодируются", () => {
  const html = `<div class="tgme_widget_message" data-post="webpuzat/1"><div class="tgme_widget_message_text">&#036;7 трлн&#33; &amp; &#x1F680;</div></div>`;
  const [p] = parsePosts(html, "webpuzat");
  assert.equal(p.text, "$7 трлн! & 🚀");
});

test("selectTitles: служебные отбрасываются, первые строки берутся (вкл. пост с фото)", () => {
  const posts = parsePosts(PAGE, "webpuzat");
  const { kept, stats } = selectTitles(posts);
  assert.equal(kept.length, 2);
  assert.equal(kept[0].title, "Как выбрать первый проект");
  assert.equal(stats.emptyOrService, 1);
});

test("selectTitles: дубли режутся по нормализованному тексту", () => {
  const posts: RawPost[] = [
    { id: "1", url: "u1", date: "2026-11-20T00:00:00Z", text: "Одинаковый заголовок" },
    { id: "2", url: "u2", date: "2026-11-19T00:00:00Z", text: "  одинаковый   заголовок  " },
  ];
  const { kept, stats } = selectTitles(posts);
  assert.equal(kept.length, 1);
  assert.equal(stats.duplicates, 1);
});

test("selectTitles: длина вне 10–120 отбрасывается", () => {
  const posts: RawPost[] = [
    { id: "1", url: "u1", date: null, text: "коротко" },
    { id: "2", url: "u2", date: null, text: "x".repeat(130) },
    { id: "3", url: "u3", date: null, text: "Нормальный заголовок поста" },
  ];
  const { kept, stats } = selectTitles(posts);
  assert.equal(kept.length, 1);
  assert.equal(stats.outOfRange, 2);
});

test("selectTitles: сортировка свежие сверху", () => {
  const posts: RawPost[] = [
    { id: "1", url: "u1", date: "2026-10-01T00:00:00Z", text: "Старый заголовок один" },
    { id: "2", url: "u2", date: "2026-11-25T00:00:00Z", text: "Свежий заголовок два" },
  ];
  const { kept } = selectTitles(posts);
  assert.equal(kept[0].id, "2");
});

test("toMarkdown: заголовок + список", () => {
  const md = toMarkdown([{ title: "Раз", id: "1", url: "u", date: null }], 12);
  assert.match(md, /^# Примеры заголовков/);
  assert.match(md, /год/);
  assert.match(md, /- Раз/);
});