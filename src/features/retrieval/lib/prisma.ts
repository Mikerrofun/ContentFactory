// Переиспользуем singleton Prisma (не создаём второй клиент).
export { prisma } from "@/db/prisma";