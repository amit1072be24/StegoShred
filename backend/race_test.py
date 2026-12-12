import json
import time
import urllib.request
import urllib.error
from concurrent.futures import ThreadPoolExecutor

BASE = "http://localhost:8000/api"


def post_reveal(doc_id: str) -> int:
    req = urllib.request.Request(
        f"{BASE}/vault/{doc_id}/reveal",
        data=b"{}",
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req) as res:
            return res.status
    except urllib.error.HTTPError as e:
        return e.code


# 1. Create a 1-time secret
create_req = urllib.request.Request(
    f"{BASE}/vault",
    data=json.dumps({
        "ciphertext_b64": "dGVzdF9jaXBoZXJ0ZXh0",
        "iv_b64": "dGVzdF9pdg==",
        "filename": "race_test.png",
        "mime_type": "image/png",
        "allowed_email": "",
    }).encode(),
    headers={"Content-Type": "application/json"},
    method="POST",
)
with urllib.request.urlopen(create_req) as res:
    doc_id = json.loads(res.read())["doc_id"]

print(f"Created 1-view secret '{doc_id}'. Firing 50 simultaneous requests...")

# 2. Attack with 50 parallel threads at once
t0 = time.perf_counter()
with ThreadPoolExecutor(max_workers=50) as pool:
    codes = list(pool.map(lambda _: post_reveal(doc_id), range(50)))
elapsed_ms = (time.perf_counter() - t0) * 1000

ok_count = codes.count(200)
burned_count = codes.count(410)

print(f"Finished 50 concurrent requests in {elapsed_ms:.1f} ms")
print(f"  200 OK (Unlocked): {ok_count}")
print(f"  410 Burned:        {burned_count}")
assert ok_count == 1 and burned_count == 49, f"Race condition! {codes}"
print("PASS: Zero race conditions! Atomic burn-lock verified.")