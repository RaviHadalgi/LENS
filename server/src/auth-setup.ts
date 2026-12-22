import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { hashPassword, maximumHintLength, maximumPasswordLength, minimumPasswordLength } from "./services/password.service";

async function writeLoginConfig(passwordHash: string, hint: string): Promise<void> {
  let current = "";
  try {
    current = await readFile(".env", "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const otherSettings = current.split(/\r?\n/)
    .filter((line) => !/^\s*(?:export\s+)?LENS_PASSWORD_(?:HASH|HINT)\s*=/.test(line)).join("\n");
  const temporary = `.env.setup-${randomUUID()}`;
  const content = [otherSettings.trimEnd(), `LENS_PASSWORD_HASH=${passwordHash}`,
    `LENS_PASSWORD_HINT=${Buffer.from(hint).toString("base64url")}`, ""].join("\n");
  try {
    await writeFile(temporary, content, { flag: "wx", mode: 0o600 });
    await rename(temporary, ".env");
  } finally {
    await rm(temporary, { force: true });
  }
}

async function setup(): Promise<void> {
  if (!stdin.isTTY || !stdout.isTTY) {
    console.error("Run npm run auth:setup in an interactive terminal.");
    process.exitCode = 1;
    return;
  }
  let hidden = false;
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (hidden) done();
      else stdout.write(chunk, done);
    },
  });
  const input = createInterface({ input: stdin, output, terminal: true, historySize: 0 });
  const cancellation = new AbortController();
  input.on("SIGINT", () => cancellation.abort());
  async function askSecret(prompt: string): Promise<string> {
    stdout.write(prompt);
    hidden = true;
    try {
      return await input.question("", { signal: cancellation.signal });
    } finally {
      hidden = false;
      stdout.write("\n");
    }
  }

  try {
    const password = await askSecret("New LENS password (at least 15 characters): ");
    if (password.trim().length < minimumPasswordLength || password.length > maximumPasswordLength) {
      throw new Error(`Choose a password between ${minimumPasswordLength} and ${maximumPasswordLength} characters.`);
    }
    if (password !== await askSecret("Confirm password: ")) throw new Error("The passwords didn’t match.");
    const hint = (await input.question("Password hint (visible on the login page): ", { signal: cancellation.signal })).trim();
    if (!hint || hint.length > maximumHintLength || hint.toLowerCase().includes(password.trim().toLowerCase())) {
      throw new Error(`Enter a reminder of up to ${maximumHintLength} characters that keeps the password private.`);
    }
    await writeLoginConfig(await hashPassword(password), hint);
    console.log("Login configured in server/.env. Restart the LENS server to apply it.");
  } finally {
    input.close();
  }
}

void setup().catch((error: unknown) => {
  const failure = error as NodeJS.ErrnoException;
  console.error(failure.name === "AbortError" ? "Password setup cancelled." :
    failure.code ? "Could not save the login configuration." : failure.message);
  process.exitCode = 1;
});
