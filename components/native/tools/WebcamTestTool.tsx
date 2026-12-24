"use client";

// The webcam test: open the camera, show a live preview at its real
// resolution with the mirror state labelled, capture a still frame for
// checking focus and lighting, and release the camera on stop or on leave.
// Nothing leaves the device.

import { useCallback, useEffect, useRef, useState } from "react";
import { Field, Fields, PrimaryAction, ToolFrame } from "@/components/Layout";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";

type ErrKind = "denied" | "no-camera" | "busy" | "unsupported" | null;

export default function WebcamTestTool({ t }: { t: UiStrings }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [live, setLive] = useState(false);
  const [err, setErr] = useState<ErrKind>(null);
  const [dims, setDims] = useState({ w: 0, h: 0 });
  const [mirror, setMirror] = useState("mirrored");
  const [camera, setCamera] = useState("default");
  const [frame, setFrame] = useState<string | null>(null);

  const release = useCallback(() => {
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setLive(false);
  }, []);

  useEffect(() => release, [release]);

  const start = useCallback(async () => {
    setErr(null);
    release();
    const video: MediaTrackConstraints = { width: { ideal: 1280 }, height: { ideal: 720 } };
    if (camera === "first") {
      try {
        const devs = await navigator.mediaDevices.enumerateDevices();
        const first = devs.find((d) => d.kind === "videoinput");
        if (first?.deviceId) video.deviceId = { exact: first.deviceId };
      } catch { /* fall through to the default camera */ }
    }
    try {
      if (!navigator.mediaDevices?.getUserMedia) { setErr("unsupported"); return; }
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
      } catch (e) {
        const msg = ((e as { message?: string } | null)?.message ?? "").toLowerCase();
        const name = (e as { name?: string } | null)?.name ?? "";
        if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError" || msg.includes("permission") || msg.includes("denied")) setErr("denied");
        else if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError") setErr("no-camera");
        else if (name === "NotReadableError" || name === "TrackStartError" || name === "AbortError" || name === "DeviceInUseError") setErr("busy");
        else setErr("no-camera");
        return;
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(() => {});
      }
      const s = stream.getVideoTracks()[0]?.getSettings() ?? {};
      setDims({ w: s.width ?? 0, h: s.height ?? 0 });
      setFrame(null);
      setLive(true);
    } catch (e) {
      const name = (e as DOMException).name;
      if (name === "NotAllowedError" || name === "SecurityError") setErr("denied");
      else if (name === "NotReadableError" || name === "AbortError") setErr("busy");
      else setErr("no-camera");
    }
  }, [camera, release]);

  const capture = useCallback(() => {
    const v = videoRef.current;
    const c = canvasRef.current;
    if (!v || !c || !v.videoWidth) return;
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    if (mirror === "mirrored") {
      ctx.translate(c.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(v, 0, 0);
    setFrame(c.toDataURL("image/png"));
  }, [mirror]);

  const errText =
    err === "denied" ? t.errCameraDenied
    : err === "busy" ? t.errCameraBusy
    : err === "unsupported" ? t.errNoSupport
    : err === "no-camera" ? t.errNoCamera
    : null;

  const status = frame
    ? `${t.captureFrame} — ${formatMessage(t.wtStatus, { mirror: mirror === "mirrored" ? t.mirrored : t.straight, w: dims.w, h: dims.h })}`
    : live
      ? formatMessage(t.wtStatus, { mirror: mirror === "mirrored" ? t.mirrored : t.straight, w: dims.w, h: dims.h })
      : t.wtStatusIdle;

  return (
    <div data-capability="webcam-test" data-operation="test" data-state={err ? "error" : live ? (frame ? "frame-captured" : "live") : "idle"}>
      <ToolFrame id="webcam-test" label={t.wtLabel} state={err ? "error" : live ? "working" : "idle"} error={err ?? undefined}>
        <div style={{ display: "grid", gap: 16 }}>
          <Fields columns={2}>
            <Field label={t.camera} htmlFor="wt-camera">
              <select id="wt-camera" data-tool-input="camera" value={camera} onChange={(e) => { setCamera(e.target.value); if (streamRef.current) start(); }}>
                <option value="default">{t.cameraDefault}</option>
                <option value="first">{t.cameraFirst}</option>
              </select>
            </Field>
            <Field label={t.mirrorPreview} htmlFor="wt-mirror">
              <select id="wt-mirror" data-tool-input="mirror" value={mirror} onChange={(e) => setMirror(e.target.value)}>
                <option value="mirrored">{t.mirrored}</option>
                <option value="straight">{t.straight}</option>
              </select>
            </Field>
          </Fields>

          <div className="vf" data-state={live ? "live" : "empty"}>
            <video ref={videoRef} className={mirror === "mirrored" ? "is-mirrored" : ""} muted playsInline autoPlay />
            <div className="vf-corners" aria-hidden="true"><i /><i /><i /><i /></div>
            {live ? (
              <span className="vf-chip vf-chip-tl">{formatMessage(t.previewNote, { mirror: mirror === "mirrored" ? t.mirrored : t.straight, w: dims.w, h: dims.h })}</span>
            ) : null}
            <span className="vf-chip vf-chip-tr">{live ? `${dims.w} x ${dims.h}` : t.waitFor}</span>
            {!live && !errText ? (
              <div className="vf-idle">
                <svg aria-hidden="true" width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M15 10l5-3v10l-5-3M3 6h12a1 1 0 011 1v10a1 1 0 01-1 1H3a1 1 0 01-1-1V7a1 1 0 011-1z" /></svg>
                <span>{t.noPreviewYet}</span>
              </div>
            ) : null}
            {errText ? (
              <div className="vf-error" role="alert">
                <span>{errText}</span>
                <span style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "center" }}>
                  <button className="ss-primary" data-action="try-again" onClick={start}>{t.tryAgain}</button>
                  {err === "no-camera" || err === "busy" ? <a className="ss-secondary" href="/webcam-test/">{t.openWebcamTest}</a> : null}
                </span>
              </div>
            ) : null}
          </div>

          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            {live ? (
              <>
                <button className="ss-secondary" data-action="capture-frame" onClick={capture}>{t.captureFrame}</button>
                <button className="ss-secondary" data-action="stop-camera" onClick={release}>{t.wtStop}</button>
              </>
            ) : (
              <PrimaryAction className="primary" data-jtbd-action="start-test" onClick={start}>
                {t.wtStart}
              </PrimaryAction>
            )}
            <p className="tool-status" data-tool-output="" style={{ margin: 0 }}>{status}</p>
          </div>
        </div>

        {frame ? (
          <figure className="captured-frame" data-state="frame-captured" data-tool-output="" style={{ margin: "16px 0 0" }}>
            <img src={frame} alt={t.frameCaptured.replace("{w}", String(dims.w)).replace("{h}", String(dims.h))} style={{ width: "100%", borderRadius: 10, background: "var(--screen)" }} />
            <figcaption>{t.captureFrame} — {formatMessage(t.frameCaptured, { w: dims.w, h: dims.h })}</figcaption>
          </figure>
        ) : null}
        <canvas ref={canvasRef} hidden />
      </ToolFrame>
    </div>
  );
}
