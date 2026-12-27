"use client";

// The webcam test: open the camera, show a live preview at its real
// resolution with the mirror state labelled, capture a still frame for
// checking focus and lighting, and release the camera on stop or on leave.
// Nothing leaves the device.

import { useCallback, useEffect, useRef, useState } from "react";
import { Field, Fields, PrimaryAction, ToolFrame } from "@/components/Layout";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";

type ErrKind = "denied" | "no-camera" | "busy" | "unsupported" | "policy" | null;

export default function WebcamTestTool({ t }: { t: UiStrings }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const requestRef = useRef(0);
  const [opening, setOpening] = useState(false);
  const [released, setReleased] = useState(false);
  const [live, setLive] = useState(false);
  const [err, setErr] = useState<ErrKind>(null);
  const [dims, setDims] = useState({ w: 0, h: 0 });
  const [mirror, setMirror] = useState("mirrored");
  const [camera, setCamera] = useState("default");
  const [frame, setFrame] = useState<string | null>(null);

  const release = useCallback(() => {
    requestRef.current++;
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setLive(false);
  }, []);

  const stopTest = useCallback(() => {
    const hadCamera = Boolean(streamRef.current);
    release(); setOpening(false);
    if (hadCamera) setReleased(true);
  }, [release]);

  useEffect(() => {
    window.addEventListener("pagehide", stopTest);
    return () => { window.removeEventListener("pagehide", stopTest); release(); };
  }, [release, stopTest]);

  const start = useCallback(async (selected: string) => {
    if (opening) return;
    setErr(null);
    setReleased(false);
    release();
    setFrame(null);
    const token = requestRef.current;
    const policy = (document as Document & { featurePolicy?: { allowsFeature: (feature: string) => boolean } }).featurePolicy;
    if (policy && !policy.allowsFeature("camera")) { setErr("policy"); return; }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") { setErr("unsupported"); return; }
    setOpening(true);
    const classify = (e: unknown): Exclude<ErrKind, null> => {
      const name = (e as { name?: string })?.name ?? "";
      if (name === "NotAllowedError" || name === "SecurityError") return "denied";
      if (name === "NotReadableError" || name === "AbortError") return "busy";
      return "no-camera";
    };
    const video: MediaTrackConstraints = { width: { ideal: 1280 }, height: { ideal: 720 } };
    if (selected === "first") {
      try {
        const devs = await navigator.mediaDevices.enumerateDevices();
        const first = devs.find((d) => d.kind === "videoinput");
        if (first?.deviceId) video.deviceId = { exact: first.deviceId };
      } catch { /* fall through to the default camera */ }
    }
    try {
      if (token !== requestRef.current) return;
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
      } catch (e) {
        if (token !== requestRef.current) return;
        if ((e as DOMException | null)?.name !== "OverconstrainedError" || !video.deviceId) throw e;
        const fallback = { ...video };
        delete fallback.deviceId;
        stream = await navigator.mediaDevices.getUserMedia({ video: fallback, audio: false });
      }
      if (token !== requestRef.current) { stream.getTracks().forEach((tr) => tr.stop()); return; }
      streamRef.current = stream;
      const el = videoRef.current;
      const cameraTrack = stream.getVideoTracks().find(track => track.readyState === "live" && track.enabled);
      if (!el || !cameraTrack) throw new DOMException("Camera unavailable", "NotFoundError");
      cameraTrack.addEventListener("ended", () => {
        if (requestRef.current !== token) return;
        release();
        setOpening(false);
        setErr("no-camera");
      }, { once: true });
      el.srcObject = stream;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([el.play(), new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new DOMException("No camera frames", "NotReadableError")), 6000);
        })]);
      } finally { if (timeout !== undefined) clearTimeout(timeout); }
      if (requestRef.current !== token) return;
      if (!el.videoWidth || !el.videoHeight || el.readyState < 2 || cameraTrack.readyState !== "live") {
        throw new DOMException("No camera frames", "NotReadableError");
      }
      const updateSize = () => {
        if (token !== requestRef.current) return;
        const el = videoRef.current;
        let settings: MediaTrackSettings = {};
        try { settings = stream.getVideoTracks()[0]?.getSettings?.() ?? {}; } catch { /* use decoded dimensions */ }
        setDims({ w: el?.videoWidth || settings.width || 0, h: el?.videoHeight || settings.height || 0 });
      };
      updateSize();
      videoRef.current?.addEventListener("loadedmetadata", updateSize, { once: true });
      setLive(true);
    } catch (e) {
      if (token !== requestRef.current) return;
      setOpening(false);
      release();
      setErr(classify(e));
    } finally {
      if (token === requestRef.current) setOpening(false);
    }
  }, [opening, release]);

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
    setDims({ w: c.width, h: c.height });
    setFrame(c.toDataURL("image/png"));
  }, [mirror]);

  const errText =
    err === "policy" ? t.recorderPolicy
    : err === "denied" ? t.errCameraDenied
    : err === "busy" ? t.errCameraBusy
    : err === "unsupported" ? t.errNoSupport
    : err === "no-camera" ? t.wtMissing
    : null;

  const status = live
    ? formatMessage(t.wtStatus, { mirror: mirror === "mirrored" ? t.mirrored : t.straight, w: dims.w, h: dims.h })
    : opening ? t.wtOpening : released ? t.cameraReleased : t.wtStatusIdle;

  return (
    <div data-capability="webcam-test" data-operation="test" data-state={err ? "error" : live ? (frame ? "frame-captured" : "live") : "idle"}>
      <ToolFrame id="webcam-test" label={t.wtLabel} state={err ? "error" : live ? "working" : "idle"} error={err ?? undefined}>
        <div style={{ display: "grid", gap: 16 }}>
          <Fields columns={2}>
            <Field label={t.camera} htmlFor="wt-camera">
              <select disabled={opening} id="wt-camera" data-tool-input="camera" value={camera} onChange={(e) => { setCamera(e.target.value); if (streamRef.current) void start(e.target.value); }}>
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
          </div>
          {errText ? <p className="tool-status" data-tool-output="" role="alert">{errText}</p> : null}

          <div data-tool-output={live ? "" : undefined} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            {live ? (
              <>
                <button className="ss-secondary" data-action="capture-frame" onClick={capture}>{t.captureFrame}</button>
                <button className="ss-secondary" data-action="stop-camera" onClick={stopTest}>{t.wtStop}</button>
              </>
            ) : (
              <PrimaryAction className="primary" data-jtbd-action="start-test" data-action={err ? "try-again" : undefined} disabled={opening} onClick={() => void start(camera)}>
                {err ? t.tryAgain : t.wtStart}
              </PrimaryAction>
            )}
            {!err && <p className="tool-status" data-tool-output={released && !live ? "" : undefined} style={{ margin: 0 }}>{status}</p>}
          </div>
          {live && <p className="tool-note" style={{ margin: 0 }}>{t.wtFrame} {t.wtPrivacy}</p>}
        </div>

        {frame ? (
          <figure className="captured-frame" data-state="frame-captured" data-tool-output="" style={{ margin: "16px 0 0" }}>
            <img src={frame} alt={t.frameCaptured.replace("{w}", String(dims.w)).replace("{h}", String(dims.h))} style={{ width: "100%", borderRadius: 10, background: "var(--screen)" }} />
            <figcaption>{formatMessage(t.frameCaptured, { w: dims.w, h: dims.h })}</figcaption>
          </figure>
        ) : null}
        <canvas ref={canvasRef} hidden />
      </ToolFrame>
    </div>
  );
}
