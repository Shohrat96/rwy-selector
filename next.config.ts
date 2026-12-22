import type { NextConfig } from "next";

/**
 * STATIC_EXPORT=1 builds a static site (GitHub Pages): no server, so the browser fetches
 * runways, weather and NOTAMs itself. BASE_PATH is the Pages sub-path, e.g. /rwy-selector.
 */
const isStatic = process.env.STATIC_EXPORT === "1";

const nextConfig: NextConfig = isStatic
  ? {
      output: "export",
      basePath: process.env.BASE_PATH || "",
      images: { unoptimized: true },
      env: { NEXT_PUBLIC_STATIC: "1" },
    }
  : {};

export default nextConfig;
