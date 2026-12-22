import { resolve } from "node:path";

export const dataDirectory = resolve(process.cwd(), "data");
export const databaseNames = {
  library: "youtube-sync.sqlite",
  conversations: "lens-conversations.sqlite",
  life: "lens-life.sqlite",
} as const;
