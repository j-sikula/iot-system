
Testing SQL commands

50,000 messages/min: 4a567f7c80f0138c-3454f7579eeaf2a0

```sql
 total_rows | unique_received | expected | missing | loss_percent | actual_msg_per_min 
------------+-----------------+----------+---------+--------------+--------------------
      30560 |           30560 |    30560 |       0 |         0.00 |              50933
```
100,000 messages/min: 4a567f7c80f0138c-3454f9b700a446e9
```sql
 total_rows | unique_received | expected | missing | loss_percent | actual_msg_per_min 
------------+-----------------+----------+---------+--------------+--------------------
      20226 |           20226 |    20226 |       0 |         0.00 |             101130
```

200,000 messages/min 4a567f7c80f0138c-3454fba15cb8f5f5

```sql
 total_rows | unique_received | expected | missing | loss_percent | actual_msg_per_min 
------------+-----------------+----------+---------+--------------+--------------------
      58076 |           58076 |    91676 |   33600 |        36.65 |             129058
```

```sql
SELECT
    COUNT(*) AS total_rows,
    COUNT(DISTINCT co2) AS unique_received,
    (MAX(co2) - MIN(co2) + 1) AS expected,
    (MAX(co2) - MIN(co2) + 1) - COUNT(DISTINCT co2) AS missing,
    ROUND(
        (
            ((MAX(co2) - MIN(co2) + 1) - COUNT(DISTINCT co2))
            / NULLIF((MAX(co2) - MIN(co2) + 1), 0) * 100
        )::numeric,
        2
    ) AS loss_percent,
    ROUND(
        (
            COUNT(*)
            / NULLIF(EXTRACT(EPOCH FROM (MAX(time) - MIN(time))), 0) * 60
        )::numeric
    ) AS actual_msg_per_min
FROM ieq_readings
WHERE device_id = '4a567f7c80f0138c-3454fba15cb8f5f5'
  AND co2 > 0
  AND time > (
          SELECT MIN(time) + INTERVAL '10 seconds'
          FROM ieq_readings
          WHERE device_id = '4a567f7c80f0138c-3454fba15cb8f5f5'
      );
```

Missing readings:

```sql
WITH bounds AS (
    SELECT
        MIN(co2)::bigint AS min_seq,
        MAX(co2)::bigint AS max_seq
    FROM ieq_readings
    WHERE device_id = '4a567f7c80f0138c-3454f7579eeaf2a0'
      AND co2 > 0
)
SELECT generate_series(min_seq, max_seq) AS missing_co2
FROM bounds
EXCEPT
SELECT co2::bigint
FROM ieq_readings
WHERE device_id = '4a567f7c80f0138c-3454f7579eeaf2a0'
  AND co2 > 0
ORDER BY missing_co2;

```


```sql
SELECT
    endpoint_number,
    COUNT(*) AS received,
    MAX(co2) - MIN(co2) + 1 AS expected,
    (MAX(co2) - MIN(co2) + 1) - COUNT(*) AS dropped
FROM ieq_readings
WHERE device_id = '4a567f7c80f0138c-3453eefa04224d9d'
GROUP BY endpoint_number
ORDER BY dropped DESC;
```

SELECT
    endpoint_number,
    COUNT(*) AS received,
    MAX(co2) - MIN(co2) + 1 AS expected,
    (MAX(co2) - MIN(co2) + 1) - COUNT(*) AS dropped
FROM ieq_readings
WHERE device_id = '4a567f7c80f0138c-3454776acd401fb1'
GROUP BY endpoint_number
ORDER BY dropped DESC;

SELECT
    COUNT(*) AS total_rows,
    EXTRACT(EPOCH FROM (MAX(time) - MIN(time))) AS duration_sec,
    ROUND(COUNT(*) / NULLIF(EXTRACT(EPOCH FROM (MAX(time) - MIN(time))), 0) * 60) AS msg_per_min
FROM ieq_readings
WHERE device_id = '4a567f7c80f0138c-3453f2b9d06de23a';