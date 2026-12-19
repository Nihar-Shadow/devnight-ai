import { startDevNight } from "./app.js";
import { loadProjectEnv, redactSecrets } from "./config/environment.js";

/**
 * Production entrypoint: `npm start` (builds, loads .env from project root if present, runs dist/src/main.js).
 * First SIGINT/SIGTERM: stop polling and let any in-flight run finish (state is checkpointed).
 * Second signal: exit immediately; the interrupted slot resumes from its checkpoint on next start.
 */
try {
  loadProjectEnv();
  const app = startDevNight();
  console.log(
    `DevNight AI started (${app.config.dryRun ? "dry-run" : "LIVE"}). Service log: ${app.serviceLogPath}`
  );

  let stopping = false;
  const onSignal = (signal: NodeJS.Signals) => {
    if (stopping) {
      console.error(`Received ${signal} again; exiting now. The run will resume from its checkpoint.`);
      process.exit(130);
    }
    stopping = true;
    console.log(`Received ${signal}; finishing in-flight work before exiting...`);
    app.stop().then(
      () => console.log("DevNight AI stopped cleanly."),
      (error: unknown) => {
        console.error(`Shutdown error: ${redactSecrets(error instanceof Error ? error.message : String(error))}`);
        process.exitCode = 1;
      }
    );
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
} catch (error) {
  console.error(
    `DevNight AI failed to start: ${redactSecrets(error instanceof Error ? error.message : String(error))}`
  );
  process.exitCode = 1;
}
