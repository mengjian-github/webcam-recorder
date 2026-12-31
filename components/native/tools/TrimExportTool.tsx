"use client";

// Trim and brand overlay: pick the section of a recording, add a text or
// image mark, and export a new playable local file. Every frame is drawn
// in this browser; the source file never leaves the device.

import { useCallback, useEffect, useRef, useState } from "react";
import { Dropzone, Field, Fields, PrimaryAction, ToolFrame } from "@/components/Layout";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";

type ErrKind = "decode" | "encode" | "range" | null;

const MAX_EXPORT_SECONDS = 60;

export default function TrimExportTool({ t }: { t: UiStrings }) {
  const readyEncoder = useRef("");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const markRef = useRef<HTMLImageElement | null>(null);

  // One source node per video element, including subsequent exports.
  const audioRef = useRef<{ ctx: AudioContext; src: MediaElementAudioSourceNode } | null>(null);
  useEffect(() => () => {
    audioRef.current?.src.disconnect();
    void audioRef.current?.ctx.close().catch(() => {});
    audioRef.current = null;
  }, []);

  const fileRef = useRef<File | null>(null);
  const urlRef = useRef<string | null>(null);
  const durationRef = useRef(0);

  const [fileName, setFileName] = useState<string | null>(null);
  const [err, setErr] = useState<ErrKind>(null);
  const [duration, setDuration] = useState(0);
  const [start, setStart] = useState("0");
  const [end, setEnd] = useState("");
  const [brandText, setBrandText] = useState("");
  const [markName, setMarkName] = useState<string | null>(null);
  const [phase, setPhase] = useState<"idle" | "exporting" | "exported">("idle");
  const [outUrl, setOutUrl] = useState<string | null>(null);
  const [outName, setOutName] = useState("");

  const errText =
    err === "decode" ? t.errDecode
    : err === "encode" ? t.errEncode
    : err === "range" ? t.errRange
    : null;

  const reset = useCallback(() => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    fileRef.current = null;
    durationRef.current = 0;
    if (outUrl) URL.revokeObjectURL(outUrl);
    setOutUrl(null);
    setFileName(null);
    setMarkName(null);
    setDuration(0);
    setStart("0");
    setEnd("");
    setBrandText("");
    setPhase("idle");
    setErr(null);
  }, [outUrl]);

  const onFile = useCallback((file: File) => {
    setErr(null);
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    const url = URL.createObjectURL(file);
    urlRef.current = url;
    fileRef.current = file;
    setFileName(file.name);
    setPhase("idle");
    const v = videoRef.current;
    if (!v) return;
    v.src = url;
    v.onloadedmetadata = () => {
      durationRef.current = v.duration && isFinite(v.duration) ? v.duration : 0;
      setDuration(durationRef.current);
      setEnd(durationRef.current ? durationRef.current.toFixed(2) : "");
      setStart("0");
    };
    v.onerror = () => {
      setErr("decode");
      setDuration(0);
      setEnd("");
    };
  }, []);

  const loadMark = (file: File) => {
    const img = markRef.current;
    if (!img) return;
    if (img.dataset.url) URL.revokeObjectURL(img.dataset.url);
    const url = URL.createObjectURL(file);
    img.dataset.url = url;
    img.src = url;
    setMarkName(file.name);
  };

  const drawFrame = useCallback((time: number) => {
    const v = videoRef.current;
    const c = canvasRef.current;
    if (!v || !c || !v.videoWidth) return;
    if (c.width !== v.videoWidth || c.height !== v.videoHeight) {
      c.width = v.videoWidth;
      c.height = v.videoHeight;
    }
    const ctx = c.getContext("2d", { alpha: false });
    if (!ctx) return;
    ctx.drawImage(v, 0, 0);
    const label = brandText.trim();
    const mark = markRef.current;
    if (label) {
      const size = Math.max(18, Math.round(c.height * 0.06));
      ctx.font = `600 ${size}px system-ui, sans-serif`;
      ctx.textBaseline = "bottom";
      ctx.fillStyle = "rgba(0,0,0,0.55)";
      const w = ctx.measureText(label).width;
      ctx.fillRect(c.width - w - size * 2 - 8, c.height - size * 2 - 8, w + size + 16, size + 16);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(label, c.width - w - size - 16, c.height - size - 12);
    }
    if (mark && mark.complete && mark.naturalWidth) {
      const targetH = c.height * 0.14;
      const targetW = (mark.naturalWidth / mark.naturalHeight) * targetH;
      ctx.drawImage(mark, 16, c.height - targetH - 16, targetW, targetH);
    }
    void time;
  }, [brandText]);

  const seek = (time: number) =>
    new Promise<void>((resolve, reject) => {
      const v = videoRef.current;
      if (!v) return reject(new Error("no video"));
      const cleanup = () => {
        window.clearTimeout(timeout);
        v.removeEventListener("seeked", done);
        v.removeEventListener("loadeddata", done);
      };
      const done = () => {
        if (v.seeking || v.readyState < 2) return;
        cleanup();
        resolve();
      };
      const timeout = window.setTimeout(() => { cleanup(); reject(new Error("Cannot seek")); }, 4000);
      v.addEventListener("seeked", done);
      v.addEventListener("loadeddata", done);
      v.currentTime = time;
      done();
    });

  const exportClip = useCallback(async () => {
    const v = videoRef.current;
    const file = fileRef.current;
    if (!v || !file || !v.videoWidth) { setErr("decode"); return; }
    const from = Number(start);
    const to = Math.min(Number(end), durationRef.current || Number(end));
    if (from < 0 || !Number.isFinite(to)) { setErr("range"); return; }
    if (to < Number(end)) setEnd(String(to));
    if (!(to > from)) { setErr("range"); return; }
    if (to - from > MAX_EXPORT_SECONDS) { setErr("encode"); return; }
    setErr(null);
    setPhase("exporting");
    let active: MediaStream | undefined;
    try {
      await seek(from);
      drawFrame(from);
      const canvas = canvasRef.current;
      if (!canvas) throw new Error("no canvas");
      const vBit = 2_500_000;
      const aBit = 128_000;
      const stream = canvas.captureStream(30);
      active = stream;
      // The first canvas frame can arrive after the audio clock starts on a cold encoder.
      // Wait for an actual frame from this capture track before moving the source.
      const capture = document.createElement("video");
      capture.muted = true;
      capture.playsInline = true;
      capture.srcObject = stream;
      const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
      try {
        await new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(() => reject(new Error("No canvas frames")), 3500);
          capture.onloadeddata = () => { window.clearTimeout(timer); resolve(); };
          capture.play().catch(reject);
          drawFrame(from);
          track.requestFrame?.();
        });
      } finally {
        capture.pause();
        capture.srcObject = null;
      }
      if (!audioRef.current) {
        const ctx = new AudioContext();
        audioRef.current = { ctx, src: ctx.createMediaElementSource(v) };
      }
      const { ctx: audioCtx, src } = audioRef.current;
      const dest = audioCtx.createMediaStreamDestination();
      src.connect(dest);
      dest.stream.getAudioTracks().forEach((tr) => stream.addTrack(tr));
      await audioCtx.resume();
      // Match the recorder's native formats. Keep WebM for browsers without MP4 recording.
      const type = ['video/mp4;codecs="avc1.42E01E,mp4a.40.2"', "video/mp4", 'video/webm;codecs="vp9,opus"', 'video/webm;codecs="vp8,opus"', "video/webm"]
        .find((m) => MediaRecorder.isTypeSupported(m));
      if (!type) throw new Error("Unsupported recording format");
      const settings = { mimeType: type, videoBitsPerSecond: vBit, audioBitsPerSecond: aBit };
      // A cold recorder can drop frames while the source keeps playing.
      // Prime it on the paused first frame and discard the probe's output.
      const encoder = type + ":" + canvas.width + "x" + canvas.height;
      if (readyEncoder.current !== encoder) {
        const probe = new MediaRecorder(stream, settings);
        const paint = () => { drawFrame(from); track.requestFrame?.(); };
        const warm = window.setInterval(paint, 75);
        let timer: number | undefined;
        try {
          await new Promise<void>((resolve, reject) => {
            timer = window.setTimeout(() => reject(new Error("Encoder startup timed out")), 4000);
            probe.onstart = () => { if (probe.state !== "inactive") probe.stop(); };
            probe.onstop = () => resolve();
            probe.onerror = () => reject(new Error("Encoder startup failed"));
            probe.start(50);
            paint();
          });
          readyEncoder.current = encoder;
        } finally {
          window.clearInterval(warm);
          window.clearTimeout(timer);
          probe.onstart = probe.onstop = probe.onerror = null;
          if (probe.state !== "inactive") probe.stop();
        }
      }
      const rec = new MediaRecorder(stream, settings);
      const chunks: Blob[] = [];
      rec.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
      let recordingError = false;
      const finished = new Promise<void>((resolve) => {
        rec.onstop = () => resolve();
        rec.onerror = () => { recordingError = true; resolve(); };
      });
      v.muted = false;
      rec.start(200);
      await v.play();
      // Follow decoded frames, not a timer that can run before a new frame is ready.
      let callback: number | undefined;
      const finish = () => {
        if (rec.state !== "inactive") rec.stop();
        v.pause();
      };
      const tick = () => {
        if (rec.state === "inactive" || recordingError) return;
        if (videoRef.current !== v || v.ended || v.currentTime >= to) { finish(); return; }
        drawFrame(v.currentTime);
        track.requestFrame?.();
        if (typeof v.requestVideoFrameCallback === "function") callback = v.requestVideoFrameCallback(tick);
        else window.setTimeout(tick, 33);
      };
      const stopAtEnd = window.setTimeout(finish, (to - from) * 1000 + 80);
      v.addEventListener("ended", finish);
      try {
        tick();
        await finished;
      } finally {
        window.clearTimeout(stopAtEnd);
        v.removeEventListener("ended", finish);
        if (callback !== undefined) v.cancelVideoFrameCallback(callback);
      }
      if (recordingError) throw new Error("Recording failed");
      const rawBlob = new Blob(chunks, { type: rec.mimeType || type });
      let blob = rawBlob;
      if (rawBlob.size && (rec.mimeType || type).includes("webm")) {
        // MediaRecorder WebM has no Duration in its header; write the real
        // trimmed length so players show a measurable duration.
        const { withWebmDuration } = await import("@/lib/webm-duration");
        blob = await withWebmDuration(rawBlob, to - from);
      }
      if (!blob.size) throw new Error("empty");
      if (outUrl) URL.revokeObjectURL(outUrl);
      const url = URL.createObjectURL(blob);
      // A non-empty audio-only blob must never be offered as an exported video.
      const check = document.createElement("video");
      try {
        await new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(() => reject(new Error("No decoded frame")), 4000);
          check.muted = true;
          check.preload = "auto";
          check.onerror = () => { window.clearTimeout(timer); reject(new Error("Cannot decode video")); };
          check.onloadeddata = () => {
            window.clearTimeout(timer);
            if (check.videoWidth && check.videoHeight) resolve();
            else reject(new Error("Missing video track"));
          };
          check.src = url;
        });
      } catch (error) {
        URL.revokeObjectURL(url);
        throw error;
      } finally {
        check.removeAttribute("src");
        check.load();
      }
      setOutUrl(url);
      const ext = (rec.mimeType || type).includes("webm") ? "webm" : "mp4";
      const base = file.name.replace(/\.[^.]+$/, "");
      setOutName(`${base}-trimmed.${ext}`);
      setPhase("exported");
    } catch {
      setErr("encode");
      setPhase("idle");
    } finally {
      v.pause();
      audioRef.current?.src.disconnect();
      active?.getTracks().forEach(track => track.stop());
      void audioRef.current?.ctx.suspend().catch(() => {});
    }
  }, [start, end, drawFrame, outUrl]);

  const ready = !!fileName && Number(end) > Number(start);

  const state = err ? "error" : phase === "exporting" ? "working" : phase === "exported" ? "result" : "idle";

  return (
    <div data-capability="trim-overlay-export" data-operation="export" data-state={state}>
      <ToolFrame id="trim-export" label={t.teLabel} state={state === "result" ? "success" : state === "working" ? "working" : state === "error" ? "error" : "idle"} error={err ?? undefined}>
        <div style={{ display: "grid", gap: 16 }}>
          <Dropzone file={<input type="file" accept="video/*" data-tool-input="video" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); }} />}>
            {fileName ? (
              <p className="tool-status" style={{ margin: 0 }}>
                {formatMessage(t.teFileLoaded, { name: fileName, s: duration.toFixed(2) })}
              </p>
            ) : (
              <p className="tool-note" style={{ margin: 0 }}>{t.teDropHint}</p>
            )}
          </Dropzone>

          <Fields columns={2}>
            <Field label={t.startSeconds} htmlFor="te-start">
              <input id="te-start" data-tool-input="start" type="number" min={0} step={0.1} inputMode="decimal" value={start} onChange={(e) => { setStart(e.target.value); setPhase("idle"); }} />
            </Field>
            <Field label={t.endSeconds} htmlFor="te-end">
              <input id="te-end" data-tool-input="end" type="number" min={0} step={0.1} inputMode="decimal" value={end} onChange={(e) => { setEnd(e.target.value); setPhase("idle"); }} />
            </Field>
          </Fields>

          <Field label={t.brandTextLabel} htmlFor="te-brand-text">
            <input id="te-brand-text" data-tool-input="brand-text" type="text" maxLength={40} placeholder={t.brandTextPlaceholder} value={brandText} onChange={(e) => { setBrandText(e.target.value); setPhase("idle"); }} />
          </Field>

          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <button className="ss-secondary" type="button" onClick={() => imageInputRef.current?.click()}>
              {markName ? t.brandImageChange : t.brandImageAdd}
            </button>
            <span className="tool-note" style={{ margin: 0 }}>{markName ?? t.brandImageNone}</span>
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              hidden
              data-tool-input="brand-image"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) loadMark(f); }}
            />
          </div>

          {errText ? (
            <div className="vf-error" role="alert">
              <span>{errText}</span>
            </div>
          ) : null}

          <PrimaryAction className="primary" disabled={phase === "exporting"} data-jtbd-action="export" aria-disabled={ready ? undefined : "true"} aria-busy={phase === "exporting" ? "true" : undefined} onClick={() => { if (!ready) { setErr("range"); return; } void exportClip(); }}>
            {phase === "exporting" ? t.teExporting : ready ? t.teExport : t.teExportNeeds}
          </PrimaryAction>

          <video ref={videoRef} className="te-preview" muted playsInline hidden={!fileName} onLoadedMetadata={() => {}} />
          <canvas ref={canvasRef} className="te-preview" hidden={!fileName} aria-hidden="true" />
          <img ref={markRef} alt="" hidden />

          {phase === "exported" && outUrl ? (
            <div className="te-result" data-state="exported" data-tool-output="" style={{ display: "grid", gap: 12 }}>
              <p className="tool-status" style={{ margin: 0 }}>{t.exported}{brandText.trim() ? " · " + t.brandText + " — " + brandText.trim() : ""}</p>
              <video src={outUrl} controls playsInline style={{ width: "100%", borderRadius: 10, background: "var(--screen)" }} />
              <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
                <a className="ss-primary" href={outUrl} download={outName} data-action="download-export">{t.downloadExport}</a>
                <button className="ss-secondary" type="button" onClick={reset}>{t.startAnother}</button>
              </div>
            </div>
          ) : null}
          <p className="tool-note" style={{ margin: 0 }}>{t.tePrivacyNote}</p>
        </div>
      </ToolFrame>
    </div>
  );
}
