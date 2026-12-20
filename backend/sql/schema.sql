CREATE TABLE IF NOT EXISTS users (
  user_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_code varchar(20) UNIQUE NOT NULL,
  full_name varchar(100) NOT NULL,
  email varchar(100) UNIQUE,
  password_hash text NOT NULL,
  card_uid varchar(32) UNIQUE,
  telegram_chat_id bigint,
  role text NOT NULL DEFAULT 'STUDENT' CHECK (role IN ('STUDENT', 'LIBRARIAN', 'ADMIN')),
  banned_until timestamptz
);

CREATE TABLE IF NOT EXISTS zones (
  zone_id varchar(12) PRIMARY KEY,
  name text NOT NULL,
  noise_since timestamptz,
  latest_env_at timestamptz,
  noise_alert boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS devices (
  device_id varchar(30) PRIMARY KEY,
  zone_id varchar(12) NOT NULL REFERENCES zones,
  type text NOT NULL CHECK (type IN ('SEAT_ZONE', 'GATE')),
  gate_id varchar(12) UNIQUE,
  mac text,
  fw_version text,
  rssi integer,
  status text NOT NULL DEFAULT 'offline' CHECK (status IN ('online', 'offline')),
  last_seen timestamptz
);

CREATE TABLE IF NOT EXISTS seats (
  seat_id varchar(24) PRIMARY KEY,
  zone_id varchar(12) NOT NULL REFERENCES zones,
  device_id varchar(30) NOT NULL REFERENCES devices,
  table_code varchar(12) NOT NULL,
  seat_code varchar(12) NOT NULL,
  sensor_index smallint NOT NULL,
  pos_x integer,
  pos_y integer,
  has_power boolean NOT NULL DEFAULT false,
  state text NOT NULL DEFAULT 'FREE' CHECK (state IN ('FREE','RESERVED','OCCUPIED','AWAY','DISABLED')),
  presence text CHECK (presence IN ('PRESENT','PRESENT_LOW','ABSENT_ITEM','ABSENT')),
  sensor_at timestamptz,
  sensor_received_at timestamptz,
  rssi integer,
  distance_cm integer,
  items_left boolean NOT NULL DEFAULT false,
  version bigint NOT NULL DEFAULT 0,
  led_pending boolean NOT NULL DEFAULT true,
  UNIQUE (zone_id, table_code, seat_code),
  UNIQUE (device_id, sensor_index)
);

CREATE TABLE IF NOT EXISTS reservations (
  res_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users,
  seat_id varchar(24) NOT NULL REFERENCES seats,
  start_at timestamptz NOT NULL,
  expire_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','CHECKED_IN','CANCELLED','NO_SHOW')),
  checkin_requested_at timestamptz,
  checkin_deadline timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS pending_reservation_user ON reservations (user_id) WHERE status = 'PENDING';
CREATE UNIQUE INDEX IF NOT EXISTS pending_reservation_seat ON reservations (seat_id) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS pending_reservation_deadline ON reservations (expire_at) WHERE status = 'PENDING';

CREATE TABLE IF NOT EXISTS seat_sessions (
  session_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users,
  seat_id varchar(24) NOT NULL REFERENCES seats,
  res_id bigint UNIQUE NOT NULL REFERENCES reservations,
  checkin_at timestamptz NOT NULL DEFAULT now(),
  checkout_at timestamptz,
  expires_at timestamptz NOT NULL,
  away_since timestamptz,
  away_at timestamptz,
  away_deadline timestamptz,
  away_total_sec integer NOT NULL DEFAULT 0,
  break_count smallint NOT NULL DEFAULT 0,
  end_reason text CHECK (end_reason IN ('USER','GATE_OUT','AWAY_TIMEOUT','MAX_DURATION'))
);
ALTER TABLE seat_sessions ADD COLUMN IF NOT EXISTS break_wait_for_absence boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS open_session_user ON seat_sessions (user_id) WHERE checkout_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS open_session_seat ON seat_sessions (seat_id) WHERE checkout_at IS NULL;
CREATE INDEX IF NOT EXISTS open_session_deadline ON seat_sessions (expires_at) WHERE checkout_at IS NULL;

CREATE TABLE IF NOT EXISTS violations (
  violation_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users,
  type text NOT NULL CHECK (type IN ('NO_SHOW','OVERTIME_AWAY')),
  session_id bigint UNIQUE REFERENCES seat_sessions,
  res_id bigint REFERENCES reservations,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked boolean NOT NULL DEFAULT false,
  UNIQUE (type, res_id)
);
CREATE INDEX IF NOT EXISTS active_violations_user ON violations (user_id, created_at) WHERE NOT revoked;

CREATE TABLE IF NOT EXISTS gate_logs (
  gate_log_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid REFERENCES users,
  card_uid varchar(32) NOT NULL,
  gate_id varchar(12) NOT NULL REFERENCES devices (gate_id),
  direction text NOT NULL CHECK (direction IN ('IN', 'OUT')),
  ts timestamptz NOT NULL,
  granted boolean NOT NULL,
  event_key text UNIQUE
);
CREATE INDEX IF NOT EXISTS gate_logs_time ON gate_logs (ts DESC);

CREATE TABLE IF NOT EXISTS env_readings (
  env_reading_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  zone_id varchar(12) NOT NULL REFERENCES zones,
  ts timestamptz NOT NULL,
  temp real,
  hum real,
  lux real,
  noise_db real,
  UNIQUE (zone_id, ts)
);

CREATE TABLE IF NOT EXISTS settings (
  key text PRIMARY KEY,
  value integer NOT NULL CHECK (value > 0)
);

INSERT INTO zones (zone_id, name) VALUES ('A2', 'Khu A2') ON CONFLICT DO NOTHING;
INSERT INTO devices (device_id, zone_id, type, gate_id) VALUES
  ('esp32s3-t05','A2','SEAT_ZONE',NULL), ('esp32s3-g01','A2','GATE','G01') ON CONFLICT DO NOTHING;
INSERT INTO seats (seat_id, zone_id, device_id, table_code, seat_code, sensor_index, pos_x, pos_y) VALUES
  ('A2-T05-S01','A2','esp32s3-t05','T05','S01',0,0,0),
  ('A2-T05-S02','A2','esp32s3-t05','T05','S02',1,1,0) ON CONFLICT DO NOTHING;
