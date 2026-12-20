"""Run TC06 with the two demo accounts and cancel the test reservation."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
from pathlib import Path
from threading import Barrier
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen


def call(base, path, method='GET', body=None, token=None):
    headers = {'Content-Type': 'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    content = json.dumps(body).encode() if body is not None else None
    request = Request(f'{base}/api{path}', headers=headers, data=content, method=method)
    try:
        with urlopen(request, timeout=8) as response:
            return response.status, json.load(response)
    except HTTPError as error:
        return error.code, json.load(error)


def run(base, seat_id, output):
    settings = dict(line.split('=', 1) for line in (Path(__file__).resolve().parents[1] / '.env')
                    .read_text().splitlines() if '=' in line and not line.lstrip().startswith('#'))
    accounts = []
    for number in (1, 2):
        code = f'SV00{number}'
        status, data = call(base, '/auth/login', 'POST', {
            'student_code': code, 'password': settings[f'DEMO_STUDENT_{number}_PASSWORD']
        })
        if status != 200:
            raise SystemExit(f'Cannot sign in to demo account {code} (HTTP {status})')
        token = data['token']
        status, reservations = call(base, '/reservations', token=token)
        session_status, session = call(base, '/sessions/current', token=token)
        if status != 200 or session_status != 200 or session or any(item['status'] == 'PENDING' for item in reservations):
            raise SystemExit(f'{code} already has a session or reservation; no changes made')
        accounts.append((code, token))

    status, seats = call(base, '/seats', token=accounts[0][1])
    seat = next((item for item in seats if item['seat_id'] == seat_id), None) if status == 200 else None
    if not seat or seat['state'] != 'FREE' or seat['items_left']:
        raise SystemExit('The test seat is unavailable; no changes made')

    ready = Barrier(2)

    def book(account):
        code, token = account
        ready.wait(timeout=5)
        started = time.monotonic()
        status, result = call(base, '/reservations', 'POST', {'seat_id': seat_id, 'start_in_min': 0}, token)
        return {
            'account': code, 'http_status': status, 'elapsed_ms': round((time.monotonic() - started) * 1000, 1),
            'reservation_id': result.get('res_id') if status == 201 else None
        }

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(book, accounts))
    for result, (_, token) in zip(results, accounts):
        if result['reservation_id']:
            status, _ = call(base, f'/reservations/{result["reservation_id"]}', 'DELETE', token=token)
            result['cleanup_status'] = status

    passed = sorted(row['http_status'] for row in results) == [201, 409] and all(
        row.get('cleanup_status', 200) == 200 for row in results)
    evidence = {'case': 'TC06', 'recorded_at': datetime.now(timezone.utc).isoformat(), 'seat': seat_id,
                'requests': results, 'pass': passed}
    line = json.dumps(evidence, ensure_ascii=False)
    if output:
        with output.open('a', encoding='utf-8') as file:
            file.write(line + '\n')
    print(line)
    return 0 if passed else 1


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base', default='http://127.0.0.1:3000')
    parser.add_argument('--seat', default='A2-T05-S02')
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    raise SystemExit(run(args.base.rstrip('/'), args.seat, args.output))
