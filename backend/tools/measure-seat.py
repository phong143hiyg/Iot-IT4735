"""Record observed chair transitions against the live MQTT evidence log."""

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
from statistics import median
import time


def utc_now():
    return datetime.now(timezone.utc)


def seat_messages(handle, topic):
    while True:
        position = handle.tell()
        line = handle.readline()
        if not line.endswith('\n'):
            handle.seek(position)
            return
        packet = json.loads(line)
        if packet.get('topic') == topic and not packet.get('retained') and not packet.get('duplicate'):
            yield packet


def wait_for_measurement(handle, topic, expected, started, timeout):
    deadline = time.monotonic() + timeout
    last = None
    while time.monotonic() < deadline:
        for packet in seat_messages(handle, topic):
            received = datetime.fromisoformat(packet['received_at'])
            if received < started:
                continue
            last = packet
            if packet['body'].get('state') == expected:
                return last, True
        time.sleep(0.15)
    return last, False


def run(args):
    directory = Path(__file__).resolve().parents[2] / 'docs' / 'thuc-nghiem'
    captures = sorted(directory.glob('mqtt-*.jsonl'))
    capture = args.capture or (captures[-1] if captures else None)
    if capture is None:
        raise SystemExit('Chưa có file nhật ký MQTT của Chặng E')
    topic = f'lib/A2/T05/{args.seat}/state'
    output = directory / f'tc10-{args.seat}-{utc_now():%Y%m%dT%H%M%SZ}.jsonl'
    count = 0
    completed = 0
    deviations = []
    print('Bắt đầu khi ghế trống. Nhấn Enter ngay khi hoàn tất mỗi thao tác, gõ q để dừng.')

    with capture.open(encoding='utf-8') as log, output.open('x', encoding='utf-8') as results:
        before = None
        for index in range(args.samples):
            expected = 'PRESENT' if index % 2 == 0 else 'ABSENT'
            action = 'Ngồi xuống' if expected == 'PRESENT' else 'Đứng lên và rời khỏi vùng radar'
            for packet in seat_messages(log, topic):
                before = packet
            if input(f'[{index + 1}/{args.samples}] {action}, sau đó nhấn Enter. ').strip().lower() == 'q':
                break
            started = utc_now()
            observed, correct = wait_for_measurement(log, topic, expected, started, args.timeout)
            received = datetime.fromisoformat(observed['received_at']) if observed else None
            elapsed = round((received - started).total_seconds(), 3) if received else None
            previous = before['body'].get('state') if before else None
            excess = (round(max(0, elapsed - args.stable_seconds), 3)
                      if correct and previous is not None and previous != expected else None)
            event = {
                'trial': index + 1, 'operator_time': started.isoformat(), 'expected': expected, 'previous': previous,
                'observed': observed['body'].get('state') if observed else None,
                'correct': correct, 'elapsed_to_mqtt_s': elapsed, 'stable_s': args.stable_seconds,
                'mqtt_after_stable_s': excess
            }
            count += int(correct)
            completed += 1
            if excess is not None:
                deviations.append(excess)
            results.write(json.dumps(event, ensure_ascii=False) + '\n')
            results.flush()
            if observed:
                before = observed
            print(f"{event['observed'] or 'Không có bản tin'} · {elapsed if elapsed is not None else '—'} giây")

    print(f'{count}/{completed} mẫu đúng. Mốc thời gian do người thao tác bấm Enter.')
    if deviations:
        print(f'Trung vị tới MQTT sau trừ {args.stable_seconds} giây là {median(deviations):.3f} s trên {len(deviations)} chuyển trạng thái.')
    print(output)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--seat', choices=['S01', 'S02'], default='S01')
    parser.add_argument('--samples', type=int, default=100)
    parser.add_argument('--timeout', type=float, default=35)
    parser.add_argument('--stable-seconds', type=int, default=5, help='Thời gian ổn định của firmware, mặc định 5 giây')
    parser.add_argument('--capture', type=Path, help='Path to the running MQTT capture')
    parsed = parser.parse_args()
    if parsed.samples < 1 or parsed.timeout <= 0 or parsed.stable_seconds <= 0:
        parser.error('samples, timeout and stable-seconds must be positive')
    run(parsed)
