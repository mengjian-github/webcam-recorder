// The pricing contract as the backend serves it (GET /api/pay/plan).
// One source for tiers, prices and the limits each tier sells, so the
// pages and the checkout read the same numbers. Prices in USD, from
// the approved pricing contract (content/pricing.json + plan):
//   pro         $6/month  (billed monthly)
//   pro-annual  $48/year  (billed yearly)
const proFeatures = [
  "1,000 trim exports per month",
  "1,000 brand overlay exports per month",
  "1,000 pro tool exports per month",
  "Trim and brand overlays in your browser",
];

const proLimits = {
  exportsPerDay: 1000,
  maxExportSeconds: 600,
  overlays: 5,
  trimExportsPerMonth: 1000,
  brandOverlayExportsPerMonth: 1000,
  proToolExportsPerMonth: 1000,
};

export function readPlanTiers() {
  return [
    {
      id: "free",
      name: "Free",
      period: null,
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
      name: "Pro (monthly)",
      period: "month",
      monthly: 6,
      annual: 0,
      features: proFeatures,
      limits: proLimits,
    },
    {
      id: "pro-annual",
      name: "Pro (yearly)",
      period: "year",
      monthly: 0,
      annual: 48,
      features: proFeatures,
      limits: proLimits,
    },
  ];
}
