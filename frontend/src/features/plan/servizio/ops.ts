/**
 * Operazioni sul servizio del percorso. Ogni operazione rilegge il giorno dal server prima di scrivere: un
 * «Riprova» dopo un errore di rete non crea un secondo servizio né ripete quello che era già riuscito.
 */
import { useRef } from "react";
import { cycles as cyclesApi, services as servicesApi } from "../../../api/resources";
import type {
  Course,
  Recipe,
  Service,
  ServiceDish,
  ServiceType,
  Serving,
} from "../../../api/types";
import { findReal, snapshotOf, type DishSnapshot, type Origin, type ShownDish } from "./model";

export interface Wanted {
  /** Coperti da dare a un servizio che nasce adesso (quelli scritti nel passo 1). */
  covers: number | null;
  origin: Origin | null;
}

/** Contatore per non aggiungere due volte lo stesso piatto se un tentativo era in realtà riuscito. */
export interface AddAttempt {
  before: number | null;
}

const count = (s: Service, course: Course, recipe: number) =>
  s.dishes.filter((d) => d.course === course && d.recipe === recipe).length;

export function useServiceOps(sid: number, date: string, type: ServiceType, wanted: Wanted) {
  const w = useRef(wanted);
  w.current = wanted;
  // servizio appena creato di cui i coperti non sono ancora stati scritti (il PATCH può fallire e ripartire da qui)
  const pendingCovers = useRef<{ id: number; covers: number } | null>(null);

  const readDay = async () =>
    (await servicesApi.list(sid, date, date)).find((s) => s.service_type === type);

  const settleCovers = async (svc: Service): Promise<Service> => {
    const p = pendingCovers.current;
    if (!p || p.id !== svc.id) return svc;
    if (svc.covers !== p.covers)
      svc = await servicesApi.update(sid, svc.id, {
        covers: p.covers,
        row_version: svc.row_version,
      });
    pendingCovers.current = null;
    return svc;
  };

  /** Il servizio del giorno, creato se serve (dal ciclo, da una copia o vuoto). Mai due volte. */
  const ensure = async (): Promise<Service> => {
    const found = await readDay();
    if (found && found.dishes.length > 0) return settleCovers(found);
    const { covers, origin } = w.current;
    // un servizio esistente senza piatti conserva i suoi coperti
    const target = found ? found.covers : covers;
    let svc: Service | undefined = found;
    if (origin?.kind === "ciclo") {
      const out = await cyclesApi.apply(sid, origin.cycleId, {
        date_from: date,
        date_to: date,
        service_types: [type],
        overwrite: "skip",
      });
      if (out.created + out.replaced < 1)
        throw new Error(
          out.skipped[0]?.reason ?? "Il ciclo non ha piatti per questo servizio in quel giorno.",
        );
      svc = await readDay();
    } else if (origin?.kind === "copia") {
      svc = await servicesApi.duplicate(sid, origin.serviceId, {
        to_date: date,
        service_type: type,
      });
    } else if (!found) {
      svc = await servicesApi.create(sid, {
        date,
        service_type: type,
        ...(covers !== null ? { covers } : {}),
      });
    }
    if (!svc) throw new Error("Il servizio non è stato trovato dopo la creazione.");
    if (!found && target !== null) pendingCovers.current = { id: svc.id, covers: target };
    return settleCovers(svc);
  };

  /** Il piatto del servizio che corrisponde a quello mostrato (creando prima il servizio se era solo proposto). */
  const real = async (d: ShownDish): Promise<{ service: Service; dish: ServiceDish }> => {
    const service = await ensure();
    const dish = d.id !== null ? service.dishes.find((x) => x.id === d.id) : findReal(service, d);
    if (!dish) throw new Error("Il piatto non c'è più nel servizio: aggiorna la pagina.");
    return { service, dish };
  };

  return {
    ensure,
    /** Crea un servizio vuoto per un altro pasto del giorno (tocco su «Aggiungi»). */
    createOther: async (other: ServiceType, covers: number | null) => {
      const found = (await servicesApi.list(sid, date, date)).find((s) => s.service_type === other);
      if (found) return found;
      return servicesApi.create(sid, {
        date,
        service_type: other,
        ...(covers !== null ? { covers } : {}),
      });
    },
    add: async (
      course: Course,
      recipe: Recipe,
      serving: Serving,
      sort: number,
      attempt: AddAttempt,
    ) => {
      const service = await ensure();
      attempt.before ??= count(service, course, recipe.id);
      if (count(service, course, recipe.id) > attempt.before) return;
      await servicesApi.addDish(sid, service.id, { course, recipe: recipe.id, serving, sort });
    },
    change: async (d: ShownDish, recipe: Recipe) => {
      const { service, dish } = await real(d);
      if (dish.recipe === recipe.id) return;
      await servicesApi.updateDish(sid, service.id, dish.id, { recipe: recipe.id });
    },
    remove: async (d: ShownDish) => {
      const { service, dish } = await real(d);
      await servicesApi.removeDish(sid, service.id, dish.id);
      return {
        serviceId: service.id,
        removedId: dish.id,
        name: dish.recipe_name,
        snapshot: snapshotOf(dish),
      };
    },
    restore: async (serviceId: number, s: DishSnapshot, attempt: AddAttempt) => {
      const now = (await servicesApi.list(sid, date, date)).find((x) => x.id === serviceId);
      if (now) {
        attempt.before ??= count(now, s.course, s.recipe);
        if (count(now, s.course, s.recipe) > attempt.before) return;
      }
      await servicesApi.addDish(sid, serviceId, {
        course: s.course,
        recipe: s.recipe,
        ...(s.recipe_version !== null ? { recipe_version: s.recipe_version } : {}),
        serving: s.serving,
        share_percent: s.share_percent,
        confirmed_portions: s.confirmed_portions,
        min_portions: s.min_portions,
        station: s.station,
        notes: s.notes,
        sort: s.sort,
      });
    },
  };
}
