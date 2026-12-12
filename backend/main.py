import io
import os
import time
import base64
import smtplib
import sqlite3
import secrets
import threading
from datetime import datetime
from email.message import EmailMessage
import numpy as np
from PIL import Image
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

app = FastAPI(title="StegoShred")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)

VAULT: dict[str, dict] = {}
LOCK = threading.Lock()
DB_PATH = "audit.db"

SMTP_EMAIL = os.getenv("SMTP_EMAIL", "")
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "")


def deliver_otp(to_email: str, otp: str):
    print(f"\n[1-TIME OTP] Email: {to_email}  |  Code: {otp}  (valid 2 mins)\n")
    if not (SMTP_EMAIL and SMTP_PASSWORD):
        return
    msg = EmailMessage()
    msg["Subject"] = f"StegoShred 1-Time Unlock Code: {otp}"
    msg["From"] = SMTP_EMAIL
    msg["To"] = to_email
    msg.set_content(f"Your 1-time StegoShred verification code is: {otp}\nValid for 2 minutes.")
    with smtplib.SMTP_SSL("smtp.gmail.com", 465) as smtp:
        smtp.login(SMTP_EMAIL, SMTP_PASSWORD)
        smtp.send_message(msg)


def init_db():
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS audit_logs (
                viewer_token TEXT PRIMARY KEY,
                doc_id TEXT,
                verified_email TEXT,
                filename TEXT,
                opened_at TEXT
            )
        """)


init_db()


class CreateSecret(BaseModel):
    ciphertext_b64: str
    iv_b64: str
    filename: str = "secret.txt"
    mime_type: str = "text/plain"
    allowed_email: str = ""
    ttl_seconds: int = 600
    view_seconds: int = 120


class SendOtpReq(BaseModel):
    email: str


class RevealReq(BaseModel):
    email: str = ""
    otp: str = ""


class DetectiveReq(BaseModel):
    image_b64: str


@app.get("/api/hello")
def hello():
    return {"message": "StegoShred Backend is Ready!", "active": len(VAULT)}


@app.post("/api/vault")
def create_secret(req: CreateSecret):
    doc_id = secrets.token_urlsafe(6)
    safe_view = max(15, min(req.view_seconds, 1800))
    with LOCK:
        VAULT[doc_id] = {
            "ciphertext_b64": req.ciphertext_b64,
            "iv_b64": req.iv_b64,
            "filename": req.filename,
            "mime_type": req.mime_type,
            "allowed_email": req.allowed_email.strip().lower(),
            "expires_at": time.time() + req.ttl_seconds,
            "view_seconds": safe_view,
            "otp": None,
            "otp_expires": 0.0,
            "otp_attempts": 0,
        }
    return {"doc_id": doc_id}


@app.get("/api/vault/{doc_id}/meta")
def check_secret(doc_id: str):
    with LOCK:
        item = VAULT.get(doc_id)
        if not item or time.time() > item["expires_at"]:
            VAULT.pop(doc_id, None)
            raise HTTPException(410, "Secret expired or already burned!")
        return {
            "filename": item["filename"],
            "mime_type": item["mime_type"],
            "requires_otp": bool(item["allowed_email"]),
        }


@app.post("/api/vault/{doc_id}/otp/send")
def send_otp(doc_id: str, req: SendOtpReq):
    with LOCK:
        item = VAULT.get(doc_id)
        if not item or time.time() > item["expires_at"]:
            VAULT.pop(doc_id, None)
            raise HTTPException(410, "Secret expired or already burned!")

        email = req.email.strip().lower()
        if item["allowed_email"] and email != item["allowed_email"]:
            raise HTTPException(403, "This email is NOT authorized to view this secret!")

        otp = str(secrets.randbelow(900000) + 100000)
        item["otp"] = otp
        item["otp_expires"] = time.time() + 120
        item["otp_attempts"] = 0

    deliver_otp(email, otp)
    return {"message": "OTP generated!"}


@app.post("/api/vault/{doc_id}/reveal")
def reveal_and_burn(doc_id: str, req: RevealReq):
    with LOCK:
        item = VAULT.get(doc_id)
        if not item or time.time() > item["expires_at"]:
            VAULT.pop(doc_id, None)
            raise HTTPException(410, "Secret expired or already burned!")

        email = req.email.strip().lower() or "anonymous"
        if item["allowed_email"]:
            if email != item["allowed_email"]:
                raise HTTPException(403, "Unauthorized email!")
            if not item["otp"] or time.time() > item["otp_expires"]:
                raise HTTPException(400, "OTP missing or expired—request a new one!")
            if req.otp.strip() != item["otp"]:
                item["otp_attempts"] += 1
                left = 3 - item["otp_attempts"]
                if left <= 0:
                    VAULT.pop(doc_id, None)
                    raise HTTPException(410, "3 wrong OTP attempts — secret permanently burned!")
                raise HTTPException(401, f"Wrong OTP! {left} tries left.")

        VAULT.pop(doc_id, None)
        alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        token = "".join(secrets.choice(alphabet) for _ in range(5))
        opened_at = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

        with sqlite3.connect(DB_PATH) as conn:
            conn.execute(
                "INSERT INTO audit_logs VALUES (?, ?, ?, ?, ?)",
                (token, doc_id, email, item["filename"], opened_at),
            )

        return {
            "ciphertext_b64": item["ciphertext_b64"],
            "iv_b64": item["iv_b64"],
            "filename": item["filename"],
            "mime_type": item["mime_type"],
            "viewer_token": token,
            "verified_email": email,
            "opened_at": opened_at,
            "view_seconds": item.get("view_seconds", 120),
        }


@app.get("/api/audit")
def list_audit_logs():
    with sqlite3.connect(DB_PATH) as conn:
        rows = conn.execute(
            "SELECT viewer_token, doc_id, verified_email, filename, opened_at "
            "FROM audit_logs ORDER BY opened_at DESC LIMIT 20"
        ).fetchall()
    return [
        {"viewer_token": r[0], "doc_id": r[1], "verified_email": r[2], "filename": r[3], "opened_at": r[4]}
        for r in rows
    ]


@app.post("/api/detective")
def detect_leak(req: DetectiveReq):
    b64 = req.image_b64.split(",")[-1]
    raw = base64.b64decode(b64)
    arr = np.array(Image.open(io.BytesIO(raw)).convert("RGB"))

    best_token, best_conf = None, 0.0
    for dy in range(8):
        for dx in range(8):
            lsb = arr[dy:, dx:, 2] & 1
            lh, lw = (lsb.shape[0] // 8) * 8, (lsb.shape[1] // 8) * 8
            if lh < 8 or lw < 8:
                continue
            blocks = lsb[:lh, :lw].reshape(lh // 8, 8, lw // 8, 8)
            avg = blocks.mean(axis=(0, 2))
            bits = (avg > 0.5).astype(int).flatten().tolist()
            text = "".join(
                chr(sum(b << (7 - j) for j, b in enumerate(bits[i:i + 8])))
                for i in range(0, 64, 8)
            )
            conf = float(np.mean(np.abs(avg - 0.5)))
            if text.startswith("PV:") and conf > best_conf:
                best_token, best_conf = text[3:].strip(), conf

    if not best_token:
        return {"found": False, "message": "No StegoShred invisible watermark detected."}

    with sqlite3.connect(DB_PATH) as conn:
        row = conn.execute(
            "SELECT verified_email, filename, opened_at FROM audit_logs WHERE viewer_token = ?",
            (best_token,),
        ).fetchone()

    if not row:
        return {
            "found": True,
            "token": best_token,
            "confidence": round(best_conf * 200, 1),
            "record": None,
        }

    return {
        "found": True,
        "token": best_token,
        "confidence": round(best_conf * 200, 1),
        "record": {
            "verified_email": row[0],
            "filename": row[1],
            "opened_at": row[2],
        },
    }