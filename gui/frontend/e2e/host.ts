// A host of a test's own, which it can stop and start again: for what the
// shared ones (playwright.config.ts) can't be put through.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "@playwright/test";

export class Host {
  readonly dir = mkdtempSync(join(tmpdir(), "vision-gui-e2e-"));
  readonly url: string;
  private process: ChildProcess | null = null;
  private readonly port: number;
  private readonly flags: string[];

  constructor(port: number, flags: string[] = []) {
    this.port = port;
    this.flags = flags;
    this.url = `http://127.0.0.1:${String(port)}`;
  }

  async start(): Promise<void> {
    this.process = spawn(
      "node",
      ["e2e/serve.mjs", String(this.port), "--dir", this.dir, ...this.flags],
      { stdio: "ignore" },
    );

    await expect
      .poll(
        async () => {
          try {
            return (await fetch(`${this.url}/api/health`)).ok;
          } catch {
            return false;
          }
        },
        { timeout: 15_000 },
      )
      .toBe(true);
  }

  // Stops it cleanly, as a service manager would.
  async stop(): Promise<void> {
    const running = this.process;
    this.process = null;
    if (running?.exitCode !== null) return;

    const exited = new Promise((resolve) => running.once("exit", resolve));
    running.kill("SIGTERM");
    await exited;
  }

  async remove(): Promise<void> {
    await this.stop();
    rmSync(this.dir, { recursive: true, force: true });
  }
}
