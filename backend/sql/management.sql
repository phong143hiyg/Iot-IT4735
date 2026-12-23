-- These tables exist only on databases upgraded from booking mode.
DO $$
BEGIN
  IF to_regclass('reservations') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS notify_reservation ON reservations;
    ALTER TABLE reservations DROP CONSTRAINT reservations_status_check;
    ALTER TABLE reservations ADD CHECK (status IN ('PENDING','CHECKED_IN','CANCELLED','NO_SHOW','ARCHIVED'));
    UPDATE reservations SET status = 'ARCHIVED' WHERE status = 'PENDING';
  END IF;
  IF to_regclass('seat_sessions') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS notify_session ON seat_sessions;
    ALTER TABLE seat_sessions DROP CONSTRAINT seat_sessions_end_reason_check;
    ALTER TABLE seat_sessions ADD CHECK (end_reason IN ('USER','GATE_OUT','AWAY_TIMEOUT','MAX_DURATION','MANAGEMENT_MODE'));
    UPDATE seat_sessions SET checkout_at = now(), end_reason = 'MANAGEMENT_MODE' WHERE checkout_at IS NULL;
  END IF;
END;
$$;

DROP FUNCTION IF EXISTS notify_reservation_or_session();

ALTER TABLE devices ADD COLUMN status_at timestamptz NOT NULL DEFAULT now();
UPDATE devices SET status = 'offline';

ALTER TABLE seats DROP CONSTRAINT seats_state_check;
UPDATE seats SET state = 'OFFLINE' WHERE state <> 'DISABLED';
ALTER TABLE seats ALTER COLUMN state SET DEFAULT 'OFFLINE';
ALTER TABLE seats ADD CHECK (state IN ('FREE','OCCUPIED','ITEMS','DISABLED','OFFLINE'));
ALTER TABLE seats ADD COLUMN state_at timestamptz NOT NULL DEFAULT clock_timestamp();

CREATE TABLE seat_state_history (
  change_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  seat_id varchar(24) NOT NULL REFERENCES seats,
  state text NOT NULL CHECK (state IN ('FREE','OCCUPIED','ITEMS','DISABLED','OFFLINE')),
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX seat_state_history_seat_time ON seat_state_history (seat_id, changed_at DESC, change_id DESC);
INSERT INTO seat_state_history (seat_id, state, changed_at) SELECT seat_id, state, state_at FROM seats;

CREATE FUNCTION record_seat_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO seat_state_history (seat_id, state, changed_at) VALUES (NEW.seat_id, NEW.state, NEW.state_at);
  RETURN NEW;
END;
$$;

CREATE TRIGGER record_new_seat AFTER INSERT ON seats FOR EACH ROW EXECUTE FUNCTION record_seat_transition();
CREATE TRIGGER record_seat_status AFTER UPDATE OF state ON seats FOR EACH ROW
WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION record_seat_transition();

CREATE INDEX gate_logs_user_time ON gate_logs (user_id, ts DESC, gate_log_id DESC) WHERE granted;
