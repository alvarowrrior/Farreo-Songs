import Link from "next/link";
import type { ReactNode } from "react";
import { targetHref, type ActTarget } from "./useStageActs";

/** Abre una lista: enlace de verdad en el PC; en el móvil, la página se cambia por dentro. */
export default function OpenTarget({ target, onOpen, className, children }: {
  target: ActTarget;
  onOpen?: (target: ActTarget) => void;
  className?: string;
  children: ReactNode;
}) {
  return onOpen
    ? <button type="button" className={className} onClick={() => onOpen(target)}>{children}</button>
    : <Link href={targetHref(target) || "/"} className={className}>{children}</Link>;
}
