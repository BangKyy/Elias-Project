import type { NextConfig } from 'next';
import { cmcBootProblem } from './src/lib/sources/cmc/config';

// The CoinMarketCap licence gate (docs/MVP.md, CoinMarketCap): on a deployment,
// SOURCE_CMC_ENABLED=true with an empty CMC_LICENSE_REF must not start, so the
// build fails here and the running deployment stays as it was
const cmcProblem = cmcBootProblem(process.env);
if (cmcProblem) throw new Error(cmcProblem);

const nextConfig: NextConfig = {
  experimental: {
    optimizePackageImports: ['@phosphor-icons/react'],
    agentUpgrade: 'security',
  },
  allowedDevOrigins: ['192.168.107.1'],
  images: {
    // YouTube thumbnails in the Elias analysis card
    remotePatterns: [{ protocol: 'https', hostname: 'i.ytimg.com' }],
  },
};

export default nextConfig;
