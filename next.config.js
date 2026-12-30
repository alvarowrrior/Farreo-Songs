// Dominio de Firebase que atiende la entrada con Google (…firebaseapp.com).
const firebaseAuthDomain = process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN;

// La web pública solo lleva la huella de los correos de administrador, nunca los
// correos (lib/adminAccess.ts).
const { createHash } = require("node:crypto");
const adminHashes = (process.env.NEXT_PUBLIC_ADMIN_EMAILS || "")
  .split(",")
  .map((email) => email.trim().toLowerCase())
  .filter(Boolean)
  .map((email) => createHash("sha256").update(email).digest("hex"))
  .join(",");

/** @type {import('next').NextConfig} */
const nextConfig = {
  env: { NEXT_PUBLIC_ADMIN_HASHES: adminHashes },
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