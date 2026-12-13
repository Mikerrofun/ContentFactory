-- DropIndex
DROP INDEX "ValidationRun_pipelineRunId_key";

-- CreateTable
CREATE TABLE "ValidationFiles" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "fileVersion" TEXT NOT NULL DEFAULT '1',
    "order" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ValidationFiles_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ValidationFiles_name_key" ON "ValidationFiles"("name");

-- CreateIndex
CREATE INDEX "ValidationFiles_order_idx" ON "ValidationFiles"("order");

