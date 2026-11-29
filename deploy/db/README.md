# CollegeFlow Core Database & Cache Hardening (`deploy/db/`)

Implements **Phase 3 (Core PostgreSQL 16 + pgvector Protection)** of [PRD-603](../../docs/prd/60-trust-operations/PRD-603-security-hardening-and-anti-scraping.md):

- **4 Least-Privilege Roles** (`prisma/sql/security-roles.sql`): `db_migrator`, `bff_app_rw`, `bff_explore_ro`, `etl_pipeline`, plus `NOLOGIN` `auditor` for `pgaudit`.
- **Fail-Closed Row-Level Security** (`prisma/sql/security-rls.sql`): Enabled on `StudentWorkspace`, `CounselorNote`, `SavedItem`, `ComparisonSession`, and `ReportGeneration`.
- **PostgreSQL 16 + pgaudit + pg_stat_statements** (`Dockerfile.postgres`, `postgresql.conf`).
- **PgBouncer Transaction Pooling** (`pgbouncer/pgbouncer.ini`, `pgbouncer/userlist.txt.example`).
- **Redis ACL Isolation** (`redis/redis.conf`, `redis/users.acl`): Disables `default`; restricts `bff_cache` to cache + `rate-limiter-flexible` (`+eval +evalsha`, `-@dangerous -@admin -@scripting`).
- **Encrypted PITR Backups** (`pgbackrest/pgbackrest.conf`): AES-256-CBC S3 repository template.
- **Zero-Host-Port Production Topology** (`docker-compose.prod.yml`): `internal: true` Docker network, `no-new-privileges:true`, zero host port bindings.

---

## 1. Apply Least-Privilege Roles & RLS

Run both idempotent SQL scripts as the PostgreSQL superuser (`postgres`):

```bash
# Local dev container
docker exec -i college_major_postgres psql -U postgres -d college_major < prisma/sql/security-roles.sql
docker exec -i college_major_postgres psql -U postgres -d college_major < prisma/sql/security-rls.sql
```

### Rotate Placeholder Passwords Immediately

```bash
docker exec -i college_major_postgres psql -U postgres -d college_major <<'SQL'
ALTER ROLE db_migrator    WITH PASSWORD 'REPLACE_WITH_STRONG_SECRET_1';
ALTER ROLE bff_app_rw     WITH PASSWORD 'REPLACE_WITH_STRONG_SECRET_2';
ALTER ROLE bff_explore_ro WITH PASSWORD 'REPLACE_WITH_STRONG_SECRET_3';
ALTER ROLE etl_pipeline   WITH PASSWORD 'REPLACE_WITH_STRONG_SECRET_4';
SQL
```

---

## 2. Generate PgBouncer `userlist.txt`

Copy the template and populate `scram-sha-256` hashes directly from `pg_authid`:

```bash
docker exec -i collegeflow_postgres_prod psql -U postgres -d college_major -Atc "
  SELECT format('\"%s\" \"%s\"', rolname, rolpassword)
  FROM pg_authid
  WHERE rolname IN ('bff_app_rw', 'bff_explore_ro', 'etl_pipeline', 'db_migrator');
" > deploy/db/pgbouncer/userlist.txt
chmod 600 deploy/db/pgbouncer/userlist.txt
```

---

## 3. Rotate Redis ACL Credentials

1. Generate a strong secret (`openssl rand -base64 32`).
2. Replace `CHANGE_ME_ROTATE_REDIS_BFF_CACHE` in `deploy/db/redis/users.acl`.
3. Set `REDIS_USERNAME=bff_cache` and `REDIS_PASSWORD=<secret>` in the BFF environment.

---

## 4. Start Production Stack

```bash
POSTGRES_SUPERUSER_PASSWORD='<strong-superuser-secret>' \
REDIS_PASSWORD='<strong-redis-secret>' \
docker compose -f deploy/db/docker-compose.prod.yml up -d --build
```

Validate compose syntax without starting containers:

```bash
POSTGRES_SUPERUSER_PASSWORD=dummy docker compose -f deploy/db/docker-compose.prod.yml config -q
```

---

## 5. Verification Checks

### Verify `bff_explore_ro` Isolation (Must FAIL on PII & `ipeds_raw`, SUCCEED on Catalog)

```bash
# Should SUCCEED (returns count)
psql "postgresql://bff_explore_ro:<pass>@127.0.0.1:35432/college_major" \
  -c 'SELECT count(*) FROM public."University";'

# Should FAIL with: permission denied for table User
psql "postgresql://bff_explore_ro:<pass>@127.0.0.1:35432/college_major" \
  -c 'SELECT count(*) FROM public."User";'

# Should FAIL with: permission denied for schema ipeds_raw
psql "postgresql://bff_explore_ro:<pass>@127.0.0.1:35432/college_major" \
  -c 'SELECT * FROM information_schema.tables WHERE table_schema = '\''ipeds_raw'\'';'

# Should FAIL with: cannot execute INSERT in a read-only transaction
psql "postgresql://bff_explore_ro:<pass>@127.0.0.1:35432/college_major" \
  -c 'DELETE FROM public."University" WHERE false;'
```

### Verify Fail-Closed RLS on `bff_app_rw`

```bash
# Without app.current_user_id set -> MUST return 0 rows (fail-closed)
psql "postgresql://bff_app_rw:<pass>@127.0.0.1:35432/college_major" \
  -c 'SELECT count(*) FROM public."StudentWorkspace";'

# With ADMIN role -> returns all rows
psql "postgresql://bff_app_rw:<pass>@127.0.0.1:35432/college_major" \
  -c "BEGIN; SELECT set_config('app.current_role', 'ADMIN', true); SELECT count(*) FROM public.\"StudentWorkspace\"; COMMIT;"
```

### Verify Redis ACL Restrictions

```bash
# Unauthenticated PING must fail (NOAUTH)
docker exec collegeflow_redis_prod redis-cli ping

# Dangerous command as bff_cache must fail (NOPERM)
docker exec collegeflow_redis_prod redis-cli --user bff_cache --pass '<secret>' FLUSHALL

# EVALSHA / rate-limiter-flexible script execution must be permitted
docker exec collegeflow_redis_prod redis-cli --user bff_cache --pass '<secret>' EVAL "return 1" 0
```

### Verify `pgaudit` & `pg_stat_statements`

```bash
docker exec collegeflow_postgres_prod psql -U postgres -d college_major \
  -c "SHOW shared_preload_libraries; SHOW pgaudit.log; SHOW pgaudit.role; SHOW password_encryption;"
```
