# Database maintenance

MobSimLab's database looks after itself: autovacuum frees space that deleted rows leave, and new rows reuse it.
Disk space already freed this way does not shrink the files, though. This page covers the one-off steps that
hand it back to the disk after a large clean-up. Do them in a quiet hour: some steps lock a table while they run.

## Find tables much larger than their rows

```bash
docker exec postgres psql -U postgres -d mobsimlab -c "
  SELECT n.nspname || '.' || c.relname AS table_name, s.n_live_tup AS live_rows,
         pg_size_pretty(pg_table_size(c.oid)) AS table_size,
         pg_size_pretty(pg_indexes_size(c.oid)) AS index_size
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_stat_user_tables s ON s.relid = c.oid
  WHERE c.relkind = 'r' ORDER BY pg_total_relation_size(c.oid) DESC LIMIT 10;"
```

`project.data_use` is the usual one on instances from before December 2026. It held each project's heights one
point at a time (millions of rows); those moved into tiles (#829), leaving tens of thousands of rows in gigabytes
of files.

## 1. Rebuild the indexes (no downtime)

`REINDEX ... CONCURRENTLY` builds a fresh copy next to the old one and swaps them, without blocking reads or
writes. It needs free disk about the size of the new index.

```bash
docker exec postgres psql -U postgres -d mobsimlab -c "REINDEX TABLE CONCURRENTLY project.data_use;"
```

This alone makes reads through the index fast again; on the Webtop it would take `data_use_pkey` from 2.2 GB to
under 20 MB.

## 2. Shrink the table (locks it)

`VACUUM FULL` writes the table out again, without the empty space. While it runs, the table can be neither read nor
written: for `project.data_use` that means height lookups and saved-data counts wait (a few seconds to a minute
for a 2 GB table). Stop the app first so nothing waits on the lock:

```bash
docker stop mobsimlab
docker exec postgres psql -U postgres -d mobsimlab -c "VACUUM (FULL, ANALYZE, VERBOSE) project.data_use;"
docker start mobsimlab
```

It needs free disk about the size of the table's live rows plus its indexes.

## 3. Statistics after large imports

The app analyses the population features after each import. For other tables that have just taken many rows,
or after restoring a backup:

```bash
docker exec postgres psql -U postgres -d mobsimlab -c "ANALYZE;"
```
