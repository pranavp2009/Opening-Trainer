// Operator tool: reset a user's password from the command line (for users who
// lost both their password and their recovery code).
//   npm run reset-password -- user@example.com            -> generates a temporary password
//   npm run reset-password -- user@example.com "new pass" -> sets that password
import crypto from "node:crypto";
import { promisify } from "node:util";
import { loadEnv } from "../server/env.ts";

loadEnv();
const { db } = await import("../server/db.ts");
const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

const [email, given] = process.argv.slice(2);
if (!email) {
  console.error('Usage: npm run reset-password -- <email> ["new password"]');
  process.exit(1);
}
const user = db.prepare(`SELECT id, email FROM users WHERE email = ? COLLATE NOCASE`).get(email) as { id: number; email: string } | undefined;
if (!user) {
  console.error(`No account with the email ${email}.`);
  process.exit(1);
}
const password = given ?? crypto.randomBytes(9).toString("base64url");
if (password.length < 8) {
  console.error("The password must be at least 8 characters.");
  process.exit(1);
}
const salt = crypto.randomBytes(16);
const key = await scrypt(password, salt, 64);
db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(`scrypt$${salt.toString("hex")}$${key.toString("hex")}`, user.id);
db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(user.id);
console.log(`Password reset for ${user.email}. All their devices were signed out.`);
if (!given) console.log(`Temporary password: ${password}\nAsk them to change it on their Profile page after logging in.`);
