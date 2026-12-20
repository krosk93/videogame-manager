import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { and, eq, gt, lt } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { sessions, users, type Db, type UserRow } from "@vgm/db";

const SESSION_DAYS = 30;
const SCRYPT_KEYLEN = 64;

export const SESSION_COOKIE = "vgm_session";
const SESSION_MAX_AGE_SECONDS = SESSION_DAYS * 24 * 60 * 60;

export function setSessionCookie(reply: FastifyReply, token: string, secure: boolean): void {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export function clearSessionCookie(reply: FastifyReply, secure: boolean): void {
  reply.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
  });
}

export function getSessionToken(request: FastifyRequest): string | null {
  const value = request.cookies?.[SESSION_COOKIE];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: "user" | "admin";
  libraryPublic: boolean;
  shareSlug: string | null;
  createdAt: string;
}

export function publicUser(user: UserRow): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role === "admin" ? "admin" : "user",
    libraryPublic: user.libraryPublic,
    shareSlug: user.shareSlug,
    createdAt: user.createdAt,
  };
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, SCRYPT_KEYLEN).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, expectedHex] = stored.split(":");
  if (!salt || !expectedHex || expectedHex.length % 2 !== 0) return false;
  const expected = Buffer.from(expectedHex, "hex");
  if (expected.length === 0) return false;
  const actual = scryptSync(password, salt, expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function createSession(db: Db, userId: string): { token: string; expiresAt: string } {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const token = randomBytes(32).toString("base64url");

  // Opportunistic cleanup of expired sessions.
  db.delete(sessions).where(lt(sessions.expiresAt, now.toISOString())).run();

  db.insert(sessions)
    .values({
      tokenHash: hashToken(token),
      userId,
      expiresAt,
      createdAt: now.toISOString(),
    })
    .run();

  return { token, expiresAt };
}

export function getUserFromRequest(db: Db, request: FastifyRequest): UserRow | null {
  const token = getSessionToken(request);
  if (!token) return null;

  const now = new Date().toISOString();
  const row = db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, now)))
    .get();

  return row?.user ?? null;
}
