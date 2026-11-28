Gemini Neon "Create SQL functions, which update values in case of conflict of primary keys on insert function from telegraf to these two tables: 
-- Table 2: Metadata (Standard PostgreSQL Table)
CREATE TABLE IF NOT EXISTS device_metadata (
    device_id VARCHAR(64) PRIMARY KEY,
    fabric_uuid VARCHAR(20),
    node_uuid VARCHAR(20),
    building_name VARCHAR(100),
    room_name VARCHAR(100),
    location_detail VARCHAR(100), -- e.g., "Ceiling", "Wall-mounted"
    device_name VARCHAR(100),
    gps_lat DOUBLE PRECISION,
    gps_lon DOUBLE PRECISION,
    last_updated TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS endpoint_metadata (
    device_id VARCHAR(64) NOT NULL,
    endpoint_number INT NOT NULL,
    co_unit VARCHAR(10), -- e.g., "ppm"
    co2_unit VARCHAR(10), -- e.g., "ppm"
    no2_unit VARCHAR(10), -- e.g., "ppb"
    o3_unit VARCHAR(10), -- e.g., "ppb"
    pm25_unit VARCHAR(10), -- e.g., "µg/m³"
    hcho_unit VARCHAR(10), -- e.g., "ppb"
    pm1_unit VARCHAR(10), -- e.g., "µg/m³"
    pm10_unit VARCHAR(10), -- e.g., "µg/m³"
    tvoc_unit VARCHAR(10), -- e.g., "ppb"
    radon_unit VARCHAR(10), -- e.g., "Bq/m³"
    custom_param_name VARCHAR(100),
    custom_param_unit VARCHAR(10),
    last_updated TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (device_id, endpoint_number),
    FOREIGN KEY (device_id) REFERENCES device_metadata (device_id) ON DELETE CASCADE
);"

These `BEFORE INSERT` trigger functions intercept incoming `INSERT` statements from Telegraf, update the existing row if the primary key matches, and cancel the duplicate insert.

### 1. Trigger Function for `device_metadata`

```sql
CREATE OR REPLACE FUNCTION upsert_device_metadata()
RETURNS TRIGGER AS $$
BEGIN
    UPDATE device_metadata
    SET
        fabric_uuid     = NEW.fabric_uuid,
        node_uuid       = NEW.node_uuid,
        building_name   = NEW.building_name,
        room_name       = NEW.room_name,
        location_detail = NEW.location_detail,
        device_name     = NEW.device_name,
        gps_lat         = NEW.gps_lat,
        gps_lon         = NEW.gps_lon,
        last_updated    = COALESCE(NEW.last_updated, CURRENT_TIMESTAMP)
    WHERE device_id = NEW.device_id;

    IF FOUND THEN
        RETURN NULL;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_upsert_device_metadata ON device_metadata;

CREATE TRIGGER trg_upsert_device_metadata
BEFORE INSERT ON device_metadata
FOR EACH ROW
EXECUTE FUNCTION upsert_device_metadata();

```

---

### 2. Trigger Function for `endpoint_metadata`

```sql
CREATE OR REPLACE FUNCTION upsert_endpoint_metadata()
RETURNS TRIGGER AS $$
BEGIN
    UPDATE endpoint_metadata
    SET
        co_unit           = NEW.co_unit,
        co2_unit          = NEW.co2_unit,
        no2_unit          = NEW.no2_unit,
        o3_unit           = NEW.o3_unit,
        pm25_unit         = NEW.pm25_unit,
        hcho_unit         = NEW.hcho_unit,
        pm1_unit          = NEW.pm1_unit,
        pm10_unit         = NEW.pm10_unit,
        tvoc_unit         = NEW.tvoc_unit,
        radon_unit        = NEW.radon_unit,
        custom_param_name = NEW.custom_param_name,
        custom_param_unit = NEW.custom_param_unit,
        last_updated      = COALESCE(NEW.last_updated, CURRENT_TIMESTAMP)
    WHERE device_id = NEW.device_id
      AND endpoint_number = NEW.endpoint_number;

    IF FOUND THEN
        RETURN NULL;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_upsert_endpoint_metadata ON endpoint_metadata;

CREATE TRIGGER trg_upsert_endpoint_metadata
BEFORE INSERT ON endpoint_metadata
FOR EACH ROW
EXECUTE FUNCTION upsert_endpoint_metadata();

```

---

### Notes

* **Foreign key order:** Because `endpoint_metadata.device_id` references `device_metadata(device_id)`, Telegraf must still insert the `device_metadata` row before any `endpoint_metadata` rows for a brand-new device.
* **Preserving existing values on `NULL`:** If Telegraf occasionally sends partial payloads where omitted fields arrive as `NULL`, wrap any column you don't want wiped out with `COALESCE(NEW.column_name, column_name)`.

