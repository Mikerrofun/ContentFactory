import "dotenv/config";
import { prisma } from "@/db/prisma";
async function main() {
  await prisma.generatedPost.deleteMany({ where: { pipelineRunId: "cmxc00qsi00002rov6zfb3ugr" } });
  await prisma.pipelineRun.deleteMany({ where: { id: "cmxc00qsi00002rov6zfb3ugr" } });
  console.log("cleaned. posts:", await prisma.generatedPost.count(), "runs:", await prisma.pipelineRun.count());
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1);});