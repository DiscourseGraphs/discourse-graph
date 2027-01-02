import fs from "node:fs";
import path from "node:path";
import { args, compile } from "../scripts/compile";
import { activeRun } from "./support/guards";

const outputDir = path.join(activeRun().temp, "build", "dist");
if (process.argv[2] !== outputDir)
  throw new Error("Use the desktop test runner to build the plugin.");
fs.mkdirSync(outputDir);
void compile({ opts: { ...args, mirror: undefined }, outputDir });
