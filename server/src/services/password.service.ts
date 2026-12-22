import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const hashFormat = /^scrypt-v1:([0-9a-f]{32}):([0-9a-f]{64})$/;
export const minimumNewPasswordLength = 5;
export const maximumNewPasswordLength = 15;
export const maximumPasswordLength = 256;
export const maximumHintLength = 160;

function derive(password: string, salt: Buffer, bytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, bytes, options, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const digest = await derive(password, salt, 32);
  return `scrypt-v1:${salt.toString("hex")}:${digest.toString("hex")}`;
}

export function readPasswordHash(value: string | undefined) {
  const match = value?.match(hashFormat);
  return match ? { salt: Buffer.from(match[1], "hex"), digest: Buffer.from(match[2], "hex") } : null;
}

export async function passwordMatches(password: string, hash: NonNullable<ReturnType<typeof readPasswordHash>>): Promise<boolean> {
  const digest = await derive(password, hash.salt, hash.digest.length);
  return timingSafeEqual(digest, hash.digest);
}
