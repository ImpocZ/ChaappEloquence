import "dotenv/config";
import { readFileSync } from "node:fs";

// Compose and Kubernetes can mount files. Local development can still use .env.
// Never copy file contents into process.env, which is inherited by child processes.
export function readSecret(name, { required = false } = {}) {
  const file = process.env[name + "_FILE"];
  let value = process.env[name];
  if (file !== undefined) {
    if (value !== undefined) {
      throw new Error(`Configure either ${name} or ${name}_FILE.`);
    }
    try {
      value = readFileSync(file, "utf8").replace(/(?:\r?\n)+$/, "");
    } catch {
      throw new Error(`Could not read ${name}_FILE.`);
    }
  }
  if ((required || file !== undefined) && !value?.trim()) {
    throw new Error(`Missing or empty ${name}.`);
  }
  return value;
}
