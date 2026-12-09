/**
 * @intent: Prisma 7 Row-Level Security (RLS) tenant-context extension (`forTenant`) and interactive transaction helpers (`withTenantTx`, `withInviteTokenTx`, `withInviteAcceptTx`) for PRD-603 Phase 3.
 * @adr-decision: [ADR-006] Sets transaction-local PostgreSQL session variables via `set_config(..., TRUE)` inside `$transaction` so PgBouncer `pool_mode = transaction` never leaks tenant context across connections.
 * @hard-gate: Always use parameterized Prisma `$executeRaw` tagged templates for `app.*` session GUCs; never interpolate user input into raw SQL.
 */
import { Prisma, type PrismaClient } from '@prisma/client';

let defaultPrisma: PrismaClient | null = null;

/** Register the application PrismaClient instance for default use by `forTenant` and `withTenantTx`. */
export function setRlsPrisma(prisma: PrismaClient): void {
  defaultPrisma = prisma;
}

function resolvePrisma(client?: PrismaClient): PrismaClient {
  const resolved = client ?? defaultPrisma;
  if (!resolved) {
    throw new Error('[RLS] PrismaClient not initialized. Call setRlsPrisma(prisma) or pass a client explicitly.');
  }
  return resolved;
}

/**
 * Returns a Prisma 7 `$extends` client scoped to the given tenant (`userId`, `role`).
 * Each model operation runs in a transaction preceded by transaction-local
 * `set_config('app.current_user_id', userId, TRUE)` and `set_config('app.current_role', role, TRUE)`.
 */
export function forTenant(userId: string, role: string, client?: PrismaClient) {
  const prisma = resolvePrisma(client);
  return prisma.$extends({
    name: 'rls-tenant-context',
    query: {
      $allModels: {
        async $allOperations({ args, query }) {
          const [, result] = await prisma.$transaction([
            prisma.$executeRaw`SELECT set_config('app.current_user_id', ${userId}, TRUE), set_config('app.current_role', ${role}, TRUE)`,
            query(args),
          ]);
          return result;
        },
      },
    },
  });
}

export type TenantPrismaClient = ReturnType<typeof forTenant>;

/**
 * Executes an interactive Prisma transaction with transaction-local PostgreSQL RLS
 * session variables (`app.current_user_id`, `app.current_role`) configured before `fn` runs.
 */
export async function withTenantTx<T>(
  userId: string,
  role: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  client?: PrismaClient,
  options?: {
    maxWait?: number;
    timeout?: number;
    isolationLevel?: Prisma.TransactionIsolationLevel;
  },
): Promise<T> {
  const prisma = resolvePrisma(client);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.current_user_id', ${userId}, TRUE), set_config('app.current_role', ${role}, TRUE)`;
    return fn(tx);
  }, options);
}

/**
 * Executes a transaction scoped strictly to an unauthenticated counselor invite token
 * preview (`app.invite_token`), failing closed if the token is empty, expired, revoked, or accepted.
 */
export async function withInviteTokenTx<T>(
  inviteToken: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  client?: PrismaClient,
): Promise<T> {
  const prisma = resolvePrisma(client);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.current_user_id', '', TRUE), set_config('app.current_role', '', TRUE), set_config('app.invite_token', ${inviteToken}, TRUE)`;
    return fn(tx);
  });
}

/**
 * Executes an atomic invite acceptance transaction setting tenant identity, verified user email,
 * and presented invite token so PostgreSQL RLS enforces email binding and non-self acceptance.
 */
export async function withInviteAcceptTx<T>(
  userId: string,
  role: string,
  userEmail: string,
  inviteToken: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  client?: PrismaClient,
): Promise<T> {
  const prisma = resolvePrisma(client);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.current_user_id', ${userId}, TRUE), set_config('app.current_role', ${role}, TRUE), set_config('app.current_user_email', ${userEmail}, TRUE), set_config('app.invite_token', ${inviteToken}, TRUE)`;
    return fn(tx);
  });
}
