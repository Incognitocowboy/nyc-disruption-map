import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["pg"],
  devIndicators: false,
};

export default config;
