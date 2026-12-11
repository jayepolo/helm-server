// The patch number is the CI run number, baked in at image-build time
// (Dockerfile ARG BUILD_NUMBER), the same scheme Seconded uses. CI's staging
// wait reads it from /api/health to prove the new build is serving. A local
// `npm run dev` has no run number and reads "1.0.dev".
const RAW = process.env.NEXT_PUBLIC_BUILD_NUMBER?.trim();

export const APP_VERSION = RAW && RAW !== "" ? `1.0.${RAW}` : "1.0.dev";
