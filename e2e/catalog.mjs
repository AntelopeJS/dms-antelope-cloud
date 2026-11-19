/**
 * The Redis the playground's nodemailer module needs, as a catalog entry of
 * `POST /__mock/catalog`: Resources plans it as a database service of the
 * environment.
 */
export const REDIS = {
  module: "@antelopejs/nodemailer",
  engine: "redis",
  mode: "single",
  label: "Redis",
  version: "7",
  volumeGb: 1,
  instances: 1,
  backups: false,
  connectionVariable: "REDIS_URL",
  monthlyCost: { included: false, currency: "EUR", floor: 1.2, ceiling: 2.4 },
  offered: true,
  requiredTier: "free",
};
