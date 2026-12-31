import { fork, type ChildProcess } from "node:child_process";
import fs from "node:fs";

// Linux stat field 22 is the start time. The command in parentheses may contain spaces or ")".
const started = (pid: number): string | undefined => {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
  } catch {
    return undefined;
  }
};

type Child = { pid: number; start: string };

// SIGKILL skips finally, but still closes the private IPC pipe.
if (require.main === module && process.send) {
  const children: Child[] = [];
  process.on("message", (child: Child) => children.push(child));
  process.on("disconnect", () => {
    const stop = ({ pid, start }: Child, signal: NodeJS.Signals): void => {
      if (started(pid) !== start) return;
      try {
        process.kill(pid, signal);
      } catch {
        // The child may have exited since the stat read.
      }
    };
    for (const child of children) stop(child, "SIGTERM");
    setTimeout(() => {
      for (const child of children) stop(child, "SIGKILL");
    }, 2000);
  });
  process.send("ready");
}

export const watchChildren = async (): Promise<
  (child: ChildProcess) => void
> => {
  const guard = fork(__filename, [], {
    detached: true,
    execArgv: ["--import", "tsx"],
    stdio: "ignore",
  });
  await new Promise<void>((resolve, reject) => {
    guard.once("error", reject);
    guard.once("exit", () => reject(new Error("Test process watcher failed.")));
    guard.once("message", resolve);
  });
  guard.unref();
  guard.channel?.unref();
  return ({ pid }) => {
    const start = pid && started(pid);
    if (start) guard.send({ pid, start });
  };
};
