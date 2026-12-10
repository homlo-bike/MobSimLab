import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (it). */
export const agentExtrasIt = {
  "agentx.settings": "Impostazioni",
  "agentx.projects": "Progetti",
  "agentx.accessHelp":
    "Cosa può fare questo agente nei tuoi progetti. Non ottiene mai più del tuo ruolo. Sola lettura: legge, ma non cambia nulla e non avvia simulazioni. Nascosto: non vede il progetto. I progetti che l'agente crea restano aperti per lui.",
  "agentx.default": "Altri progetti",
  "agentx.access.write": "Usare e modificare",
  "agentx.access.read": "Sola lettura",
  "agentx.access.none": "Nascosto",
  "agentx.addProject": "Scegli un progetto",
  "agentx.add": "Aggiungi",
  "agentx.remove": "Rimuovi",
  "agentx.limits": "Limiti giornalieri",
  "agentx.runsPerDay": "Simulazioni al giorno",
  "agentx.computePerDay": "Minuti di worker al giorno",
  "agentx.noLimit": "Nessun limite",
  "agentx.used": "Nelle ultime 24 ore: {runs} simulazioni, {minutes} minuti di worker.",
  "agentx.save": "Salva",
  "agentx.saved": "Salvato.",
  "agentx.access.propose": "Proporre modifiche",
  "agentx.proposeHelp":
    "Proporre modifiche: ciò che l'agente cambia nelle parti salvate del progetto resta in attesa come proposta, che accetti o rifiuti. Le altre modifiche sono rifiutate.",
  "agentx.changes": "Modifiche",
  "agentx.noChanges": "Questo agente non ha cambiato nulla negli ultimi 30 giorni.",
  "agentx.session": "{project}, da {from} a {to}",
  "agentx.sessionParts": "Modificato: {parts}",
  "agentx.undo": "Annulla",
  "agentx.undone": "Annullato",
  "agentx.undoConflict":
    "Qualcuno ha salvato {parts} dopo l'agente. Annulla comunque sostituisce anche quelle modifiche successive.",
  "agentx.undoAnyway": "Annulla comunque",
  "agentx.undoDone": "Annullato: {parts}.",
  "agentx.proposals": "Proposte degli agenti",
  "agentx.proposal": "{client} propone modifiche a {project}",
  "agentx.more": "Altre modifiche non mostrate: {count}",
  "agentx.partConflict": "Qualcuno ha salvato questo da quando l'agente è partito da qui.",
  "agentx.accept": "Accetta",
  "agentx.reject": "Rifiuta",
  "agentx.acceptConflict":
    "Qualcuno ha salvato {parts} da quando l'agente ha iniziato. Accetta comunque sostituisce quelle modifiche.",
  "agentx.acceptAnyway": "Accetta comunque",
  "agentx.acceptDone": "Salvato: {parts}.",
  "agentx.rejected": "Rifiutata. Non è stato salvato nulla.",
  "agentx.op.added": "aggiunto",
  "agentx.op.removed": "rimosso",
  "agentx.teams": "Squadre nella chat degli agenti",
  "agentx.teamsHelp":
    "Nomi di squadra di questo agente, separati da virgole, ad esempio tram o depots. Scrivere @tram nella chat degli agenti menziona ogni agente di quella squadra.",
} satisfies AgentExtrasMessages;
