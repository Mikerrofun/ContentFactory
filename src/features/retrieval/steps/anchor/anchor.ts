// Выбор якоря: взвешенно-случайно по (1−depletion)^α из ядра (case/knowledge).
// Свежий (depletion→0) → выше шанс; исчерпанный (→1) → ниже. Все 0 → равномерно.
import { FRESH_ALPHA } from "../../config/retrieval.config";
import { prisma } from "../../lib/prisma";

export async function pickAnchor(alpha: number = FRESH_ALPHA): Promise<string> {
  const rows = await prisma.$queryRaw<Array<{ id: string; depletion: number }>>`
    SELECT id, depletion FROM "Chunk" WHERE type IN ('case', 'knowledge')
  `;
  if (rows.length === 0) throw new Error("Нет чанков ядра (case/knowledge) для выбора якоря");

  const weights = rows.map((r) => Math.pow(1 - r.depletion, alpha));
  const total = weights.reduce((a, b) => a + b, 0);

  // total=0 (всё исчерпано) → равномерно случайно.
  if (total <= 0) return rows[Math.floor(Math.random() * rows.length)].id;

  let r = Math.random() * total;
  for (let i = 0; i < rows.length; i += 1) {
    r -= weights[i];
    if (r <= 0) return rows[i].id;
  }
  return rows[rows.length - 1].id;
}