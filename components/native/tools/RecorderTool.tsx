"use client";

// The webcam recorder: pick a device, watch the mirrored preview, count down
// 3 seconds with cancel, record with pause and resume, replay, then download
// a watermark-free local file named for its real encoding. Everything happens
// on the visitor's device: no upload, no server.

import { useCallback, useEffect, useRef, useState } from "react";
import { Field, Fields, PrimaryAction, ToolFrame } from "@/components/Layout";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";

type Phase = "idle" | "preview" | "countdown" | "recording" | "paused" | "done";
type ErrKind = "denied" | "no-camera" | "busy" | "unsupported" | "policy" | "recorder" | null;

const MIME_CANDIDATES = [
  'video/mp4;codecs="avc1.42E01E,mp4a.40.2"',
  'video/mp4',
  'video/webm;codecs="vp9,opus"',
  'video/webm;codecs="vp8,opus"',
  "video/webm",
];

function pickMime(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  return MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported?.(m)) ?? null;
}

function extFor(mime: string): string {
  if (mime.includes("mp4")) return "mp4";
  if (mime.includes("webm")) return "webm";
  return "video";
}

/** Fired by the page's return entries ("Record a new video") to wake the recorder. */
const RECORDER_ACTIVATE_EVENT = "webcam-recorder:activate";

/**
 * The closing action keeps its own words and its own href: without scripting it
 * is still the same anchor to the recorder. With scripting, one tap scrolls to
 * the recorder and activates it, so it answers on a phone too — no hover, no
 * double tap and no window-width test.
 */
export function RecordAgainAction({ label, href, className }: { label: string; href: string; className?: string }) {
  return (
    <a
      className={className}
      href={href}
      data-action="record-again"
      onClick={(event) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        try { window.history.replaceState(null, "", href); } catch { /* the anchor's href stays the fallback */ }
        window.dispatchEvent(new Event(RECORDER_ACTIVATE_EVENT));
      }}
    >
      {label}
    </a>
  );
}

export default function RecorderTool({ t }: { t: UiStrings }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const mimeRef = useRef<string>("video/webm");
  const countTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const demoRafRef = useRef(0);
  const [demo, setDemo] = useState(false);
  const requestRef = useRef(0);
  const elapsed = useRef(0);
  const startedAt = useRef(0);
  const [opening, setOpeningFlag] = useState(false);
  // The ref is the guard: a reset made in the same tap handler is visible to the
  // next call at once, so no stale flag can lock the primary action for good.
  const openingRef = useRef(false);
  const setOpening = useCallback((value: boolean) => {
    openingRef.current = value;
    setOpeningFlag(value);
  }, []);
  const openWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [activated, setActivated] = useState(0);
  const [hasAudio, setHasAudio] = useState(false);

  const [phase, setPhase] = useState<Phase>("idle");
  const [err, setErr] = useState<ErrKind>(null);
  const [count, setCount] = useState(3);
  const [seconds, setSeconds] = useState(0);
  const [clip, setClip] = useState<{ url: string; ext: string; seconds: number; audio: boolean } | null>(null);
  const [dims, setDims] = useState<{ w: number; h: number }>({ w: 1280, h: 720 });
  const [mirror, setMirror] = useState("mirrored");
  const [micOn, setMicOn] = useState("on");
  const [resolution, setResolution] = useState("1280x720");
  const [camera, setCamera] = useState("default");
  const [microphone, setMicrophone] = useState("default");

  const stopEverything = useCallback(() => {
    requestRef.current++;
    if (openWatchdogRef.current) clearTimeout(openWatchdogRef.current);
    openWatchdogRef.current = null;
    if (demoRafRef.current) cancelAnimationFrame(demoRafRef.current);
    demoRafRef.current = 0;
    if (countTimerRef.current) clearInterval(countTimerRef.current);
    countTimerRef.current = null;
    if (tickRef.current) clearInterval(tickRef.current);
    const rec = recRef.current;
    recRef.current = null;
    if (rec && rec.state !== "inactive") rec.stop();
    streamRef.current?.getTracks?.().forEach((tr) => tr.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  useEffect(() => {
    const leave = () => {
      if (clip) return;
      stopEverything(); setOpening(false); setHasAudio(false);
      setPhase(current => current === "done" ? "done" : "idle");
      setDemo(false);
    };
    window.addEventListener("pagehide", leave);
    return () => { window.removeEventListener("pagehide", leave); stopEverything(); };
  }, [stopEverything, clip, setOpening]);

  useEffect(() => () => { if (clip) URL.revokeObjectURL(clip.url); }, [clip]);

  const startPreview = useCallback(async () => {
    if (openingRef.current) return;
    setErr(null);
    setClip(null);
    setHasAudio(false);
    setDemo(false);
    stopEverything();
    const token = requestRef.current;
    setPhase("idle");
    const policy = (document as Document & { featurePolicy?: { allowsFeature: (feature: string) => boolean } }).featurePolicy;
    if (policy && !policy.allowsFeature("camera")) { setErr("policy"); return; }
    try {
      if (!navigator.mediaDevices?.getUserMedia) { setErr("unsupported"); return; }
    } catch { setErr("unsupported"); return; }
    setOpening(true);
    // A permission prompt left unanswered (common on phones) must not keep the
    // tool in "Opening camera…" for good: after a while the primary action is
    // tappable again and the visitor can ask again.
    if (openWatchdogRef.current) clearTimeout(openWatchdogRef.current);
    openWatchdogRef.current = setTimeout(() => {
      openWatchdogRef.current = null;
      if (requestRef.current !== token) return;
      setOpening(false);
    }, 20000);
    const [w, h] = resolution.split("x").map(Number);
    const audio: MediaTrackConstraints | boolean =
      micOn === "on" && microphone === "default" ? { echoCancellation: true } : false;

    const classify = (e: unknown): Exclude<ErrKind, null> => {
      const name = (e as { name?: string })?.name ?? "";
      if (name === "NotAllowedError" || name === "SecurityError") return "denied";
      if (name === "NotFoundError" || name === "OverconstrainedError") return "no-camera";
      if (name === "NotReadableError" || name === "AbortError") return "busy";
      return "no-camera";
    };

    const video: MediaTrackConstraints = { width: { ideal: w }, height: { ideal: h } };
    if (camera === "first") {
      try {
        const devs = await navigator.mediaDevices.enumerateDevices();
        const first = devs.find((d) => d.kind === "videoinput");
        if (first?.deviceId) video.deviceId = { exact: first.deviceId };
      } catch { /* fall through to default */ }
    }

    try {
      if (token !== requestRef.current) return;
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video, audio });
      } catch (error) {
        if (requestRef.current !== token) return;
        const name = (error as DOMException | null)?.name ?? "";
        if (name === "OverconstrainedError" && video.deviceId) {
          const fallback = { ...video };
          delete fallback.deviceId;
          try {
            stream = await navigator.mediaDevices.getUserMedia({ video: fallback, audio });
          } catch (retry) {
            if (requestRef.current !== token) return;
            if (!audio || (retry as DOMException | null)?.name === "NotAllowedError" || (retry as DOMException | null)?.name === "SecurityError") throw retry;
            stream = await navigator.mediaDevices.getUserMedia({ video: fallback, audio: false });
          }
        } else if (audio && name !== "NotAllowedError" && name !== "SecurityError") {
          // A camera can work while no microphone exists (or is busy): keep the
          // preview going without sound instead of failing the whole recording.
          try {
            stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
          } catch (videoOnlyError) {
            if (video.deviceId && (videoOnlyError as DOMException | null)?.name === "OverconstrainedError") {
              const fallback = { ...video };
              delete fallback.deviceId;
              stream = await navigator.mediaDevices.getUserMedia({ video: fallback, audio: false });
            } else {
              throw videoOnlyError;
            }
          }
        } else {
          throw error;
        }
      }
      if (token !== requestRef.current) { stream.getTracks().forEach((tr) => tr.stop()); return; }
      streamRef.current = stream;
      const el = videoRef.current;
      const cameraTrack = stream.getVideoTracks().find(track => track.readyState === "live" && track.enabled);
      if (!el || !cameraTrack) throw new DOMException("Camera unavailable", "NotFoundError");
      cameraTrack.addEventListener("ended", () => {
        if (requestRef.current !== token) return;
        stopEverything(); setPhase("idle");
        setOpening(false);
        setErr("no-camera");
      }, { once: true });
      el.srcObject = stream;
      // Muted: a camera preview never plays sound, and a muted stream keeps
      // autoplay allowed in engines that drop the click gesture after the
      // async permission prompt (WebKit).
      el.muted = true;
      el.playsInline = true;
      // Autoplay is best-effort: the live stream is the preview. Enter the
      // preview as soon as the camera track is live instead of waiting for a
      // frame, so engines that paint the first frame late (WebKit) still let
      // the visitor record; the size updates once real frames arrive.
      void el.play().catch(() => {});
      const syncDims = () => {
        if (requestRef.current !== token) return;
        if (el.videoWidth > 0 && el.videoHeight > 0) setDims({ w: el.videoWidth, h: el.videoHeight });
      };
      el.addEventListener("loadeddata", syncDims);
      el.addEventListener("resize", syncDims);
      if (requestRef.current !== token) return;
      const trackSettings = typeof cameraTrack.getSettings === "function" ? cameraTrack.getSettings() : {};
      setDims(
        el.videoWidth > 0 && el.videoHeight > 0
          ? { w: el.videoWidth, h: el.videoHeight }
          : trackSettings.width && trackSettings.height
            ? { w: trackSettings.width, h: trackSettings.height }
            : { w: 1280, h: 720 }
      );
      setHasAudio(!!stream.getAudioTracks?.().some((tr) => tr.enabled && tr.readyState === "live"));
      setPhase("preview");
    } catch (e) {
      if (token !== requestRef.current) return;
      stopEverything();
      setOpening(false);
      const kind = classify(e);
      setErr(kind);
      setPhase("idle");
    } finally {
      if (token === requestRef.current) {
        if (openWatchdogRef.current) clearTimeout(openWatchdogRef.current);
        openWatchdogRef.current = null;
        setOpening(false);
      }
    }
  }, [camera, micOn, microphone, resolution, stopEverything, setOpening]);

  const failRecording = useCallback(() => {
    stopEverything();
    setDemo(false);
    setErr("recorder");
    setPhase("idle");
  }, [stopEverything]);

  const exitDemo = () => {
    stopEverything();
    setDemo(false);
    setPhase("idle");
  };

  // Camera failures stay failures until the visitor explicitly asks to use the silent example.
  const startDemo = () => {
    if (opening || phase !== "idle") return;
    stopEverything();
    try {
      const canvas = document.createElement("canvas");
      if (!videoRef.current) { failRecording(); return; }
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("2d context unavailable");
      canvas.width = 1280;
      canvas.height = 720;
      let frame = 0;
      const started = performance.now();
      const draw = () => {
        const f = ++frame;
        const now = new Date();
        ctx.fillStyle = "#111318";
        ctx.fillRect(0, 0, 1280, 720);
        const gx = ((performance.now() - started) / 12) % 1680 - 200;
        const grad = ctx.createLinearGradient(gx, 0, gx + 400, 720);
        grad.addColorStop(0, "#2563eb");
        grad.addColorStop(0.5, "#7c3aed");
        grad.addColorStop(1, "rgba(37,99,235,0)");
        ctx.fillStyle = grad;
        ctx.fillRect(gx, 0, 400, 720);
        ctx.fillStyle = "rgba(255,255,255,0.85)";
        ctx.textAlign = "right";
        ctx.font = "700 64px system-ui, sans-serif";
        ctx.fillText(t.demoTitle, 1200, 115);
        ctx.textAlign = "left";
        ctx.fillText(t.demoNoCamera, 60, 364);
        ctx.font = "400 28px system-ui, sans-serif";
        ctx.fillText(now.toTimeString().slice(0, 8), 60, 430);
        ctx.fillText(`frame ${f} · 1280 x 720 · 30 fps`, 60, 475);
        demoRafRef.current = requestAnimationFrame(draw);
      };
      draw();
      const stream = canvas.captureStream(30);
      streamRef.current = stream;
      videoRef.current.srcObject = stream;
      const token = requestRef.current;
      videoRef.current.play().catch(() => {
        if (requestRef.current === token) failRecording();
      });
      setErr(null);
      setHasAudio(false);
      setDims({ w: canvas.width, h: canvas.height });
      setDemo(true);
      setPhase("preview");
    } catch { failRecording(); }
  };

  const startRecording = useCallback(() => {
    const stream = streamRef.current;
    if (!stream) return;
    const mime = pickMime();
    if (!mime || !stream.getVideoTracks?.().some((tr) => tr.readyState === "live")) {
      failRecording();
      return;
    }
    mimeRef.current = mime;
    chunksRef.current = [];
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(stream, { mimeType: mime });
    } catch { failRecording(); return; }
    rec.onerror = () => { if (recRef.current === rec) failRecording(); };
    recRef.current = rec;
    const audio = stream.getAudioTracks().some(tr => tr.enabled && tr.readyState === "live");
    rec.ondataavailable = (ev) => { if (recRef.current === rec && ev.data.size) chunksRef.current.push(ev.data); };
    rec.onstop = () => {
      if (recRef.current !== rec) return;
      if (startedAt.current) elapsed.current += performance.now() - startedAt.current;
      startedAt.current = 0;
      recRef.current = null;
      const type = rec.mimeType || mimeRef.current;
      const blob = new Blob(chunksRef.current, { type });
      stopEverything();
      if (!blob.size) { failRecording(); return; }
      const seconds = Math.round(elapsed.current / 10) / 100;
      setClip({ url: URL.createObjectURL(blob), ext: extFor(type), seconds, audio });
      setPhase("done");
    };
    setSeconds(0);
    elapsed.current = 0;
    try { rec.start(250); } catch { failRecording(); return; }
    startedAt.current = performance.now();
    setPhase("recording");
    tickRef.current = setInterval(() => {
      const current = startedAt.current ? performance.now() - startedAt.current : 0;
      setSeconds(Math.floor((elapsed.current + current) / 1000));
    }, 200);
  }, [failRecording, stopEverything]);

  const beginCountdown = useCallback(() => {
    if (!streamRef.current || countTimerRef.current || recRef.current) return;
    let left = 3;
    setCount(left);
    setPhase("countdown");
    countTimerRef.current = setInterval(() => {
      left -= 1;
      if (left > 0) { setCount(left); return; }
      if (countTimerRef.current) clearInterval(countTimerRef.current);
      countTimerRef.current = null;
      startRecording();
    }, 1000);
  }, [startRecording]);

  const cancelCountdown = () => {
    if (!countTimerRef.current) return;
    clearInterval(countTimerRef.current);
    countTimerRef.current = null;
    setPhase("preview");
  };

  const holdClock = () => {
    if (startedAt.current) elapsed.current += performance.now() - startedAt.current;
    startedAt.current = 0;
  };
  const pauseRecording = () => {
    const rec = recRef.current;
    if (rec?.state !== "recording") return;
    rec.pause();
    holdClock();
    setPhase("paused");
  };
  const resumeRecording = () => {
    const rec = recRef.current;
    if (rec?.state !== "paused") return;
    rec.resume();
    startedAt.current = performance.now();
    setPhase("recording");
  };
  const stopRecording = () => {
    const rec = recRef.current;
    if (!rec || rec.state === "inactive") return;
    holdClock();
    rec.stop();
  };

  const retake = () => { setDemo(false); setClip(null); setPhase("idle"); };
  // Changing a setting renegotiates the stream: release the camera, drop any
  // half-finished open and return to the starting controls, so the primary
  // action is tappable again after every settings change. A take in progress
  // (countdown, recording, paused) is never interrupted by this.
  const resetPreview = () => {
    if (phase === "countdown" || phase === "recording" || phase === "paused") return;
    stopEverything();
    setOpening(false);
    setDemo(false);
    setPhase("idle");
  };
  const locked = opening || phase === "countdown" || phase === "recording" || phase === "paused";

  const focusMainControl = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    const selectors = [
      '[data-action="record"]',
      '[data-jtbd-action="record"]',
      '[data-action="resume"]',
      '[data-action="cancel-countdown"]',
      '[data-action="stop"]',
      '[data-action="retake"]',
    ];
    for (const selector of selectors) {
      const control = root.querySelector<HTMLElement>(selector);
      if (control && !control.hasAttribute("disabled")) {
        control.focus({ preventScroll: true });
        return;
      }
    }
    root.focus({ preventScroll: true });
  }, []);

  // The page's "Record a new video" entry asks for this: bring the recorder into
  // view, focus its main control and leave it usable. It runs inside the
  // visitor's own tap, so asking for the camera keeps the click gesture.
  const activateRecorder = useCallback(() => {
    const busy = phase === "countdown" || phase === "recording" || phase === "paused";
    const live = streamRef.current?.getVideoTracks?.().some((tr) => tr.readyState === "live") ?? false;
    if (!busy) {
      if (phase === "done") {
        // A finished take: back to the starting controls, nothing recorded is
        // stopped or discarded behind the visitor's back.
        setDemo(false);
        setClip(null);
        setPhase("idle");
      } else if (!live) {
        setOpening(false);
        void startPreview();
      }
    }
    setActivated((n) => n + 1);
    const root = rootRef.current ?? document.getElementById("recorder");
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    root?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    requestAnimationFrame(focusMainControl);
  }, [phase, startPreview, setOpening, focusMainControl]);

  useEffect(() => {
    const onActivate = () => activateRecorder();
    window.addEventListener(RECORDER_ACTIVATE_EVENT, onActivate);
    return () => window.removeEventListener(RECORDER_ACTIVATE_EVENT, onActivate);
  }, [activateRecorder]);

  useEffect(() => {
    if (!activated) return;
    const timer = setTimeout(() => setActivated(0), 900);
    return () => clearTimeout(timer);
  }, [activated]);

  const errText =
    err === "policy" ? t.recorderPolicy
    : err === "unsupported" ? t.recorderUnavailable
    : err === "recorder" ? t.recorderFailed
    : err === "denied" ? t.errCameraDenied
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
        <select disabled={locked} id="rec-camera" data-tool-input="camera" value={camera} onChange={(e) => { setCamera(e.target.value); resetPreview(); }}>
          <option value="default">{t.cameraDefault}</option>
          <option value="first">{t.cameraFirst}</option>
        </select>
      </Field>
      <Field label={t.microphone} htmlFor="rec-mic">
        <select disabled={locked} id="rec-mic" data-tool-input="microphone" value={microphone} onChange={(e) => { setMicrophone(e.target.value); setMicOn(e.target.value === "none" ? "off" : "on"); resetPreview(); }}>
          <option value="default">{t.micDefault}</option>
          <option value="none">{t.micNone}</option>
        </select>
      </Field>
      <Field label={t.resolution} htmlFor="rec-res">
        <select disabled={locked} id="rec-res" data-tool-input="resolution" value={resolution} onChange={(e) => { setResolution(e.target.value); resetPreview(); }}>
          <option value="1280x720">{t.res720}</option>
          <option value="1920x1080">{t.res1080}</option>
        </select>
      </Field>
      <Field label={t.mirrorPreview} htmlFor="rec-mirror">
        <select disabled={locked} id="rec-mirror" data-tool-input="mirror" value={mirror} onChange={(e) => setMirror(e.target.value)}>
          <option value="mirrored">{t.mirrored}</option>
          <option value="straight">{t.straight}</option>
        </select>
      </Field>
      <Field label={t.micToggle} htmlFor="rec-micon">
        <select disabled={locked} id="rec-micon" data-tool-input="mic-on" value={micOn} onChange={(e) => { setMicOn(e.target.value); setMicrophone(e.target.value === "off" ? "none" : "default"); resetPreview(); }}>
          <option value="on">{t.micOn}</option>
          <option value="off">{t.micOff}</option>
        </select>
      </Field>
    </Fields>
  );

  const viewfinder = (
    <div className="vf" data-demo={demo || undefined} data-state={phase === "done" ? "result" : phase === "idle" ? "empty" : "live"}>
      <video ref={videoRef} className={!demo && mirror === "mirrored" ? "is-mirrored" : ""} muted playsInline autoPlay />
      <div className="vf-corners" aria-hidden="true"><i /><i /><i /><i /></div>
      {phase === "recording" || phase === "paused" ? (
        <span className="vf-chip vf-chip-tl vf-rec"><i aria-hidden="true" /> {phase === "paused" ? t.recordingPaused : t.recordingLabel} {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span>
      ) : (
        <span className="vf-chip vf-chip-tl">{formatMessage(demo ? t.demoNote : t.previewNote, { mirror: mirror === "mirrored" ? t.mirrored : t.straight, w: dims.w, h: dims.h })}</span>
      )}
      {phase === "recording" || phase === "paused" ? <span className="vf-chip vf-chip-tr">{dims.w} × {dims.h}</span> : null}
      <span className="vf-chip vf-chip-bl">{(phase === "idle" ? micOn === "on" && microphone !== "none" : hasAudio) ? `${t.micToggle} ${t.micOn.toLowerCase()}` : t.micOffNote}</span>
      {phase === "countdown" ? (
        <div className="vf-countdown" role="status">{formatMessage(t.countdownLabel, { n: count })}</div>
      ) : null}
      {phase === "idle" && !err ? (
        <div className="vf-idle">
          <svg aria-hidden="true" width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M15 10l5-3v10l-5-3M3 6h12a1 1 0 011 1v10a1 1 0 01-1 1H3a1 1 0 01-1-1V7a1 1 0 011-1z" /></svg>
          <span>{t.noPreviewYet}</span>
        </div>
      ) : null}
    </div>
  );

  const actions = (
    <div className="capability-actions" style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
      {errText ? <p role="alert" className="tool-status" data-tool-output="">{errText}</p> : null}
      {phase === "preview" ? <button data-action="record" onClick={beginCountdown} className="ss-primary">{demo ? t.recordDemo : t.record}</button> : null}
      {demo && phase === "preview" ? (
        <button className="ss-secondary" data-action="exit-demo" onClick={exitDemo}>{t.exitDemo}</button>
      ) : phase === "preview" ? (
        <button className="ss-secondary" data-action="stop-preview" onClick={resetPreview}>{t.stopPreview}</button>
      ) : phase === "idle" ? (
        <PrimaryAction className="primary" data-jtbd-action="record" onClick={startPreview} disabled={opening}>
          {opening ? t.waiting : err ? t.tryAgain : t.startPreview}
        </PrimaryAction>
      ) : null}
      {err && err !== "recorder" && err !== "policy" && typeof HTMLCanvasElement !== "undefined" &&
        typeof HTMLCanvasElement.prototype.captureStream === "function" && typeof MediaRecorder !== "undefined" ? (
        <button className="ss-secondary" data-action="try-demo" onClick={startDemo}>{t.tryDemo}</button>
      ) : null}
      {err === "no-camera" ? <a className="ss-secondary" href="/webcam-test/">{t.openWebcamTest}</a> : null}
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
        {demo ? t.demoDone : t.recordingDone} · {formatMessage(t.takeLength, { s: clip.seconds, ext: clip.ext.toUpperCase() })}
      </p>
      {!demo && <p className="tool-note" style={{ margin: 0 }}>{formatMessage(t.savedView, {
        mirror: mirror === "mirrored" ? t.mirrored : t.straight,
      })}</p>}{!demo && <div className="take-facts">
        <span>{dims.w} x {dims.h}</span><span>{clip.audio ? t.savedAudio : t.micOffNote}</span>
      </div>}
      <video src={clip.url} onLoadedMetadata={event => {
        const video = event.currentTarget;
        if (video.videoWidth && video.videoHeight) setDims({ w: video.videoWidth, h: video.videoHeight });
      }} controls playsInline style={{ width: "100%", borderRadius: 10, background: "var(--screen)" }} />
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <a className="ss-primary" data-action="download" href={clip.url} download={`${demo ? "silent-demo" : "webcam-recording"}.${clip.ext}`}>{demo ? t.downloadDemo : t.download}</a>
        <button className="ss-secondary" data-action="retake" onClick={retake}>{t.retake}</button>
      </div>
    </div>
  ) : null;

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      data-capability="webcam-recorder"
      data-operation="tool-spec"
      data-state={state}
      data-recorder-root=""
      data-activate={activated ? "" : undefined}
    >
      <ToolFrame id="recorder" label={t.recorderLabel} state={state === "result" ? "success" : state === "working" ? "working" : state === "error" ? "error" : "idle"} error={err ?? undefined}>
        {phase !== "done" ? <div className="camera-stage">
          {demo ? <p role="status" className="tool-status" style={{ margin: 0 }}>{t.demoStatus}</p> : null}
          {viewfinder}
          {actions}
          {phase === "preview" ? <p className="tool-status" style={{ margin: 0 }}>{t.beforeRecording}</p> : null}
          {!demo && settings}
        </div> : null}
        {result}
      </ToolFrame>
    </div>
  );
}
