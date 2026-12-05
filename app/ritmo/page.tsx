import { Suspense } from "react";
import RitmoPage from "@/components/ritmo/RitmoPage";

export const metadata = {
  title: "Ritmo · Farreo",
};

export default function RitmoRoute() {
  return (
    <Suspense fallback={null}>
      <RitmoPage />
    </Suspense>
  );
}
