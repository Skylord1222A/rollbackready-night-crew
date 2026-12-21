export function createStageRunner({
  ledger,
  logger,
  resumeCount = 0,
  killAt = null,
  killHandler = null,
  onStageComplete = null,
  logResumePoint = false,
}) {
  let resumePointRecorded = false;
  return async function runStage(check, stage, fn) {
    const key = ledger.key(check, stage);
    const done = ledger.getStep(check, stage);
    if (done) {
      logger.info(`skip ${key} (checkpointed)`);
      return done.result;
    }
    if (resumeCount > 0 && !resumePointRecorded) {
      ledger.markResumePoint(check, stage);
      resumePointRecorded = true;
      if (logResumePoint) logger.info(`resume point: ${key}`);
    }
    ledger.recordStart(check, stage);
    logger.info(`start ${key}`);
    if (killAt && killAt === key) {
      logger.info(`kill hook: terminating process at ${key}`);
      if (killHandler) {
        killHandler(key);
        throw new Error(`kill hook triggered at ${key}`);
      }
      process.kill(process.pid, 'SIGKILL');
    }
    const result = await fn();
    if (onStageComplete) onStageComplete();
    ledger.recordComplete(check, stage, result);
    logger.info(`done ${key}`);
    return result;
  };
}
