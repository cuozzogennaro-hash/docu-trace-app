import { CalendarOff } from "lucide-react";
import { closedBannerText, type Closure } from "@/lib/closures";

/** Avviso «Attività chiusa» per una data di chiusura: l'inserimento resta possibile. */
export default function ClosedDayBanner({ closure, className = "" }: { closure: Closure | null; className?: string }) {
  if (!closure) return null;
  return (
    <div
      role="status"
      className={`flex items-start gap-3 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm ${className}`}
    >
      <CalendarOff size={18} className="mt-0.5 shrink-0 text-muted-foreground" />
      <div>
        <div className="font-semibold text-foreground">{closedBannerText(closure)}</div>
        <div className="text-muted-foreground">
          Nessuna registrazione dovuta in questa data. Puoi comunque registrare un controllo, se lo hai fatto.
        </div>
      </div>
    </div>
  );
}
