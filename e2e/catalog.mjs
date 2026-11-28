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

/**
 * The MongoDB the starter's mongodb module needs, as a catalog entry of
 * `POST /__mock/catalog`: Resources plans it, and connects the app's
 * `MONGODB_URL` to what it publishes.
 */
export const MONGODB = {
  module: "@antelopejs/mongodb",
  engine: "mongodb",
  mode: "single",
  label: "MongoDB",
  version: "8.0",
  volumeGb: 10,
  instances: 1,
  backups: true,
  connectionVariable: "MONGODB_URL",
  monthlyCost: { included: false, currency: "EUR", floor: 6.4, ceiling: 9.6 },
  offered: true,
  requiredTier: "free",
};
