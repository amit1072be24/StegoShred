import { useEffect, useState } from "react";
import { decryptBytes, encryptBytes } from "./crypto";
import { ProtectedViewer } from "./ProtectedViewer";

const API = "http://localhost:8000/api";

interface AuditRow {
  viewer_token: string;
  verified_email: string;
  filename: string;
  opened_at: string;
}

interface DetectiveResult {
  found: boolean;
  token?: string;
  confidence?: number;
  message?: string;
  record?: { verified_email: string; filename: string; opened_at: string } | null;
}

export default function App() {
  const path = window.location.pathname;
  const isUnlock = path.startsWith("/v/");
  const docId = isUnlock ? path.replace("/v/", "") : "";
  const urlKey = window.location.hash.slice(1);

  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState("");
  const [allowedEmail, setAllowedEmail] = useState("");
  const [link, setLink] = useState("");
  const [auditLogs, setAuditLogs] = useState<AuditRow[]>([]);
  const [detectiveRes, setDetectiveRes] = useState<DetectiveResult | null>(null);

  const [meta, setMeta] = useState<{ filename: string; requires_otp: boolean } | null>(null);
  const [email, setEmail] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState("");
  const [error, setError] = useState("");
  const [unlockInfo, setUnlockInfo] = useState<{ token: string; email: string; openedAt: string } | null>(null);
  const [imgUrl, setImgUrl] = useState("");
  const [plainText, setPlainText] = useState("");
  const [shredded, setShredded] = useState(false);

  function loadAuditLogs() {
    fetch(`${API}/audit`).then((r) => r.json()).then(setAuditLogs).catch(() => {});
  }

  useEffect(() => {
    if (!isUnlock) {
      loadAuditLogs();
      return;
    }
    fetch(`${API}/vault/${docId}/meta`)
      .then(async (r) => {
        if (!r.ok) throw new Error((await r.json()).detail);
        return r.json();
      })
      .then(setMeta)
      .catch((e) => setError(e.message));
  }, [isUnlock, docId]);

  async function handleUpload() {
    let bytes: Uint8Array;
    let filename = "secret.txt";
    let mime = "text/plain";
    if (file) {
      bytes = new Uint8Array(await file.arrayBuffer());
      filename = file.name;
      mime = file.type || "application/octet-stream";
    } else if (text.trim()) {
      bytes = new TextEncoder().encode(text);
    } else return;

    const enc = await encryptBytes(bytes);
    const res = await fetch(`${API}/vault`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ciphertext_b64: enc.ciphertext_b64,
        iv_b64: enc.iv_b64,
        filename,
        mime_type: mime,
        allowed_email: allowedEmail,
      }),
    });
    const data = await res.json();
    setLink(`${window.location.origin}/v/${data.doc_id}#${enc.urlKey}`);
  }

  async function handleSendOtp() {
    setError("");
    const res = await fetch(`${API}/vault/${docId}/otp/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    if (!res.ok) {
      setError((await res.json()).detail);
      return;
    }
    setOtpSent(true);
  }

  async function handleUnlock() {
    setError("");
    try {
      const res = await fetch(`${API}/vault/${docId}/reveal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, otp }),
      });
      if (!res.ok) throw new Error((await res.json()).detail);
      const data = await res.json();

      const plain = await decryptBytes(data.ciphertext_b64, data.iv_b64, urlKey);
      setUnlockInfo({ token: data.viewer_token, email: data.verified_email, openedAt: data.opened_at });

      if (data.mime_type.startsWith("image/")) {
        setImgUrl(URL.createObjectURL(new Blob([plain.slice().buffer], { type: data.mime_type })));
      } else {
        setPlainText(new TextDecoder().decode(plain));
      }
      setMeta(null);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Unlock failed");
    }
  }

  async function handleDetective(leakedFile: File | null) {
    if (!leakedFile) return;
    setDetectiveRes({ found: false, message: "Scanning image pixels..." });
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await fetch(`${API}/detective`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ image_b64: reader.result }),
        });
        const rawText = await res.text();
        let data: DetectiveResult & { detail?: string };
        try {
          data = JSON.parse(rawText);
        } catch {
          setDetectiveRes({ found: false, message: `Server Error (${res.status}): ${rawText.slice(0, 120)}` });
          return;
        }
        if (!res.ok) {
          setDetectiveRes({
            found: false,
            message: `Server Error (${res.status}): ${data.detail || "Check backend terminal"}`,
          });
          return;
        }
        setDetectiveRes(data);
      } catch {
        setDetectiveRes({
          found: false,
          message: "Cannot connect to backend at http://localhost:8000!",
        });
      }
    };
    reader.readAsDataURL(leakedFile);
  }

  return (
    <div style={{ maxWidth: 640, margin: "40px auto", fontFamily: "system-ui", padding: 20 }}>
      <h1>🛡️ StegoShred</h1>

      {!isUnlock ? (
        <div style={{ display: "grid", gap: 14 }}>
          <input type="file" accept="image/*,.txt" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          <textarea rows={3} placeholder="Or type a secret password/message..." value={text} onChange={(e) => setText(e.target.value)} />
          <input
            type="email"
            placeholder="Allowed viewer email (e.g. amit@gmail.com)"
            value={allowedEmail}
            onChange={(e) => setAllowedEmail(e.target.value)}
            style={{ padding: 8 }}
          />
          <button onClick={handleUpload} style={{ padding: 10, cursor: "pointer" }}>
            Encrypt & Create OTP-Locked Link
          </button>

          {link && (
            <div style={{ background: "#f3f4f6", padding: 12, wordBreak: "break-all" }}>
              <b>1-Time Link:</b> <a href={link}>{link}</a>
            </div>
          )}

          <div style={{ marginTop: 18, padding: 14, border: "2px dashed #9ca3af", borderRadius: 8 }}>
            <h3 style={{ marginTop: 0 }}>🕵️ Leak Detective (Scan Leaked Image)</h3>
            <p style={{ fontSize: 13, color: "#4b5563" }}>
              Upload any leaked/cropped PNG screenshot (even with Stealth Mode ON) to extract the invisible pixel token:
            </p>
            <input
              type="file"
              accept="image/png,image/*"
              onChange={(e) => {
                handleDetective(e.target.files?.[0] || null);
                e.target.value = "";
              }}
            />
            {detectiveRes && (
              <div style={{ marginTop: 10, padding: 10, background: detectiveRes.found ? "#fef2f2" : "#f3f4f6" }}>
                {detectiveRes.found ? (
                  <>
                    <b>🚨 LEAK TRACED!</b> Token: <b>#{detectiveRes.token}</b> ({detectiveRes.confidence}% confidence)
                    {detectiveRes.record && (
                      <div>
                        Verified Leaker: <b>{detectiveRes.record.verified_email}</b> · File: {detectiveRes.record.filename} · {detectiveRes.record.opened_at}
                      </div>
                    )}
                  </>
                ) : (
                  <span>{detectiveRes.message}</span>
                )}
              </div>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <h3 style={{ margin: 0 }}>📜 SQLite Forensic Audit Log</h3>
            <button onClick={loadAuditLogs} style={{ fontSize: 12, padding: "4px 8px", cursor: "pointer" }}>
              🔄 Refresh
            </button>
          </div>
          {auditLogs.length === 0 ? <p style={{ color: "#666" }}>No unlocks recorded yet.</p> : (
            <table border={1} cellPadding={6} style={{ borderCollapse: "collapse", fontSize: 14 }}>
              <thead><tr><th>Token</th><th>Verified Email</th><th>File</th><th>Opened At</th></tr></thead>
              <tbody>
                {auditLogs.map((row) => (
                  <tr key={row.viewer_token}>
                    <td><b>#{row.viewer_token}</b></td>
                    <td>{row.verified_email}</td>
                    <td>{row.filename}</td>
                    <td>{row.opened_at}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          {error && <p style={{ color: "crimson" }}>🔥 {error}</p>}

          {meta && meta.requires_otp && (
            <>
              <p>Locked File: <b>{meta.filename}</b> (1-Time OTP Required)</p>
              <input type="email" placeholder="Enter your authorized email..." value={email} onChange={(e) => setEmail(e.target.value)} style={{ padding: 8 }} />
              {!otpSent ? (
                <button onClick={handleSendOtp} style={{ padding: 10 }}>Send 1-Time OTP</button>
              ) : (
                <>
                  <p style={{ color: "green" }}>✅ OTP sent! Check your Python terminal.</p>
                  <input type="text" placeholder="Enter 6-digit OTP..." value={otp} onChange={(e) => setOtp(e.target.value)} style={{ padding: 8 }} />
                  <button onClick={handleUnlock} style={{ padding: 10 }}>Verify OTP & Reveal Secret</button>
                </>
              )}
            </>
          )}

          {meta && !meta.requires_otp && (
            <button onClick={handleUnlock} style={{ padding: 10 }}>Unlock "{meta.filename}"</button>
          )}

          {unlockInfo && !shredded && (
            <div style={{ background: "#ecfdf5", padding: 10, border: "1px solid #10b981" }}>
              ✅ Verified: <b>{unlockInfo.email}</b> · Forensic Token: <b>#{unlockInfo.token}</b>
            </div>
          )}

          {shredded && (
            <div style={{ background: "#fef2f2", padding: 16, border: "1px solid #ef4444", color: "crimson" }}>
              🔥 <b>20-second window expired — Canvas wiped from browser memory!</b>
            </div>
          )}

          {imgUrl && unlockInfo && !shredded && (
            <ProtectedViewer
              imageUrl={imgUrl}
              email={unlockInfo.email}
              token={unlockInfo.token}
              openedAt={unlockInfo.openedAt}
              onExpire={() => setShredded(true)}
            />
          )}

          {plainText && <pre style={{ background: "#f3f4f6", padding: 12 }}>{plainText}</pre>}
        </div>
      )}
    </div>
  );
}