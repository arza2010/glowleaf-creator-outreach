/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // exceljs and the SDKs are server-only; keep them out of the bundler so they load from node_modules.
  serverExternalPackages: ["exceljs"],
  // The runtime AI prompts are read from disk by the Anthropic adapter, so make sure they ship to Vercel.
  outputFileTracingIncludes: {
    "/api/**": ["./prompts/**/*"],
  },
};
export default nextConfig;
