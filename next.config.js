// Dominio de Firebase que atiende la entrada con Google (…firebaseapp.com).
const firebaseAuthDomain = process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN;

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Entrar con Google sin ventana (lib/googleLogin.ts): la vuelta debe servirse
  // desde nuestro propio dominio.
  async rewrites() {
    if (!firebaseAuthDomain) return [];
    return ["auth", "firebase"].map((part) => ({
      source: `/__/${part}/:path*`,
      destination: `https://${firebaseAuthDomain}/__/${part}/:path*`,
    }));
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "firebasestorage.googleapis.com",
        pathname: "/v0/b/**",
      },
      {
        protocol: "https",
        hostname: "storage.googleapis.com",
        pathname: "/**",
      },
    ],
  },
};

module.exports = nextConfig;