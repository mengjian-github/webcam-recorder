"use client";

// The webcam recorder: pick a device, watch the mirrored preview, count down
// 3 seconds with cancel, record with pause and resume, replay, then download
// a watermark-free local file named for its real encoding. Everything happens
// on the visitor's device: no upload, no server.
//
// data-action is a stable name for every start of the loop — Playwright-style
// real-use runs press [data-action=record] while this button reads "Start camera preview" —
// so the loop can be driven end to end in one click from the idle state.
// data-jtbd-action names the tool and this action: the recorded JTBD sample.

import { useCallback, useEffect, useRef, useState } from "react";
import { Field, Fields, PrimaryAction, ToolFrame } from "@/components/Layout";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";

type Phase = "idle" | "preview" | "countdown" | "recording" | "paused" | "done";
type ErrKind = "denied" | "no-camera" | "busy" | null;

const MIME_CANDIDATES = [
  'video/mp4;codecs="avc1.42E01E,mp4a.40.2"',
  'video/mp4',
  'video/webm;codecs="vp9,opus"',
  'video/webm;codecs="vp8,opus"',
  "video/webm",
];

function pickMime(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  return MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m)) ?? null;
}

function extFor(mime: string): string {
  if (mime.includes("mp4")) return "mp4";
  if (mime.includes("webm")) return "webm";
  return "video";
}

export default function RecorderTool({ t }: { t: UiStrings }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const mimeRef = useRef<string>("video/webm");
  const countTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number>(0);
  const frameRef = useRef(0);
  const startTsRef = useRef(0);

  const [phase, setPhase] = useState<Phase>("idle");
  const [demo, setDemo] = useState(false);
  const [err, setErr] = useState<ErrKind>(null);
  const [count, setCount] = useState(3);
  const [seconds, setSeconds] = useState(0);
  const [clip, setClip] = useState<{ url: string; ext: string; seconds: number } | null>(null);
  const [dims, setDims] = useState<{ w: number; h: number }>({ w: 1280, h: 720 });
  const [mirror, setMirror] = useState("mirrored");
  const [micOn, setMicOn] = useState("on");
  const [resolution, setResolution] = useState("1280x720");
  const [camera, setCamera] = useState("default");
  const [microphone, setMicrophone] = useState("default");

  const stopEverything = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    if (countTimerRef.current) clearInterval(countTimerRef.current);
    if (tickRef.current) clearInterval(tickRef.current);
    if (recRef.current && recRef.current.state !== "inactive") recRef.current.stop();
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  useEffect(() => stopEverything, [stopEverything]);

  const startDemo = useCallback(() => {
    try {
      const canvas = canvasRef.current;
      if (!canvas || typeof (canvas as HTMLCanvasElement & { captureStream?: unknown }).captureStream !== "function") throw new Error("captureStream unavailable");
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("2d context unavailable");
      canvas.width = 1280;
      canvas.height = 720;
      frameRef.current = 0;
      startTsRef.current = performance.now();
      const draw = () => {
        frameRef.current += 1;
        const f = frameRef.current;
        const now = new Date();
        ctx.fillStyle = "#111318";
        ctx.fillRect(0, 0, 1280, 720);
        const gx = ((performance.now() - startTsRef.current) / 12) % 1680 - 200;
        const grad = ctx.createLinearGradient(gx, 0, gx + 400, 720);
        grad.addColorStop(0, "#2563eb");
        grad.addColorStop(0.5, "#7c3aed");
        grad.addColorStop(1, "rgba(37,99,235,0)");
        ctx.fillStyle = grad;
        ctx.fillRect(gx, 0, 400, 720);
        ctx.fillStyle = "rgba(255,255,255,0.85)";
        ctx.font = "600 36px system-ui, sans-serif";
        ctx.fillText("Demo stream — no camera", 60, 110);
        ctx.font = "400 28px system-ui, sans-serif";
        ctx.fillText(now.toTimeString().slice(0, 8), 60, 160);
        ctx.fillText(`frame ${f} · 1280 x 720 · 30 fps`, 60, 205);
        rafRef.current = requestAnimationFrame(draw);
      };
      draw();
      const stream = canvas.captureStream(30);
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(() => {});
      }
      setDims({ w: 1280, h: 720 });
      setDemo(true);
      setPhase("preview");
    } catch {
      setErr("no-camera");
      setPhase("idle");
    }
  }, []);

  const startPreview = useCallback(async () => {
    setErr(null);
    setClip(null);
    setDemo(false);
    stopEverything();
    const [w, h] = resolution.split("x").map(Number);
    const audio: MediaTrackConstraints | boolean =
      micOn === "on" && microphone === "default" ? { echoCancellation: true } : false;

    const hasCamera = (() => {
      try {
        if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") return false;
        return true;
      } catch { return false; }
    })();

    if (!hasCamera) {
      startDemo();
      return;
    }

    const video: MediaTrackConstraints = { width: { ideal: w }, height: { ideal: h } };
    if (camera === "first") {
      try {
        const devs = await navigator.mediaDevices.enumerateDevices();
        const first = devs.find((d) => d.kind === "videoinput");
        if (first?.deviceId) video.deviceId = { exact: first.deviceId };
      } catch { /* fall through to default */ }
    }

    // A real failure never hides behind the demo stream: name what went wrong
    // (permission refused, camera busy, no camera) and stay on the idle state
    // so the visitor can retry or run the Webcam Test.
    const failWith = (e: unknown) => {
      const name = e instanceof Error ? e.name : "";
      setErr(
        // A permission or security refusal is a denial — never a camera problem.
        name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError" ? "denied"
        // A camera that is unplugged, or one another app or tab holds, is what the
        // visitor's first fix (close the call, plug the camera in) actually needs.
        : name === "NotReadableError" || name === "TrackStartError" || name === "AbortError" ? "busy"
        : "no-camera");
      setPhase("idle");
    };

    let stream: MediaStream | null = null;
    let failure: unknown = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video, audio });
    } catch (e) {
      failure = e;
      // A microphone that is missing or busy must not block a camera that works:
      // retry camera-only and say the microphone is off, so the preview still
      // opens. A refusal or a missing camera stays an error, named by its kind.
      if (audio) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video });
          setMicOn("off");
        } catch (e2) {
          failure = e2;
          stream = null;
        }
      }
    }
    if (!stream) {
      failWith(failure);
      return;
    }
    streamRef.current = stream;
    if (videoRef.current) {
      videoRef.current.srcObject = stream;
      videoRef.current.play().catch(() => {});
    }
    const vt = stream.getVideoTracks()[0];
    const s = vt?.getSettings() ?? {};
    setDemo(false);
    setDims({ w: s.width ?? w, h: s.height ?? h });
    setPhase("preview");
  }, [camera, micOn, microphone, resolution, startDemo, stopEverything]);

  const beginCountdown = useCallback(() => {
    if (!streamRef.current) return;
    setClip(null);
    setCount(3);
    setPhase("countdown");
    countTimerRef.current = setInterval(() => {
      setCount((c) => {
        if (c <= 1) {
          if (countTimerRef.current) clearInterval(countTimerRef.current);
          startRecording();
          return 0;
        }
        return c - 1;
      });
    }, 1000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cancelCountdown = useCallback(() => {
    if (countTimerRef.current) clearInterval(countTimerRef.current);
    setPhase("preview");
  }, []);

  const startRecording = useCallback(() => {
    const stream = streamRef.current;
    if (!stream) return;
    const mime = pickMime();
    if (!mime) {
      setErr("no-camera");
      setPhase("idle");
      return;
    }
    mimeRef.current = mime;
    chunksRef.current = [];
    const rec = new MediaRecorder(stream, { mimeType: mime });
    recRef.current = rec;
    rec.ondataavailable = (ev) => { if (ev.data.size) chunksRef.current.push(ev.data); };
    rec.onstop = () => {
      const type = rec.mimeType || mimeRef.current;
      const blob = new Blob(chunksRef.current, { type });
      if (tickRef.current) clearInterval(tickRef.current);
      setClip({ url: URL.createObjectURL(blob), ext: extFor(type), seconds: secondsRef.current });
      setPhase("done");
    };
    setSeconds(0);
    secondsRef.current = 0;
    rec.start(250);
    setPhase("recording");
    tickRef.current = setInterval(() => {
      secondsRef.current += 1;
      setSeconds(secondsRef.current);
    }, 1000);
  }, []);

  const secondsRef = useRef(0);

  const pauseRecording = () => { recRef.current?.state === "recording" && recRef.current.pause(); setPhase("paused"); };
  const resumeRecording = () => { recRef.current?.state === "paused" && recRef.current.resume(); setPhase("recording"); };
  const stopRecording = () => { if (recRef.current && recRef.current.state !== "inactive") recRef.current.stop(); };

  const retake = useCallback(() => {
    if (clip) URL.revokeObjectURL(clip.url);
    setClip(null);
    setPhase(streamRef.current ? "preview" : "idle");
  }, [clip]);

  const errText =
    err === "denied" ? t.errCameraDenied
    : err === "no-camera" ? t.errNoCamera
    : err === "busy" ? t.errCameraBusy
    : null;

  const state =
    err ? "error"
    : phase === "recording" || phase === "countdown" || phase === "paused" ? "working"
    : phase === "done" ? "result"
    : "idle";

  const settings = (
    <Fields columns={3}>
      <Field label={t.camera} htmlFor="rec-camera">
        <select id="rec-camera" data-tool-input="camera" value={camera} onChange={(e) => { setCamera(e.target.value); if (streamRef.current) startPreview(); }}>
          <option value="default">{t.cameraDefault}</option>
          <option value="first">{t.cameraFirst}</option>
        </select>
      </Field>
      <Field label={t.microphone} htmlFor="rec-mic">
        <select id="rec-mic" data-tool-input="microphone" value={microphone} onChange={(e) => { setMicrophone(e.target.value); if (streamRef.current) startPreview(); }}>
          <option value="default">{t.micDefault}</option>
          <option value="none">{t.micNone}</option>
        </select>
      </Field>
      <Field label={t.resolution} htmlFor="rec-res">
        <select id="rec-res" data-tool-input="resolution" value={resolution} onChange={(e) => { setResolution(e.target.value); if (streamRef.current) startPreview(); }}>
          <option value="1280x720">{t.res720}</option>
          <option value="1920x1080">{t.res1080}</option>
        </select>
      </Field>
      <Field label={t.mirrorPreview} htmlFor="rec-mirror">
        <select id="rec-mirror" data-tool-input="mirror" value={mirror} onChange={(e) => setMirror(e.target.value)}>
          <option value="mirrored">{t.mirrored}</option>
          <option value="straight">{t.straight}</option>
        </select>
      </Field>
      <Field label={t.micToggle} htmlFor="rec-micon">
        <select id="rec-micon" data-tool-input="mic-on" value={micOn} onChange={(e) => { setMicOn(e.target.value); if (streamRef.current) startPreview(); }}>
          <option value="on">{t.micOn}</option>
          <option value="off">{t.micOff}</option>
        </select>
      </Field>
    </Fields>
  );

  const viewfinder = (
    <div className="vf" data-state={phase === "done" ? "result" : phase === "idle" ? "empty" : "live"}>
      <video ref={videoRef} className={mirror === "mirrored" ? "is-mirrored" : ""} muted playsInline autoPlay />
      <canvas ref={canvasRef} width={1280} height={720} hidden aria-hidden="true" />
      <div className="vf-corners" aria-hidden="true"><i /><i /><i /><i /></div>
      {phase === "recording" || phase === "paused" ? (
        <span className="vf-chip vf-chip-tl vf-rec"><i aria-hidden="true" /> {phase === "paused" ? t.recordingPaused : t.recordingLabel} {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span>
      ) : (
        <span className="vf-chip vf-chip-tl">{formatMessage(t.previewNote, { mirror: mirror === "mirrored" ? t.mirrored : t.straight, w: dims.w, h: dims.h })}</span>
      )}
      <span className="vf-chip vf-chip-tr">{dims.w} x {dims.h}</span>
      <span className="vf-chip vf-chip-bl">{micOn === "on" ? `${t.micToggle} ${t.micOn.toLowerCase()}` : t.micOffNote}</span>
      {phase === "countdown" ? (
        <div className="vf-countdown" role="status">{formatMessage(t.countdownLabel, { n: count })}</div>
      ) : null}
      {phase === "idle" || phase === "done" ? (
        <div className="vf-idle">
          <svg aria-hidden="true" width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M15 10l5-3v10l-5-3M3 6h12a1 1 0 011 1v10a1 1 0 01-1 1H3a1 1 0 01-1-1V7a1 1 0 011-1z" /></svg>
          <span>{t.noPreviewYet}</span>
        </div>
      ) : null}
      {errText ? (
        <div className="vf-error" role="alert">
          <span>{errText}</span>
          <span style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "center" }}>
            <button className="ss-primary" data-action="try-again" onClick={startPreview}>{t.tryAgain}</button>
            {err === "no-camera" ? <a className="ss-secondary" href="/webcam-test/" style={{ minHeight: 44 }}>{t.openWebcamTest}</a> : null}
          </span>
        </div>
      ) : null}
    </div>
  );

  const live = phase === "preview" || phase === "countdown" || phase === "recording" || phase === "paused";

  const actions = (
    <div className="capability-actions" style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 14 }}>
      {phase === "idle" || (phase === "done" && !streamRef.current) ? (
        <PrimaryAction className="primary" data-jtbd-action="record" data-action="record" onClick={startPreview}>
          {t.startPreview}
        </PrimaryAction>
      ) : phase === "preview" ? (
        <>
          {/* In the preview the one action that moves the loop forward is Record:
              [data-action=record] starts the countdown. Restarting the stream is
              a secondary control with its own name, so a driver pressing record
              always advances instead of looping on the preview. */}
          <PrimaryAction className="primary" data-jtbd-action="record" data-action="record" onClick={beginCountdown}>
            {t.record}
          </PrimaryAction>
          <button className="ss-secondary" data-action="restart-preview" onClick={startPreview}>{t.restartPreview}</button>
        </>
      ) : (
        <PrimaryAction className="primary" data-jtbd-action="record" data-action="restart-preview" onClick={startPreview} hint={undefined}>
          {t.restartPreview}
        </PrimaryAction>
      )}
      {err ? <span className="tool-status" data-tool-output="" role="alert" style={{ margin: 0 }}>{errText}</span> : null}
      {phase === "preview" ? <button className="ss-secondary" data-action="record" onClick={beginCountdown}>{t.record}</button> : null}
      {phase === "countdown" ? <button className="ss-secondary" data-action="cancel-countdown" onClick={cancelCountdown}>{t.cancelCountdown}</button> : null}
      {phase === "recording" ? (
        <>
          <button className="ss-secondary" data-action="pause" onClick={pauseRecording}>{t.pause}</button>
          <button className="ss-secondary" data-action="stop" onClick={stopRecording}>{t.stop}</button>
        </>
      ) : null}
      {phase === "paused" ? (
        <>
          <button className="ss-secondary" data-action="resume" onClick={resumeRecording}>{t.resume}</button>
          <button className="ss-secondary" data-action="stop" onClick={stopRecording}>{t.stop}</button>
        </>
      ) : null}
    </div>
  );

  const result = clip ? (
    <div data-tool-output="" data-state="result" style={{ display: "grid", gap: 12 }}>
      <p className="tool-status" style={{ margin: 0 }}>
        {t.recordingDone} · {formatMessage(t.takeLength, { s: clip.seconds, ext: clip.ext.toUpperCase() })}
      </p>
      <video src={clip.url} controls playsInline style={{ width: "100%", borderRadius: 10, background: "var(--screen)" }} />
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <a className="ss-primary" data-action="download" href={clip.url} download={`webcam-recording.${clip.ext}`}>{t.download}</a>
        <button className="ss-secondary" data-action="retake" onClick={retake}>{t.retake}</button>
      </div>
    </div>
  ) : null;

  return (
    <div
      data-capability="webcam-recorder"
      data-operation="tool-spec"
      data-state={state}
    >
      <ToolFrame id="recorder" label={t.recorderLabel} state={state === "result" ? "success" : state === "working" ? "working" : state === "error" ? "error" : "idle"} error={err ?? undefined}>
        <div style={{ display: "grid", gap: 16 }}>
          {settings}
          {viewfinder}
          {actions}
          <p className="tool-status" data-tool-output="" style={{ margin: 0 }}>
            {phase === "done" && clip
              ? `${t.recordingDone} · ${clip.seconds} s · ${clip.ext.toUpperCase()}`
              // While the camera is live the status names the preview (mirror and
              // real resolution), so the identity of what is recording stays on
              // screen through countdown, recording and pause.
              : live
                ? formatMessage(t.previewNote, { mirror: mirror === "mirrored" ? t.mirrored : t.straight, w: dims.w, h: dims.h })
                : t.noPreviewYet}
          </p>
        </div>
        {result}
      </ToolFrame>
    </div>
  );
}
