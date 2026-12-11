import type { NextConfig } from "next";
import path from "path";

/** Legacy hostnames still present in some DB rows until migration scripts run. */
const legacyApiOrigins = [
  "https://api.kc.gauravsoftwares.tech",
  "http://api.kc.gauravsoftwares.tech",
];

/** Allow `/uploads/**` from any API host the app or legacy DB may reference. */
function uploadsRemotePatterns(): NonNullable<NextConfig["images"]>["remotePatterns"] {
  const bases = new Set<string>();
  const push = (s: string | undefined) => {
    const t = s?.trim();
    if (!t) return;
    try {
      bases.add(new URL(t.startsWith("http") ? t : `https://${t}`).origin);
    } catch {
      /* ignore */
    }
  };
  push(process.env.NEXT_PUBLIC_API_URL);
  push("https://api.kcjewellers.co.in");
  push("https://kcjewellers.co.in");
  push("https://www.kcjewellers.co.in");
  push("http://localhost:4000");
  legacyApiOrigins.forEach((o) => push(o));

  const out: NonNullable<NextConfig["images"]>["remotePatterns"] = [];
  for (const origin of bases) {
    try {
      const u = new URL(origin);
      const protocol = (u.protocol.replace(":", "") === "http" ? "http" : "https") as
        | "http"
        | "https";
      const entry: (typeof out)[number] = {
        protocol,
        hostname: u.hostname,
        pathname: "/uploads/**",
      };
      if (u.port) entry.port = u.port;
      out.push(entry);
    } catch {
      /* ignore */
    }
  }
  return out;
}

/** Only during `deploy.sh` / rebuild (`KC_NEXT_BUILD_STAGING=1`). Never from client/.env at `next start`. */
const stagingDist =
  process.env.KC_NEXT_BUILD_STAGING === "1" &&
  process.env.KC_NEXT_DIST_DIR &&
  process.env.KC_NEXT_DIST_DIR.trim()
    ? process.env.KC_NEXT_DIST_DIR.trim()
    : undefined;

const nextConfig: NextConfig = {
  // Self-hosted Geist via `geist` package (no fonts.googleapis.com at build time on VPS).
  transpilePackages: ["geist"],
  // VPS: deploy.sh builds into .next-staging while kc-frontend still serves .next (no 502 during build).
  ...(stagingDist ? { distDir: stagingDist } : {}),
  // Monorepo: root + client each have a lockfile; pin tracing to the repo root.
  outputFileTracingRoot: path.join(__dirname, ".."),
  async rewrites() {
    /**
     * Must point at Express (loopback), never at the public site URL.
     * Using NEXT_PUBLIC_API_URL=https://kcjewellers.co.in here would infinite-loop nginx → Next → itself.
     */
    const raw =
      process.env.API_PROXY_TARGET ||
      process.env.INTERNAL_API_URL ||
      "http://127.0.0.1:4000";
    const apiProxyTarget = raw.replace(/\/$/, "");
    try {
      const host = new URL(
        apiProxyTarget.startsWith("http") ? apiProxyTarget : `http://${apiProxyTarget}`,
      ).hostname.toLowerCase();
      if (host === "kcjewellers.co.in" || host === "www.kcjewellers.co.in") {
        console.warn(
          "[KC] API_PROXY_TARGET must be Express (e.g. http://127.0.0.1:4000), not the public site. Falling back to 127.0.0.1:4000.",
        );
        return [
          { source: "/api/:path*", destination: "http://127.0.0.1:4000/api/:path*" },
          { source: "/socket.io/:path*", destination: "http://127.0.0.1:4000/socket.io/:path*" },
          { source: "/uploads/:path*", destination: "http://127.0.0.1:4000/uploads/:path*" },
          { source: "/auth/:path*", destination: "http://127.0.0.1:4000/auth/:path*" },
          {
            source: "/external/:path*",
            destination: "http://127.0.0.1:4000/external/:path*",
          },
        ];
      }
    } catch {
      /* use apiProxyTarget as-is */
    }
    return [
      { source: "/api/:path*", destination: `${apiProxyTarget}/api/:path*` },
      { source: "/socket.io/:path*", destination: `${apiProxyTarget}/socket.io/:path*` },
      { source: "/uploads/:path*", destination: `${apiProxyTarget}/uploads/:path*` },
      { source: "/auth/:path*", destination: `${apiProxyTarget}/auth/:path*` },
      {
        source: "/external/:path*",
        destination: `${apiProxyTarget}/external/:path*`,
      },
    ];
  },
  images: {
    remotePatterns: uploadsRemotePatterns(),
    formats: ["image/avif", "image/webp"],
    /** Card thumbnails ~200–400px; avoids over-fetching width for grid `sizes`. */
    imageSizes: [16, 32, 48, 64, 96, 128, 160, 256, 384, 512, 640],
    /** Match card/PDP quality constants in `catalog-image-next.ts`. */
    qualities: [75, 84, 88, 92],
    /** Longer edge cache for optimized `/_next/image` URLs — faster repeat views of the same catalogue photos. */
    minimumCacheTTL: 60 * 60 * 24 * 7,
  },
};

export default nextConfig;
