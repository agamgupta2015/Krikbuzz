import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from './config.ts';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import { recentHits, takeSlot } from './ratelimit.ts';

export interface User { id: string; email: string; name: string; role: 'fan' | 'admin' }
declare global {
  namespace Express { interface Request { user?: User } }
}

const derive = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(password, salt, 64)).toString('hex')}`;
}
async function verifyPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(':').map((part) => Buffer.from(part, 'hex'));
  return timingSafeEqual(await derive(password, salt, 64), hash);
}
// Compared against when the email is unknown, so timing does not reveal who has an account.
const decoyHash = hashPassword(randomUUID());

const session = (user: User) => ({
  token: jwt.sign({ sub: user.id }, config.jwtSecret, { expiresIn: '7d', algorithm: 'HS256' }),
  user,
});

export async function signup(db: Db, input: { email: string; password: string; name: string }) {
  // The role is never read from the request: everyone who signs up is a fan.
  const [user] = await db.query<User>(
    `INSERT INTO users (id, email, name, password_hash, role) VALUES ($1,$2,$3,$4,'fan')
     ON CONFLICT (email) DO NOTHING RETURNING id, email, name, role`,
    [randomUUID(), input.email, input.name, await hashPassword(input.password)],
  );
  if (!user) throw new HttpError(409, 'email_taken', 'That email already has an account. Log in instead.');
  return session(user);
}

export async function login(db: Db, input: { email: string; password: string }, ip: string) {
  const key = `login:${ip}:${input.email}`;
  const windowMs = 5 * 60_000;
  if ((await recentHits(db, key, windowMs)) >= 10) {
    throw new HttpError(429, 'rate_limited', 'Too many failed logins. Try again in a few minutes.', { 'Retry-After': '300' });
  }
  const [row] = await db.query<User & { password_hash: string }>('SELECT * FROM users WHERE email = $1', [input.email]);
  const ok = await verifyPassword(input.password, row?.password_hash ?? (await decoyHash));
  if (!row || !ok) {
    await takeSlot(db, key, 10, windowMs, 'Too many failed logins.');
    throw new HttpError(401, 'bad_credentials', 'Email or password is incorrect.');
  }
  return session({ id: row.id, email: row.email, name: row.name, role: row.role });
}

/** The user is loaded per request, so a role change or deletion applies at once. */
export const authenticate = (db: Db) => async (req: Request, _res: Response, next: NextFunction) => {
  const header = req.headers.authorization;
  if (!header) return next();
  const token = /^Bearer (.+)$/i.exec(header)?.[1];
  let id: string;
  try {
    id = (jwt.verify(token ?? '', config.jwtSecret, { algorithms: ['HS256'] }) as { sub: string }).sub;
  } catch {
    throw new HttpError(401, 'bad_token', 'Your session has expired. Log in again.');
  }
  const [user] = await db.query<User>('SELECT id, email, name, role FROM users WHERE id = $1', [id]);
  if (!user) throw new HttpError(401, 'bad_token', 'Your session has expired. Log in again.');
  req.user = user;
  next();
};

export function requireUser(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) throw new HttpError(401, 'login_required', 'Log in to do that.');
  next();
}
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  requireUser(req, res, () => {
    if (req.user!.role !== 'admin') throw new HttpError(403, 'admin_only', 'Only admins can do that.');
    next();
  });
}

export async function seedAdmin(db: Db) {
  if (!config.adminEmail || !config.adminPassword) {
    return console.warn('[auth] ADMIN_EMAIL / ADMIN_PASSWORD not set: no admin account');
  }
  await db.query(
    `INSERT INTO users (id, email, name, password_hash, role) VALUES ($1,$2,'Match Admin',$3,'admin')
     ON CONFLICT (email) DO UPDATE SET role = 'admin', password_hash = excluded.password_hash`,
    [randomUUID(), config.adminEmail, await hashPassword(config.adminPassword)],
  );
}
