// The pricing contract as the backend serves it (GET /api/pay/plan).
// One source for tiers, prices and the limits each tier sells, so the
// pages and the checkout read the same numbers. Prices in USD, from
// the approved pricing contract (content/pricing.json + plan).
export function readPlanTiers() {
  return [
    {
      id: "free",
      name: "Free",
      monthly: 0,
      annual: 0,
      features: [
        "Record from your webcam in the browser",
        "Microphone and camera checks",
        "Trim and export one clip at a time",
        "No watermark, no sign-up",
      ],
      limits: {
        exportsPerDay: 5,
        maxExportSeconds: 60,
        overlays: 1,
      },
    },
    {
      id: "pro",
      name: "Pro",
      monthly: 9,
      annual: 90,
      features: [
        "Unlimited exports, every day",
        "Clips up to 10 minutes in one export",
        "Text and image overlays on every export",
        "Exports start immediately, no queue",
      ],
      limits: {
        exportsPerDay: 9999,
        maxExportSeconds: 600,
        overlays: 5,
      },
    },
  ];
}
