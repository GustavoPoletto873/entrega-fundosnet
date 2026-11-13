import { cn } from "@/lib/utils"
import type { JobStatus, StatusItem } from "@/lib/jobs"
import { STATUS_ITEM, STATUS_JOB, TOM_CLASSES, type Tom } from "./rotulos"

export function TomBadge({ tom, children, className, pulsar }: { tom: Tom; children: React.ReactNode; className?: string; pulsar?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1.5 rounded-full border px-2 text-[11px] font-medium whitespace-nowrap",
        TOM_CLASSES[tom],
        className
      )}
    >
      {pulsar && <span className="size-1.5 animate-pulse rounded-full bg-current" />}
      {children}
    </span>
  )
}

export function StatusItemBadge({ status, className }: { status: StatusItem; className?: string }) {
  const s = STATUS_ITEM[status]
  return (
    <TomBadge tom={s.tom} className={className}>
      <span title={s.ajuda}>{s.rotulo}</span>
    </TomBadge>
  )
}

export function StatusJobBadge({ status, className }: { status: JobStatus; className?: string }) {
  const s = STATUS_JOB[status]
  return (
    <TomBadge tom={s.tom} className={className} pulsar={status === "rodando"}>
      {s.rotulo}
    </TomBadge>
  )
}
