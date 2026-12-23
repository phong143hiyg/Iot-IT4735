UPDATE seats SET presence = 'ABSENT' WHERE presence = 'ABSENT_ITEM';
UPDATE seats SET state = 'FREE', state_at = clock_timestamp() WHERE state = 'ITEMS';

ALTER TABLE seats
  DROP CONSTRAINT seats_presence_check,
  ADD CHECK (presence IN ('PRESENT', 'PRESENT_LOW', 'ABSENT', 'NEARBY')),
  DROP CONSTRAINT seats_state_check,
  ADD CHECK (state IN ('FREE', 'OCCUPIED', 'DISABLED', 'OFFLINE'));
