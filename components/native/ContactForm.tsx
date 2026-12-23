"use client";

import { useState } from "react";

export default function ContactForm() {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    setStatus("Sending…");
    try {
      const data = new FormData(form);
      const res = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: String(data.get("email") || ""),
          message: String(data.get("message") || ""),
        }),
      });
      const out = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && out.ok) {
        setStatus("Message stored. We reply to the email you gave, usually within two working days.");
        form.reset();
      } else {
        setStatus(out.error ? `Could not store the message: ${out.error}. Please try again.` : "Could not store the message. Please try again.");
      }
    } catch {
      setStatus("The request failed — check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form data-shipsite-contact onSubmit={submit} className="contact-form">
      <label htmlFor="cf-email">Your email</label>
      <input id="cf-email" name="email" type="email" required placeholder="you@example.com" />
      <label htmlFor="cf-message">Message</label>
      <textarea id="cf-message" name="message" required rows={6} placeholder="What happened, and what were you recording?" />
      <button type="submit" className="ss-button ss-primary" disabled={busy} aria-busy={busy}>
        {busy ? "Sending…" : "Send message"}
      </button>
      <p data-shipsite-status role="status" aria-live="polite">{status}</p>
    </form>
  );
}
