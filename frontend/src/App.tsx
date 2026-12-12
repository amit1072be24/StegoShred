import { useEffect, useState } from "react";
import { decryptBytes, encryptBytes } from "./crypto";
import { ProtectedViewer } from "./ProtectedViewer";
import { renderPdfPage } from "./pdfHelper";

const API = import.meta.env.VITE_API_URL || "/api";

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
  const [viewSeconds, setViewSeconds] = useState(120);
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  const [auditLogs, setAuditLogs] = useState<AuditRow[]>([]);
  const [detectiveRes, setDetectiveRes] = useState<DetectiveResult | null>(null);

  const [meta, setMeta] = useState<{ filename: string; requires_otp: boolean } | null>(null);
  const [email, setEmail] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState("");
  const [error, setError] = useState("");
  const [unlockInfo, setUnlockInfo] = useState<{ token: string; email: string; openedAt: string; viewSeconds: number } | null>(null);
  const [imgUrl, setImgUrl] = useState("");
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pdfPage, setPdfPage] = useState({ current: 1, total: 1 });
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

  useEffect(() => {
    if (!plainText || !unlockInfo) return;
    const t = setTimeout(() => {
      setPlainText("");
      setShredded(true);
    }, unlockInfo.viewSeconds * 1000);
    return () => clearTimeout(t);
  }, [plainText, unlockInfo]);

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
        view_seconds: viewSeconds,
      }),
    });
    const data = await res.json();
    setLink(`${window.location.origin}/v/${data.doc_id}#${enc.urlKey}`);
    setCopied(false);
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
      setUnlockInfo({
        token: data.viewer_token,
        email: data.verified_email,
        openedAt: data.opened_at,
        viewSeconds: data.view_seconds ?? 120,
      });

      if (data.mime_type === "application/pdf" || data.filename.toLowerCase().endsWith(".pdf")) {
        setPdfBytes(plain);
        const rendered = await renderPdfPage(plain, 1);
        setImgUrl(rendered.pageUrl);
        setPdfPage({ current: rendered.currentPage, total: rendered.totalPages });
      } else if (data.mime_type.startsWith("image/")) {
        setImgUrl(URL.createObjectURL(new Blob([plain.slice().buffer], { type: data.mime_type })));
      } else {
        setPlainText(new TextDecoder().decode(plain));
      }
      setMeta(null);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Unlock failed");
    }
  }

  async function changePdfPage(nextPage: number) {
    if (!pdfBytes) return;
    const rendered = await renderPdfPage(pdfBytes, nextPage);
    setImgUrl(rendered.pageUrl);
    setPdfPage({ current: rendered.currentPage, total: rendered.totalPages });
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
          setDetectiveRes({ found: false, message: `Server Error (${res.status}): ${data.detail || "Check backend"}` });
          return;
        }
        setDetectiveRes(data);
      } catch {
        setDetectiveRes({ found: false, message: "Cannot connect to backend!" });
      }
    };
    reader.readAsDataURL(leakedFile);
  }

  return (
    <div className="shell">
      <div className="header">
        <div>
          <h1>🛡️ StegoShred</h1>
          <p className="subtitle">Zero-Knowledge Ephemeral Vault & Steganographic Leak Attribution</p>
        </div>
        <span className="pill">AES-256-GCM</span>
      </div>

      {!isUnlock ? (
        <>
          <div className="card">
            <h3 style={{ margin: 0 }}>🔐 Lock & Share 1-Time Secret (Image, PDF, or Text)</h3>
            <input type="file" accept="image/*,.pdf,.txt" onChange={(e) => setFile(e.target.files?.[0] || null)} />
            <textarea rows={3} placeholder="Or paste a secret password / API key..." value={text} onChange={(e) => setText(e.target.value)} />
            <input
              type="email"
              placeholder="Allowed viewer email (e.g. amit@gmail.com)"
              value={allowedEmail}
              onChange={(e) => setAllowedEmail(e.target.value)}
            />
            <div style={{ display: "grid", gap: 6 }}>
              <label className="subtitle" style={{ margin: 0 }}>Self-Destruct Reading Window (after opening):</label>
              <select
                value={viewSeconds}
                onChange={(e) => setViewSeconds(Number(e.target.value))}
                style={{
                  width: "100%",
                  background: "#020617",
                  color: "#f8fafc",
                  border: "1px solid #334155",
                  borderRadius: 8,
                  padding: "10px 12px",
                  fontSize: 14,
                }}
              >
                <option value={30}>30 Seconds (Quick Password / PIN)</option>
                <option value={120}>2 Minutes (Photo / ID Card)</option>
                <option value={300}>5 Minutes (Multi-Page PDF)</option>
                <option value={600}>10 Minutes (Detailed Document)</option>
              </select>
            </div>
            <button className="btn" onClick={handleUpload}>
              Encrypt in Browser & Generate 1-Time Link
            </button>

            {link && (
              <div className="link-box">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <b>One-Time Zero-Knowledge Link</b>
                  <button
                    className="btn-sm"
                    onClick={() => {
                      navigator.clipboard.writeText(link);
                      setCopied(true);
                    }}
                  >
                    {copied ? "✅ Copied" : "📋 Copy"}
                  </button>
                </div>
                <a href={link}>{link}</a>
              </div>
            )}
          </div>

          <div className="detective-box">
            <h3 style={{ margin: 0 }}>🕵️ Leak Detective (Scan Leaked Image / PDF Screenshot)</h3>
            <p className="subtitle" style={{ margin: 0 }}>
              Upload any leaked or cropped PNG screenshot (even in Stealth Mode) to trace the verified viewer:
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
              <div className={detectiveRes.found ? "badge-burn" : "badge-scan"}>
                {detectiveRes.found ? (
                  <>
                    <b>🚨 LEAK TRACED!</b> Token: <span className="token">#{detectiveRes.token}</span> ({detectiveRes.confidence}% confidence)
                    {detectiveRes.record && (
                      <div style={{ marginTop: 4 }}>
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

          <div className="card">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <h3 style={{ margin: 0 }}>📜 SQLite Forensic Audit Log</h3>
              <button className="btn-sm" onClick={loadAuditLogs}>🔄 Refresh</button>
            </div>
            {auditLogs.length === 0 ? (
              <p className="subtitle">No unlocks recorded yet.</p>
            ) : (
              <table className="audit-table">
                <thead>
                  <tr><th>Token</th><th>Verified Email</th><th>File</th><th>Opened At</th></tr>
                </thead>
                <tbody>
                  {auditLogs.map((row) => (
                    <tr key={row.viewer_token}>
                      <td className="token">#{row.viewer_token}</td>
                      <td>{row.verified_email}</td>
                      <td>{row.filename}</td>
                      <td>{row.opened_at}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      ) : (
        <div className="card">
          {error && <div className="badge-burn">🔥 {error}</div>}

          {meta && meta.requires_otp && (
            <>
              <p style={{ margin: 0 }}>Locked File: <b>{meta.filename}</b> (1-Time OTP Required)</p>
              <input type="email" placeholder="Enter your authorized email..." value={email} onChange={(e) => setEmail(e.target.value)} />
              {!otpSent ? (
                <button className="btn" onClick={handleSendOtp}>Send 1-Time OTP</button>
              ) : (
                <>
                  <div className="badge-ok">✅ OTP sent! Check your backend terminal for the 6-digit code.</div>
                  <input type="text" placeholder="Enter 6-digit OTP..." value={otp} onChange={(e) => setOtp(e.target.value)} />
                  <button className="btn" onClick={handleUnlock}>Verify OTP & Reveal Secret</button>
                </>
              )}
            </>
          )}

          {meta && !meta.requires_otp && (
            <button className="btn" onClick={handleUnlock}>Unlock "{meta.filename}" (Burns on View!)</button>
          )}

          {unlockInfo && !shredded && (
            <div className="badge-ok">
              ✅ Verified: <b>{unlockInfo.email}</b> · Forensic Token: <span className="token">#{unlockInfo.token}</span>
            </div>
          )}

          {pdfBytes && pdfPage.total > 1 && !shredded && (
            <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
              <button className="btn-sm" disabled={pdfPage.current <= 1} onClick={() => changePdfPage(pdfPage.current - 1)}>
                ◀ Prev
              </button>
              <span className="subtitle" style={{ margin: 0 }}>
                Page {pdfPage.current} of {pdfPage.total}
              </span>
              <button className="btn-sm" disabled={pdfPage.current >= pdfPage.total} onClick={() => changePdfPage(pdfPage.current + 1)}>
                Next ▶
              </button>
            </div>
          )}

          {shredded && (
            <div className="badge-burn">
              🔥 <b>Reading window closed — Canvas & browser memory wiped!</b>
            </div>
          )}

          {imgUrl && unlockInfo && !shredded && (
            <ProtectedViewer
              imageUrl={imgUrl}
              email={unlockInfo.email}
              token={unlockInfo.token}
              openedAt={unlockInfo.openedAt}
              viewSeconds={unlockInfo.viewSeconds}
              onExpire={() => {
                setShredded(true);
                setPdfBytes(null);
                setImgUrl("");
              }}
            />
          )}

          {plainText && !shredded && (
            <div style={{ display: "grid", gap: 10 }}>
              <pre className="badge-scan" style={{ whiteSpace: "pre-wrap", margin: 0 }}>{plainText}</pre>
              <button
                className="btn-sm"
                onClick={() => {
                  setPlainText("");
                  setShredded(true);
                }}
                style={{ justifySelf: "start", borderColor: "#ef4444", color: "#fca5a5" }}
              >
                🔥 Shred Message Now
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}