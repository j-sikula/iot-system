-- Enable TimescaleDB extension
CREATE EXTENSION IF NOT EXISTS timescaledb CASCADE;

-- Table 1: Telemetry (TimescaleDB Hypertable)
CREATE TABLE IF NOT EXISTS ieq_readings (
    time TIMESTAMPTZ NOT NULL,
    device_id TEXT NOT NULL,
    endpoint_number INT NOT NULL DEFAULT 1,
    -- Sensor readings (all optional, can be NULL)
    battery_percent REAL,    -- 0x002F Power Source (BatPercentRemaining)
    temperature REAL,        -- 0x0402 Temperature 
    pressure REAL,           -- 0x0403 Pressure 
    relative_humidity REAL,  -- 0x0405 Relative Humidity 
    co REAL,                 -- 0x040C Carbon Monoxide 
    co2 REAL,                -- 0x040D Carbon Dioxide 
    no2 REAL,                -- 0x0413 Nitrogen Dioxide 
    o3 REAL,                 -- 0x0415 Ozone 
    pm25 REAL,               -- 0x042A PM2.5 
    hcho REAL,               -- 0x042B Formaldehyde 
    pm1 REAL,                -- 0x042C PM1 
    pm10 REAL,               -- 0x042D PM10 
    tvoc REAL,               -- 0x042E TVOC
    radon REAL,              -- 0x042F Radon 
    custom_param REAL        -- 0x042F Custom Parameter
);



-- Convert to Hypertable (if not already converted)
SELECT create_hypertable('ieq_readings', 'time', if_not_exists => TRUE);

-- Primary lookup index
CREATE INDEX IF NOT EXISTS ix_ieq_device_endpoint_time 
    ON ieq_readings (device_id, endpoint_number, time DESC);


-- Compression setup
ALTER TABLE ieq_readings SET (
    timescaledb.compress,
    timescaledb.compress_segmentby = 'device_id, endpoint_number',
    timescaledb.compress_orderby = 'time DESC'
);

-- Enable compression policy (compress chunks older than 7 days)
SELECT add_compression_policy('ieq_readings', INTERVAL '7 days', if_not_exists => TRUE);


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
);


