import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Validates and normalizes an explicit frontend origin for CORS.
 * Never returns "*" because credentials are enabled.
 */
function getAllowedCorsOrigin() {
  const raw = (process.env.FRONTEND_URL || "").trim().replace(/\/$/, "");
  if (!raw || raw === "*") return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      "@": path.resolve(__dirname, "src"),
    };
    return config;
  },
  async rewrites() {
    if (process.env.BACKEND_URL) {
      const backendUrl = process.env.BACKEND_URL.replace(/\/$/, "");
      return {
        beforeFiles: [
          {
            source: "/api/:path*",
            destination: `${backendUrl}/api/:path*`,
          },
        ],
      };
    }
    return [];
  },
  async headers() {
    const allowedOrigin = getAllowedCorsOrigin();
    const apiHeaders = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    ];

    if (allowedOrigin) {
      apiHeaders.push(
        { key: "Access-Control-Allow-Credentials", value: "true" },
        { key: "Access-Control-Allow-Origin", value: allowedOrigin },
        { key: "Vary", value: "Origin" },
        { key: "Access-Control-Allow-Methods", value: "GET,OPTIONS,PATCH,DELETE,POST,PUT" },
        {
          key: "Access-Control-Allow-Headers",
          value: "X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization",
        }
      );
    }

    return [
      {
        source: "/api/:path*",
        headers: apiHeaders,
      },
    ];
  },
};

export default nextConfig;
