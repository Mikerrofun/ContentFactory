// CLI эксплуатации и проверки Фазы 2 Depletion: commit | revert | recompute | reconcile.
// Примеры:
//   npm run depletion:manage -- commit --runId=<id> [--postId=<id>]
//   npm run depletion:manage -- revert --runIds=<id1,id2> [--softCooldownAnchors]
//   npm run depletion:manage -- recompute [--chunkIds=<id1,id2>] [--revertRunId=<id>] [--revertPostId=<id>]
//   npm run depletion:manage -- reconcile [--fix]
import { prisma } from "@/db/prisma";
import {
  commitPendingDepletion,
  recomputeChunkDepletion,
  reconcileChunkDepletion,
  revertPendingDepletion,
} from "../lib/commit-depletion";

function readFlag(args: readonly string[], name: string): string | undefined {
  const prefix = `--${name}=`;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg.startsWith(prefix)) return arg.slice(prefix.length);
    if (arg === `--${name}` && args[i + 1] && !args[i + 1].startsWith("--")) {
      return args[i + 1];
    }
  }
  return undefined;
}

function hasFlag(args: readonly string[], name: string): boolean {
  return args.includes(`--${name}`);
}

function splitCsv(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);

  if (command === "commit") {
    const runId = readFlag(rest, "runId");
    if (!runId) {
      throw new Error("Укажите --runId=<pipelineRunId>");
    }
    const postId = readFlag(rest, "postId") ?? null;
    const res = await commitPendingDepletion(runId, postId);
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (command === "revert") {
    const runIds = [
      ...splitCsv(readFlag(rest, "runIds")),
      ...splitCsv(readFlag(rest, "runId")),
    ];
    if (runIds.length === 0) {
      throw new Error("Укажите --runIds=<id1,id2> или --runId=<id>");
    }
    const softCooldownAnchors = hasFlag(rest, "softCooldownAnchors");
    const res = await revertPendingDepletion(runIds, { softCooldownAnchors });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (command === "recompute") {
    const chunkIds = splitCsv(readFlag(rest, "chunkIds"));
    const revertByPipelineRunId = readFlag(rest, "revertRunId");
    const revertByPostId = readFlag(rest, "revertPostId");
    if (chunkIds.length === 0 && !revertByPipelineRunId && !revertByPostId) {
      throw new Error("Укажите хотя бы один из флагов: --chunkIds, --revertRunId, --revertPostId");
    }
    const res = await recomputeChunkDepletion(chunkIds, {
      revertByPipelineRunId,
      revertByPostId,
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (command === "reconcile") {
    const fix = hasFlag(rest, "fix");
    const res = await reconcileChunkDepletion({ fix });
    console.log(JSON.stringify(res, null, 2));
    if (res.mismatches.length > 0 && !fix) {
      process.exitCode = 1;
    }
    return;
  }

  throw new Error(
    [
      "Неизвестная команда. Использование:",
      "  npm run depletion:manage -- commit --runId=<id> [--postId=<id>]",
      "  npm run depletion:manage -- revert --runIds=<id1,id2> [--softCooldownAnchors]",
      "  npm run depletion:manage -- recompute [--chunkIds=<id1,id2>] [--revertRunId=<id>] [--revertPostId=<id>]",
      "  npm run depletion:manage -- reconcile [--fix]",
    ].join("\n"),
  );
}

main()
  .catch((err) => {
    console.error("[depletion:manage] error:", (err as Error).message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
