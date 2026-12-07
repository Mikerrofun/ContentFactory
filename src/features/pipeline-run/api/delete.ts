// Удаление прогона: DELETE /api/pipeline/run?id=<runId> (каскадом чистит артефакты в БД).
export async function deleteRunRequest(runId: string): Promise<void> {
  try {
    await fetch(`/api/pipeline/run?id=${encodeURIComponent(runId)}`, { method: "DELETE" });
  } catch {
    /* сеть/сервер недоступны — карточку всё равно уберём из стора */
  }
}