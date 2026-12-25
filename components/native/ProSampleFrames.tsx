"use client";

import { useEffect, useRef } from "react";

/**
 * A real, local sample of what the Pro finishing tools do to a recording.
 * Both frames are drawn in the visitor's browser from code — the "after"
 * frame runs the exact same brand-text overlay geometry the Pro trim tool
 * uses (components/native/tools/TrimExportTool.tsx, drawFrame), and its
 * timeline shows a 0:03–0:07 trim of the 0:00–0:12 source. No camera
 * footage, no testimonial, no invented figure: the caption says so.
 */

const W = 480;
const H = 270;
const BRAND = "Aster Studio";
const SOURCE_SECONDS = 12;
const TRIM_FROM = 3;
const TRIM_TO = 7;

/** Synthetic camera-style frame: a speaker at a desk in a navy studio. */
function drawScene(ctx: CanvasRenderingContext2D, w: number, h: number, timecode: string) {
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, "#16263c");
  bg.addColorStop(1, "#0a1220");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Back wall panel
  ctx.fillStyle = "rgba(157,176,194,0.10)";
  ctx.fillRect(w * 0.08, h * 0.12, w * 0.34, h * 0.46);

  // Speaker: head and shoulders
  ctx.fillStyle = "#c9d6e3";
  ctx.beginPath();
  ctx.arc(w * 0.62, h * 0.38, h * 0.13, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(w * 0.62, h * 0.86, w * 0.2, h * 0.36, 0, Math.PI, Math.PI * 2);
  ctx.fill();

  // Desk edge
  ctx.fillStyle = "#22344c";
  ctx.fillRect(0, h * 0.78, w, h * 0.05);

  // Timecode chip (top-left)
  ctx.font = `600 ${Math.max(13, Math.round(h * 0.06))}px system-ui, sans-serif`;
  ctx.textBaseline = "top";
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  const tw = ctx.measureText(timecode).width;
  ctx.fillRect(12, 12, tw + 16, Math.round(h * 0.06) + 12);
  ctx.fillStyle = "#ffffff";
  ctx.fillText(timecode, 20, 18);
}

/** The Pro brand-text overlay: same geometry as TrimExportTool.drawFrame. */
function drawBrandOverlay(ctx: CanvasRenderingContext2D, w: number, h: number, label: string) {
  const size = Math.max(18, Math.round(h * 0.06));
  ctx.font = `600 ${size}px system-ui, sans-serif`;
  ctx.textBaseline = "bottom";
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  const tw = ctx.measureText(label).width;
  ctx.fillRect(w - tw - size * 2 - 8, h - size * 2 - 8, tw + size + 16, size + 16);
  ctx.fillStyle = "#ffffff";
  ctx.fillText(label, w - tw - size - 16, h - size - 12);
}

const fmt = (seconds: number) => `0:${String(seconds).padStart(2, "0")}`;

export function ProSampleFrames() {
  const beforeRef = useRef<HTMLCanvasElement>(null);
  const afterRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const before = beforeRef.current;
    const after = afterRef.current;
    if (!before || !after) return;
    const bctx = before.getContext("2d");
    const actx = after.getContext("2d");
    if (!bctx || !actx) return;

    before.width = W;
    before.height = H;
    drawScene(bctx, W, H, fmt(0));

    after.width = W;
    after.height = H;
    drawScene(actx, W, H, fmt(TRIM_FROM));
    drawBrandOverlay(actx, W, H, BRAND);
  }, []);

  return (
    <div className="pro-sample">
      <div className="pro-sample-pair">
        <figure className="pro-sample-frame">
          <canvas
            ref={beforeRef}
            width={W}
            height={H}
            role="img"
            aria-label={`Before: source recording frame at 0:00 with the full ${fmt(SOURCE_SECONDS)} timeline`}
          />
          <div className="pro-sample-bar" aria-hidden="true">
            <span className="pro-sample-range" style={{ left: "0%", width: "100%" }} />
          </div>
          <figcaption>
            <strong>Before — source take</strong>
            <span>
              Full recording, {fmt(0)}–{fmt(SOURCE_SECONDS)}, no trim and no brand text.
            </span>
          </figcaption>
        </figure>

        <figure className="pro-sample-frame">
          <canvas
            ref={afterRef}
            width={W}
            height={H}
            role="img"
            aria-label={`After: Pro export frame at 0:03 with a brand-text overlay reading ${BRAND}, trimmed to 0:03–0:07`}
          />
          <div className="pro-sample-bar" aria-hidden="true">
            <span
              className="pro-sample-range pro-sample-range-pro"
              style={{
                left: `${(TRIM_FROM / SOURCE_SECONDS) * 100}%`,
                width: `${((TRIM_TO - TRIM_FROM) / SOURCE_SECONDS) * 100}%`,
              }}
            />
          </div>
          <figcaption>
            <strong>After — Pro trim + brand text</strong>
            <span>
              Clip cut to {fmt(TRIM_FROM)}–{fmt(TRIM_TO)} with the text “{BRAND}” burned in at the
              same size and corner the Pro tool uses.
            </span>
          </figcaption>
        </figure>
      </div>
      <p className="pro-sample-note">
        Both frames are rendered locally in your browser from code with the same overlay drawing the
        Pro trim tool runs — an illustration of the operations, not footage from a camera. Your own
        recordings stay on your device.
      </p>
    </div>
  );
}
