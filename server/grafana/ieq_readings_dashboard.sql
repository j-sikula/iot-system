-- Variables:
-- building: Building name (single value)
SELECT building_name FROM device_metadata LIMIT 50 
-- room: Room name (single value)
SELECT room_name FROM device_metadata LIMIT 50

-- CO2 readings dashboard query
SELECT
  time_bucket('$__interval'::interval, r.time) AS "time",
  CONCAT(m.room_name, ' (',COALESCE(m.device_name, r.device_id), ' - EP', r.endpoint_number,') [', e.co2_unit, ']') AS metric,
  AVG(r.co2) AS co2
FROM ieq_readings r
JOIN device_metadata m ON r.device_id = m.device_id
JOIN endpoint_metadata e ON r.device_id = e.device_id AND r.endpoint_number = e.endpoint_number
WHERE
  $__timeFilter(r.time)
  AND r.co2 IS NOT NULL
  AND m.building_name IN (${building:singlequote})
  AND m.room_name IN (${room:singlequote})
GROUP BY 1, 2
ORDER BY 1;

-- Temperature 
SELECT
  time_bucket('$__interval'::interval, r.time) AS "time",
  CONCAT(m.room_name, ' (',COALESCE(m.device_name, r.device_id), ' - EP', r.endpoint_number,') [°C]') AS metric,
  AVG(r.temperature) AS temperature
FROM ieq_readings r
JOIN device_metadata m ON r.device_id = m.device_id

WHERE
  $__timeFilter(r.time)
  AND r.temperature IS NOT NULL
  AND m.building_name IN (${building:singlequote})
  AND m.room_name IN (${room:singlequote})
GROUP BY 1, 2
ORDER BY 1, 2;