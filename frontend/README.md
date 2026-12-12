# 🛡️ StegoShred
Zero-Knowledge Ephemeral Document Vault & Steganographic Leak-Attribution System

## Architecture
- **Frontend (React + TypeScript):** Client-side `AES-256-GCM` encryption (`Web Crypto API`) where the decryption key stays in the URL `#fragment` and never reaches the server. Protected `<canvas>` viewer with Spotlight blur, tab-switch auto-blank, 20s memory wipe, and tiled visible + invisible pixel watermarking.
- **Backend (Python + FastAPI + SQLite):** Atomic burn-after-reading lock (`threading.Lock` + `pop`), 1-time 6-digit OTP verification (auto-burns after 3 wrong attempts), forensic `audit.db` log, and `NumPy`/`Pillow` steganography decoder.

## Security Features
1. **Zero-Knowledge `#fragment` Crypto:** Even full database/server compromise yields only unreadable ciphertext.
2. **Atomic Self-Destruct:** Verified under 50 concurrent threads (`1` unlocked, `49` HTTP `410 Gone`).
3. **Crop-Resistant Invisible Watermark:** Embeds `PV:<5-char-token>` across every `8×8` Blue-channel tile; `64`-offset majority-vote decoder recovers the verified leaker even after cropping or covering visible text.