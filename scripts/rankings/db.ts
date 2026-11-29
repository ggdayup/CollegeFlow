import 'dotenv/config';
import pg from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

export function cleanDatabaseUrl(rawUrl: string | undefined): string {
  if (!rawUrl || !rawUrl.trim()) {
    throw new Error('DATABASE_URL is not set');
  }
  const url = new URL(rawUrl);
  url.searchParams.delete('schema');
  return url.toString();
}

export function createRankingsDb(): { pool: pg.Pool; prisma: PrismaClient } {
  const connectionString = cleanDatabaseUrl(process.env.DATABASE_URL);
  const pool = new pg.Pool({ connectionString });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });
  return { pool, prisma };
}
