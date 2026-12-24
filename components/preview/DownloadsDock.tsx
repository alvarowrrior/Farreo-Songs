"use client";

import { CheckIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { cancelDownload, dismissDownloadNotice, useDownloads } from "@/lib/downloads";
import styles from "./Downloads.module.scss";

/** Progreso y avisos de las descargas, visibles en cualquier página. */
export default function DownloadsDock({ mobile = false }: { mobile?: boolean }) {
  const { jobs, notice } = useDownloads();
  const list = [...jobs.values()];
  const active = list.find((job) => job.running) ?? list[0];
  if (!active && !notice) return null;

  return (
    <div className={`${styles.dock} ${mobile ? styles.dockMobile : ""}`} aria-live="polite">
      {notice && (
        <div className={styles.toast} role="status">
          {notice.error ? <TriangleAlertIcon size={17} className={styles.warning} /> : <CheckIcon size={17} className={styles.ok} />}
          <span>{notice.text}</span>
          {notice.undo && <button type="button" className={styles.undo} onClick={notice.undo}>Deshacer</button>}
          <button type="button" className={styles.close} onClick={dismissDownloadNotice} aria-label="Cerrar aviso"><XIcon size={15} /></button>
        </div>
      )}
      {active && (
        <div className={styles.toast}>
          <span className={styles.jobText}>
            <strong>Descargando «{active.name}»</strong>
            <small>{active.done} de {active.total}{list.length > 1 ? ` · ${list.length - 1} en espera` : ""}</small>
            <i><b style={{ width: `${active.total ? (active.done / active.total) * 100 : 0}%` }} /></i>
          </span>
          <button type="button" className={styles.close} onClick={() => cancelDownload(active.key)} aria-label="Cancelar descarga"><XIcon size={15} /></button>
        </div>
      )}
    </div>
  );
}
