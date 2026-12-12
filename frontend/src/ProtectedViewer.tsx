import { useEffect, useRef, useState } from "react";

interface Props {
  imageUrl: string;
  email: string;
  token: string;
  openedAt: string;
  viewSeconds: number;
  onExpire: () => void;
}

export function ProtectedViewer({ imageUrl, email, token, openedAt, viewSeconds, onExpire }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ w: 500, h: 350 });
  const [secondsLeft, setSecondsLeft] = useState(viewSeconds);
  const [spotlightOn, setSpotlightOn] = useState(true);
  const [visibleWatermark, setVisibleWatermark] = useState(true);
  const [pos, setPos] = useState({ x: 250, y: 175 });
  const [windowHidden, setWindowHidden] = useState(false);

  function shredNow() {
    if (canvasRef.current) {
      canvasRef.current.width = 0;
      canvasRef.current.height = 0;
    }
    if (imageUrl.startsWith("blob:")) URL.revokeObjectURL(imageUrl);
    onExpire();
  }

  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const w = Math.min(img.width, 560);
      const h = Math.round(img.height * (w / img.width));
      canvas.width = w;
      canvas.height = h;
      setSize({ w, h });

      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      if (visibleWatermark) {
        ctx.save();
        ctx.font = "bold 14px system-ui";
        ctx.fillStyle = "rgba(220, 38, 38, 0.28)";
        ctx.rotate(-Math.PI / 6);
        const label = `${email} • #${token} • ${openedAt}`;
        for (let y = -h; y < h * 2; y += 75) {
          for (let x = -w; x < w * 2; x += 290) {
            ctx.fillText(label, x, y);
          }
        }
        ctx.restore();
      }

      const imgData = ctx.getImageData(0, 0, w, h);
      const data = imgData.data;
      const payload = ("PV:" + token).padEnd(8, " ").slice(0, 8);
      for (let y = 0; y < h; y++) {
        const code = payload.charCodeAt(y % 8);
        for (let x = 0; x < w; x++) {
          const bit = (code >> (7 - (x % 8))) & 1;
          const idx = (y * w + x) * 4 + 2;
          data[idx] = (data[idx] & 0xfe) | bit;
          data[idx + 1] = 255;
        }
      }
      ctx.putImageData(imgData, 0, 0);
    };
    img.src = imageUrl;
  }, [imageUrl, email, token, openedAt, visibleWatermark]);

  useEffect(() => {
    const timer = setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          clearInterval(timer);
          shredNow();
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [imageUrl]);

  useEffect(() => {
    const hide = () => setWindowHidden(true);
    const show = () => setWindowHidden(false);
    const onVis = () => setWindowHidden(document.hidden);
    window.addEventListener("blur", hide);
    window.addEventListener("focus", show);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("blur", hide);
      window.removeEventListener("focus", show);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  function downloadTestLeak() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `leaked_${token}.png`;
    a.click();
  }

  const mins = Math.floor(secondsLeft / 60);
  const secs = String(secondsLeft % 60).padStart(2, "0");

  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", color: "#e2e8f0" }}>
        <b style={{ color: secondsLeft <= 10 ? "#f87171" : "#e2e8f0" }}>
          ⏳ Auto-Shredding in {mins}:{secs}
        </b>
        <label style={{ fontSize: 13 }}>
          <input type="checkbox" checked={spotlightOn} onChange={(e) => setSpotlightOn(e.target.checked)} /> Spotlight Blur
        </label>
        <label style={{ fontSize: 13 }}>
          <input type="checkbox" checked={visibleWatermark} onChange={(e) => setVisibleWatermark(e.target.checked)} /> Visible Text (OFF = Stealth Mode)
        </label>
        <button className="btn-sm" onClick={downloadTestLeak}>
          🧪 Simulate Leak Snapshot
        </button>
        <button className="btn-sm" onClick={shredNow} style={{ borderColor: "#ef4444", color: "#fca5a5" }}>
          🔥 Shred Now
        </button>
      </div>

      <div
        onContextMenu={(e) => e.preventDefault()}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
        }}
        onTouchMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const t = e.touches[0];
          setPos({ x: t.clientX - rect.left, y: t.clientY - rect.top });
        }}
        style={{
          position: "relative",
          width: size.w,
          height: size.h,
          overflow: "hidden",
          border: "2px solid #334155",
          borderRadius: 8,
          userSelect: "none",
          touchAction: "none",
        }}
      >
        <canvas ref={canvasRef} style={{ display: "block" }} />

        {spotlightOn && !windowHidden && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              backdropFilter: "blur(16px)",
              WebkitBackdropFilter: "blur(16px)",
              background: "rgba(0,0,0,0.35)",
              maskImage: `radial-gradient(circle 90px at ${pos.x}px ${pos.y}px, transparent 0%, black 100%)`,
              WebkitMaskImage: `radial-gradient(circle 90px at ${pos.x}px ${pos.y}px, transparent 0%, black 100%)`,
              pointerEvents: "none",
            }}
          />
        )}

        {windowHidden && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              background: "#020617",
              color: "#f8fafc",
              display: "grid",
              placeItems: "center",
              fontWeight: 600,
            }}
          >
            🔒 Protected: Window Unfocused
          </div>
        )}
      </div>
    </div>
  );
}