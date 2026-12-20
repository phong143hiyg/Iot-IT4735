ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_linked_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS telegram_user_chat ON users (telegram_chat_id) WHERE telegram_chat_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS telegram_links (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS telegram_links_user ON telegram_links (user_id);

CREATE TABLE IF NOT EXISTS notifications (
  notification_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  event_key text NOT NULL,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  telegram_sent_at timestamptz,
  telegram_next_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, event_key)
);
CREATE INDEX IF NOT EXISTS notifications_user_time ON notifications (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_telegram_due ON notifications (telegram_next_at) WHERE telegram_sent_at IS NULL;

CREATE OR REPLACE FUNCTION notify_zone_noise() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.noise_alert AND NOT OLD.noise_alert THEN
    INSERT INTO notifications (user_id, event_key, message)
    SELECT user_id, 'noise:' || NEW.zone_id || ':' || EXTRACT(EPOCH FROM NEW.noise_since)::text,
      format('Khu %s vượt ngưỡng tiếng ồn. Vui lòng nhắc giữ trật tự.', NEW.zone_id)
    FROM users WHERE role IN ('ADMIN','LIBRARIAN') ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notify_noise ON zones;
CREATE TRIGGER notify_noise AFTER UPDATE OF noise_alert ON zones
FOR EACH ROW EXECUTE FUNCTION notify_zone_noise();
