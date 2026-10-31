import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: false,
  poweredByHeader: false,
  compress: true,
  output: "standalone",
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
  // 旧入口统一到新的实验室页面，避免出现两套风格不同的界面
  async redirects() {
    return [
      { source: "/practice", destination: "/lab?platform=linux&mode=sandbox", permanent: false },
      { source: "/challenges/:id", destination: "/lab?platform=linux&mode=quest&level=:id", permanent: false },
    ];
  },
};

export default nextConfig;
