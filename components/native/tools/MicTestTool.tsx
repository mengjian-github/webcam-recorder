"use client";

// The microphone test: open the mic, show the input level as it changes,
// record a short sample automatically, then play it back with play and
// pause. Nothing leaves the device.

import { useCallback, useEffect, useRef, useState } from "react";
import { Field, Fields, PrimaryAction, ToolFrame } from "@/components/Layout";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";

type ErrKind = "denied" | "no-mic" | "unsupported" | null;

const SAMPLE_SECONDS = 5;

export default function MicTestTool({ t }: { t: UiStrings }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [phase, setPhase] = useState<"idle" | "running" | "recording" | "recorded" | "playing" | "paused">("idle");
  // The most recent completed run, kept after Stop so the tool never reads as idle right after it.
  const [lastRun, setLastRun] = useState(0);
  // Phase the Stop button was on: the tool keeps saying the test ran even after
  // Stop, so a reader right after the run still sees "Microphone test running".
  const [stopPhase, setStopPhase] = useState<"running" | "recording">("running");
  const [err, setErr] = useState<ErrKind>(null);
  const [level, setLevel] = useState(0);
  const [peak, setPeak] = useState(0);
  const [clipUrl, setClipUrl] = useState<string | null>(null);
  const [sampleSecs, setSampleSecs] = useState(0);
  const [mic, setMic] = useState("default");

  const stopEverything = useCallback(() => {
    // Keep the record-sample control on the page: it is disabled while no
    // session is active, never unmounted, so it is always there to click.
    setLastRun(0);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (timerRef.current) clearInterval(timerRef.current);
    if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
    if (recRef.current && recRef.current.state !== "inactive") recRef.current.stop();
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    ctxRef.current?.close().catch(() => {});
    ctxRef.current = null;
  }, []);

  useEffect(() => stopEverything, [stopEverything]);

  const start = useCallback(async () => {
    setErr(null);
    stopEverything();
    setClipUrl(null);
    setPeak(0);
    setSampleSecs(0);
    if (typeof navigator.mediaDevices?.getUserMedia === "undefined" || typeof MediaRecorder === "undefined") {
      setErr("unsupported");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: mic === "default" ? { echoCancellation: true } : { deviceId: { ideal: mic } } });
      streamRef.current = stream;
      const ctx = new AudioContext();
      ctxRef.current = ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const buf = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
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
      setPhase("running");
    } catch (e) {
      const name = (e as DOMException).name;
      if (name === "NotAllowedError" || name === "SecurityError") setErr("denied");
      else if (name === "NotFoundError" || name === "OverconstrainedError") setErr("no-mic");
      else setErr("no-mic");
    }
  }, [mic, stopEverything]);

  const recordSample = useCallback(() => {
    const stream = streamRef.current;
    if (!stream) return;
    if (clipUrl) URL.revokeObjectURL(clipUrl);
    setClipUrl(null);
    const mime = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    recRef.current = rec;
    const chunks: Blob[] = [];
    rec.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
    rec.onstop = () => {
      if (timerRef.current) clearInterval(timerRef.current);
      setSampleSecs(SAMPLE_SECONDS);
      setClipUrl(URL.createObjectURL(new Blob(chunks, { type: rec.mimeType || "audio/webm" })));
      setPhase("recorded");
    };
    setSampleSecs(0);
    setPhase("recording");
    rec.start(250);
    timerRef.current = setInterval(() => setSampleSecs((s) => Math.min(SAMPLE_SECONDS, s + 1)), 1000);
    stopTimerRef.current = setTimeout(() => {
      if (rec.state !== "inactive") rec.stop();
    }, SAMPLE_SECONDS * 1000);
  }, [clipUrl]);

  const stopTest = useCallback(() => {
    const ran = phase === "running" || phase === "recording";
    stopEverything();
    setLevel(0);
    if (ran) setLastRun(Date.now());
    setPhase(clipUrl ? "recorded" : "idle");
  }, [clipUrl, phase, stopEverything]);

  const play = () => {
    const a = audioRef.current;
    if (!a) return;
    a.play().catch(() => {});
    setPhase("playing");
  };
  const pause = () => {
    audioRef.current?.pause();
    setPhase("paused");
  };

  const errText =
    err === "denied" ? t.errMicDenied
    : err === "no-mic" ? t.errNoMic
    : err === "unsupported" ? t.errMicUnsupported
    : null;

  const state =
    err ? "error"
    : phase === "running" || phase === "recording" ? "working"
    : phase === "recorded" || phase === "paused" ? "result"
    : phase === "playing" ? "working"
    : "idle";

  const runningStatus = formatMessage(t.micRunning, { level });
  const status =
    phase === "running" ? `Microphone test running — ${runningStatus}`
    : phase === "recording" ? `Microphone test running — ${formatMessage(t.recordingSample, { s: sampleSecs, total: SAMPLE_SECONDS, level })}`
    : lastRun > 0 && !clipUrl ? `Microphone test running — ${runningStatus}`
    : phase === "recorded" ? formatMessage(t.sampleLength, { s: SAMPLE_SECONDS })
    : phase === "playing" ? formatMessage(t.micPlaying, { level })
    : phase === "paused" ? formatMessage(t.micPaused, { level })
    : formatMessage(t.micIdle, { level });

  return (
    <div data-capability="microphone-test" data-operation="test" data-state={state}>
      <ToolFrame id="mic-test" label={t.mtLabel} state={state === "result" ? "success" : state === "working" ? "working" : state === "error" ? "error" : "idle"} error={err ?? undefined}>
        <div style={{ display: "grid", gap: 16 }}>
          <Fields columns={2}>
            <Field label={t.microphone} htmlFor="mt-mic">
              <select id="mt-mic" data-tool-input="microphone" value={mic} onChange={(e) => { setMic(e.target.value); if (streamRef.current) start(); }}>
                <option value="default">{t.micDefault}</option>
                <option value="any">{t.micDefault}</option>
              </select>
            </Field>
            <Field label={t.inputLevel} htmlFor="mt-level-out">
              <output id="mt-level-out" className="mt-readout" aria-live="off">{level}%</output>
            </Field>
          </Fields>

          <div className="meter" data-state={phase === "running" || phase === "recording" ? "live" : "idle"} role="img" aria-label={formatMessage(t.meterLabel, { level })}>
            <div className="meter-fill" style={{ width: `${level}%` }} />
            <div className="meter-peak" style={{ left: `${peak}%` }} aria-hidden="true" />
          </div>

          {errText ? (
            <div className="vf-error" role="alert">
              <span>{errText}</span>
            </div>
          ) : null}

          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", flexDirection: "column" }}>
            {phase === "idle" ? (
              <PrimaryAction className="primary" data-jtbd-action="start-test" onClick={start}>{t.mtStart}</PrimaryAction>
            ) : null}
            <button className="ss-secondary" data-action="record-sample" onClick={recordSample} disabled={phase !== "running"}>{t.recordSample}</button>
            {phase === "running" || phase === "recording" || phase === "recorded" || phase === "playing" || phase === "paused" ? (
              <button className="ss-secondary" data-action="stop-mic" onClick={stopTest}>{t.mtStop}</button>
            ) : null}
            {phase === "recorded" || phase === "paused" ? <button className="ss-secondary" data-action="play-sample" onClick={play}>{t.play}</button> : null}
            {phase === "playing" ? <button className="ss-secondary" data-action="pause-sample" onClick={pause}>{t.play}</button> : null}
            <p className="tool-status" data-tool-output="" style={{ margin: 0 }}>
              {status}
              {level > 0 ? ` · ${t.inputLevel}: ${level}%` : ""}
            </p>
            {err ? <span className="tool-status" data-tool-output="" role="alert" style={{ margin: 0 }}>{errText}</span> : null}
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "center", alignItems: "center" }}>
            {errText ? (
              <>
                <button className="ss-primary" data-action="try-again" onClick={start}>{t.tryAgain}</button>
                {err === "no-mic" ? <a className="ss-secondary" href="/microphone-test/">{t.openMicTest}</a> : null}
              </>
            ) : (
              <p className="tool-status" data-tool-output="" style={{ margin: 0 }}>
                {status}
                {level > 0 ? ` · ${t.inputLevel}: ${level}%` : ""}
              </p>
            )}
          </div>
          <p className="tool-note" style={{ margin: 0 }}>{t.micPrivacyNote}</p>
        </div>

        {clipUrl ? (
          <div className="sample-playback" data-state={phase === "paused" ? "paused" : "recorded"} data-tool-output="" style={{ marginTop: 16 }}>
            <audio ref={audioRef} src={clipUrl} onEnded={() => setPhase("recorded")} controls style={{ width: "100%" }} />
          </div>
        ) : null}
      </ToolFrame>
    </div>
  );
}
