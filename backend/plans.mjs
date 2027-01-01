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
  trimExportsPerMonth: 1000,
  brandOverlayExportsPerMonth: 1000,
  proToolExportsPerMonth: 1000,
};

// Free is zero-cost: unlimited webcam/microphone recording, replay and a
// watermark-free local download with no sign-up, and 0 Pro tool exports.
const freeLimits = {
  trimExportsPerMonth: 0,
  brandOverlayExportsPerMonth: 0,
  proToolExportsPerMonth: 0,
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
        "Pause, resume, replay and download a watermark-free file",
        "Microphone and camera checks",
        "No sign-up, no card",
      ],
      limits: freeLimits,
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
