
Testing SQL commands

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