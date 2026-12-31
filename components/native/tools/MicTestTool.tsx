"use client";

// The microphone test: open the mic, show the input level as it changes,
// let the user record a short sample, then play it back with play and
// pause. Nothing leaves the device.

import { useCallback, useEffect, useRef, useState } from "react";
import { Field, Fields, PrimaryAction, ToolFrame } from "@/components/Layout";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";

type ErrKind = "denied" | "no-mic" | "busy" | "encoder" | "unsupported" | null;

const SAMPLE_SECONDS = 3;

export default function MicTestTool({ t }: { t: UiStrings }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [phase, setPhase] = useState<"idle" | "running" | "recording" | "recorded" | "playing" | "paused">("idle");
  const [err, setErr] = useState<ErrKind>(null);
  const [level, setLevel] = useState(0);
  const [peak, setPeak] = useState(0);
  const [clipUrl, setClipUrl] = useState<string | null>(null);
  const [sampleSecs, setSampleSecs] = useState(0);
  const generation = useRef(0);
  const startedAt = useRef(0);
  const [summary, setSummary] = useState("");
  const [meterMissing, setMeterMissing] = useState(false);
  const [opening, setOpening] = useState(false);
  const [mic, setMic] = useState("default");

  const stopEverything = useCallback(() => {
    generation.current += 1;
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (timerRef.current) clearInterval(timerRef.current);
    if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
    const rec = recRef.current;
    recRef.current = null;
    if (rec && rec.state !== "inactive") rec.stop();
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    ctxRef.current?.close().catch(() => {});
    ctxRef.current = null;
  }, []);

  useEffect(() => {
    const leave = () => {
      stopEverything(); setOpening(false); setLevel(0); setPeak(0);
      audioRef.current?.pause();
      setPhase(current => current === "running" || current === "recording" ? "idle" : current);
    };
    window.addEventListener("pagehide", leave);
    return () => { window.removeEventListener("pagehide", leave); stopEverything(); };
  }, [stopEverything]);

  useEffect(() => () => { if (clipUrl) URL.revokeObjectURL(clipUrl); }, [clipUrl]);

  const recordSampleFailure = useCallback(() => {
    stopEverything();
    setErr("encoder");
    setLevel(0);
    setPhase("idle");
  }, [stopEverything]);

  const recordSample = useCallback(() => {
    const stream = streamRef.current;
    if (!stream) return;
    if (recRef.current) return;
    let rec: MediaRecorder;
    try {
      const mime = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
      rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    } catch { recordSampleFailure(); return; }
    recRef.current = rec;
    const chunks: Blob[] = [];
    rec.ondataavailable = (ev) => { if (recRef.current === rec && ev.data.size) chunks.push(ev.data); };
    rec.onerror = () => { if (recRef.current === rec) recordSampleFailure(); };
    rec.onstop = () => {
      if (recRef.current !== rec) return;
      if (!chunks.length) { recordSampleFailure(); return; }
      stopEverything();
      setLevel(0);
      setPeak(0);
      setClipUrl(URL.createObjectURL(new Blob(chunks, { type: rec.mimeType || "audio/webm" })));
      setPhase("recorded");
    };
    setSampleSecs(0);
    try { rec.start(250); } catch { recordSampleFailure(); return; }
    setPhase("recording");
    timerRef.current = setInterval(() => setSampleSecs((s) => Math.min(SAMPLE_SECONDS, s + 1)), 1000);
    stopTimerRef.current = setTimeout(() => {
      if (recRef.current === rec && rec.state !== "inactive") rec.stop();
    }, SAMPLE_SECONDS * 1000);
  }, [stopEverything, recordSampleFailure]);

  const start = useCallback(async (record = false) => {
    if (opening) return;
    setLevel(0);
    setMeterMissing(false);
    setSummary("");
    setErr(null);
    stopEverything();
    setClipUrl(null);
    setPeak(0);
    setSampleSecs(0);
    if (typeof navigator.mediaDevices?.getUserMedia === "undefined" || typeof MediaRecorder === "undefined") {
      setErr("unsupported");
      return;
    }
    const token = generation.current;
    setOpening(true);
    try {
      const audio: MediaTrackConstraints = { echoCancellation: true };
      if (mic === "first") {
        const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
        if (token !== generation.current) return;
        const first = devices.find(d => d.kind === "audioinput" && d.deviceId && d.deviceId !== "default");
        if (first) audio.deviceId = { ideal: first.deviceId };
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio });
      if (token !== generation.current) { stream.getTracks().forEach(track => track.stop()); return; }
      streamRef.current = stream;
      const input = stream.getAudioTracks().find(track => track.readyState === "live" && track.enabled);
      if (!input) throw new DOMException("No microphone", "NotFoundError");
      // A browser can hand back a placeholder stream when no microphone is
      // connected: its track has no audio settings (device or sample rate).
      const settings = (typeof input.getSettings === "function" ? input.getSettings() : {}) as MediaTrackSettings;
      if (!("deviceId" in settings) && !("sampleRate" in settings) && !("groupId" in settings) && Object.keys(settings).length === 0) {
        throw new DOMException("No microphone", "NotFoundError");
      }
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      if (!devices.some(d => d.kind === "audioinput")) {
        throw new DOMException("No microphone", "NotFoundError");
      }
      input.addEventListener("ended", () => {
        if (token !== generation.current) return;
        stopEverything(); setLevel(0); setPeak(0); setErr("no-mic"); setPhase("idle");
      }, { once: true });
    } catch (e) {
      if (token !== generation.current) return;
      stopEverything();
      setOpening(false);
      const name = (e as DOMException | null)?.name;
      setErr(name === "NotAllowedError" || name === "SecurityError" ? "denied"
        : name === "NotReadableError" || name === "AbortError" ? "busy" : "no-mic");
      return;
    } finally {
      if (token === generation.current) setOpening(false);
    }
    const stream = streamRef.current;
    startedAt.current = performance.now();
    setPhase("running");
    // Recording does not depend on the optional meter.
    try {
      const ctx = new AudioContext();
      ctxRef.current = ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const buf = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (token !== generation.current) return;
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / buf.length);
        const pct = Math.min(100, Math.round(rms * 320));
        setLevel(pct);
        setPeak((p) => Math.max(p, pct));
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();
      void ctx.resume().catch(() => {
        if (token === generation.current) setMeterMissing(true);
      });
    } catch {
      setMeterMissing(true);
    }
    if (record && token === generation.current) recordSample();
  }, [mic, opening, stopEverything, recordSample]);

  const stopTest = () => {
    setSummary(phase === "running" ? formatMessage(meterMissing ? t.testNoMeter : t.testSummary, { time: ((performance.now() - startedAt.current) / 1000).toFixed(1), peak }) : "");
    stopEverything();
    setClipUrl(null);
    setPeak(0);
    setLevel(0);
    setMeterMissing(false);
    setPhase("idle");
  };
  const play = () => { audioRef.current?.play().catch(() => {}); };
  const pause = () => audioRef.current?.pause();

  const errText =
    err === "denied" ? t.errMicDenied
    : err === "encoder" ? t.sampleFailed
    : err === "busy" ? t.errMicBusy
    : err === "no-mic" ? t.errNoMic
    : err === "unsupported" ? t.errMicUnsupported
    : null;

  const state =
    err ? "error"
    : phase === "running" || phase === "recording" ? "working"
    : phase === "recorded" || phase === "paused" ? "result"
    : phase === "playing" ? "working"
    : "idle";

  const status =
    phase === "running" ? meterMissing ? t.meterMissing : formatMessage(t.micRunning, { level })
    : phase === "recording" ? formatMessage(meterMissing ? t.sampleTimer : t.recordingSample, { s: sampleSecs, total: SAMPLE_SECONDS, level })
    : clipUrl ? [formatMessage(t.sampleReady, { s: SAMPLE_SECONDS }), phase === "paused" ? "Playback paused" : phase === "playing" ? "Playing" : "Play to listen back"].join(" · ")
    : summary || formatMessage(t.micIdle, { level });

  return (
    <div data-capability="microphone-test" data-operation="test" data-state={state}>
      <ToolFrame id="mic-test" label={t.mtLabel} state={state === "result" ? "success" : state === "working" ? "working" : state === "error" ? "error" : "idle"} error={err ?? undefined}>
        <div style={{ display: "grid", gap: 16 }}>
          <Fields columns={2}>
            <Field label={t.microphone} htmlFor="mt-mic">
              <select id="mt-mic" data-tool-input="microphone" value={mic} disabled={opening || phase !== "idle"} onChange={(e) => setMic(e.target.value)}>
                <option value="default">{t.micDefault}</option>
                <option value="first">{t.micFirst}</option>
              </select>
            </Field>
            <Field label={t.inputLevel} htmlFor="mt-level-out">
              <output id="mt-level-out" className="mt-readout" aria-live="off">{meterMissing && !clipUrl && !err ? "—" : level + "%"}</output>
            </Field>
          </Fields>

          <div className="meter" data-state={phase === "running" || phase === "recording" ? "live" : "idle"} role="img" aria-label={formatMessage(t.meterLabel, { level })}>
            <div className="meter-fill" style={{ width: `${level}%` }} />
            <div className="meter-peak" style={{ left: `${peak}%` }} aria-hidden="true" />
          </div>

          <div className="mic-actions" data-tool-output={clipUrl ? "" : undefined}>
            {phase === "idle" && !err ? (
              <PrimaryAction className="primary" data-jtbd-action="start-test" disabled={opening} onClick={() => void start()}>{opening ? t.askMic : t.mtStart}</PrimaryAction>
            ) : null}
            {!err && (phase === "running" || phase === "idle") ? (
              <button className="ss-secondary" type="button" disabled={opening} data-action="record-sample"
                onClick={() => { if (phase === "running") recordSample(); else void start(true); }}>
                {formatMessage(t.recordSample, { s: SAMPLE_SECONDS })}
              </button>
            ) : null}
            {phase === "running" || phase === "recording" ? (
              <button className="ss-secondary" data-action="stop-mic" onClick={stopTest}>{t.mtStop}</button>
            ) : null}
            {clipUrl ? <button className="ss-secondary" data-action="new-test" onClick={stopTest}>{t.newTest}</button> : null}
            {phase === "recorded" || phase === "paused" ? <button className="ss-secondary" data-action="play-sample" onClick={play}>{t.play}</button> : null}
            {phase === "playing" ? <button className="ss-secondary" data-action="pause-sample" onClick={pause}>{t.pause}</button> : null}
            {err ? <button className="ss-primary" data-action="try-again" onClick={() => void start()} disabled={opening}>{t.tryAgain}</button> : null}
          </div>
          <p className="tool-status" data-tool-output="" role={err ? "alert" : undefined} style={{ margin: 0 }}>{errText ?? status}</p>
          <p className="tool-note" style={{ margin: 0 }}>{t.micPrivacyNote}</p>
        </div>

        {clipUrl ? (
          <div className="sample-playback" data-state={phase === "paused" ? "paused" : "recorded"} data-tool-output="" style={{ marginTop: 16 }}>
            <audio ref={audioRef} src={clipUrl} onPlay={() => setPhase("playing")} onPause={() => setPhase("paused")} onEnded={() => setPhase("recorded")} controls style={{ width: "100%" }} />
          </div>
        ) : null}
      </ToolFrame>
    </div>
  );
}
